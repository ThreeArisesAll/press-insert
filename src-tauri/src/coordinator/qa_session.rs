use super::qa_state::{QaAnswer, QaCleanupTicket, QaOutcome, QaStartupOutcome, QaTerminal};
use super::resources::{play_recording_start_cue, store_session_resource, take_session_resource};
use super::*;
use crate::asr_provider::FinalizeError as AsrFinalizeError;

pub(super) fn emit_qa_state(inner: &Arc<Inner>, payload: serde_json::Value) {
    // Do not retain the app mutex through emission. All QA publications are
    // serialized by the caller's QA state lock, without an app -> QA lock path.
    let app = inner.app.lock().clone();
    if let Some(app) = app {
        let _ = app.emit_to("qa", "qa:state", payload);
    }
}

fn cancel_qa_asr(inner: &Arc<Inner>, session_id: SessionId) {
    let asr = take_session_resource(&mut inner.qa.qa_asr.lock(), session_id);
    if let Some(asr) = asr {
        asr.cancel();
    }
}

/// The caller holds the QA state lock through acceptance and publication.
pub(super) fn publish_qa_terminal(inner: &Arc<Inner>, terminal: &QaTerminal) {
    emit_qa_state(inner, terminal.event.clone());
    emit_capsule(
        inner,
        terminal.capsule,
        0.0,
        0,
        terminal.error.clone(),
        None,
    );
    if terminal.error.is_some() {
        schedule_capsule_idle(inner, 1500);
    }
}

/// Never join the recorder while holding the QA state lock: its level callback
/// also crosses that lock. The ticket alone may release the Finishing gate.
pub(super) fn finish_qa_terminal_cleanup(inner: &Arc<Inner>, ticket: QaCleanupTicket) {
    let session_id = ticket.session_id();
    cancel_qa_asr(inner, session_id);
    stop_qa_recorder(inner, session_id);
    inner.qa.qa_state.lock().finish_cleanup(ticket);
}

fn finish_qa_turn(
    inner: &Arc<Inner>,
    session_id: SessionId,
    outcome: QaOutcome,
) -> Option<QaAnswer> {
    let terminal = {
        let mut state = inner.qa.qa_state.lock();
        let terminal = state.begin_terminal(session_id, outcome)?;
        publish_qa_terminal(inner, &terminal);
        terminal
    };
    finish_qa_terminal_cleanup(inner, terminal.cleanup);
    terminal.answer
}

pub(crate) fn spawn_qa_recorder_error_monitor(
    inner: &Arc<Inner>,
    captured_session_id: SessionId,
    rx: mpsc::Receiver<RecorderError>,
) {
    let inner = Arc::clone(inner);
    std::thread::Builder::new()
        .name("press-insert-qa-recorder-error-monitor".into())
        .spawn(move || {
            if let Ok(err) = rx.recv() {
                finish_qa_turn(
                    &inner,
                    captured_session_id,
                    QaOutcome::RecordingError(format!("Recording device error: {err}")),
                );
            }
        })
        .ok();
}

fn qa_session_accepts_recording_resources(inner: &Arc<Inner>, session_id: SessionId) -> bool {
    inner
        .qa
        .qa_state
        .lock()
        .accepts_recording_resources(session_id)
}

pub(crate) async fn begin_qa_session(inner: &Arc<Inner>) -> Result<(), String> {
    let session_id = {
        // Match dictation's claim order and atomically exclude its active phase
        // before claiming this turn's Starting phase.
        let mut state = inner.qa.qa_state.lock();
        let dictation = inner.session.state.lock();
        if dictation.phase != SessionPhase::Idle {
            return Ok(());
        }
        let Some(session_id) = state.begin_recording(capture_frontmost_app()) else {
            return Ok(());
        };
        session_id
    };

    #[cfg(target_os = "windows")]
    {
        let current_external = capture_external_focus_target();
        let saved_target = inner
            .qa
            .qa_state
            .lock()
            .recording_focus_target(session_id, current_external);
        let _ = restore_focus_target_if_possible(saved_target);
    }
    let selection = capture_selection();
    {
        let mut state = inner.qa.qa_state.lock();
        let Some(event) = state.accept_selection(session_id, selection) else {
            return Ok(());
        };
        emit_qa_state(inner, event);
    }
    #[cfg(target_os = "windows")]
    {
        let app = inner.app.lock().clone();
        if let Some(app) = app {
            let inner = Arc::clone(inner);
            let app_for_main = app.clone();
            let _ = app.run_on_main_thread(move || {
                let accepted = {
                    let state = inner.qa.qa_state.lock();
                    state.panel_visible() && state.accepts_recording_resources(session_id)
                };
                if accepted {
                    crate::window::refocus_qa_window(&app_for_main);
                }
            });
        }
    }

    let provider = match asr_provider::active() {
        Ok(provider) => provider,
        Err(error) => {
            let message = error.to_string();
            log::warn!("[coord] QA: active ASR configuration failed: {message}");
            finish_qa_turn(
                inner,
                session_id,
                QaOutcome::RecordingError(message.clone()),
            );
            return Err(message);
        }
    };

    if let Err(message) = ensure_microphone_permission() {
        log::warn!("[coord] QA: microphone permission gate failed: {message}");
        finish_qa_turn(
            inner,
            session_id,
            QaOutcome::RecordingError(message.clone()),
        );
        return Err(message);
    }

    let qa_asr = provider.begin(enabled_hotwords(inner));
    let consumer = Arc::clone(&qa_asr) as Arc<dyn crate::recorder::AudioConsumer>;
    let asr = Arc::clone(&qa_asr);
    let stored = {
        let state = inner.qa.qa_state.lock();
        store_session_resource(
            state.session_id(),
            state.accepts_recording_resources(session_id),
            &mut inner.qa.qa_asr.lock(),
            session_id,
            asr,
        )
    };
    if let Err(asr) = stored {
        asr.cancel();
        return Ok(());
    }

    let inner_for_level = Arc::clone(inner);
    let last_emit_at = Arc::new(Mutex::new(None::<Instant>));
    const LEVEL_EMIT_MIN_INTERVAL_MS: u64 = 33;
    let level_handler: Arc<dyn Fn(f32) + Send + Sync> = Arc::new(move |level| {
        let state = inner_for_level.qa.qa_state.lock();
        if !state.accepts_recording_resources(session_id) {
            return;
        }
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
        let app = inner_for_level.app.lock().clone();
        if let Some(app) = app {
            let _ = app.emit_to("qa", "qa:level", serde_json::json!({ "level": level }));
        }
        emit_capsule(
            &inner_for_level,
            CapsuleState::Recording,
            level,
            0,
            None,
            None,
        );
    });

    let microphone_device_name = selected_microphone_device_name(inner);
    play_recording_start_cue(inner).await;
    if !qa_session_accepts_recording_resources(inner, session_id) {
        cancel_qa_asr(inner, session_id);
        return Ok(());
    }
    let mute_acquired = acquire_recording_mute(inner, "qa").await;
    if !qa_session_accepts_recording_resources(inner, session_id) {
        if mute_acquired {
            release_recording_mute(inner, "qa");
        }
        cancel_qa_asr(inner, session_id);
        return Ok(());
    }
    let recorder_result = {
        // Only synchronous native work is serialized. Never acquire this mutex
        // while holding QA state, and never retain it across an await.
        let _operation = inner.native_recorder_operation.lock();
        if !qa_session_accepts_recording_resources(inner, session_id) {
            if mute_acquired {
                release_recording_mute(inner, "qa");
            }
            cancel_qa_asr(inner, session_id);
            return Ok(());
        }
        stop_microphone_preview_with_owner(inner, "QA recorder");
        if !qa_session_accepts_recording_resources(inner, session_id) {
            if mute_acquired {
                release_recording_mute(inner, "qa");
            }
            cancel_qa_asr(inner, session_id);
            return Ok(());
        }
        match Recorder::start(microphone_device_name, consumer, level_handler, None) {
            Ok((rec, runtime_errors, _archive_active)) => {
                let stored = {
                    let state = inner.qa.qa_state.lock();
                    store_session_resource(
                        state.session_id(),
                        state.accepts_recording_resources(session_id),
                        &mut inner.qa.qa_recorder.lock(),
                        session_id,
                        (rec, mute_acquired),
                    )
                };
                if let Err((rec, mute_acquired)) = stored {
                    rec.stop();
                    if mute_acquired {
                        release_recording_mute(inner, "qa");
                    }
                    cancel_qa_asr(inner, session_id);
                    return Ok(());
                }
                spawn_qa_recorder_error_monitor(inner, session_id, runtime_errors);
                Ok(())
            }
            Err(error) => Err(error),
        }
    };
    if let Err(error) = recorder_result {
        log::error!("[coord] QA recorder start failed: {error}");
        cancel_qa_asr(inner, session_id);
        if mute_acquired {
            release_recording_mute(inner, "qa");
        }
        finish_qa_turn(
            inner,
            session_id,
            QaOutcome::RecordingError(format!("Failed to start recording: {error}")),
        );
        return Err(error.to_string());
    }
    if !qa_session_accepts_recording_resources(inner, session_id) {
        qa_asr.cancel();
        cancel_qa_asr(inner, session_id);
        stop_qa_recorder(inner, session_id);
        return Ok(());
    }

    let open_result = qa_asr.connect().await;
    if !qa_session_accepts_recording_resources(inner, session_id) {
        qa_asr.cancel();
        cancel_qa_asr(inner, session_id);
        stop_qa_recorder(inner, session_id);
        return Ok(());
    }
    if let Err(e) = open_result {
        log::error!("[coord] QA: open ASR session failed: {e}");
        finish_qa_turn(
            inner,
            session_id,
            QaOutcome::RecordingError(format!("ASR connection failed: {e}")),
        );
        return Err(e);
    }

    let startup_outcome = {
        let mut state = inner.qa.qa_state.lock();
        let outcome = state.finish_starting(session_id);
        if outcome == QaStartupOutcome::Started {
            emit_capsule(inner, CapsuleState::Recording, 0.0, 0, None, None);
        }
        outcome
    };
    match startup_outcome {
        QaStartupOutcome::Started => {}
        QaStartupOutcome::PendingStop => {
            log::info!("[coord] QA stop edge queued during handshake → ending session");
            let _ = end_qa_session(inner).await;
        }
        QaStartupOutcome::CancelRaced | QaStartupOutcome::StaleContinuation => {
            qa_asr.cancel();
            cancel_qa_asr(inner, session_id);
            stop_qa_recorder(inner, session_id);
        }
    }

    Ok(())
}

pub(crate) async fn end_qa_session(inner: &Arc<Inner>) -> Result<(), String> {
    let session_id = {
        let mut state = inner.qa.qa_state.lock();
        let Some(session_id) = state.begin_processing() else {
            return Ok(());
        };
        emit_qa_state(inner, serde_json::json!({ "kind": "loading" }));
        emit_capsule(inner, CapsuleState::Transcribing, 0.0, 0, None, None);
        session_id
    };
    stop_qa_recorder(inner, session_id);

    if !inner.qa.qa_state.lock().accepts_processing(session_id) {
        return Ok(());
    }
    // Retain the runtime handle through finalization so close can cancel it.
    let asr = inner
        .qa
        .qa_asr
        .lock()
        .as_ref()
        .and_then(|resource| resource.for_session(session_id))
        .map(Arc::clone);
    let asr = match asr {
        Some(asr) => asr,
        None => {
            finish_qa_turn(inner, session_id, QaOutcome::EmptyTranscript);
            return Ok(());
        }
    };
    let result = asr.finish().await;
    take_session_resource(&mut inner.qa.qa_asr.lock(), session_id);
    let raw = match result {
        Ok(raw) => raw,
        Err(AsrFinalizeError::Failed(error)) => {
            finish_qa_turn(
                inner,
                session_id,
                QaOutcome::ProcessingError(format!("Recognition failed: {error}")),
            );
            return Err(error);
        }
        Err(AsrFinalizeError::Timeout(message)) => {
            finish_qa_turn(
                inner,
                session_id,
                QaOutcome::ProcessingError("Recognition timeout".into()),
            );
            return Err(message.into());
        }
    };
    if raw.text.trim().is_empty() {
        finish_qa_turn(inner, session_id, QaOutcome::EmptyTranscript);
        return Ok(());
    }

    let request = {
        let state = inner.qa.qa_state.lock();
        let Some(request) = state.prepare_question(session_id, &raw) else {
            return Ok(());
        };
        emit_qa_state(inner, request.thinking_event());
        emit_capsule(inner, CapsuleState::Polishing, 0.0, 0, None, None);
        request
    };
    let prefs = inner.stores.prefs.get();
    let inner_for_delta = Arc::clone(inner);
    let on_delta = move |chunk: &str| {
        let state = inner_for_delta.qa.qa_state.lock();
        if state.accepts_processing(session_id) {
            emit_qa_state(
                &inner_for_delta,
                serde_json::json!({ "kind": "answer_delta", "chunk": chunk }),
            );
        }
    };
    let inner_for_cancel = Arc::clone(inner);
    let should_cancel = move || {
        !inner_for_cancel
            .qa
            .qa_state
            .lock()
            .accepts_processing(session_id)
    };
    let answer = match answer_chat_dispatch(
        &inner.stores.prefs,
        &request.messages,
        &prefs.output_language_variants,
        request.front_app.as_deref(),
        on_delta,
        should_cancel,
    )
    .await
    {
        Ok(answer) => answer,
        Err(error) => {
            finish_qa_turn(
                inner,
                session_id,
                QaOutcome::ProcessingError(format!("Failed to answer: {error}")),
            );
            return Err(error.to_string());
        }
    };
    let Some(committed) = finish_qa_turn(inner, session_id, QaOutcome::Answer(request, answer))
    else {
        return Ok(());
    };

    if prefs.qa_save_history {
        let session = DictationSession {
            id: Uuid::new_v4().to_string(),
            created_at: Utc::now().to_rfc3339(),
            raw_transcript: committed.question,
            final_text: committed.answer,
            mode: PolishMode::Raw,
            style_pack_id: None,
            translation_active: false,
            polish_source: None,
            app_bundle_id: None,
            app_name: committed.front_app,
            insert_status: InsertStatus::CopiedFallback,
            error_code: Some("qaSession".into()),
            duration_ms: Some(committed.duration_ms),
            dictionary_entry_count: None,
            has_audio_recording: None,
        };
        if let Err(error) = inner.stores.history.append_with_retention(
            session,
            prefs.history_retention_days,
            prefs.history_max_entries,
        ) {
            log::error!("[coord] QA history append failed: {error}");
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::super::qa_state::{QaPhase, QaStartupOutcome};
    use super::*;

    fn processing_turn() -> (Coordinator, SessionId) {
        let coordinator = Coordinator::new();
        let id = {
            let mut state = coordinator.inner.qa.qa_state.lock();
            state.open_panel(None);
            let id = state.begin_recording(None).unwrap();
            assert_eq!(state.finish_starting(id), QaStartupOutcome::Started);
            assert_eq!(state.begin_processing(), Some(id));
            id
        };
        (coordinator, id)
    }

    fn question() -> RawTranscript {
        RawTranscript {
            text: "question".into(),
            duration_ms: 1500,
        }
    }

    #[test]
    fn delayed_recorder_error_publishes_no_capsule_and_the_answer_still_commits() {
        let (coordinator, id) = processing_turn();
        let inner = &coordinator.inner;
        emit_capsule(inner, CapsuleState::Polishing, 0.0, 0, None, None);
        assert!(finish_qa_turn(
            inner,
            id,
            QaOutcome::RecordingError("late recorder error".into())
        )
        .is_none());
        assert_eq!(
            *inner.qa.last_capsule_state.lock(),
            Some(CapsuleState::Polishing)
        );
        let request = inner
            .qa
            .qa_state
            .lock()
            .prepare_question(id, &question())
            .unwrap();
        let committed =
            finish_qa_turn(inner, id, QaOutcome::Answer(request, "answer".into())).unwrap();
        assert_eq!(committed.question, "question");
        assert_eq!(committed.answer, "answer");
        assert_eq!(committed.duration_ms, 1500);
        assert_eq!(
            *inner.qa.last_capsule_state.lock(),
            Some(CapsuleState::Idle)
        );
        assert!(finish_qa_turn(
            inner,
            id,
            QaOutcome::ProcessingError("late LLM error".into())
        )
        .is_none());
        assert_eq!(
            *inner.qa.last_capsule_state.lock(),
            Some(CapsuleState::Idle)
        );
    }

    #[test]
    fn close_revokes_the_request_and_old_completion_has_no_history_result() {
        let (coordinator, id) = processing_turn();
        let inner = &coordinator.inner;
        let request = inner
            .qa
            .qa_state
            .lock()
            .prepare_question(id, &question())
            .unwrap();
        super::super::qa::close_qa_panel(inner);
        assert!(
            finish_qa_turn(inner, id, QaOutcome::Answer(request, "old answer".into())).is_none()
        );
        let mut state = inner.qa.qa_state.lock();
        assert!(!state.panel_visible());
        state.open_panel(None);
        let next = state.begin_recording(None).unwrap();
        assert_ne!(next, id);
        assert_eq!(
            *inner.qa.last_capsule_state.lock(),
            Some(CapsuleState::Idle)
        );
    }

    #[test]
    fn terminal_cleanup_waits_for_an_existing_native_recorder_operation() {
        let (coordinator, id) = processing_turn();
        let inner = &coordinator.inner;
        // Stand in for a stop that already took the recorder slot and is still
        // releasing the microphone. Terminal cleanup sees an empty slot.
        let operation = inner.native_recorder_operation.lock();
        let (accepted_tx, accepted_rx) = mpsc::channel();
        let (finished_tx, finished_rx) = mpsc::channel();
        let task_inner = Arc::clone(inner);
        let task = std::thread::spawn(move || {
            let terminal = {
                let mut state = task_inner.qa.qa_state.lock();
                let terminal = state.begin_terminal(id, QaOutcome::Cancelled).unwrap();
                publish_qa_terminal(&task_inner, &terminal);
                terminal
            };
            accepted_tx.send(()).unwrap();
            finish_qa_terminal_cleanup(&task_inner, terminal.cleanup);
            finished_tx.send(()).unwrap();
        });
        accepted_rx
            .recv_timeout(std::time::Duration::from_secs(2))
            .unwrap();
        {
            let mut state = inner.qa.qa_state.lock();
            assert_eq!(state.phase(), QaPhase::Finishing);
            assert!(state.begin_recording(None).is_none());
        }
        assert!(finished_rx.try_recv().is_err());
        drop(operation);
        finished_rx
            .recv_timeout(std::time::Duration::from_secs(2))
            .unwrap();
        task.join().unwrap();
        assert!(inner.qa.qa_state.lock().begin_recording(None).is_some());
    }

    #[tokio::test]
    async fn qa_finishing_excludes_the_direct_dictation_entry_point() {
        let (coordinator, id) = processing_turn();
        let terminal = coordinator
            .inner
            .qa
            .qa_state
            .lock()
            .begin_terminal(id, QaOutcome::Cancelled)
            .unwrap();
        // Keep the terminal ticket outstanding without touching microphone or
        // provider adapters. The real dictation entry must reject this claim.
        coordinator.start_dictation().await.unwrap();
        assert_eq!(
            coordinator.inner.session.state.lock().phase,
            SessionPhase::Idle
        );
        finish_qa_terminal_cleanup(&coordinator.inner, terminal.cleanup);
    }

    #[tokio::test]
    async fn dictation_processing_excludes_the_qa_recording_entry_point() {
        let coordinator = Coordinator::new();
        coordinator.inner.session.state.lock().phase = SessionPhase::Processing;
        coordinator.inner.qa.qa_state.lock().open_panel(None);
        begin_qa_session(&coordinator.inner).await.unwrap();
        assert_eq!(coordinator.inner.qa.qa_state.lock().phase(), QaPhase::Idle);
    }

    #[tokio::test]
    async fn starting_dictation_cancel_waits_for_native_release_before_qa_admission() {
        let coordinator = Coordinator::new();
        let id = {
            let mut state = coordinator.inner.session.state.lock();
            begin_session_state(&mut state, Some(7), None).unwrap()
        };
        coordinator.inner.qa.qa_state.lock().open_panel(None);
        // Stand in for Dictation's in-flight Recorder::start, which has no
        // installed recorder slot yet. Cancellation must wait for its owner.
        let operation = coordinator.inner.native_recorder_operation.lock();
        let (finished_tx, finished_rx) = mpsc::channel();
        let task_coordinator = Coordinator {
            inner: Arc::clone(&coordinator.inner),
        };
        let task = std::thread::spawn(move || {
            task_coordinator.cancel_dictation();
            finished_tx.send(()).unwrap();
        });
        let deadline = Instant::now() + std::time::Duration::from_secs(2);
        while !coordinator.inner.session.state.lock().cancelled {
            assert!(Instant::now() < deadline, "cancellation must be admitted");
            std::thread::yield_now();
        }
        assert_eq!(
            coordinator.dictation_phase_for_cli(),
            SessionPhase::Starting
        );
        coordinator.cancel_dictation();
        begin_qa_session(&coordinator.inner).await.unwrap();
        assert_eq!(coordinator.inner.qa.qa_state.lock().phase(), QaPhase::Idle);
        assert!(finished_rx.try_recv().is_err());

        drop(operation);
        finished_rx
            .recv_timeout(std::time::Duration::from_secs(2))
            .unwrap();
        task.join().unwrap();
        assert_eq!(coordinator.dictation_phase_for_cli(), SessionPhase::Idle);
        let qa_id = coordinator
            .inner
            .qa
            .qa_state
            .lock()
            .begin_recording(None)
            .unwrap();
        super::super::dictation_session::finish_starting_session(&coordinator.inner, id).await;
        let qa = coordinator.inner.qa.qa_state.lock();
        assert_eq!(qa.session_id(), qa_id);
        assert_eq!(qa.phase(), QaPhase::Starting);
        assert_eq!(coordinator.dictation_phase_for_cli(), SessionPhase::Idle);
    }

    #[tokio::test]
    async fn starting_dictation_error_keeps_qa_out_until_native_release() {
        let coordinator = Coordinator::new();
        let id = {
            let mut state = coordinator.inner.session.state.lock();
            begin_session_state(&mut state, None, None).unwrap()
        };
        coordinator.inner.qa.qa_state.lock().open_panel(None);
        let operation = coordinator.inner.native_recorder_operation.lock();
        let (finished_tx, finished_rx) = mpsc::channel();
        let task_inner = Arc::clone(&coordinator.inner);
        let task = std::thread::spawn(move || {
            super::super::dictation_session::abort_recording_with_error(
                &task_inner,
                id,
                "device failed during startup".into(),
            );
            finished_tx.send(()).unwrap();
        });
        let deadline = Instant::now() + std::time::Duration::from_secs(2);
        while !coordinator.inner.session.state.lock().cancelled {
            assert!(
                Instant::now() < deadline,
                "error must acquire cleanup ownership"
            );
            std::thread::yield_now();
        }
        coordinator.cancel_dictation();
        begin_qa_session(&coordinator.inner).await.unwrap();
        assert_eq!(
            coordinator.dictation_phase_for_cli(),
            SessionPhase::Starting
        );
        assert_eq!(coordinator.inner.qa.qa_state.lock().phase(), QaPhase::Idle);
        assert!(finished_rx.try_recv().is_err());
        drop(operation);
        finished_rx
            .recv_timeout(std::time::Duration::from_secs(2))
            .unwrap();
        task.join().unwrap();
        assert_eq!(coordinator.dictation_phase_for_cli(), SessionPhase::Idle);
        assert!(coordinator
            .inner
            .qa
            .qa_state
            .lock()
            .begin_recording(None)
            .is_some());
    }

    #[tokio::test]
    async fn dictation_stop_waits_for_native_release_even_after_the_slot_was_taken() {
        let coordinator = Coordinator::new();
        {
            let mut state = coordinator.inner.session.state.lock();
            let id = begin_session_state(&mut state, None, None).unwrap();
            assert_eq!(
                finish_starting_session_state(&mut state, id),
                BeginOutcome::Started
            );
        }
        coordinator.inner.qa.qa_state.lock().open_panel(None);
        // Another stop has already taken the native recorder and is joining
        // it. An empty slot must not let end_session release Idle early.
        let operation = coordinator.inner.native_recorder_operation.lock();
        let (finished_tx, finished_rx) = mpsc::channel();
        let task_coordinator = Coordinator {
            inner: Arc::clone(&coordinator.inner),
        };
        let task = std::thread::spawn(move || {
            let runtime = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap();
            runtime.block_on(task_coordinator.stop_dictation()).unwrap();
            finished_tx.send(()).unwrap();
        });
        let deadline = Instant::now() + std::time::Duration::from_secs(2);
        while coordinator.dictation_phase_for_cli() != SessionPhase::Processing {
            assert!(Instant::now() < deadline, "stop must enter Processing");
            std::thread::yield_now();
        }
        begin_qa_session(&coordinator.inner).await.unwrap();
        assert_eq!(coordinator.inner.qa.qa_state.lock().phase(), QaPhase::Idle);
        assert!(finished_rx.try_recv().is_err());
        drop(operation);
        finished_rx
            .recv_timeout(std::time::Duration::from_secs(2))
            .unwrap();
        task.join().unwrap();
        assert_eq!(coordinator.dictation_phase_for_cli(), SessionPhase::Idle);
    }

    #[tokio::test]
    async fn microphone_preview_rejects_every_active_dictation_phase() {
        for phase in [
            SessionPhase::Starting,
            SessionPhase::Listening,
            SessionPhase::Processing,
            SessionPhase::Inserting,
        ] {
            let coordinator = Coordinator::new();
            coordinator.inner.session.state.lock().phase = phase;
            let error = coordinator
                .start_microphone_level_monitor(String::new())
                .await
                .unwrap_err();
            assert_eq!(
                error,
                "Microphone preview is unavailable during a voice session"
            );
            assert!(coordinator.inner.microphone_preview.lock().is_none());
            assert_eq!(coordinator.dictation_phase_for_cli(), phase);
        }
    }

    #[tokio::test]
    async fn microphone_preview_rejects_every_active_qa_phase() {
        for phase in [
            QaPhase::Starting,
            QaPhase::Recording,
            QaPhase::Processing,
            QaPhase::Finishing,
        ] {
            let coordinator = Coordinator::new();
            {
                let mut state = coordinator.inner.qa.qa_state.lock();
                state.open_panel(None);
                let id = state.begin_recording(None).unwrap();
                if phase != QaPhase::Starting {
                    assert_eq!(state.finish_starting(id), QaStartupOutcome::Started);
                }
                if matches!(phase, QaPhase::Processing | QaPhase::Finishing) {
                    assert_eq!(state.begin_processing(), Some(id));
                }
                if phase == QaPhase::Finishing {
                    state.begin_terminal(id, QaOutcome::Cancelled).unwrap();
                }
            }
            let error = coordinator
                .start_microphone_level_monitor(String::new())
                .await
                .unwrap_err();
            assert_eq!(
                error,
                "Microphone preview is unavailable during a voice session"
            );
            assert!(coordinator.inner.microphone_preview.lock().is_none());
            assert_eq!(coordinator.inner.qa.qa_state.lock().phase(), phase);
        }
    }

    #[tokio::test]
    async fn microphone_preview_stop_retains_the_owner_until_the_audio_thread_exits() {
        let coordinator = Coordinator::new();
        let (stop_tx, stop_rx) = mpsc::channel();
        let (exit_tx, exit_rx) = mpsc::channel();
        *coordinator.inner.microphone_preview.lock() =
            Some(Recorder::controlled_test_recorder(stop_tx, exit_rx));
        let (finished_tx, finished_rx) = mpsc::channel();
        let task_coordinator = Coordinator {
            inner: Arc::clone(&coordinator.inner),
        };
        let task = std::thread::spawn(move || {
            let runtime = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap();
            runtime
                .block_on(task_coordinator.stop_microphone_level_monitor())
                .unwrap();
            finished_tx.send(()).unwrap();
        });
        stop_rx
            .recv_timeout(std::time::Duration::from_secs(2))
            .unwrap();
        assert!(coordinator.inner.microphone_preview.lock().is_none());
        assert!(coordinator
            .inner
            .native_recorder_operation
            .try_lock()
            .is_none());
        assert!(finished_rx.try_recv().is_err());
        exit_tx.send(()).unwrap();
        finished_rx
            .recv_timeout(std::time::Duration::from_secs(2))
            .unwrap();
        task.join().unwrap();
        assert!(coordinator
            .inner
            .native_recorder_operation
            .try_lock()
            .is_some());
    }

    #[tokio::test]
    async fn idle_microphone_preview_without_an_app_fails_before_native_start() {
        let coordinator = Coordinator::new();
        assert_eq!(
            coordinator
                .start_microphone_level_monitor(String::new())
                .await
                .unwrap_err(),
            "Microphone preview requires the desktop application"
        );
        assert!(coordinator.inner.microphone_preview.lock().is_none());
        assert_eq!(coordinator.dictation_phase_for_cli(), SessionPhase::Idle);
        assert_eq!(coordinator.inner.qa.qa_state.lock().phase(), QaPhase::Idle);
    }
}
