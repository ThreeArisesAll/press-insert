use std::{sync::Arc, time::Duration};

use crate::asr::RawTranscript;
use crate::coordinator_state::{SessionId, SessionPhase};
use crate::recorder::Recorder;
use crate::types::CapsuleState;
use tauri::{Emitter, Manager, Runtime};

use super::{emit_capsule, ActiveAsr, Inner, COORDINATOR_GLOBAL_TIMEOUT_SECS};

const RECORDING_START_CUE_DELAY_MS: u64 = 300;

pub(crate) struct SessionResource<T> {
    pub(super) session_id: SessionId,
    resource: T,
}

impl<T> SessionResource<T> {
    pub(super) fn new(session_id: SessionId, resource: T) -> Self {
        Self {
            session_id,
            resource,
        }
    }

    fn into_inner(self) -> T {
        self.resource
    }
}

pub(crate) struct SharedRecordingMuteState {
    guard: Option<crate::audio_mute::AudioMuteGuard>,
    holders: u32,
}

impl SharedRecordingMuteState {
    pub(super) fn new() -> Self {
        Self {
            guard: None,
            holders: 0,
        }
    }
}

pub(super) fn take_session_resource<T>(
    slot: &mut Option<SessionResource<T>>,
    session_id: SessionId,
) -> Option<T> {
    if slot.as_ref().is_some_and(|r| r.session_id == session_id) {
        slot.take().map(SessionResource::into_inner)
    } else {
        None
    }
}

pub(super) fn store_session_resource<T>(
    active_session_id: SessionId,
    accepts_resources: bool,
    slot: &mut Option<SessionResource<T>>,
    session_id: SessionId,
    resource: T,
) -> Result<(), T> {
    if active_session_id != session_id || !accepts_resources || slot.is_some() {
        return Err(resource);
    }
    *slot = Some(SessionResource::new(session_id, resource));
    Ok(())
}

pub(super) fn store_asr_for_session(
    inner: &Arc<Inner>,
    session_id: SessionId,
    asr: ActiveAsr,
) -> bool {
    let result = {
        let state = inner.session.state.lock();
        store_session_resource(
            state.session_id,
            !state.cancelled && state.phase == SessionPhase::Starting,
            &mut inner.session.asr.lock(),
            session_id,
            asr,
        )
    };
    if let Err(asr) = result {
        cancel_active_asr(asr);
        return false;
    }
    true
}

pub(super) fn take_asr_for_session(inner: &Arc<Inner>, session_id: SessionId) -> Option<ActiveAsr> {
    let mut slot = inner.session.asr.lock();
    take_session_resource(&mut slot, session_id)
}

pub(super) fn cancel_active_asr(asr: ActiveAsr) {
    match asr {
        ActiveAsr::Volcengine(v) => v.cancel(),
        ActiveAsr::Whisper(w) => w.cancel(),
        ActiveAsr::Mimo(m) => m.cancel(),
        ActiveAsr::Bailian(b) => b.cancel(),
    }
}

pub(super) enum AsrFinalizeError {
    Failed(String),
    Timeout(&'static str),
}

/// Map a `timeout(future)` result to `Result<RawTranscript, AsrFinalizeError>`,
/// logging + calling `on_timeout` (e.g. `asr.cancel()`) on elapsed.
fn map_finalize_result<T, E: std::fmt::Display>(
    result: Result<Result<T, E>, tokio::time::error::Elapsed>,
    label: &str,
    on_timeout: impl FnOnce(),
) -> Result<T, AsrFinalizeError> {
    match result {
        Ok(Ok(r)) => Ok(r),
        Ok(Err(e)) => {
            log::error!("[coord] {label} failed: {e}");
            Err(AsrFinalizeError::Failed(e.to_string()))
        }
        Err(_) => {
            log::error!(
                "[coord] {label} global timeout {}s",
                COORDINATOR_GLOBAL_TIMEOUT_SECS
            );
            on_timeout();
            Err(AsrFinalizeError::Timeout("global timeout"))
        }
    }
}

/// Send last frame (streaming providers), then await final result / transcribe with global timeout.
/// Cancels the ASR on timeout for streaming providers (Volcengine, Bailian).
pub(super) async fn finalize_asr(asr: ActiveAsr) -> Result<RawTranscript, AsrFinalizeError> {
    let timeout = std::time::Duration::from_secs(COORDINATOR_GLOBAL_TIMEOUT_SECS);
    match asr {
        ActiveAsr::Volcengine(asr) => {
            if let Err(e) = asr.send_last_frame().await {
                log::error!("[coord] volcengine send last frame failed: {e}");
            }
            map_finalize_result(
                tokio::time::timeout(timeout, asr.await_final_result()).await,
                "volcengine await final",
                || asr.cancel(),
            )
        }
        ActiveAsr::Bailian(asr) => {
            if let Err(e) = asr.send_last_frame().await {
                log::error!("[coord] bailian send last frame failed: {e}");
            }
            map_finalize_result(
                tokio::time::timeout(timeout, asr.await_final_result()).await,
                "bailian await final",
                || asr.cancel(),
            )
        }
        ActiveAsr::Whisper(w) => map_finalize_result(
            tokio::time::timeout(timeout, w.transcribe()).await,
            "whisper transcribe",
            || {},
        ),
        ActiveAsr::Mimo(m) => map_finalize_result(
            tokio::time::timeout(timeout, m.transcribe()).await,
            "mimo asr transcribe",
            || {},
        ),
    }
}

pub(super) fn cancel_asr_for_session(inner: &Arc<Inner>, session_id: SessionId) {
    if let Some(asr) = take_asr_for_session(inner, session_id) {
        cancel_active_asr(asr);
    }
}

pub(super) fn store_recorder_for_session(
    inner: &Arc<Inner>,
    session_id: SessionId,
    recorder: Recorder,
    mute_acquired: bool,
    archive_active: bool,
) -> bool {
    let result = {
        let state = inner.session.state.lock();
        let result = store_session_resource(
            state.session_id,
            !state.cancelled && state.phase == SessionPhase::Starting,
            &mut inner.session.recorder.lock(),
            session_id,
            (recorder, mute_acquired),
        );
        if result.is_ok() {
            inner
                .session
                .audio_archive_active
                .store(archive_active, std::sync::atomic::Ordering::Relaxed);
        }
        result
    };
    if let Err((recorder, mute_acquired)) = result {
        recorder.stop();
        if mute_acquired {
            release_recording_mute(inner, "dictation");
        }
        return false;
    }
    true
}

pub(super) fn selected_microphone_device_name(inner: &Arc<Inner>) -> Option<String> {
    let name = inner
        .stores
        .prefs
        .get()
        .microphone_device_name
        .trim()
        .to_string();
    if name.is_empty() {
        None
    } else {
        Some(name)
    }
}

pub(super) fn stop_microphone_preview_monitor(inner: &Arc<Inner>, owner: &str) {
    let Some(app) = inner.app.lock().as_ref().cloned() else {
        return;
    };
    let state = app.state::<crate::commands::MicrophoneMonitorState>();
    let recorder = state.lock().take();
    if let Some(recorder) = recorder {
        log::info!("[recorder] stopping microphone preview monitor before {owner}");
        recorder.stop();
    }
}

/// Acquire system-output mute for the duration of a recording session.
///
/// `AudioMuteGuard::activate()` on macOS shells out to `osascript` (~100–300 ms).
/// When called from the async
/// `begin_session` path that blocks the tokio worker thread for the entire
/// duration, delaying the recorder start by exactly that much. Wrap the
/// activate + bookkeeping in `spawn_blocking` so the tokio worker is freed
/// while the shell-out runs. Parking-lot `Mutex` guards never cross an await
/// (they live entirely inside the blocking task). Audit 3.2.4.
pub(super) async fn acquire_recording_mute(inner: &Arc<Inner>, owner: &'static str) -> bool {
    if !inner.stores.prefs.get().mute_during_recording {
        return false;
    }
    let inner = Arc::clone(inner);
    let join_result = tokio::task::spawn_blocking(move || {
        let mut mute = inner.session.recording_mute.lock();
        if mute.holders == 0 {
            match crate::audio_mute::AudioMuteGuard::activate() {
                Ok(guard) => {
                    mute.guard = Some(guard);
                    log::info!("[audio-mute] system output muted for recording");
                }
                Err(err) => {
                    log::warn!("[audio-mute] failed to mute output for {owner}: {err}");
                    return false;
                }
            }
        }
        mute.holders = mute.holders.saturating_add(1);
        log::info!("[audio-mute] acquired by {owner}; holders={}", mute.holders);
        true
    })
    .await;
    match join_result {
        Ok(acquired) => acquired,
        Err(join_err) => {
            log::error!("[audio-mute] acquire task panicked for {owner}: {join_err}");
            false
        }
    }
}

fn emit_recording_start_cue<R: Runtime>(app: &tauri::AppHandle<R>) -> bool {
    app.emit_to("main", crate::events::RECORDING_AUDIO_CUE_REQUESTED, ())
        .is_ok()
}

/// Play the start cue before system output is muted and microphone capture
/// begins. The synthesized cue ends at 265 ms; the remaining margin allows the
/// WebView event loop to receive and schedule it.
pub(super) async fn play_recording_start_cue(inner: &Arc<Inner>) {
    if !inner.stores.prefs.get().audio_cue_on_record {
        return;
    }
    let emitted = inner
        .app
        .lock()
        .clone()
        .is_some_and(|app| emit_recording_start_cue(&app));
    if emitted {
        tokio::time::sleep(Duration::from_millis(RECORDING_START_CUE_DELAY_MS)).await;
    }
}

/// Release the recording-mute guard. The Drop impl on `AudioMuteGuard` shells
/// out to `osascript` / `wpctl` again, so when holders reaches 0 we hand the
/// drop off to a blocking task to keep the tokio worker free. Audit 3.2.4.
///
/// Fire-and-forget (no await): callers — `cancel_session`, `end_session`,
/// recorder error monitor — don't need the mute restoration to complete
/// before they continue. The user has already stopped recording; system audio
/// recovery happening 100 ms later is fine.
///
/// `release_recording_mute` is also called from non-tokio threads (the recorder
/// error monitor uses `std::thread::spawn`), so fall back to a synchronous
/// run when there's no current tokio handle — running synchronously on a std
/// thread blocks nothing.
pub(super) fn release_recording_mute(inner: &Arc<Inner>, owner: &'static str) {
    let inner = Arc::clone(inner);
    let work = move || {
        let mut mute = inner.session.recording_mute.lock();
        if mute.holders == 0 {
            return;
        }
        mute.holders -= 1;
        log::info!("[audio-mute] released by {owner}; holders={}", mute.holders);
        if mute.holders == 0 {
            mute.guard.take();
            log::info!("[audio-mute] system output mute restored after recording");
        }
    };
    if let Ok(handle) = tokio::runtime::Handle::try_current() {
        handle.spawn_blocking(work);
    } else {
        work();
    }
}

pub(super) fn stop_qa_recorder(inner: &Arc<Inner>, session_id: SessionId) {
    let recorder = take_session_resource(&mut inner.qa.qa_recorder.lock(), session_id);
    if let Some((rec, mute_acquired)) = recorder {
        rec.stop();
        if mute_acquired {
            release_recording_mute(inner, "qa");
        }
    }
}

pub(super) fn take_recorder_for_session(
    inner: &Arc<Inner>,
    session_id: SessionId,
) -> Option<(Recorder, bool)> {
    let mut slot = inner.session.recorder.lock();
    take_session_resource(&mut slot, session_id)
}

pub(super) fn stop_recorder_for_session(inner: &Arc<Inner>, session_id: SessionId) {
    if let Some((recorder, mute_acquired)) = take_recorder_for_session(inner, session_id) {
        recorder.stop();
        if mute_acquired {
            release_recording_mute(inner, "dictation");
        }
    }
}

pub(super) fn discard_startup_resources_for_session(inner: &Arc<Inner>, session_id: SessionId) {
    stop_recorder_for_session(inner, session_id);
    cancel_asr_for_session(inner, session_id);
}

pub(super) fn stop_recorder_if_pending_start_stop(inner: &Arc<Inner>, session_id: SessionId) {
    let (should_stop, elapsed) = {
        let state = inner.session.state.lock();
        (
            state.session_id == session_id
                && state.phase == SessionPhase::Starting
                && state.pending_stop,
            state.started_at.elapsed().as_millis() as u64,
        )
    };
    if !should_stop {
        return;
    }
    if let Some((rec, mute_acquired)) = take_recorder_for_session(inner, session_id) {
        rec.stop();
        if mute_acquired {
            release_recording_mute(inner, "dictation");
        }
        emit_capsule(inner, CapsuleState::Transcribing, 0.0, elapsed, None, None);
        log::info!("[coord] stopped recorder while ASR is still connecting");
    }
}

#[cfg(test)]
mod tests {
    // issue #609 F-05: add unit tests for zero-coverage pure functions. take_session_resource is the
    // session_id guard core — only takes resource when id matches, avoiding stale session's resources
    // being incorrectly reused.
    #[cfg(feature = "tauri-test")]
    use super::emit_recording_start_cue;
    use super::{take_session_resource, SessionResource};
    #[cfg(feature = "tauri-test")]
    use crate::events::RECORDING_AUDIO_CUE_REQUESTED;
    #[cfg(feature = "tauri-test")]
    use std::sync::{Arc, Mutex};
    #[cfg(feature = "tauri-test")]
    use tauri::{Listener, Manager, WebviewUrl, WebviewWindowBuilder};
    use uuid::Uuid;

    fn sid(n: u128) -> Uuid {
        Uuid::from_u128(n)
    }

    #[tokio::test]
    async fn late_startup_resource_cannot_replace_new_session_after_await() {
        use crate::coordinator_state::{
            begin_cancel_session_state, begin_session_state, finish_cancel_session_state,
            SessionState,
        };
        let state = std::sync::Arc::new(parking_lot::Mutex::new(SessionState::default()));
        let slot = std::sync::Arc::new(parking_lot::Mutex::new(None));
        let old = begin_session_state(&mut state.lock(), None, None).unwrap();
        let (resume, paused) = tokio::sync::oneshot::channel();
        let task_state = state.clone();
        let task_slot = slot.clone();
        let task = tokio::spawn(async move {
            paused.await.unwrap();
            super::store_session_resource(
                task_state.lock().session_id,
                true,
                &mut task_slot.lock(),
                old,
                ("old recorder", true),
            )
        });
        let new = {
            let mut state = state.lock();
            let decision = begin_cancel_session_state(&mut state).unwrap();
            finish_cancel_session_state(&mut state, decision);
            begin_session_state(&mut state, None, None).unwrap()
        };
        super::store_session_resource(
            state.lock().session_id,
            true,
            &mut slot.lock(),
            new,
            ("new recorder", false),
        )
        .unwrap();
        resume.send(()).unwrap();
        // Returned resource retains its own mute acquisition for paired cleanup.
        assert_eq!(task.await.unwrap(), Err(("old recorder", true)));
        assert!(take_session_resource(&mut slot.lock(), old).is_none());
        assert_eq!(
            take_session_resource(&mut slot.lock(), new),
            Some(("new recorder", false))
        );
    }

    #[test]
    fn cancelled_startup_resource_is_returned_without_installation() {
        let state = crate::coordinator_state::SessionState {
            phase: crate::coordinator_state::SessionPhase::Starting,
            cancelled: true,
            ..Default::default()
        };
        let mut slot = None;
        assert_eq!(
            super::store_session_resource(
                state.session_id,
                !state.cancelled,
                &mut slot,
                state.session_id,
                "recorder"
            ),
            Err("recorder")
        );
        assert!(slot.is_none());
    }

    #[test]
    fn take_session_resource_returns_resource_on_id_match() {
        let id = sid(1);
        let mut slot = Some(SessionResource::new(id, "payload"));
        let taken = take_session_resource(&mut slot, id);
        assert_eq!(taken, Some("payload"));
        // Slot should be empty after take.
        assert!(slot.is_none());
    }

    #[test]
    fn take_session_resource_keeps_resource_on_id_mismatch() {
        let mut slot = Some(SessionResource::new(sid(1), "payload"));
        let taken = take_session_resource(&mut slot, sid(2));
        assert_eq!(taken, None, "id 不匹配不应取走（stale session 守卫）");
        // Resource still in slot, left for the real owner.
        assert!(slot.is_some());
    }

    #[test]
    fn take_session_resource_empty_slot_returns_none() {
        let mut slot: Option<SessionResource<&str>> = None;
        assert_eq!(take_session_resource(&mut slot, sid(1)), None);
    }

    #[cfg(feature = "tauri-test")]
    #[test]
    fn recording_start_cue_targets_main_webview() {
        let app = tauri::test::mock_app();
        let main = WebviewWindowBuilder::new(app.app_handle(), "main", WebviewUrl::default())
            .build()
            .unwrap();
        let received = Arc::new(Mutex::new(0));
        let received_for_listener = Arc::clone(&received);
        main.listen(RECORDING_AUDIO_CUE_REQUESTED, move |_| {
            *received_for_listener.lock().unwrap() += 1;
        });

        assert!(emit_recording_start_cue(app.app_handle()));
        assert_eq!(*received.lock().unwrap(), 1);
    }
}
