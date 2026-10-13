use super::resources::*;
use super::*;
use crate::asr_provider::FinalizeError as AsrFinalizeError;
use crate::correction::apply_correction_rules;
use crate::insert_session::{InsertSessionGuard, InsertSessionOwner, ShortcutGlobalState};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::Manager;

/// Claim the Insert Session for dictation output (streaming or one-shot).
///
/// Single seam for both delivery paths so exclusivity policy stays local.
pub(super) fn claim_dictation_insert_session(
    state: &ShortcutGlobalState,
) -> Result<InsertSessionGuard<'_>, String> {
    InsertSessionGuard::new(state, InsertSessionOwner::Dictation)
}

/// Emit error capsule, restore IME session, set phase to Idle, schedule capsule hide.
pub(crate) fn abort_dictation_with_error(
    inner: &Arc<Inner>,
    session_id: SessionId,
    elapsed: u64,
    message: String,
) {
    if inner.session.state.lock().session_id != session_id {
        return;
    }
    emit_capsule(
        inner,
        CapsuleState::Error,
        0.0,
        elapsed,
        Some(message),
        None,
    );
    restore_prepared_windows_ime_session(inner, session_id);
    set_phase_idle_if_session_matches(inner, session_id);
    schedule_capsule_idle(inner, CAPSULE_AUTO_HIDE_DELAY_MS);
}

pub(crate) async fn end_session(inner: &Arc<Inner>) -> Result<(), String> {
    let current_session_id = {
        let mut state = inner.session.state.lock();
        let Some(session_id) = start_processing_if_listening(&mut state) else {
            return Ok(());
        };
        session_id
    };

    let elapsed = inner.session.state.lock().started_at.elapsed().as_millis() as u64;
    emit_capsule(inner, CapsuleState::Transcribing, 0.0, elapsed, None, None);

    stop_recorder_for_session(inner, current_session_id);

    let asr = match take_asr_for_session(inner, current_session_id) {
        Some(a) => a,
        None => {
            restore_prepared_windows_ime_session(inner, current_session_id);
            inner.session.state.lock().phase = SessionPhase::Idle;
            return Ok(());
        }
    };

    let mut raw = match asr.finish().await {
        Ok(r) => r,
        Err(AsrFinalizeError::Failed(e)) => {
            abort_dictation_with_error(
                inner,
                current_session_id,
                elapsed,
                format!("Recognition failed: {e}"),
            );
            return Err(e);
        }
        Err(AsrFinalizeError::Timeout(msg)) => {
            abort_dictation_with_error(
                inner,
                current_session_id,
                elapsed,
                "Recognition timeout".to_string(),
            );
            return Err(msg.to_string());
        }
    };

    if inner.session.state.lock().cancelled {
        log::info!("[coord] cancel detected after ASR — discarding transcript");
        restore_prepared_windows_ime_session(inner, current_session_id);
        {
            let mut state = inner.session.state.lock();
            state.phase = SessionPhase::Idle;
            state.focus_target = None;
        }
        return Ok(());
    }

    #[cfg(any(debug_assertions, test))]
    if raw.text.trim().is_empty() {
        if let Some(debug_text) = debug_transcript_override_text() {
            log::info!(
                "[coord] using debug transcript override (chars={})",
                debug_text.chars().count()
            );
            raw.text = debug_text;
        }
    }

    if raw.text.trim().is_empty() {
        let session = DictationSession {
            id: current_session_id.to_string(),
            created_at: Utc::now().to_rfc3339(),
            raw_transcript: raw.text.clone(),
            final_text: String::new(),
            mode: inner.stores.prefs.get().default_mode,
            style_pack_id: None,
            translation_active: false,
            polish_source: None,
            app_bundle_id: None,
            app_name: None,
            insert_status: InsertStatus::Failed,
            error_code: Some("emptyTranscript".to_string()),
            duration_ms: Some(raw.duration_ms),
            dictionary_entry_count: Some(enabled_phrases(inner).len() as u32),
            has_audio_recording: Some(inner.session.audio_archive_active.load(Ordering::Relaxed)),
        };
        let prefs_snapshot = inner.stores.prefs.get();
        if let Err(e) = inner.stores.history.append_with_retention(
            session,
            prefs_snapshot.history_retention_days,
            prefs_snapshot.history_max_entries,
        ) {
            log::error!("[coord] history append failed: {e}");
        }
        abort_dictation_with_error(
            inner,
            current_session_id,
            elapsed,
            "No speech detected".to_string(),
        );
        return Err("ASR returned empty transcript".to_string());
    }

    let correction_rules = match inner.stores.correction_rules.list() {
        Ok(rules) => rules,
        Err(e) => {
            log::warn!("[coord] load correction rules failed: {e}; continue without correction");
            Vec::new()
        }
    };
    let front_app = inner.session.state.lock().front_app.clone();
    if !correction_rules.is_empty() {
        let corrected = apply_correction_rules(&raw.text, &correction_rules);
        if corrected != raw.text {
            log::info!(
                "[coord] correction rules adjusted raw transcript ({} → {} chars)",
                raw.text.chars().count(),
                corrected.chars().count()
            );
            raw.text = corrected;
        }
    }

    emit_capsule(inner, CapsuleState::Polishing, 0.0, elapsed, None, None);

    let (prefs, pack) = inner
        .stores
        .style_packs
        .active_snapshot(&inner.stores.prefs);
    let pack = match pack {
        Ok(pack) => pack,
        Err(error) => {
            log::warn!(
                "[coord] active style pack unavailable, falling back to builtin light: {error}"
            );
            crate::types::builtin_style_pack_for_mode(PolishMode::Light)
        }
    };
    let mode = pack.base_mode;
    let hotword_strs = enabled_phrases(inner);
    let output_language_variants = prefs.output_language_variants.clone();
    let style_system_prompt = pack.prompt.clone();
    let raw_uses_llm = mode == PolishMode::Raw && super::raw_style_pack_uses_llm(&pack);
    let translation_target = prefs.translation_target_language.trim().to_string();
    let translation_active = inner
        .session
        .translation_modifier_seen
        .load(Ordering::SeqCst)
        && !translation_target.is_empty();
    log::info!(
        "[style-pack] runtime dispatch session_id={} active_pack={} kind={:?} mode={:?} raw_chars={} prompt_chars={} raw_uses_llm={} translation_active={} hotwords={} output_language_variants={:?}",
        current_session_id,
        pack.id,
        pack.kind,
        mode,
        raw.text.chars().count(),
        style_system_prompt.chars().count(),
        raw_uses_llm,
        translation_active,
        hotword_strs.len(),
        output_language_variants
    );
    let polish_context_window_minutes = prefs.polish_context_window_minutes;
    let prior_turns: Vec<(String, String)> = if (translation_active
        || mode != PolishMode::Raw
        || raw_uses_llm)
        && polish_context_window_minutes > 0
    {
        match inner
            .stores
            .history
            .recent_within_minutes(polish_context_window_minutes)
        {
            Ok(sessions) => eligible_polish_context_turns(sessions, &pack.id, translation_active),
            Err(e) => {
                log::warn!("[coord] fetch polish context failed: {e}; fall back to single-turn");
                Vec::new()
            }
        }
    } else {
        Vec::new()
    };
    let streaming_eligible = streaming_insert_eligible(
        prefs.streaming_insert,
        translation_active,
        mode,
        raw_uses_llm,
    );
    log::info!(
        "[coord] polish dispatch: translation={translation_active} mode={mode:?} streaming_eligible={streaming_eligible}"
    );

    let mut polish_source: Option<String> = None;
    let mut streaming_insert_session_error = None;
    let (polished, polish_error, already_streamed) = if translation_active {
        log::info!(
            "[coord] translation mode → target=\u{300C}{}\u{300D} front_app={:?}",
            translation_target,
            front_app
        );
        let (p, src, e) = polish_and_translate_or_passthrough(
            &inner.stores.prefs,
            &raw,
            &translation_target,
            mode,
            &hotword_strs,
            front_app.as_deref(),
            &prior_turns,
        )
        .await;
        polish_source = src;
        (p, e, false)
    } else if streaming_eligible {
        match run_streaming_polish(
            inner,
            current_session_id,
            &raw,
            mode,
            &hotword_strs,
            &style_system_prompt,
            &output_language_variants,
            front_app.as_deref(),
            &prior_turns,
        )
        .await
        {
            Ok(result) => result,
            Err(reason) => {
                streaming_insert_session_error = Some(reason);
                (String::new(), None, true)
            }
        }
    } else {
        let (p, e) = polish_or_passthrough(
            &inner.stores.prefs,
            &raw,
            mode,
            &hotword_strs,
            &style_system_prompt,
            &output_language_variants,
            front_app.as_deref(),
            &prior_turns,
        )
        .await;
        (p, e, false)
    };

    let polished = finalize_polished_text(
        polished,
        translation_active,
        mode,
        &polish_error,
        output_language_variants.get("zh").map(String::as_str),
        &correction_rules,
        already_streamed,
    );
    let proceed_to_insert = {
        let mut state = inner.session.state.lock();
        if state.session_id != current_session_id {
            return Ok(());
        }
        if state.cancelled && !already_streamed {
            state.phase = SessionPhase::Idle;
            false
        } else {
            state.phase = SessionPhase::Inserting;
            true
        }
    };
    if !proceed_to_insert {
        log::info!(
            "[coord] cancel detected before insert — discarding output (chars={})",
            polished.chars().count()
        );
        restore_prepared_windows_ime_session(inner, current_session_id);
        return Ok(());
    }

    #[cfg(target_os = "windows")]
    let focus_target = inner.session.state.lock().focus_target;
    #[cfg(target_os = "macos")]
    let focus_target = inner.session.state.lock().streaming_target.clone();
    let prefs = inner.stores.prefs.get();
    let allow_non_tsf_insertion_fallback = prefs.allow_non_tsf_insertion_fallback;
    #[cfg(target_os = "windows")]
    let mut unicode_interruption = None;
    let (status, focus_ready_for_paste, insert_session_error) = if already_streamed {
        log::info!(
            "[coord] insertion skipped: {} chars already streamed via unicode_keystroke (polish_error={:?})",
            polished.chars().count(),
            polish_error
        );
        let status = if polished.is_empty() {
            InsertStatus::Failed
        } else {
            InsertStatus::Inserted
        };
        (status, true, None)
    } else {
        let app = inner.app.lock().clone();
        let result = if let Some(app) = app.as_ref() {
            let insert_state = app.state::<ShortcutGlobalState>();
            let insert_result = match claim_dictation_insert_session(&insert_state) {
                Ok(_guard) => {
                    #[cfg(target_os = "windows")]
                    let focus_ready_for_paste = restore_focus_target_if_possible(focus_target);
                    #[cfg(target_os = "macos")]
                    let focus_ready_for_paste =
                        restore_dictation_target_if_possible(focus_target.as_ref()).await;
                    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
                    let focus_ready_for_paste = false;
                    let status = if focus_ready_for_paste {
                        #[cfg(target_os = "windows")]
                        {
                            let ime_target = capture_ime_submit_target();
                            let target = inner.session.state.lock().streaming_target.clone();
                            let (status, interruption) = insert_with_windows_ime_first(
                                inner,
                                current_session_id,
                                &polished,
                                allow_non_tsf_insertion_fallback,
                                ime_target,
                                target.as_ref(),
                            )
                            .await;
                            unicode_interruption = interruption;
                            status
                        }
                        #[cfg(not(target_os = "windows"))]
                        {
                            crate::insertion::insert(&polished, prefs.paste_shortcut)
                        }
                    } else {
                        log::warn!(
                            "[coord] original insertion target is not foreground; copied output without paste"
                        );
                        if allow_non_tsf_insertion_fallback {
                            crate::insertion::copy_fallback(&polished)
                        } else {
                            InsertStatus::Failed
                        }
                    };
                    restore_prepared_windows_ime_session(inner, current_session_id);
                    Ok((status, focus_ready_for_paste))
                }
                Err(reason) => Err(reason),
            };
            insert_result
        } else {
            Err("Insert session is unavailable".to_string())
        };
        match result {
            Ok((status, focus_ready_for_paste)) => (status, focus_ready_for_paste, None),
            Err(reason) => {
                log::warn!("[coord] dictation insertion skipped: {reason}");
                (InsertStatus::Failed, false, Some(reason))
            }
        }
    };
    if already_streamed || insert_session_error.is_some() {
        restore_prepared_windows_ime_session(inner, current_session_id);
    }
    let insert_session_error = insert_session_error.or(streaming_insert_session_error);
    #[cfg(target_os = "windows")]
    let polished = match unicode_interruption.as_ref() {
        Some(error) => polished.chars().take(error.sent_chars).collect::<String>(),
        None => polished,
    };
    let inserted_chars = if insert_session_error.is_some() {
        0
    } else {
        polished.chars().count() as u32
    };

    let total_hits: u64 = match inner.stores.vocab.record_hits(&polished) {
        Ok(n) => n,
        Err(e) => {
            log::error!("[coord] record_hits failed: {e}");
            0
        }
    };
    if total_hits > 0 {
        if let Some(app) = inner.app.lock().clone() {
            let _ = app.emit(crate::events::VOCAB_UPDATED, total_hits);
        }
    }

    let error_code = dictation_error_code(
        status,
        polish_error.is_some(),
        focus_ready_for_paste,
        allow_non_tsf_insertion_fallback,
        insert_session_error.is_some(),
    )
    .map(str::to_string);
    #[cfg(target_os = "windows")]
    let error_code = if unicode_interruption.is_some() {
        Some("unicodeInsertionStopped".to_string())
    } else {
        error_code
    };
    let tsf_required_insert_failed = error_code.as_deref() == Some("windowsImeTsfRequired");

    let history_session_id = current_session_id.to_string();
    let history_created_at = Utc::now().to_rfc3339();
    let prefs_snapshot = inner.stores.prefs.get();
    let session = DictationSession {
        id: history_session_id.clone(),
        created_at: history_created_at.clone(),
        raw_transcript: raw.text.clone(),
        final_text: polished.clone(),
        mode,
        style_pack_id: Some(pack.id.clone()),
        translation_active,
        polish_source,
        app_bundle_id: None,
        app_name: None,
        insert_status: status,
        error_code,
        duration_ms: Some(raw.duration_ms),
        dictionary_entry_count: Some(total_hits.min(u32::MAX as u64) as u32),
        has_audio_recording: Some(inner.session.audio_archive_active.load(Ordering::Relaxed)),
    };
    let history_save_error = inner
        .stores
        .history
        .append_with_retention(
            session,
            prefs_snapshot.history_retention_days,
            prefs_snapshot.history_max_entries,
        )
        .err();
    if let Some(error) = &history_save_error {
        log::error!("[coord] history append failed: {error}");
    }
    #[cfg(target_os = "windows")]
    let insert_session_error =
        insert_session_error.or_else(|| unicode_interruption.map(|error| error.reason));
    let done_message = if let Some(reason) = insert_session_error {
        Some(reason)
    } else if already_streamed && polish_error.is_some() {
        Some(
            if polished.is_empty() {
                "Insertion stopped before any text was sent"
            } else {
                "Insertion stopped; partial text was sent"
            }
            .to_string(),
        )
    } else if tsf_required_insert_failed {
        Some("TSF insertion failed, non-TSF fallback disabled".to_string())
    } else {
        default_done_message(status, polish_error.is_some())
    };

    let done_message = if history_save_error.is_some() {
        Some(match done_message {
            Some(message) => {
                format!("{message}; history could not be saved. Check History in settings")
            }
            None => "History could not be saved. Check History in settings".into(),
        })
    } else {
        done_message
    };

    emit_capsule(
        inner,
        CapsuleState::Done,
        0.0,
        elapsed,
        done_message,
        Some(inserted_chars),
    );

    {
        let mut state = inner.session.state.lock();
        state.phase = SessionPhase::Idle;
        state.focus_target = None;
    }
    let now = std::time::Instant::now();
    *inner.session.session_cooldown_until.lock() =
        Some(now + std::time::Duration::from_millis(POST_SESSION_COOLDOWN_MS));
    schedule_capsule_idle(inner, CAPSULE_AUTO_HIDE_DELAY_MS);

    Ok(())
}

#[cfg(test)]
mod regression_tests {
    use super::*;

    #[tokio::test]
    async fn empty_transcript_history_must_keep_recording_session_id() {
        let coordinator = Coordinator::new();
        let inner = &coordinator.inner;
        let session_id = Uuid::new_v4();
        {
            let mut state = inner.session.state.lock();
            state.session_id = session_id;
            state.phase = SessionPhase::Listening;
        }
        let provider = crate::asr_provider::active_from_snapshot(
            "whisper".into(),
            &crate::persistence::CredentialsSnapshot {
                asr_endpoint: Some("http://127.0.0.1:9".into()),
                asr_model: Some("isolated-test".into()),
                ..Default::default()
            },
        )
        .unwrap();
        // Empty batch ASR returns locally without any HTTP request.
        *inner.session.asr.lock() =
            Some(SessionResource::new(session_id, provider.begin(Vec::new())));
        inner
            .session
            .audio_archive_active
            .store(true, Ordering::Relaxed);
        let archive_path =
            crate::persistence::recording_path_for_session(&session_id.to_string()).unwrap();
        let wav = crate::asr::wav::encode_wav_16k_mono(&[0; 160]);
        std::fs::write(&archive_path, &wav).unwrap();
        assert_eq!(
            end_session(inner).await.unwrap_err(),
            "ASR returned empty transcript"
        );
        let entry = inner
            .stores
            .history
            .list()
            .unwrap()
            .into_iter()
            .find(|entry| {
                entry.id == session_id.to_string()
                    || entry.error_code.as_deref() == Some("emptyTranscript")
            })
            .unwrap();
        let actual = crate::commands::history::read_audio_recording(session_id.to_string()).await;
        let history = crate::commands::history::read_audio_recording(entry.id.clone()).await;
        assert_eq!(actual.unwrap(), wav);
        assert_eq!(entry.has_audio_recording, Some(true));
        assert_eq!(
            entry.id,
            session_id.to_string(),
            "empty transcript history must link to its actual recording"
        );
        assert_eq!(history.unwrap(), wav);
    }
}
