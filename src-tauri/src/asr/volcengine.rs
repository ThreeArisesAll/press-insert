//! Volcengine SAUC bigmodel streaming ASR client.
//!
//! Direct port of the Swift `VolcengineStreamingASR`. Battle-tested protocol
//! quirks are preserved verbatim — see comments tagged with `[asr]` for the
//! original learnings (especially the "definite=true is NOT stream end" bug).

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use futures_util::{SinkExt, StreamExt};
use parking_lot::Mutex as ParkingMutex;
use serde_json::{json, Value};
use tokio::net::TcpStream;
use tokio::runtime::Handle;
use tokio::sync::{mpsc, oneshot, Mutex as AsyncMutex, Notify};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::header::HeaderValue;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{connect_async_with_config, MaybeTlsStream, WebSocketStream};
use uuid::Uuid;

use super::frame::{self, Flags, MessageType, Serialization};
use super::{DictionaryHotword, RawTranscript};
use crate::recorder::AudioConsumer;

const ENDPOINT: &str = "wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async";
/// 200 ms of 16 kHz / 16-bit / mono PCM.
const TARGET_AUDIO_CHUNK_BYTES: usize = 6_400;
/// 16 kHz · 16-bit · mono = 32 000 bytes/sec → 32 bytes/ms.
const BYTES_PER_MS: f64 = 32.0;
const HOTWORD_CAP: usize = 80;
const FINAL_RESULT_TIMEOUT: Duration = Duration::from_secs(12);

#[derive(Clone, Debug)]
pub struct VolcengineCredentials {
    pub app_id: String,
    pub access_token: String,
    pub resource_id: String,
}

#[derive(Debug, thiserror::Error)]
pub enum VolcengineASRError {
    #[error("credentials missing")]
    CredentialsMissing,
    #[error("connection failed: {0}")]
    ConnectionFailed(String),
    /// WebSocket handshake stage: server returned 401 / 403 — credentials rejected.
    /// Distinguished from `ConnectionFailed` (DNS/TLS/network-layer failure) — the former
    /// usually means App ID / Access Token / Resource ID is wrong, or account hasn't
    /// enabled bigmodel; the latter is network disconnect / firewall / DNS.
    /// Copy is brief, full reason is in docs; capsule avoids long guidance.
    #[error("Credentials rejected ({0})")]
    AuthRejected(u16),
    #[error("no final result")]
    NoFinalResult,
    #[error("final result timed out")]
    FinalResultTimeout,
    #[error("decode failed: {0}")]
    DecodeFailed(String),
}

type WsStream = WebSocketStream<MaybeTlsStream<TcpStream>>;
type WsSink = futures_util::stream::SplitSink<WsStream, Message>;
type SharedWriter = Arc<AsyncMutex<Option<WsSink>>>;

/// Sync state shared across the receive loop, the public API, and the
/// audio-consumer fast path.
#[derive(Default)]
struct SyncState {
    pending_audio: Vec<u8>,
    next_sequence: i32,
    bytes_sent: usize,
    frames_sent: usize,
    is_connected: bool,
    final_tx: Option<oneshot::Sender<Result<RawTranscript, VolcengineASRError>>>,
    runtime: Option<Handle>,
    start: Option<Instant>,
    /// The most recent accumulated transcript from a non-final (partial) response.
    /// Used as fallback when server closes the connection or network is interrupted
    /// before the final frame arrives, so we don't lose text that was already recognized.
    last_partial_text: String,
}

pub struct VolcengineStreamingASR {
    credentials: VolcengineCredentials,
    hotwords: Vec<DictionaryHotword>,
    state: ParkingMutex<SyncState>,
    /// Guards the WebSocket write half so concurrent `send` calls serialize.
    /// Stored as Arc so spawned send tasks can hold their own clone — independent
    /// of the lifetime of any particular `&self` borrow.
    writer: SharedWriter,
    final_rx: ParkingMutex<Option<oneshot::Receiver<Result<RawTranscript, VolcengineASRError>>>>,
    /// Single worker mode: consume_pcm_chunk enqueues (seq, chunk) to this channel,
    /// the unique worker spawned in open_session serializes recv + send_binary,
    /// ensuring seq order strictly equals actual send order. When session ends, take() this sender,
    /// and worker's recv() returns None to exit automatically.
    #[allow(clippy::type_complexity)]
    audio_tx: ParkingMutex<Option<mpsc::UnboundedSender<(i32, Vec<u8>)>>>,
    /// Total count of audio frames in queue + in-flight (worker sending).
    /// consume adds +N, worker decrements -1 after sending each frame.
    /// send_last_frame must wait for this to drop to 0 before sending the final frame,
    /// otherwise the final frame may be received by the server first and subsequent
    /// chunks are treated as "after stream ended" and discarded → trailing sentence lost.
    pending_sends: Arc<AtomicUsize>,
    send_done: Arc<Notify>,
}

impl VolcengineStreamingASR {
    pub fn new(credentials: VolcengineCredentials, hotwords: Vec<DictionaryHotword>) -> Self {
        Self {
            credentials,
            hotwords,
            state: ParkingMutex::new(SyncState::default()),
            writer: Arc::new(AsyncMutex::new(None)),
            final_rx: ParkingMutex::new(None),
            audio_tx: ParkingMutex::new(None),
            pending_sends: Arc::new(AtomicUsize::new(0)),
            send_done: Arc::new(Notify::new()),
        }
    }

    pub async fn open_session(self: &Arc<Self>) -> Result<(), VolcengineASRError> {
        self.open_session_at(ENDPOINT).await
    }

    async fn open_session_at(self: &Arc<Self>, endpoint: &str) -> Result<(), VolcengineASRError> {
        if self.credentials.app_id.is_empty()
            || self.credentials.access_token.is_empty()
            || self.credentials.resource_id.is_empty()
        {
            return Err(VolcengineASRError::CredentialsMissing);
        }

        let connect_id = Uuid::new_v4().to_string();
        let mut request = endpoint
            .into_client_request()
            .map_err(|_| VolcengineASRError::ConnectionFailed("providerNetworkError".into()))?;
        let headers = request.headers_mut();
        headers.insert(
            "X-Api-App-Key",
            HeaderValue::from_str(&self.credentials.app_id)
                .map_err(|_| VolcengineASRError::ConnectionFailed("providerNetworkError".into()))?,
        );
        headers.insert(
            "X-Api-Access-Key",
            HeaderValue::from_str(&self.credentials.access_token)
                .map_err(|_| VolcengineASRError::ConnectionFailed("providerNetworkError".into()))?,
        );
        headers.insert(
            "X-Api-Resource-Id",
            HeaderValue::from_str(&self.credentials.resource_id)
                .map_err(|_| VolcengineASRError::ConnectionFailed("providerNetworkError".into()))?,
        );
        headers.insert(
            "X-Api-Connect-Id",
            HeaderValue::from_str(&connect_id)
                .map_err(|_| VolcengineASRError::ConnectionFailed("providerNetworkError".into()))?,
        );

        let (ws, _resp) =
            connect_async_with_config(request, Some(super::response::websocket_config()), false)
                .await
                .map_err(classify_connect_error)?;
        let (write, read) = ws.split();

        let (tx, rx) = oneshot::channel();

        // Reset sync state for the new session.
        {
            let mut st = self.state.lock();
            st.pending_audio.clear();
            st.next_sequence = 1;
            st.bytes_sent = 0;
            st.frames_sent = 0;
            st.is_connected = true;
            st.final_tx = Some(tx);
            st.runtime = Some(Handle::current());
            st.start = Some(Instant::now());
            st.last_partial_text.clear();
        }
        self.pending_sends.store(0, Ordering::SeqCst);
        *self.final_rx.lock() = Some(rx);
        *self.writer.lock().await = Some(write);

        // Spawn a unique audio worker: consume_pcm_chunk pushes (seq, chunk) to audio_tx,
        // worker does FIFO recv then serializes send_binary. When session ends, caller
        // (cancel / handle_frame error / fallback_to_partial_or_error) will take
        // self.audio_tx, channel closes, worker exits naturally.
        let (audio_tx, mut audio_rx) = mpsc::unbounded_channel::<(i32, Vec<u8>)>();
        *self.audio_tx.lock() = Some(audio_tx);
        let writer_for_worker = Arc::clone(&self.writer);
        let pending_for_worker = Arc::clone(&self.pending_sends);
        let notify_for_worker = Arc::clone(&self.send_done);
        tokio::spawn(async move {
            while let Some((seq, chunk)) = audio_rx.recv().await {
                let frame = frame::build(
                    MessageType::AudioOnlyRequest,
                    Flags::PositiveSequence,
                    Serialization::None,
                    &chunk,
                    Some(seq),
                );
                if let Err(e) = send_binary(&writer_for_worker, frame).await {
                    log::error!("[asr] audio frame seq={} send failed: {}", seq, e);
                }
                if pending_for_worker.fetch_sub(1, Ordering::SeqCst) == 1 {
                    notify_for_worker.notify_waiters();
                }
            }
        });

        // Send the first frame: full client request with seq=1.
        let payload_json = self.build_first_frame_payload(&connect_id);
        let payload_bytes = serde_json::to_vec(&payload_json)
            .map_err(|e| VolcengineASRError::DecodeFailed(e.to_string()))?;
        let first_seq = self.allocate_positive_seq();
        let frame = frame::build(
            MessageType::FullClientRequest,
            Flags::PositiveSequence,
            Serialization::Json,
            &payload_bytes,
            Some(first_seq),
        );
        send_binary(&self.writer, frame).await?;

        // Spawn the receive loop. Holds a Weak<Self> so it doesn't keep
        // the struct alive forever if callers drop their Arcs.
        let weak_self = Arc::downgrade(self);
        tokio::spawn(async move {
            let mut read = read;
            while let Some(msg) = read.next().await {
                let Some(this) = weak_self.upgrade() else {
                    break;
                };
                match msg {
                    Ok(Message::Binary(data)) => {
                        if !this.handle_frame(&data) {
                            break;
                        }
                    }
                    Ok(Message::Close(_)) => {
                        // Server closed connection without sending final → use latest partial as fallback, don't lose recognized text.
                        this.fallback_to_partial_or_error(VolcengineASRError::NoFinalResult);
                        break;
                    }
                    Ok(_) => { /* ignore text/ping/pong */ }
                    Err(_) => {
                        log::error!("[asr] receive loop error");
                        // Network interruption also falls back to partial, so user at least gets what was already recognized.
                        this.fallback_to_partial_or_error(VolcengineASRError::ConnectionFailed(
                            "providerNetworkError".into(),
                        ));
                        break;
                    }
                }
                if !this.state.lock().is_connected {
                    break;
                }
            }
        });

        Ok(())
    }

    pub async fn send_last_frame(&self) -> Result<(), VolcengineASRError> {
        // Wait for all fire-and-forget sends to complete. Otherwise the final frame
        // (NegativeSequence) may arrive at the server before trailing chunks,
        // which treats them as "stream ended" and discards all subsequent chunks → trailing sentence lost.
        // Allow 800ms max to avoid waiting forever on extreme network conditions.
        let drain_deadline = Instant::now() + std::time::Duration::from_millis(800);
        while self.pending_sends.load(Ordering::SeqCst) > 0 {
            let remaining = drain_deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                log::warn!(
                    "[asr] send_last_frame: {} pending frames not sent, timeout forced continue",
                    self.pending_sends.load(Ordering::SeqCst)
                );
                break;
            }
            // notified() returns a future, wrapped by timeout → wait for send completion or timeout
            let _ = tokio::time::timeout(remaining, self.send_done.notified()).await;
        }

        // Drain leftover audio (if any) into one final positive-sequence frame.
        let leftover = {
            let mut st = self.state.lock();
            if st.pending_audio.is_empty() {
                None
            } else {
                Some(std::mem::take(&mut st.pending_audio))
            }
        };

        if let Some(buf) = leftover {
            let seq = self.allocate_positive_seq();
            let len = buf.len();
            let frame = frame::build(
                MessageType::AudioOnlyRequest,
                Flags::PositiveSequence,
                Serialization::None,
                &buf,
                Some(seq),
            );
            {
                let mut st = self.state.lock();
                st.bytes_sent += len;
                st.frames_sent += 1;
            }
            send_binary(&self.writer, frame).await?;
        }

        // Final frame: negativeSequence + negative seq number signals stream end.
        // Final frame uses negativeSequence + negative seq number to signal stream end to server.
        let final_seq = {
            let mut st = self.state.lock();
            let s = -st.next_sequence;
            st.next_sequence += 1;
            s
        };
        let frame = frame::build(
            MessageType::AudioOnlyRequest,
            Flags::NegativeSequence,
            Serialization::None,
            &[],
            Some(final_seq),
        );
        send_binary(&self.writer, frame).await?;

        let (total_bytes, total_frames) = {
            let st = self.state.lock();
            (st.bytes_sent, st.frames_sent)
        };
        let duration_ms = (total_bytes as f64 / BYTES_PER_MS) as u64;
        log::info!(
            "[asr] send summary: {} audio frames, {} bytes (~{} ms)",
            total_frames,
            total_bytes,
            duration_ms
        );
        Ok(())
    }

    pub async fn await_final_result(&self) -> Result<RawTranscript, VolcengineASRError> {
        self.await_final_result_with_timeout(FINAL_RESULT_TIMEOUT)
            .await
    }

    pub async fn await_final_result_with_timeout(
        &self,
        timeout: Duration,
    ) -> Result<RawTranscript, VolcengineASRError> {
        let rx = self.final_rx.lock().take();
        let Some(rx) = rx else {
            return Err(VolcengineASRError::NoFinalResult);
        };
        match tokio::time::timeout(timeout, rx).await {
            Ok(Ok(result)) => result,
            Ok(Err(_)) => Err(VolcengineASRError::NoFinalResult),
            Err(_) => {
                log::error!(
                    "[asr] final result timed out after {} ms",
                    timeout.as_millis()
                );
                self.cancel();
                Err(VolcengineASRError::FinalResultTimeout)
            }
        }
    }

    pub fn cancel(&self) {
        let runtime = {
            let mut st = self.state.lock();
            st.is_connected = false;
            st.pending_audio.clear();
            st.runtime.clone()
        };
        // Drop audio sender → worker.recv() returns None → worker exits, no longer holding writer.
        *self.audio_tx.lock() = None;
        if let Some(runtime) = runtime {
            // Close the writer asynchronously so the receive loop sees EOF.
            let writer = Arc::clone(&self.writer);
            runtime.spawn(async move {
                if let Some(mut w) = writer.lock().await.take() {
                    let _ = w.close().await;
                }
            });
        }
        self.signal_error(VolcengineASRError::NoFinalResult);
    }

    // ---- internals ----

    fn build_first_frame_payload(&self, connect_id: &str) -> Value {
        let mut request = json!({
            "model_name": "bigmodel",
            "enable_itn": true,
            "enable_punc": true,
            "show_utterances": true,
        });
        if let Some(context) = hotword_context(&self.hotwords) {
            request["context"] = Value::String(context);
            let enabled_count = self.hotwords.iter().filter(|h| h.enabled).count();
            log::info!("[asr] hotwords injected: {}", enabled_count);
        }
        json!({
            "user": { "uid": connect_id },
            "audio": {
                "format": "pcm",
                "rate": 16000,
                "bits": 16,
                "channel": 1,
                "codec": "raw",
            },
            "request": request,
        })
    }

    fn allocate_positive_seq(&self) -> i32 {
        let mut st = self.state.lock();
        let s = st.next_sequence;
        st.next_sequence += 1;
        s
    }

    /// Returns `false` once the session has terminated (caller should stop reading).
    fn handle_frame(&self, data: &[u8]) -> bool {
        let Some(parsed) = frame::parse(data) else {
            log::error!("[asr] frame parse failed");
            return true;
        };

        if parsed.message_type == Some(MessageType::ErrorMessage) {
            let code = parsed.error_code.unwrap_or(0);
            log::error!("[asr] provider error code={code}");
            self.signal_error(VolcengineASRError::ConnectionFailed(format!(
                "providerAsrCode:{code}"
            )));
            self.state.lock().is_connected = false;
            *self.audio_tx.lock() = None;
            return false;
        }

        if parsed.message_type != Some(MessageType::FullServerResponse) {
            return true;
        }

        let json: Value = match serde_json::from_slice(&parsed.payload) {
            Ok(v) => v,
            Err(_) => return true,
        };
        let Some(result) = normalized_result(&json) else {
            return true;
        };

        // Stream end signal trust frame header flags only (lastPacket / negativeSequence).
        // Previously mistakenly treated utterance.definite=true as stream end — but it only means
        // "this segment is solidified", user may still be speaking. Result: closing receiver
        // immediately after first definite=true caused all subsequent user speech to be lost
        // (measured 9 seconds lost in testing).
        let has_final = parsed.is_final();
        let mut full_text = result
            .get("text")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();

        if let Some(utterances) = result.get("utterances").and_then(|v| v.as_array()) {
            // Prefer text assembled from utterances (contains all segments regardless of definite flag)
            let pieces: Vec<&str> = utterances
                .iter()
                .filter_map(|u| u.get("text").and_then(|t| t.as_str()))
                .collect();
            if !pieces.is_empty() {
                full_text = pieces.join("");
            }
        }

        // Cache latest partial transcript: used as fallback when server disconnects before final frame.
        // Only update when non-empty and not final (final takes another path).
        if !has_final && !full_text.is_empty() {
            self.state.lock().last_partial_text = full_text.clone();
        }

        if has_final {
            let duration_ms = self
                .state
                .lock()
                .start
                .map(|s| s.elapsed().as_millis() as u64)
                .unwrap_or(0);
            let transcript = RawTranscript {
                text: full_text,
                duration_ms,
            };
            self.signal_success(transcript);
            self.state.lock().is_connected = false;
            *self.audio_tx.lock() = None;
            return false;
        }
        true
    }

    fn signal_success(&self, transcript: RawTranscript) {
        let tx = self.state.lock().final_tx.take();
        if let Some(tx) = tx {
            let _ = tx.send(Ok(transcript));
        }
    }

    fn signal_error(&self, err: VolcengineASRError) {
        let tx = self.state.lock().final_tx.take();
        if let Some(tx) = tx {
            let _ = tx.send(Err(err));
        }
    }

    /// Called on server close / network interruption: if there's a cached partial text,
    /// return it as transcript fallback; otherwise report error.
    /// Works with `last_partial_text` to implement "at minimum don't lose user's recognized speech".
    fn fallback_to_partial_or_error(&self, err: VolcengineASRError) {
        let (partial, duration_ms) = {
            let st = self.state.lock();
            (
                st.last_partial_text.clone(),
                st.start
                    .map(|s| s.elapsed().as_millis() as u64)
                    .unwrap_or(0),
            )
        };
        if !partial.is_empty() {
            log::warn!(
                "[asr] {}; using partial fallback ({} chars)",
                err,
                partial.chars().count()
            );
            self.signal_success(RawTranscript {
                text: partial,
                duration_ms,
            });
        } else {
            self.signal_error(err);
        }
        self.state.lock().is_connected = false;
        *self.audio_tx.lock() = None;
    }
}

impl AudioConsumer for VolcengineStreamingASR {
    fn consume_pcm_chunk(&self, pcm: &[u8]) {
        // Single-worker serial send mode: drain and allocate seq inside state lock (seq is monotonic),
        // then push (seq, chunk) into mpsc. Worker sends in queue order,
        // no writer lock contention across multiple consume calls or spawned tasks.
        let chunks: Vec<(i32, Vec<u8>)> = {
            let mut st = self.state.lock();
            if !st.is_connected {
                return;
            }
            st.pending_audio.extend_from_slice(pcm);

            let mut out: Vec<(i32, Vec<u8>)> = Vec::new();
            while st.pending_audio.len() >= TARGET_AUDIO_CHUNK_BYTES {
                let chunk: Vec<u8> = st.pending_audio.drain(..TARGET_AUDIO_CHUNK_BYTES).collect();
                let seq = st.next_sequence;
                st.next_sequence += 1;
                st.bytes_sent += chunk.len();
                st.frames_sent += 1;
                out.push((seq, chunk));
            }
            out
        };

        if chunks.is_empty() {
            return;
        }
        let Some(tx) = self.audio_tx.lock().as_ref().cloned() else {
            return;
        };

        for entry in chunks {
            // pending_sends must be +1 before tx.send: otherwise worker might recv + send + decrement first,
            // causing usize counter underflow.
            self.pending_sends.fetch_add(1, Ordering::SeqCst);
            if tx.send(entry).is_err() {
                // worker has already exited (audio_tx was taken in cancel / error path).
                // Undo the +1 to avoid send_last_frame's wait waiting forever for 0.
                if self.pending_sends.fetch_sub(1, Ordering::SeqCst) == 1 {
                    self.send_done.notify_waiters();
                }
                log::warn!("[asr] audio queue closed; dropping subsequent frames");
                return;
            }
        }
    }
}

async fn send_binary(writer: &SharedWriter, data: Vec<u8>) -> Result<(), VolcengineASRError> {
    let mut guard = writer.lock().await;
    let Some(sink) = guard.as_mut() else {
        return Err(VolcengineASRError::ConnectionFailed(
            "websocket not open".into(),
        ));
    };
    sink.send(Message::Binary(data))
        .await
        .map_err(|_| VolcengineASRError::ConnectionFailed("providerNetworkError".into()))
}

fn normalized_result(json: &Value) -> Option<&Value> {
    if let Some(obj) = json.get("result") {
        if obj.is_object() {
            return Some(obj);
        }
        if let Some(arr) = obj.as_array() {
            if let Some(first) = arr.first() {
                return Some(first);
            }
        }
    }
    if json.get("text").and_then(|v| v.as_str()).is_some() {
        return Some(json);
    }
    None
}

/// Classifies tokio-tungstenite connect errors: handshake HTTP 401 / 403 → `AuthRejected`
/// (credentials rejected, user should check App ID / Access Token / account resource enablement);
/// others → generic `ConnectionFailed` (DNS / TLS / network layer).
/// Allows capsule copy to distinguish from generic HTTP errors.
fn classify_connect_error(err: tokio_tungstenite::tungstenite::Error) -> VolcengineASRError {
    use tokio_tungstenite::tungstenite::Error as WsError;
    if let WsError::Http(resp) = &err {
        let status = resp.status().as_u16();
        if status == 401 || status == 403 {
            return VolcengineASRError::AuthRejected(status);
        }
    }
    VolcengineASRError::ConnectionFailed("providerNetworkError".into())
}

fn hotword_context(entries: &[DictionaryHotword]) -> Option<String> {
    let mut seen: Vec<String> = Vec::new();
    for entry in entries {
        if !entry.enabled {
            continue;
        }
        let trimmed = entry.phrase.trim();
        if trimmed.is_empty() {
            continue;
        }
        if seen.iter().any(|w| w.eq_ignore_ascii_case(trimmed)) {
            continue;
        }
        seen.push(trimmed.to_string());
        if seen.len() >= HOTWORD_CAP {
            break;
        }
    }
    if seen.is_empty() {
        return None;
    }
    let words: Vec<Value> = seen.into_iter().map(|w| json!({ "word": w })).collect();
    let payload = json!({ "hotwords": words });
    serde_json::to_string(&payload).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;
    use tokio_tungstenite::tungstenite::handshake::server::{Request, Response};
    use tokio_tungstenite::{accept_async, accept_hdr_async, tungstenite::Message};

    #[test]
    fn hotword_context_dedupes_case_insensitively_and_caps() {
        let mut entries = vec![
            DictionaryHotword {
                phrase: "Foo".into(),
                enabled: true,
            },
            DictionaryHotword {
                phrase: "foo".into(),
                enabled: true,
            },
            DictionaryHotword {
                phrase: "  ".into(),
                enabled: true,
            },
            DictionaryHotword {
                phrase: "Bar".into(),
                enabled: false,
            },
            DictionaryHotword {
                phrase: "Baz".into(),
                enabled: true,
            },
        ];
        for i in 0..200 {
            entries.push(DictionaryHotword {
                phrase: format!("w{}", i),
                enabled: true,
            });
        }
        let ctx = hotword_context(&entries).expect("should produce JSON");
        assert!(ctx.contains("\"hotwords\""));
        assert!(ctx.contains("Foo"));
        assert!(ctx.contains("Baz"));
        assert!(!ctx.contains("Bar"));
        let count = ctx.matches("\"word\"").count();
        assert!(count <= HOTWORD_CAP);
    }

    #[test]
    fn hotword_context_returns_none_when_all_disabled() {
        let entries = vec![DictionaryHotword {
            phrase: "Foo".into(),
            enabled: false,
        }];
        assert!(hotword_context(&entries).is_none());
    }

    #[test]
    fn default_resource_id_is_sauc_duration() {
        assert_eq!(
            crate::provider_presets::volcengine_default_resource_id(),
            "volc.bigasr.sauc.duration"
        );
    }

    #[tokio::test]
    async fn await_final_result_returns_error_when_final_frame_never_arrives() {
        let asr = VolcengineStreamingASR::new(
            VolcengineCredentials {
                app_id: "app".into(),
                access_token: "token".into(),
                resource_id: crate::provider_presets::volcengine_default_resource_id().into(),
            },
            Vec::new(),
        );
        let (tx, rx) = oneshot::channel();
        asr.state.lock().final_tx = Some(tx);
        *asr.final_rx.lock() = Some(rx);

        let result = asr
            .await_final_result_with_timeout(std::time::Duration::from_millis(10))
            .await;

        assert!(matches!(
            result,
            Err(VolcengineASRError::FinalResultTimeout)
        ));
    }

    #[tokio::test]
    #[allow(clippy::result_large_err)]
    async fn websocket_contract_sends_headers_and_ordered_frames_then_reads_final_result() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("ws://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            let mut websocket =
                accept_hdr_async(stream, |request: &Request, response: Response| {
                    assert_eq!(request.headers()["x-api-app-key"], "contract-app");
                    assert_eq!(request.headers()["x-api-access-key"], "contract-token");
                    assert_eq!(request.headers()["x-api-resource-id"], "contract-resource");
                    let connect_id = request.headers()["x-api-connect-id"].to_str().unwrap();
                    assert!(Uuid::parse_str(connect_id).is_ok());
                    Ok(response)
                })
                .await
                .unwrap();

            let first = websocket.next().await.unwrap().unwrap().into_data();
            let first = frame::parse(&first).expect("first request frame");
            assert_eq!(first.message_type, Some(MessageType::FullClientRequest));
            assert_eq!(first.flags, Flags::PositiveSequence as u8);
            assert_eq!(first.sequence, Some(1));
            let request: Value = serde_json::from_slice(&first.payload).unwrap();
            assert_eq!(request["audio"]["format"], "pcm");
            assert_eq!(request["audio"]["rate"], 16_000);
            assert_eq!(request["request"]["model_name"], "bigmodel");

            let audio = websocket.next().await.unwrap().unwrap().into_data();
            let audio = frame::parse(&audio).expect("audio frame");
            assert_eq!(audio.message_type, Some(MessageType::AudioOnlyRequest));
            assert_eq!(audio.flags, Flags::PositiveSequence as u8);
            assert_eq!(audio.sequence, Some(2));
            assert_eq!(audio.payload, vec![7; TARGET_AUDIO_CHUNK_BYTES]);

            let final_frame = websocket.next().await.unwrap().unwrap().into_data();
            let final_frame = frame::parse(&final_frame).expect("final audio frame");
            assert_eq!(
                final_frame.message_type,
                Some(MessageType::AudioOnlyRequest)
            );
            assert_eq!(final_frame.flags, Flags::NegativeSequence as u8);
            assert_eq!(final_frame.sequence, Some(-3));
            assert!(final_frame.payload.is_empty());

            let payload = serde_json::to_vec(&json!({
                "result": {
                    "text": "contract transcript"
                }
            }))
            .unwrap();
            let response = frame::build(
                MessageType::FullServerResponse,
                Flags::NegativeSequence,
                Serialization::Json,
                &payload,
                Some(-1),
            );
            websocket.send(Message::Binary(response)).await.unwrap();
        });

        let asr = Arc::new(VolcengineStreamingASR::new(
            VolcengineCredentials {
                app_id: "contract-app".into(),
                access_token: "contract-token".into(),
                resource_id: "contract-resource".into(),
            },
            Vec::new(),
        ));
        asr.open_session_at(&endpoint).await.unwrap();
        asr.consume_pcm_chunk(&vec![7; TARGET_AUDIO_CHUNK_BYTES]);
        asr.send_last_frame().await.unwrap();
        let transcript = asr.await_final_result().await.unwrap();

        assert_eq!(transcript.text, "contract transcript");
        server.await.unwrap();
    }

    #[tokio::test]
    async fn websocket_contract_classifies_forbidden_handshake_as_rejected_credentials() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("ws://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut request = [0u8; 2048];
            let bytes_read = stream.read(&mut request).await.unwrap();
            assert!(String::from_utf8_lossy(&request[..bytes_read]).contains("x-api-app-key"));
            stream
                .write_all(
                    b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                )
                .await
                .unwrap();
        });

        let asr = Arc::new(VolcengineStreamingASR::new(
            VolcengineCredentials {
                app_id: "contract-app".into(),
                access_token: "bad-token".into(),
                resource_id: "contract-resource".into(),
            },
            Vec::new(),
        ));
        let result = asr.open_session_at(&endpoint).await;

        assert!(matches!(result, Err(VolcengineASRError::AuthRejected(403))));
        server.await.unwrap();
    }

    #[tokio::test]
    async fn websocket_contract_returns_partial_text_when_server_closes_early() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("ws://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            let mut websocket = accept_async(stream).await.unwrap();
            let _first_request = websocket.next().await.unwrap().unwrap();

            let payload = serde_json::to_vec(&json!({
                "result": {
                    "text": "preserved partial"
                }
            }))
            .unwrap();
            let response = frame::build(
                MessageType::FullServerResponse,
                Flags::PositiveSequence,
                Serialization::Json,
                &payload,
                Some(1),
            );
            websocket.send(Message::Binary(response)).await.unwrap();
            websocket.close(None).await.unwrap();
        });

        let asr = Arc::new(VolcengineStreamingASR::new(
            VolcengineCredentials {
                app_id: "contract-app".into(),
                access_token: "contract-token".into(),
                resource_id: "contract-resource".into(),
            },
            Vec::new(),
        ));
        asr.open_session_at(&endpoint).await.unwrap();
        let transcript = asr.await_final_result().await.unwrap();

        assert_eq!(transcript.text, "preserved partial");
        server.await.unwrap();
    }
    #[test]
    fn websocket_json_payload_values_are_not_logged() {
        super::super::response::log_capture::begin();
        let asr = VolcengineStreamingASR::new(
            VolcengineCredentials {
                app_id: "test-app".into(),
                access_token: "test-token".into(),
                resource_id: "test-resource".into(),
            },
            vec![],
        );
        let marker = "volcengine-sensitive-test-marker";
        let payload = serde_json::to_vec(&json!({"result": {"text": marker}})).unwrap();
        let frame = frame::build(
            MessageType::FullServerResponse,
            Flags::PositiveSequence,
            Serialization::Json,
            &payload,
            Some(1),
        );
        assert!(asr.handle_frame(&frame));
        let logs = super::super::response::log_capture::finish();
        assert!(logs.iter().all(|message| !message.contains(marker)));
    }
}
