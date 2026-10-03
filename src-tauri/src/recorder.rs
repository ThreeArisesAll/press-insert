use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::Arc;
use std::thread::{self, JoinHandle};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{SampleFormat, StreamConfig};
use parking_lot::Mutex;
use serde::Serialize;
use thiserror::Error;

const TARGET_SAMPLE_RATE: u32 = 16_000;
const LOG_EVERY_N_CALLBACKS: usize = 50;
const LEVEL_RMS_GAIN: f32 = 4.0;

pub trait AudioConsumer: Send + Sync {
    fn consume_pcm_chunk(&self, pcm: &[u8]);
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MicrophoneDevice {
    pub name: String,
    pub is_default: bool,
}

#[derive(Debug, Error)]
pub enum RecorderError {
    #[error("microphone permission denied")]
    PermissionDenied,
    #[error("audio engine failed: {0}")]
    EngineFailed(String),
}

pub struct Recorder {
    stop_flag: Arc<AtomicBool>,
    join_handle: Mutex<Option<JoinHandle<()>>>,
}

impl Recorder {
    pub fn start(
        microphone_device_name: Option<String>,
        consumer: Arc<dyn AudioConsumer>,
        level_handler: Arc<dyn Fn(f32) + Send + Sync>,
        audio_archive_path: Option<PathBuf>,
    ) -> Result<(Self, Receiver<RecorderError>, bool), RecorderError> {
        let (startup_tx, startup_rx) = channel::<Result<(), RecorderError>>();
        let (runtime_error_tx, runtime_error_rx) = channel::<RecorderError>();
        let stop_flag = Arc::new(AtomicBool::new(false));
        let stop_for_thread = Arc::clone(&stop_flag);

        let archiver = audio_archive_path.and_then(|path| match WavArchiver::create(&path) {
            Ok(arch) => Some(Arc::new(Mutex::new(arch))),
            Err(err) => {
                log::warn!("[recorder] wav archive create failed at {path:?}: {err}");
                None
            }
        });
        let archive_active = archiver.is_some();

        let join_handle = thread::Builder::new()
            .name("press-insert-recorder".into())
            .spawn(move || {
                run_audio_thread(
                    microphone_device_name,
                    consumer,
                    level_handler,
                    archiver,
                    stop_for_thread,
                    startup_tx,
                    runtime_error_tx,
                );
            })
            .map_err(|e| RecorderError::EngineFailed(format!("spawn audio thread: {e}")))?;

        let recorder = Self {
            stop_flag,
            join_handle: Mutex::new(Some(join_handle)),
        }
        .await_startup(startup_rx)?;

        Ok((recorder, runtime_error_rx, archive_active))
    }

    fn await_startup(
        self,
        startup_rx: Receiver<Result<(), RecorderError>>,
    ) -> Result<Self, RecorderError> {
        let result = startup_rx
            .recv()
            .map_err(|error| RecorderError::EngineFailed(format!("audio thread vanished: {error}")))
            .and_then(|result| result);
        if let Err(error) = result {
            // Startup errors may arrive before the audio thread drops its
            // native stream. Keep teardown inside the caller's recorder owner.
            self.stop();
            return Err(error);
        }
        Ok(self)
    }

    #[cfg(test)]
    pub(crate) fn controlled_test_recorder(
        stop_observed: Sender<()>,
        allow_exit: Receiver<()>,
    ) -> Self {
        let stop_flag = Arc::new(AtomicBool::new(false));
        let stop_for_thread = Arc::clone(&stop_flag);
        let join_handle = thread::spawn(move || {
            while !stop_for_thread.load(Ordering::SeqCst) {
                thread::yield_now();
            }
            let _ = stop_observed.send(());
            let _ = allow_exit.recv();
        });
        Self {
            stop_flag,
            join_handle: Mutex::new(Some(join_handle)),
        }
    }

    pub fn stop(self) {
        self.stop_flag.store(true, Ordering::SeqCst);
        if let Some(handle) = self.join_handle.lock().take() {
            if let Err(err) = handle.join() {
                log::warn!("recorder thread join failed: {:?}", err);
            }
        }
    }
}

pub fn list_input_devices() -> Result<Vec<MicrophoneDevice>, RecorderError> {
    let host = cpal::default_host();
    let default_name = host
        .default_input_device()
        .and_then(|device| device.name().ok());
    let devices = host
        .input_devices()
        .map_err(|e| RecorderError::EngineFailed(format!("input_devices: {e}")))?;

    let mut result = Vec::new();
    for device in devices {
        let name = match device.name() {
            Ok(name) => name,
            Err(err) => {
                log::warn!("[recorder] failed to read input device name: {err}");
                continue;
            }
        };
        result.push(MicrophoneDevice {
            is_default: default_name.as_deref() == Some(name.as_str()),
            name,
        });
    }
    Ok(result)
}

fn run_audio_thread(
    microphone_device_name: Option<String>,
    consumer: Arc<dyn AudioConsumer>,
    level_handler: Arc<dyn Fn(f32) + Send + Sync>,
    archiver: Option<Arc<Mutex<WavArchiver>>>,
    stop_flag: Arc<AtomicBool>,
    startup_tx: Sender<Result<(), RecorderError>>,
    runtime_error_tx: Sender<RecorderError>,
) {
    let (stream, state) = match build_input_stream(
        microphone_device_name,
        consumer,
        level_handler,
        archiver,
        runtime_error_tx.clone(),
    ) {
        Ok(s) => s,
        Err(err) => {
            let _ = startup_tx.send(Err(err));
            return;
        }
    };

    if let Err(err) = stream.play() {
        let _ = startup_tx.send(Err(RecorderError::EngineFailed(format!("play: {err}"))));
        return;
    }

    let _ = startup_tx.send(Ok(()));

    // ponytail: watchdog folded into the main poll loop — the main thread was
    // idle (only polling stop_flag every 50 ms), so a dedicated watchdog
    // thread + its Arc clones and join were pure overhead.
    const WATCHDOG_CHECK_INTERVAL_MS: u128 = 1000;
    const CALLBACK_TIMEOUT_SECS: u64 = 3;
    const FIRST_CALLBACK_DEADLINE_SECS: u64 = 5;

    let watchdog_start = std::time::Instant::now();
    let mut last_watchdog_check = std::time::Instant::now();
    let mut watchdog_fired = false;

    while !stop_flag.load(Ordering::SeqCst) {
        thread::sleep(std::time::Duration::from_millis(50));

        if stop_flag.load(Ordering::SeqCst)
            || watchdog_fired
            || last_watchdog_check.elapsed().as_millis() < WATCHDOG_CHECK_INTERVAL_MS
        {
            continue;
        }
        last_watchdog_check = std::time::Instant::now();

        let last_callback = *state.last_callback_time.lock();
        match last_callback {
            Some(last_time) => {
                let elapsed = last_time.elapsed();
                if elapsed.as_secs() > CALLBACK_TIMEOUT_SECS {
                    log::error!(
                        "[recorder] watchdog: recording callback stopped for {} seconds, triggering error recovery",
                        elapsed.as_secs()
                    );
                    let _ = runtime_error_tx.send(RecorderError::EngineFailed(format!(
                        "recording callback silently stopped for {} seconds",
                        elapsed.as_secs()
                    )));
                    watchdog_fired = true;
                }
            }
            None => {
                let elapsed = watchdog_start.elapsed();
                if elapsed.as_secs() > FIRST_CALLBACK_DEADLINE_SECS {
                    log::error!(
                        "[recorder] watchdog: no callback received within {} seconds, triggering error recovery",
                        elapsed.as_secs()
                    );
                    let _ = runtime_error_tx.send(RecorderError::EngineFailed(format!(
                        "no callback received within {} seconds after recording started",
                        elapsed.as_secs()
                    )));
                    watchdog_fired = true;
                }
            }
        }
    }

    if let Err(err) = stream.pause() {
        log::warn!("[recorder] cpal Stream pause before drop failed: {err}");
    }
    drop(stream);
    log::info!("[recorder] cpal Stream dropped (mic released)");
}

fn build_input_stream(
    microphone_device_name: Option<String>,
    consumer: Arc<dyn AudioConsumer>,
    level_handler: Arc<dyn Fn(f32) + Send + Sync>,
    archiver: Option<Arc<Mutex<WavArchiver>>>,
    runtime_error_tx: Sender<RecorderError>,
) -> Result<(cpal::Stream, Arc<StreamState>), RecorderError> {
    let host = cpal::default_host();
    let device = select_input_device(&host, microphone_device_name.as_deref())?;

    let supported = device
        .default_input_config()
        .map_err(|e| classify_audio_err(e.to_string(), "default_input_config"))?;

    let sample_format = supported.sample_format();
    let config: StreamConfig = supported.config();
    let input_sr = config.sample_rate.0;
    let channels = config.channels as usize;

    log::info!(
        "[recorder] inputDevice={} inputFormat sampleRate={} channels={} fmt={:?}",
        device.name().unwrap_or_else(|_| "<unknown>".into()),
        input_sr,
        channels,
        sample_format
    );

    let state = Arc::new(StreamState::new());
    let stream = build_stream_for_format(
        &device,
        &config,
        sample_format,
        consumer,
        level_handler,
        archiver,
        Arc::clone(&state),
        input_sr,
        channels,
        runtime_error_tx,
    )?;
    Ok((stream, state))
}

fn select_input_device(
    host: &cpal::Host,
    microphone_device_name: Option<&str>,
) -> Result<cpal::Device, RecorderError> {
    let preferred = microphone_device_name
        .map(str::trim)
        .filter(|name| !name.is_empty());
    if let Some(preferred) = preferred {
        let devices = host
            .input_devices()
            .map_err(|e| RecorderError::EngineFailed(format!("input_devices: {e}")))?;
        for device in devices {
            if device.name().ok().as_deref() == Some(preferred) {
                return Ok(device);
            }
        }
        log::warn!(
            "[recorder] preferred input device not found; falling back to default: {preferred}"
        );
    }

    host.default_input_device()
        .ok_or_else(|| RecorderError::EngineFailed("no default input device".into()))
}

fn classify_audio_err(msg: String, context: &str) -> RecorderError {
    let lower = msg.to_lowercase();
    if lower.contains("permission") || lower.contains("denied") || lower.contains("authoriz") {
        RecorderError::PermissionDenied
    } else {
        RecorderError::EngineFailed(format!("{context}: {msg}"))
    }
}

#[allow(clippy::too_many_arguments)]
fn build_stream_for_format(
    device: &cpal::Device,
    config: &StreamConfig,
    sample_format: SampleFormat,
    consumer: Arc<dyn AudioConsumer>,
    level_handler: Arc<dyn Fn(f32) + Send + Sync>,
    archiver: Option<Arc<Mutex<WavArchiver>>>,
    state: Arc<StreamState>,
    input_sr: u32,
    channels: usize,
    runtime_error_tx: Sender<RecorderError>,
) -> Result<cpal::Stream, RecorderError> {
    macro_rules! make_stream {
        ($t:ty, $to_f32:expr) => {{
            let consumer = Arc::clone(&consumer);
            let level_handler = Arc::clone(&level_handler);
            let archiver = archiver.clone();
            let state = Arc::clone(&state);
            let runtime_error_tx = runtime_error_tx.clone();
            let err_cb = move |err| {
                log::error!("[recorder] stream error: {err}");
                let _ =
                    runtime_error_tx.send(RecorderError::EngineFailed(format!("stream: {err}")));
            };
            device
                .build_input_stream::<$t, _, _>(
                    config,
                    move |data: &[$t], _info| {
                        let mut floats = Vec::with_capacity(data.len());
                        for s in data {
                            floats.push($to_f32(*s));
                        }
                        process_callback(
                            &floats,
                            channels,
                            input_sr,
                            consumer.as_ref(),
                            level_handler.as_ref(),
                            archiver.as_deref(),
                            &state,
                        );
                    },
                    err_cb,
                    None,
                )
                .map_err(|e| classify_audio_err(e.to_string(), "build_input_stream"))
        }};
    }

    match sample_format {
        SampleFormat::F32 => make_stream!(f32, |s: f32| s),
        SampleFormat::I16 => make_stream!(i16, |s: i16| s as f32 / i16::MAX as f32),
        SampleFormat::U16 => {
            make_stream!(u16, |s: u16| (s as f32 - 32768.0) / 32768.0)
        }
        SampleFormat::I32 => {
            make_stream!(i32, |s: i32| s as f32 / i32::MAX as f32)
        }
        SampleFormat::I8 => make_stream!(i8, |s: i8| s as f32 / i8::MAX as f32),
        SampleFormat::U8 => {
            make_stream!(u8, |s: u8| (s as f32 - 128.0) / 128.0)
        }
        other => Err(RecorderError::EngineFailed(format!(
            "unsupported sample format: {other:?}"
        ))),
    }
}

struct StreamState {
    resample_phase: Mutex<f64>,
    last_sample: Mutex<f32>,
    callback_count: AtomicUsize,
    peak_input_rms_milli: AtomicUsize,
    peak_output_rms_milli: AtomicUsize,
    last_callback_time: Mutex<Option<std::time::Instant>>,
}

impl StreamState {
    fn new() -> Self {
        Self {
            resample_phase: Mutex::new(0.0),
            last_sample: Mutex::new(0.0),
            callback_count: AtomicUsize::new(0),
            peak_input_rms_milli: AtomicUsize::new(0),
            peak_output_rms_milli: AtomicUsize::new(0),
            last_callback_time: Mutex::new(None),
        }
    }
}

fn process_callback(
    interleaved: &[f32],
    channels: usize,
    input_sr: u32,
    consumer: &dyn AudioConsumer,
    level_handler: &(dyn Fn(f32) + Send + Sync),
    archiver: Option<&Mutex<WavArchiver>>,
    state: &StreamState,
) {
    if interleaved.is_empty() || channels == 0 {
        return;
    }

    let mono = downmix_to_mono(interleaved, channels);
    let input_rms = rms(&mono);

    let resampled = resample_to_target(&mono, input_sr, TARGET_SAMPLE_RATE, state);
    if resampled.is_empty() {
        return;
    }

    let (pcm_bytes, output_rms) = quantize_to_i16_le(&resampled);
    let level = (output_rms * LEVEL_RMS_GAIN).clamp(0.0, 1.0);

    consumer.consume_pcm_chunk(&pcm_bytes);
    if let Some(arch) = archiver {
        arch.lock().append(&pcm_bytes);
    }
    level_handler(level);

    *state.last_callback_time.lock() = Some(std::time::Instant::now());

    let count = state.callback_count.fetch_add(1, Ordering::Relaxed) + 1;
    update_peak(&state.peak_input_rms_milli, input_rms);
    update_peak(&state.peak_output_rms_milli, output_rms);
    if count == 1 || count.is_multiple_of(LOG_EVERY_N_CALLBACKS) {
        let pk_in = state.peak_input_rms_milli.load(Ordering::Relaxed) as f32 / 1000.0;
        let pk_out = state.peak_output_rms_milli.load(Ordering::Relaxed) as f32 / 1000.0;
        log::info!(
            "[recorder] cb#{count} inLen={} outLen={} inRMS={:.5} outRMS={:.5} peakIn={:.5} peakOut={:.5}",
            mono.len(),
            resampled.len(),
            input_rms,
            output_rms,
            pk_in,
            pk_out
        );
    }
}

fn downmix_to_mono(interleaved: &[f32], channels: usize) -> Vec<f32> {
    if channels == 1 {
        return interleaved.to_vec();
    }
    let frames = interleaved.len() / channels;
    let mut out = Vec::with_capacity(frames);
    for i in 0..frames {
        let base = i * channels;
        let mut sum = 0.0f32;
        for c in 0..channels {
            sum += interleaved[base + c];
        }
        out.push(sum / channels as f32);
    }
    out
}

fn resample_to_target(samples: &[f32], src_sr: u32, dst_sr: u32, state: &StreamState) -> Vec<f32> {
    if samples.is_empty() {
        return Vec::new();
    }
    if src_sr == dst_sr {
        if let Some(&last) = samples.last() {
            *state.last_sample.lock() = last;
        }
        return samples.to_vec();
    }

    let step = src_sr as f64 / dst_sr as f64;
    let mut phase = *state.resample_phase.lock();
    let prev = *state.last_sample.lock();

    let estimated = ((samples.len() as f64) / step).ceil() as usize + 1;
    let mut out = Vec::with_capacity(estimated);

    while phase < samples.len() as f64 {
        let idx_floor = phase.floor() as isize;
        let frac = (phase - phase.floor()) as f32;
        let a = if idx_floor < 0 {
            prev
        } else {
            samples[idx_floor as usize]
        };
        let b_index = (idx_floor + 1) as usize;
        if b_index >= samples.len() {
            out.push(a);
            phase += step;
            break;
        }
        let b = samples[b_index];
        out.push(a + (b - a) * frac);
        phase += step;
    }

    let new_phase = phase - samples.len() as f64;
    *state.resample_phase.lock() = new_phase.max(0.0);
    *state.last_sample.lock() = *samples.last().unwrap_or(&0.0);

    out
}

fn quantize_to_i16_le(samples: &[f32]) -> (Vec<u8>, f32) {
    let mut bytes = Vec::with_capacity(samples.len() * 2);
    let mut sum_sq = 0.0f64;
    for &s in samples {
        let clamped = s.clamp(-1.0, 1.0);
        let q = (clamped * 32767.0) as i16;
        bytes.extend_from_slice(&q.to_le_bytes());
        let n = clamped as f64;
        sum_sq += n * n;
    }
    let rms = if samples.is_empty() {
        0.0
    } else {
        (sum_sq / samples.len() as f64).sqrt() as f32
    };
    (bytes, rms)
}

fn rms(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    let mut sum_sq = 0.0f64;
    for &s in samples {
        let n = s as f64;
        sum_sq += n * n;
    }
    (sum_sq / samples.len() as f64).sqrt() as f32
}

fn update_peak(slot: &AtomicUsize, current: f32) {
    let scaled = (current * 1000.0).round().max(0.0) as usize;
    let mut prev = slot.load(Ordering::Relaxed);
    while scaled > prev {
        match slot.compare_exchange_weak(prev, scaled, Ordering::Relaxed, Ordering::Relaxed) {
            Ok(_) => break,
            Err(observed) => prev = observed,
        }
    }
}

struct WavArchiver {
    file: std::fs::File,
    bytes_written: u32,
}

impl WavArchiver {
    fn create(path: &Path) -> std::io::Result<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let mut file = std::fs::File::create(path)?;
        use std::io::Write;
        file.write_all(&crate::asr::wav::wav_header_16k_mono(0))?;
        Ok(Self {
            file,
            bytes_written: 0,
        })
    }

    fn append(&mut self, pcm_bytes: &[u8]) {
        use std::io::Write;
        if self.file.write_all(pcm_bytes).is_ok() {
            self.bytes_written = self
                .bytes_written
                .saturating_add(pcm_bytes.len().min(u32::MAX as usize) as u32);
        }
    }
}

impl Drop for WavArchiver {
    fn drop(&mut self) {
        use std::io::{Seek, SeekFrom, Write};
        let header = crate::asr::wav::wav_header_16k_mono(self.bytes_written);
        if self.file.seek(SeekFrom::Start(0)).is_ok() {
            let _ = self.file.write_all(&header);
            let _ = self.file.sync_all();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex as StdMutex};

    #[test]
    fn startup_failure_joins_audio_thread_before_returning_error() {
        for explicit_error in [true, false] {
            let (stop_tx, stop_rx) = channel();
            let (exit_tx, exit_rx) = channel();
            let recorder = Recorder::controlled_test_recorder(stop_tx, exit_rx);
            let (startup_tx, startup_rx) = channel();
            if explicit_error {
                startup_tx
                    .send(Err(RecorderError::EngineFailed("startup failed".into())))
                    .unwrap();
            }
            drop(startup_tx);
            let (finished_tx, finished_rx) = channel();
            let task = thread::spawn(move || {
                let error = match recorder.await_startup(startup_rx) {
                    Ok(recorder) => {
                        recorder.stop();
                        panic!("failed startup must not return a recorder");
                    }
                    Err(error) => error,
                };
                finished_tx.send(error.to_string()).unwrap();
            });
            stop_rx
                .recv_timeout(std::time::Duration::from_secs(2))
                .unwrap();
            assert!(finished_rx.try_recv().is_err());
            exit_tx.send(()).unwrap();
            let error = finished_rx
                .recv_timeout(std::time::Duration::from_secs(2))
                .unwrap();
            if explicit_error {
                assert!(error.contains("startup failed"));
            } else {
                assert!(error.contains("audio thread vanished"));
            }
            task.join().unwrap();
        }
    }

    #[derive(Default)]
    struct RecordingConsumer {
        chunks: StdMutex<Vec<Vec<u8>>>,
    }

    impl AudioConsumer for RecordingConsumer {
        fn consume_pcm_chunk(&self, pcm: &[u8]) {
            self.chunks.lock().unwrap().push(pcm.to_vec());
        }
    }

    fn decode_i16_le(bytes: &[u8]) -> Vec<i16> {
        bytes
            .chunks_exact(2)
            .map(|chunk| i16::from_le_bytes([chunk[0], chunk[1]]))
            .collect()
    }

    #[test]
    fn downmix_to_mono_averages_complete_interleaved_frames() {
        let mono = downmix_to_mono(&[1.0, -1.0, 0.5, 0.25, 0.0], 2);

        assert_eq!(mono, vec![0.0, 0.375]);
    }

    #[test]
    fn quantize_to_i16_le_clamps_and_reports_rms() {
        let (bytes, rms) = quantize_to_i16_le(&[-2.0, 0.0, 0.5, 2.0]);
        let samples = bytes
            .chunks_exact(2)
            .map(|chunk| i16::from_le_bytes([chunk[0], chunk[1]]))
            .collect::<Vec<_>>();

        assert_eq!(samples, vec![-32767, 0, 16383, 32767]);
        assert!((rms - 0.75).abs() < 0.0001);
    }

    #[test]
    fn resample_passthrough_updates_tail_sample_without_phase_drift() {
        let state = StreamState::new();
        *state.resample_phase.lock() = 0.5;

        let out = resample_to_target(
            &[0.1, -0.2, 0.3],
            TARGET_SAMPLE_RATE,
            TARGET_SAMPLE_RATE,
            &state,
        );

        assert_eq!(out, vec![0.1, -0.2, 0.3]);
        assert_eq!(*state.last_sample.lock(), 0.3);
        assert_eq!(*state.resample_phase.lock(), 0.5);
    }

    #[test]
    fn resample_upsamples_with_linear_interpolation_and_tail_state() {
        let state = StreamState::new();

        let out = resample_to_target(&[0.0, 1.0], 8_000, TARGET_SAMPLE_RATE, &state);

        assert_eq!(out, vec![0.0, 0.5, 1.0]);
        assert_eq!(*state.last_sample.lock(), 1.0);
        assert_eq!(*state.resample_phase.lock(), 0.0);
    }

    #[test]
    fn process_callback_resamples_non_target_input_before_emitting_pcm() {
        let consumer = RecordingConsumer::default();
        let levels = Arc::new(StdMutex::new(Vec::new()));
        let levels_for_handler = Arc::clone(&levels);
        let state = StreamState::new();

        process_callback(
            &[0.0, 1.0],
            1,
            8_000,
            &consumer,
            &move |level| levels_for_handler.lock().unwrap().push(level),
            None,
            &state,
        );

        let chunks = consumer.chunks.lock().unwrap();
        assert_eq!(chunks.len(), 1);
        assert_eq!(decode_i16_le(&chunks[0]), vec![0, 16383, 32767]);
        assert_eq!(*levels.lock().unwrap(), vec![1.0]);
        assert_eq!(state.callback_count.load(Ordering::Relaxed), 1);
    }

    #[test]
    fn process_callback_reports_scaled_rms_level_and_peaks() {
        let consumer = RecordingConsumer::default();
        let levels = Arc::new(StdMutex::new(Vec::new()));
        let levels_for_handler = Arc::clone(&levels);
        let state = StreamState::new();

        process_callback(
            &[0.125, -0.125],
            1,
            TARGET_SAMPLE_RATE,
            &consumer,
            &move |level| levels_for_handler.lock().unwrap().push(level),
            None,
            &state,
        );

        let levels = levels.lock().unwrap();
        assert_eq!(levels.len(), 1);
        assert!((levels[0] - 0.5).abs() < 0.0001);
        assert_eq!(state.peak_input_rms_milli.load(Ordering::Relaxed), 125);
        assert_eq!(state.peak_output_rms_milli.load(Ordering::Relaxed), 125);
    }

    #[test]
    fn process_callback_emits_pcm_level_and_liveness_marker() {
        let consumer = RecordingConsumer::default();
        let levels = Arc::new(StdMutex::new(Vec::new()));
        let levels_for_handler = Arc::clone(&levels);
        let state = StreamState::new();

        process_callback(
            &[0.25, -0.25],
            1,
            TARGET_SAMPLE_RATE,
            &consumer,
            &move |level| levels_for_handler.lock().unwrap().push(level),
            None,
            &state,
        );

        let chunks = consumer.chunks.lock().unwrap();
        assert_eq!(chunks.len(), 1);
        assert_eq!(chunks[0].len(), 4);
        assert_eq!(*levels.lock().unwrap(), vec![1.0]);
        assert!(state.last_callback_time.lock().is_some());
        assert_eq!(state.callback_count.load(Ordering::Relaxed), 1);
    }

    #[test]
    fn process_callback_ignores_empty_or_zero_channel_input_without_liveness_marker() {
        let consumer = RecordingConsumer::default();
        let levels = Arc::new(StdMutex::new(Vec::new()));
        let levels_for_handler = Arc::clone(&levels);
        let state = StreamState::new();

        process_callback(
            &[],
            1,
            TARGET_SAMPLE_RATE,
            &consumer,
            &move |level| levels_for_handler.lock().unwrap().push(level),
            None,
            &state,
        );
        process_callback(
            &[0.25, -0.25],
            0,
            TARGET_SAMPLE_RATE,
            &consumer,
            &move |level| levels.lock().unwrap().push(level),
            None,
            &state,
        );

        assert!(consumer.chunks.lock().unwrap().is_empty());
        assert!(state.last_callback_time.lock().is_none());
        assert_eq!(state.callback_count.load(Ordering::Relaxed), 0);
    }
}
