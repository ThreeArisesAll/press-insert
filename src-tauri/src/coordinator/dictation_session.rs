use std::sync::atomic::Ordering;
use std::sync::Arc;

use crate::coordinator_state::request_stop_during_starting_state;

use super::resources::*;
use super::*;

pub(crate) fn request_stop_during_starting(inner: &Arc<Inner>, reason: &str) {
    let session_id = {
        let mut state = inner.session.state.lock();
        if !request_stop_during_starting_state(&mut state) {
            return;
        }
        state.session_id
    };
    log::info!("[coord] {reason} during Starting — queued");
    stop_recorder_if_pending_start_stop(inner, session_id);
}

/// Handle `open_session()` result for streaming ASR providers (Bailian, Volcengine).
///
/// Returns `Ok(true)` if the session should proceed, `Ok(false)` if it was silently
/// aborted (stale/cancel-raced — cleanup done). Returns `Err` if open_session failed
/// and the error should propagate.
///
/// `cancel` cancels the ASR directly — needed for stale/cancel-raced paths where
/// `discard_startup_resources_for_session` can't reach the ASR (session_id guard mismatch).
fn handle_streaming_open_session<E: std::fmt::Display>(
    inner: &Arc<Inner>,
    session_id: SessionId,
    open_result: Result<(), E>,
    cancel: impl FnOnce(),
    label: &str,
) -> Result<bool, String> {
    if let Err(e) = open_result {
        log::error!("[coord] open {label} ASR session failed: {e}");
        match startup_race_status_for_starting(inner, session_id) {
            StartupRaceStatus::StaleContinuation => {
                log::info!(
                    "[coord] stale {label} ASR open_session error from session {session_id} — ignoring"
                );
                cancel();
                discard_startup_resources_for_session(inner, session_id);
                restore_prepared_windows_ime_session(inner, session_id);
                return Ok(false);
            }
            StartupRaceStatus::CancelRaced => {
                cancel();
                discard_startup_resources_for_session(inner, session_id);
                restore_prepared_windows_ime_session(inner, session_id);
                set_phase_idle_if_session_matches(inner, session_id);
                return Ok(false);
            }
            StartupRaceStatus::ActiveStarting => {}
        }
        discard_startup_resources_for_session(inner, session_id);
        emit_capsule(
            inner,
            CapsuleState::Error,
            0.0,
            0,
            Some(format!("ASR connection failed: {e}")),
            None,
        );
        restore_prepared_windows_ime_session(inner, session_id);
        set_phase_idle_if_session_matches(inner, session_id);
        schedule_capsule_idle(inner, CAPSULE_AUTO_HIDE_DELAY_MS);
        return Err(e.to_string());
    }
    match startup_race_status_for_starting(inner, session_id) {
        StartupRaceStatus::ActiveStarting => Ok(true),
        StartupRaceStatus::CancelRaced => {
            log::info!("[coord] cancel raced during {label} ASR open_session — aborting begin");
            cancel();
            discard_startup_resources_for_session(inner, session_id);
            restore_prepared_windows_ime_session(inner, session_id);
            set_phase_idle_if_session_matches(inner, session_id);
            Ok(false)
        }
        StartupRaceStatus::StaleContinuation => {
            log::info!(
                "[coord] stale {label} ASR open_session continuation from session {session_id} — ignoring"
            );
            cancel();
            discard_startup_resources_for_session(inner, session_id);
            restore_prepared_windows_ime_session(inner, session_id);
            Ok(false)
        }
    }
}

pub(crate) async fn begin_session(inner: &Arc<Inner>) -> Result<(), String> {
    let current_session_id = {
        // Both recording entry points claim Starting under QA -> dictation
        // state locks, so QA native cleanup excludes a new microphone owner.
        let qa_state = inner.qa.qa_state.lock();
        if qa_state.phase() != QaPhase::Idle {
            return Ok(());
        }
        let mut state = inner.session.state.lock();
        let Some(session_id) =
            begin_session_state(&mut state, capture_focus_target(), capture_frontmost_app())
        else {
            return Ok(());
        };
        state.streaming_target = Some(crate::shortcut::get_foreground_window_info_internal());
        if let Some(label) = state.front_app.as_deref() {
            log::info!("[coord] front_app captured: {label}");
        }
        session_id
    };
    #[cfg(target_os = "windows")]
    {
        let prepared = inner.windows_ime.prepare_session();
        let mut slots = inner.prepared_windows_ime_session.lock();
        store_prepared_windows_ime_session(&mut slots, current_session_id, prepared);
    }
    inner
        .session
        .translation_modifier_seen
        .store(false, Ordering::SeqCst);

    #[cfg(any(debug_assertions, test))]
    if hotkey_injection_dry_run_enabled() {
        emit_capsule(inner, CapsuleState::Recording, 0.0, 0, None, None);
        inner.session.state.lock().phase = SessionPhase::Listening;
        log::info!("[coord] session started (hotkey-injection dry-run)");
        return Ok(());
    }

    let provider = match asr_provider::active() {
        Ok(provider) => provider,
        Err(error) => {
            let message = error.to_string();
            log::warn!("[coord] ASR configuration failed: {message}");
            abort_dictation_with_error(inner, current_session_id, 0, message.clone());
            return Err(message);
        }
    };

    if let Err(message) = ensure_microphone_permission() {
        log::warn!("[coord] microphone permission gate failed: {message}");
        abort_dictation_with_error(inner, current_session_id, 0, message.clone());
        return Err(message);
    }

    let asr = provider.begin(enabled_hotwords(inner));
    if !store_asr_for_session(inner, current_session_id, Arc::clone(&asr)) {
        return Ok(());
    }
    if !start_recorder_for_starting(
        inner,
        current_session_id,
        provider.id(),
        Arc::clone(&asr) as Arc<dyn crate::recorder::AudioConsumer>,
    )
    .await?
    {
        return Ok(());
    }

    if let Some(label) = asr.streaming_label() {
        let open_result = asr.connect().await;
        let asr_to_cancel = Arc::clone(&asr);
        if !handle_streaming_open_session(
            inner,
            current_session_id,
            open_result,
            move || asr_to_cancel.cancel(),
            label,
        )? {
            return Ok(());
        }
    }
    finish_starting_session(inner, current_session_id).await;

    Ok(())
}

pub(crate) async fn start_recorder_for_starting(
    inner: &Arc<Inner>,
    session_id: SessionId,
    active_asr: &str,
    consumer: Arc<dyn crate::recorder::AudioConsumer>,
) -> Result<bool, String> {
    let inner_for_level = Arc::clone(inner);
    let last_emit_at = Arc::new(Mutex::new(None::<Instant>));
    const LEVEL_EMIT_MIN_INTERVAL_MS: u64 = 33;
    let level_handler: Arc<dyn Fn(f32) + Send + Sync> = Arc::new(move |level| {
        let state = inner_for_level.session.state.lock();
        if state.session_id != session_id
            || state.cancelled
            || !matches!(
                state.phase,
                SessionPhase::Listening | SessionPhase::Starting
            )
        {
            return;
        }
        let elapsed = state.started_at.elapsed().as_millis() as u64;
        drop(state);
        let now = Instant::now();
        {
            let mut last = last_emit_at.lock();
            if let Some(prev) = *last {
                if now.duration_since(prev).as_millis() < LEVEL_EMIT_MIN_INTERVAL_MS as u128 {
                    return;
                }
            }
            *last = Some(now);
        }
        emit_capsule(
            &inner_for_level,
            CapsuleState::Recording,
            level,
            elapsed,
            None,
            None,
        );
    });

    if startup_race_status_for_starting(inner, session_id) != StartupRaceStatus::ActiveStarting {
        return Ok(false);
    }
    let microphone_device_name = selected_microphone_device_name(inner);
    play_recording_start_cue(inner).await;
    if startup_race_status_for_starting(inner, session_id) != StartupRaceStatus::ActiveStarting {
        discard_startup_resources_for_session(inner, session_id);
        return Ok(false);
    }
    let mute_acquired = acquire_recording_mute(inner, "dictation").await;
    if startup_race_status_for_starting(inner, session_id) != StartupRaceStatus::ActiveStarting {
        if mute_acquired {
            release_recording_mute(inner, "dictation");
        }
        discard_startup_resources_for_session(inner, session_id);
        return Ok(false);
    }
    let audio_archive_path = if inner.stores.prefs.get().record_audio_for_debug {
        let prefs = inner.stores.prefs.get();
        let _ = crate::persistence::prune_recordings(
            prefs.history_retention_days,
            prefs.audio_recording_max_entries,
        );
        crate::persistence::recording_path_for_session(&session_id.to_string()).ok()
    } else {
        None
    };
    // Native start and rejected-recorder cleanup share the same owner as every
    // stop/join. Recheck admission after waiting for an earlier operation.
    let operation = inner.native_recorder_operation.lock();
    if startup_race_status_for_starting(inner, session_id) != StartupRaceStatus::ActiveStarting {
        drop(operation);
        if mute_acquired {
            release_recording_mute(inner, "dictation");
        }
        discard_startup_resources_for_session(inner, session_id);
        return Ok(false);
    }
    stop_microphone_preview_with_owner(inner, "dictation recorder");
    if startup_race_status_for_starting(inner, session_id) != StartupRaceStatus::ActiveStarting {
        drop(operation);
        if mute_acquired {
            release_recording_mute(inner, "dictation");
        }
        discard_startup_resources_for_session(inner, session_id);
        return Ok(false);
    }
    let recorder_result = Recorder::start(
        microphone_device_name,
        consumer,
        level_handler,
        audio_archive_path,
    )
    .map(|(rec, runtime_errors, archive_active)| {
        let stored =
            store_recorder_for_session(inner, session_id, rec, mute_acquired, archive_active);
        if stored {
            spawn_recorder_error_monitor(inner, session_id, runtime_errors);
        }
        stored
    });
    // The following helpers acquire the native owner themselves. Error and
    // cancel cleanup must never recursively acquire it from this startup.
    drop(operation);
    match recorder_result {
        Ok(false) => {
            discard_startup_resources_for_session(inner, session_id);
            return Ok(false);
        }
        Ok(true) => {
            stop_recorder_if_pending_start_stop(inner, session_id);
            log::info!("[coord] recorder started (asr={active_asr}, phase=Starting)");
        }
        Err(e) => {
            log::error!("[coord] recorder start failed: {e}");
            if mute_acquired {
                release_recording_mute(inner, "dictation");
            }
            if startup_race_status_for_starting(inner, session_id)
                != StartupRaceStatus::ActiveStarting
            {
                discard_startup_resources_for_session(inner, session_id);
                return Ok(false);
            }
            abort_recording_with_error(inner, session_id, format!("Recording start failed: {e}"));
            return Err(e.to_string());
        }
    }

    Ok(true)
}

pub(crate) fn spawn_recorder_error_monitor(
    inner: &Arc<Inner>,
    captured_session_id: SessionId,
    rx: mpsc::Receiver<RecorderError>,
) {
    let inner = Arc::clone(inner);
    std::thread::Builder::new()
        .name("press-insert-recorder-error-monitor".into())
        .spawn(move || {
            if let Ok(err) = rx.recv() {
                let current_session_id = inner.session.state.lock().session_id;
                if captured_session_id != current_session_id {
                    log::warn!(
                        "[coord] recorder error from stale session {} dropped (current={}, err={})",
                        captured_session_id,
                        current_session_id,
                        err
                    );
                    return;
                }
                log::error!("[coord] recorder runtime error: {err}");
                abort_recording_with_error(
                    &inner,
                    captured_session_id,
                    format!("Recording interrupted: {err}"),
                );
            }
        })
        .ok();
}

pub(crate) fn abort_recording_with_error(
    inner: &Arc<Inner>,
    session_id: SessionId,
    message: String,
) {
    let Some(abort) = ({
        let mut state = inner.session.state.lock();
        begin_recording_abort_before_restore(&mut state, session_id)
    }) else {
        return;
    };

    discard_startup_resources_for_session(inner, abort.session_id);
    restore_prepared_windows_ime_session(inner, abort.session_id);
    {
        let mut state = inner.session.state.lock();
        publish_abort_idle_after_restore(&mut state, abort.session_id);
    }

    emit_capsule(
        inner,
        CapsuleState::Error,
        0.0,
        abort.elapsed,
        Some(message),
        None,
    );
    schedule_capsule_idle(inner, CAPSULE_AUTO_HIDE_DELAY_MS);
}

pub(crate) async fn finish_starting_session(inner: &Arc<Inner>, session_id: SessionId) {
    let outcome = {
        let mut state = inner.session.state.lock();
        finish_starting_session_state(&mut state, session_id)
    };
    match outcome {
        BeginOutcome::StaleContinuation => {
            log::info!(
                "[coord] stale recorder/ASR startup continuation from session {session_id} — ignoring"
            );
            discard_startup_resources_for_session(inner, session_id);
            restore_prepared_windows_ime_session(inner, session_id);
        }
        BeginOutcome::CancelRaced => {
            log::info!("[coord] cancel raced during recorder/ASR startup — aborting begin");
            discard_startup_resources_for_session(inner, session_id);
            restore_prepared_windows_ime_session(inner, session_id);
            set_phase_idle_if_session_matches(inner, session_id);
        }
        BeginOutcome::Started | BeginOutcome::PendingStop => {
            log::info!("[coord] session started");
            if matches!(outcome, BeginOutcome::PendingStop) {
                log::info!("[coord] applying pending_stop edge → end_session immediately");
                let _ = end_session(inner).await;
            }
        }
    }
}

pub(crate) fn dictation_error_code(
    status: InsertStatus,
    polish_failed: bool,
    focus_ready_for_paste: bool,
    allow_non_tsf_insertion_fallback: bool,
    insert_session_unavailable: bool,
) -> Option<&'static str> {
    if insert_session_unavailable {
        Some("insertSessionUnavailable")
    } else if !focus_ready_for_paste && status == InsertStatus::Failed {
        Some("focusRestoreFailed")
    } else if cfg!(target_os = "windows")
        && focus_ready_for_paste
        && !allow_non_tsf_insertion_fallback
        && status == InsertStatus::Failed
    {
        Some("windowsImeTsfRequired")
    } else if polish_failed {
        Some("polishFailed")
    } else {
        None
    }
}

pub(crate) fn cancel_session(inner: &Arc<Inner>) {
    let Some(decision) = ({
        let mut state = inner.session.state.lock();
        let phase = state.phase;
        let decision = begin_cancel_session_state(&mut state);
        if phase == SessionPhase::Inserting {
            log::info!("[coord] cancel ignored — already in Inserting phase, can't undo paste");
        }
        decision
    }) else {
        return;
    };

    stop_recorder_for_session(inner, decision.session_id);
    cancel_asr_for_session(inner, decision.session_id);
    restore_prepared_windows_ime_session(inner, decision.session_id);
    if decision.phase != SessionPhase::Processing {
        let mut state = inner.session.state.lock();
        finish_cancel_session_state(&mut state, decision);
        let now = std::time::Instant::now();
        *inner.session.session_cooldown_until.lock() =
            Some(now + std::time::Duration::from_millis(POST_SESSION_COOLDOWN_MS));
    }
    emit_capsule(inner, CapsuleState::Cancelled, 0.0, 0, None, None);
    log::info!("[coord] session cancelled (was {:?})", decision.phase);
    schedule_capsule_idle(inner, CAPSULE_AUTO_HIDE_DELAY_MS);
}

pub(crate) fn eligible_polish_context_turns(
    sessions: Vec<DictationSession>,
    active_style_pack_id: &str,
    current_translation_active: bool,
) -> Vec<(String, String)> {
    sessions
        .into_iter()
        .filter(|s| s.error_code.is_none() && !s.final_text.trim().is_empty())
        .filter(|s| s.style_pack_id.as_deref() == Some(active_style_pack_id))
        .filter_map(|s| {
            if s.translation_active && !current_translation_active {
                s.polish_source
                    .filter(|src| !src.trim().is_empty())
                    .map(|src| (s.raw_transcript, src))
            } else {
                Some((s.raw_transcript, s.final_text))
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::eligible_polish_context_turns;
    use crate::types::{DictationSession, InsertStatus, PolishMode};

    #[allow(clippy::too_many_arguments)]
    fn history_session(
        id: &str,
        raw: &str,
        final_text: &str,
        style_pack_id: Option<&str>,
        translation_active: bool,
        polish_source: Option<&str>,
    ) -> DictationSession {
        DictationSession {
            id: id.into(),
            created_at: "2026-06-03T00:00:00Z".into(),
            raw_transcript: raw.into(),
            final_text: final_text.into(),
            mode: PolishMode::Structured,
            app_bundle_id: None,
            app_name: None,
            insert_status: InsertStatus::Inserted,
            error_code: None,
            duration_ms: Some(1000),
            dictionary_entry_count: None,
            has_audio_recording: None,
            style_pack_id: style_pack_id.map(str::to_string),
            translation_active,
            polish_source: polish_source.map(str::to_string),
        }
    }

    #[test]
    fn polish_context_resets_when_active_style_pack_changes() {
        let sessions = vec![
            history_session("new", "raw new", "final new", Some("pack.new"), false, None),
            history_session("old", "raw old", "final old", Some("pack.old"), false, None),
        ];

        let turns = eligible_polish_context_turns(sessions, "pack.new", false);

        assert_eq!(
            turns,
            vec![("raw new".to_string(), "final new".to_string())]
        );
    }

    #[test]
    fn normal_turn_uses_polished_source_of_translation_history_not_the_translation() {
        // Current is normal polish round: translation history feeds "polished source text", excluding
        // translations to avoid foreign language pollution.
        let sessions = vec![
            history_session(
                "translation",
                "你好",
                "Hello",
                Some("pack.new"),
                true,
                Some("你好。"),
            ),
            history_session("dictation", "继续", "继续。", Some("pack.new"), false, None),
        ];

        let turns = eligible_polish_context_turns(sessions, "pack.new", false);

        assert_eq!(
            turns,
            vec![
                ("你好".to_string(), "你好。".to_string()),
                ("继续".to_string(), "继续。".to_string()),
            ]
        );
    }

    #[test]
    fn normal_turn_skips_translation_history_without_polished_source() {
        // Translation history without polish_source (parse failed / old history) → skip entire entry for normal round, prefer quality over quantity.
        let sessions = vec![
            history_session("translation", "你好", "Hello", Some("pack.new"), true, None),
            history_session("dictation", "继续", "继续。", Some("pack.new"), false, None),
        ];

        let turns = eligible_polish_context_turns(sessions, "pack.new", false);

        assert_eq!(turns, vec![("继续".to_string(), "继续。".to_string())]);
    }

    #[test]
    fn translation_turn_keeps_translation_text_of_translation_history() {
        // Still in translation round: translation history feeds translation (final_text), to maintain target language consistency.
        let sessions = vec![history_session(
            "translation",
            "你好",
            "Hello",
            Some("pack.new"),
            true,
            Some("你好。"),
        )];

        let turns = eligible_polish_context_turns(sessions, "pack.new", true);

        assert_eq!(turns, vec![("你好".to_string(), "Hello".to_string())]);
    }

    #[test]
    fn translation_turn_uses_normal_history_final_text() {
        // In translation round, normal history feeds final_text as-is (it's already the polished source result, no need to exclude).
        let sessions = vec![history_session(
            "dictation",
            "继续",
            "继续。",
            Some("pack.new"),
            false,
            None,
        )];

        let turns = eligible_polish_context_turns(sessions, "pack.new", true);

        assert_eq!(turns, vec![("继续".to_string(), "继续。".to_string())]);
    }
}
