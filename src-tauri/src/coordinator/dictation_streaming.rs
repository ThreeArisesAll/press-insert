use crate::insert_session::{
    ForegroundWindowInfo, InsertSessionGuard, InsertSessionOwner, ShortcutGlobalState,
};
use std::collections::HashMap;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use tauri::Manager;

use crate::correction::apply_correction_rules;

use super::*;

const STREAMING_INSERT_FLUSH_INTERVAL: std::time::Duration = std::time::Duration::from_millis(12);

/// Runs the streaming polish path (opt-in, cross-platform).
///
/// Platform differences:
/// - **macOS**: `switch_to_ascii` switches to ABC input source (avoids CJK/Japanese IME intercepting
///   Unicode events), `restore_input_source` switches back at session end. `type_unicode_chunk` uses
///   CGEvent FFI.
/// - **Windows**: `switch_to_ascii` is a no-op (SendInput Unicode bypasses TSF);
///   `type_unicode_chunk` uses `SendInput(KEYEVENTF_UNICODE)`.
///
/// General flow:
/// 1. `switch_to_ascii` (macOS) / no-op (others); if it fails, fall back to one-shot `polish_or_passthrough`.
/// 2. Spawn a `spawn_blocking` background task to receive SSE deltas from mpsc, merge by 12ms flush
///    window, then call `type_unicode_chunk` to simulate keyboard events to the cursor. Serial and
///    ordered, with session and target checks between bounded native batches.
/// 3. Call `polish_or_passthrough_streaming`, `on_delta` pushes chunks into mpsc.
/// 4. Stream end → drain pending deltas; cancellation / target drift → discard pending deltas
///    → `restore_input_source` restores user's original input source (only meaningful on macOS,
///    no-op on other platforms).
/// 5. Return `Ok((polished, polish_error, already_streamed))`:
///    - Success: `(text, None, true)` — characters are already on screen, caller should skip
///      `inserter.insert`
///    - Failure: `(raw_text, Some(reason), false)` — streaming process error, caller falls back
///      to raw one-shot
///    - Unsupported: `run_streaming_polish` internally calls `polish_or_passthrough` transparently
///    - Session conflict: return `Err(reason)` without touching focus or clipboard
///
/// **Not done in streaming path**: `apply_chinese_script_variant` / `apply_correction_rules`
/// were skipped in v1 — characters are already flowing and landing, hard to roll back. If needed,
/// only disabling the toggle to use the one-shot path can help.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn run_streaming_polish(
    inner: &Arc<Inner>,
    session_id: SessionId,
    raw: &RawTranscript,
    mode: PolishMode,
    hotwords: &[String],
    style_system_prompt: &str,
    output_language_variants: &HashMap<String, String>,
    front_app: Option<&str>,
    prior_turns: &[(String, String)],
) -> Result<(String, Option<String>, bool), String> {
    log::info!(
        "[coord] streaming_insert path ENTER (raw_chars={})",
        raw.text.chars().count()
    );

    macro_rules! one_shot {
        () => {
            polish_or_passthrough(
                &inner.stores.prefs,
                raw,
                mode,
                hotwords,
                style_system_prompt,
                output_language_variants,
                front_app,
                prior_turns,
            )
            .await
        };
    }

    let app = inner.app.lock().clone();
    let Some(app) = app else {
        log::warn!("[coord] streaming_insert: no AppHandle in Inner; fall back to one-shot");
        let (p, e) = one_shot!();
        return Ok((p, e, false));
    };

    let target = inner.session.state.lock().streaming_target.clone();
    let insert_state = app.state::<ShortcutGlobalState>();
    let _insert_guard = match InsertSessionGuard::new(&insert_state, InsertSessionOwner::Dictation)
    {
        Ok(guard) => guard,
        Err(reason) => return Err(reason),
    };
    if !streaming_session_is_active(&inner.session.state.lock(), session_id)
        || !streaming_target_matches(
            target.as_ref(),
            &crate::shortcut::get_foreground_window_info_internal(),
        )
    {
        restore_prepared_windows_ime_session(inner, session_id);
        return Ok((
            String::new(),
            Some("Streaming insertion target is no longer active".into()),
            true,
        ));
    }

    // 1. Switch to ABC input source. On failure, degrade — on the streaming path CJK IME
    // interception is not a recoverable error.
    log::info!("[coord] streaming_insert: switching input source to ABC");
    let prev_ime = match crate::unicode_keystroke::switch_to_ascii(&app).await {
        Ok(prev) => {
            log::info!(
                "[coord] streaming_insert: switched to ABC (had_previous={})",
                prev.is_some()
            );
            prev
        }
        Err(e) => {
            log::warn!(
                "[coord] streaming_insert: switch_to_ascii failed: {e}; fall back to one-shot"
            );
            let (p, err) = one_shot!();
            return Ok((p, err, false));
        }
    };

    // 2. Spawn typer background task: receive deltas from mpsc, call type_unicode_chunk serially.
    // Simultaneously accumulate typed_text: content actually on screen, used for (a) consistency
    // between history and what user actually sees when SSE fails mid-stream; (b) pr-agent #412
    // feedback "saved output diverges from what the user actually sees".
    let (tx, rx) = std::sync::mpsc::channel::<String>();
    let interrupted = Arc::new(AtomicBool::new(false));
    let interrupted_for_typer = Arc::clone(&interrupted);
    let inner_for_typer = Arc::clone(inner);
    let typer_handle = tokio::task::spawn_blocking(move || {
        drain_streaming_insert_deltas_with(rx, STREAMING_INSERT_FLUSH_INTERVAL, |pending, typed| {
            flush_guarded_streaming_buffer(
                pending,
                typed,
                || {
                    let active = streaming_session_is_active(
                        &inner_for_typer.session.state.lock(),
                        session_id,
                    ) && streaming_target_matches(
                        target.as_ref(),
                        &crate::shortcut::get_foreground_window_info_internal(),
                    );
                    if !active {
                        interrupted_for_typer.store(true, Ordering::SeqCst);
                    }
                    active
                },
                crate::unicode_keystroke::type_unicode_chunk,
            )
        })
    });

    // 3. Call streaming polish, on_delta pushes to mpsc; should_cancel checks dictation cancel flag.
    let inner_for_cancel = Arc::clone(inner);
    let interrupted_for_cancel = Arc::clone(&interrupted);
    let should_cancel = move || {
        interrupted_for_cancel.load(Ordering::SeqCst)
            || !streaming_session_is_active(&inner_for_cancel.session.state.lock(), session_id)
    };
    let outcome = polish_or_passthrough_streaming(
        &inner.stores.prefs,
        raw,
        mode,
        hotwords,
        style_system_prompt,
        output_language_variants,
        front_app,
        prior_turns,
        move |delta: &str| {
            let _ = tx.send(delta.to_string());
        },
        should_cancel,
    )
    .await;
    // tx has been moved into the on_delta closure; when the closure drops as
    // polish_or_passthrough_streaming returns, the typer's blocking_recv gets None and exits naturally.

    // 4. Wait for typer to drain its buffer, get the full text actually typed + first failure reason.
    let (typed_text, typer_failure) = typer_handle.await.unwrap_or_else(|e| {
        log::error!("[coord] streaming_insert: typer task join failed: {e}");
        (String::new(), Some(format!("typer join: {e}")))
    });
    let typed_chars = typed_text.chars().count();
    log::info!("[coord] streaming_insert: typer drained, typed {typed_chars} chars");

    // 5. Regardless of stream success, restore user's original input source.
    log::info!("[coord] streaming_insert: restoring input source");
    if let Err(e) = crate::unicode_keystroke::restore_input_source(&app, prev_ime).await {
        log::warn!("[coord] streaming_insert: restore_input_source failed: {e}");
    } else {
        log::info!("[coord] streaming_insert: input source restored");
    }

    // A safety stop never retries the full text through the one-shot inserter, even if
    // it happened before the first character. History retains exactly the sent prefix.
    if interrupted.load(Ordering::SeqCst) {
        restore_prepared_windows_ime_session(inner, session_id);
        return Ok((typed_text, typer_failure, true));
    }

    // 6. Translate outcome to (polished, polish_error, already_streamed).
    let result = match outcome {
        StreamingPolishOutcome::Streamed(text) => {
            log::info!(
                "[coord] streaming_insert SUCCESS: polished_chars={} typed_chars={} typer_err={:?}",
                text.chars().count(),
                typed_chars,
                typer_failure
            );
            let (final_text, polish_err, already_streamed) =
                complete_streaming_polish(text, typed_text, typer_failure);
            if !already_streamed {
                log::warn!(
                    "[coord] streaming_insert: no chars typed; falling back to one-shot inserter"
                );
                return Ok((final_text, polish_err, false));
            }
            // Write final_text back to clipboard (enabled by default, works on macOS/Windows).
            if inner.stores.prefs.get().streaming_insert_save_clipboard {
                match arboard::Clipboard::new().and_then(|mut cb| cb.set_text(final_text.clone())) {
                    Ok(()) => log::info!(
                        "[coord] streaming_insert: final text written to clipboard ({} chars)",
                        final_text.chars().count()
                    ),
                    Err(e) => {
                        log::warn!("[coord] streaming_insert: clipboard write failed: {e}")
                    }
                }
            } else {
                log::info!("[coord] streaming_insert: clipboard save skipped (pref off)");
            }
            (final_text, polish_err, true)
        }
        StreamingPolishOutcome::UnsupportedFallback => {
            log::info!(
                "[coord] streaming_insert: dispatch reported unsupported, fall back to one-shot"
            );
            let (p, e) = one_shot!();
            (p, e, false)
        }
        StreamingPolishOutcome::Failed(reason) => {
            log::warn!(
                "[coord] streaming_insert FAILED: {reason}; typed {typed_chars} chars before failure"
            );
            // Streaming failed but some chars were already typed: the user's screen has partial
            // polish. History should match the screen — record typed_text instead of raw.text,
            // otherwise saved content diverges from what the user actually saw (pr-agent #412
            // "Wrong final text" feedback).
            // When nothing was streamed, typed_text is an empty string, fall back to raw one-shot.
            if typed_chars > 0 {
                (
                    typed_text,
                    Some(format!(
                        "streaming polish failed mid-stream after {typed_chars} chars: {reason}"
                    )),
                    true,
                )
            } else {
                (raw.text.clone(), Some(reason), false)
            }
        }
    };
    if result.2 {
        restore_prepared_windows_ime_session(inner, session_id);
    }
    Ok(result)
}

pub(crate) fn complete_streaming_polish(
    polished_text: String,
    typed_text: String,
    typer_failure: Option<String>,
) -> (String, Option<String>, bool) {
    // No deltas reached the target: the existing one-shot inserter can still
    // deliver a completed-only response or recover from a first-character failure.
    if typed_text.is_empty() {
        return (polished_text, typer_failure, false);
    }
    // Provider cleanup happens after deltas have landed. Preserve the sent
    // text for history and clipboard rather than rewriting it after insertion.
    (
        typed_text,
        typer_failure.map(|reason| format!("typing partially failed: {reason}")),
        true,
    )
}

fn streaming_session_is_active(
    state: &crate::coordinator_state::SessionState,
    id: SessionId,
) -> bool {
    state.session_id == id && !state.cancelled && state.phase == SessionPhase::Processing
}

fn streaming_target_matches(
    target: Option<&ForegroundWindowInfo>,
    current: &ForegroundWindowInfo,
) -> bool {
    let Some(target) = target else {
        return false;
    };
    // Unlike application activation, streaming must not follow a switch to another
    // window of the same app. macOS focus_handle includes its window number.
    #[cfg(target_os = "macos")]
    if target.focus_handle.is_none() {
        return false;
    }
    let expected = target
        .focus_handle
        .as_deref()
        .or(target.window_handle.as_deref());
    let actual = if target.focus_handle.is_some() {
        current.focus_handle.as_deref()
    } else {
        current.window_handle.as_deref()
    };
    expected.is_some_and(|handle| !handle.trim().is_empty() && Some(handle) == actual)
}

fn flush_guarded_streaming_buffer(
    pending: &mut String,
    typed: &mut String,
    mut allowed: impl FnMut() -> bool,
    mut type_chunk: impl FnMut(&str) -> Result<usize, crate::unicode_keystroke::TypeError>,
) -> Option<String> {
    // Bound the uninterruptible native call even when a provider sends one large delta.
    let remaining = std::mem::take(pending);
    let mut rest = remaining.as_str();
    while !rest.is_empty() {
        if !allowed() {
            return Some("Streaming insertion stopped: session cancelled or target changed".into());
        }
        let end = rest
            .char_indices()
            .nth(8)
            .map_or(rest.len(), |(index, _)| index);
        let mut batch = rest[..end].to_string();
        if let Some(error) = flush_streaming_insert_buffer_with(&mut batch, typed, &mut type_chunk)
        {
            return Some(error);
        }
        rest = &rest[end..];
    }
    None
}

pub(crate) fn drain_streaming_insert_deltas_with<F>(
    rx: std::sync::mpsc::Receiver<String>,
    flush_interval: std::time::Duration,
    mut flush_pending: F,
) -> (String, Option<String>)
where
    F: FnMut(&mut String, &mut String) -> Option<String>,
{
    let mut typed_text = String::new();
    let mut first_failure: Option<String> = None;
    let mut pending = String::new();
    while let Ok(delta) = rx.recv() {
        pending.push_str(&delta);
        let flush_at = std::time::Instant::now() + flush_interval;
        loop {
            let now = std::time::Instant::now();
            if now >= flush_at {
                break;
            }
            match rx.recv_timeout(flush_at.duration_since(now)) {
                Ok(delta) => pending.push_str(&delta),
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => break,
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                    first_failure = flush_pending(&mut pending, &mut typed_text);
                    return (typed_text, first_failure);
                }
            }
        }
        first_failure = flush_pending(&mut pending, &mut typed_text);
        if first_failure.is_some() {
            // Dropping this unbounded receiver discards queued work without waiting for
            // the provider to finish. The producer observes the safety-stop flag.
            break;
        }
    }
    if first_failure.is_none() {
        first_failure = flush_pending(&mut pending, &mut typed_text);
    }
    (typed_text, first_failure)
}

pub(crate) fn flush_streaming_insert_buffer_with<F>(
    pending: &mut String,
    typed_text: &mut String,
    mut type_chunk: F,
) -> Option<String>
where
    F: FnMut(&str) -> Result<usize, crate::unicode_keystroke::TypeError>,
{
    if pending.is_empty() {
        return None;
    }
    let delta = std::mem::take(pending);
    let delta_chars = delta.chars().count();
    match type_chunk(&delta) {
        Ok(typed_chars) => {
            let appended = append_typed_prefix(typed_text, &delta, typed_chars);
            if appended < delta_chars {
                let reason = format!(
                    "type_unicode_chunk typed only {appended}/{delta_chars} chars without error"
                );
                log::error!(
                    "[coord] streaming_insert: {reason} at typed={} chars; \
                     dropping remaining deltas",
                    typed_text.chars().count()
                );
                Some(reason)
            } else {
                None
            }
        }
        Err(e) => {
            append_typed_prefix(typed_text, &delta, e.typed_chars());
            log::error!(
                "[coord] streaming_insert: type_unicode_chunk failed at typed={} chars: {e}; \
                 dropping remaining deltas",
                typed_text.chars().count()
            );
            Some(e.to_string())
        }
    }
}

pub(crate) fn finalize_polished_text(
    polished: String,
    translation_active: bool,
    mode: PolishMode,
    polish_error: &Option<String>,
    variant_key: Option<&str>,
    correction_rules: &[crate::types::CorrectionRule],
    already_streamed: bool,
) -> String {
    if already_streamed {
        return polished;
    }
    let should_force_script = if translation_active {
        polish_error.is_some()
    } else {
        mode == PolishMode::Raw || polish_error.is_some()
    };
    let polished = if should_force_script {
        apply_chinese_script_variant(&polished, variant_key)
    } else {
        polished
    };
    if correction_rules.is_empty() {
        polished
    } else {
        let corrected = apply_correction_rules(&polished, correction_rules);
        if corrected != polished {
            log::info!(
                "[coord] correction rules adjusted final text ({} → {} chars)",
                polished.chars().count(),
                corrected.chars().count()
            );
        }
        corrected
    }
}

pub(crate) fn streaming_insert_eligible(
    streaming_insert_enabled: bool,
    translation_active: bool,
    mode: PolishMode,
    raw_uses_llm: bool,
) -> bool {
    streaming_insert_enabled && !translation_active && (mode != PolishMode::Raw || raw_uses_llm)
}

pub(crate) fn default_done_message(status: InsertStatus, polish_failed: bool) -> Option<String> {
    if polish_failed {
        // Polish failure takes priority — even if insert succeeds, user should know this is the raw text
        Some("Polishing failed, raw text inserted".to_string())
    } else {
        match status {
            InsertStatus::Inserted => None,
            InsertStatus::PasteSent => Some("Paste attempted".to_string()),
            InsertStatus::CopiedFallback => Some(if cfg!(target_os = "windows") {
                "Copied, please Ctrl+V".to_string()
            } else {
                "Copied, please paste".to_string()
            }),
            InsertStatus::Failed => Some("Insert failed".to_string()),
        }
    }
}

pub(crate) fn append_typed_prefix(target: &mut String, delta: &str, typed_chars: usize) -> usize {
    let mut end = 0;
    let mut appended = 0;
    for (idx, ch) in delta.char_indices().take(typed_chars) {
        end = idx + ch.len_utf8();
        appended += 1;
    }
    target.push_str(&delta[..end]);
    appended
}

#[cfg(test)]
mod tests {
    use super::{
        append_typed_prefix, default_done_message, drain_streaming_insert_deltas_with,
        finalize_polished_text, flush_streaming_insert_buffer_with, streaming_insert_eligible,
    };
    use crate::types::{CorrectionRule, InsertStatus, PolishMode};

    fn correction_rule(pattern: &str, replacement: &str) -> CorrectionRule {
        CorrectionRule {
            id: "test".into(),
            pattern: pattern.into(),
            replacement: replacement.into(),
            enabled: true,
            created_at: String::new(),
        }
    }

    #[test]
    fn streaming_cancel_discards_large_delta_and_queued_work() {
        let (tx, rx) = std::sync::mpsc::channel();
        tx.send("你🙂abcdef剩余字符".to_string()).unwrap();
        tx.send("queued".to_string()).unwrap();
        // Keep the producer alive: safety stop must not wait for stream completion.
        let active = std::cell::Cell::new(true);
        let (typed, failure) =
            drain_streaming_insert_deltas_with(rx, std::time::Duration::ZERO, |pending, typed| {
                super::flush_guarded_streaming_buffer(
                    pending,
                    typed,
                    || active.get(),
                    |batch| {
                        assert!(batch.chars().count() <= 8);
                        active.set(false);
                        Ok(batch.chars().count())
                    },
                )
            });
        assert_eq!(typed, "你🙂abcdef");
        assert!(failure.is_some());
        assert!(tx.send("late".into()).is_err());
    }

    #[test]
    fn streaming_focus_drift_stops_before_second_batch_even_in_same_app() {
        let target = crate::insert_session::ForegroundWindowInfo {
            window_title: Some("document".into()),
            process_name: None,
            window_handle: Some("bundle:editor".into()),
            focus_handle: Some("bundle:editor#wid:1".into()),
        };
        let current = std::cell::RefCell::new(target.clone());
        let mut pending = "1234567890".to_string();
        let mut typed = String::new();
        let error = super::flush_guarded_streaming_buffer(
            &mut pending,
            &mut typed,
            || super::streaming_target_matches(Some(&target), &current.borrow()),
            |batch| {
                current.borrow_mut().focus_handle = Some("bundle:editor#wid:2".into());
                Ok(batch.chars().count())
            },
        );
        assert!(error.is_some());
        assert_eq!(typed, "12345678");
        assert!(pending.is_empty());
    }

    #[test]
    fn streaming_stale_session_sends_nothing() {
        let mut state = crate::coordinator_state::SessionState {
            phase: crate::coordinator_state::SessionPhase::Processing,
            ..Default::default()
        };
        let old = state.session_id;
        state.session_id = crate::coordinator_state::new_session_id();
        let mut pending = "must not send".into();
        let mut typed = String::new();
        let failure = super::flush_guarded_streaming_buffer(
            &mut pending,
            &mut typed,
            || super::streaming_session_is_active(&state, old),
            |_| panic!("stale session must not call native input"),
        );
        assert!(failure.is_some());
        assert!(typed.is_empty());
    }

    #[test]
    fn streamed_output_skips_postprocessing_mutations() {
        let rules = vec![correction_rule("Open AI", "OpenAI")];

        let result = finalize_polished_text(
            "Open AI".into(),
            false,
            PolishMode::Raw,
            &None,
            None,
            &rules,
            true,
        );

        assert_eq!(result, "Open AI");
    }

    #[test]
    fn raw_llm_output_still_applies_script_preference() {
        let result = finalize_polished_text(
            "繁體".into(),
            false,
            PolishMode::Raw,
            &None,
            Some("zh-Hans-CN"),
            &[],
            false,
        );

        assert_eq!(result, "繁体");
    }

    #[test]
    fn raw_output_on_auto_preserves_the_detected_chinese_script() {
        let result = finalize_polished_text(
            "繁體".into(),
            false,
            PolishMode::Raw,
            &None,
            None,
            &[],
            false,
        );

        assert_eq!(result, "繁體");
    }

    #[test]
    fn successful_translation_is_not_rewritten_by_output_script_conventions() {
        let result = finalize_polished_text(
            "繁體".into(),
            true,
            PolishMode::Raw,
            &None,
            Some("zh-Hans-CN"),
            &[],
            false,
        );

        assert_eq!(result, "繁體");
    }

    #[test]
    fn non_streamed_output_still_applies_correction_rules() {
        let rules = vec![correction_rule("Open AI", "OpenAI")];

        let result = finalize_polished_text(
            "Open AI".into(),
            false,
            PolishMode::Raw,
            &None,
            None,
            &rules,
            false,
        );

        assert_eq!(result, "OpenAI");
    }

    #[test]
    fn append_typed_prefix_keeps_unicode_char_boundaries() {
        let mut typed = String::from("前");

        let appended = append_typed_prefix(&mut typed, "a你🙂b", 3);

        assert_eq!(appended, 3);
        assert_eq!(typed, "前a你🙂");
    }

    #[test]
    fn append_typed_prefix_caps_at_delta_length() {
        let mut typed = String::new();

        let appended = append_typed_prefix(&mut typed, "好", 10);

        assert_eq!(appended, 1);
        assert_eq!(typed, "好");
    }

    #[test]
    fn streaming_insert_eligible_when_gates_allow() {
        assert!(streaming_insert_eligible(
            true,
            false,
            PolishMode::Light,
            false,
        ));
    }

    #[test]
    fn default_done_message_works_correctly() {
        assert_eq!(
            default_done_message(InsertStatus::PasteSent, false),
            Some("Paste attempted".to_string())
        );
        assert_eq!(
            default_done_message(InsertStatus::Inserted, true),
            Some("Polishing failed, raw text inserted".to_string())
        );
    }

    #[test]
    fn streaming_insert_batches_queued_deltas_before_flush() {
        let (tx, rx) = std::sync::mpsc::channel();
        tx.send("你".to_string()).unwrap();
        tx.send("好".to_string()).unwrap();
        tx.send("🙂".to_string()).unwrap();
        drop(tx);

        let mut flushed = Vec::new();
        let (typed, failure) = drain_streaming_insert_deltas_with(
            rx,
            std::time::Duration::from_millis(50),
            |pending, typed_text| {
                flushed.push(pending.clone());
                typed_text.push_str(pending);
                pending.clear();
                None
            },
        );

        assert_eq!(flushed, vec!["你好🙂".to_string()]);
        assert_eq!(typed, "你好🙂");
        assert_eq!(failure, None);
    }

    #[test]
    fn flush_streaming_insert_buffer_keeps_partial_unicode_prefix() {
        let mut pending = "a你🙂b".to_string();
        let mut typed = String::new();

        let failure = flush_streaming_insert_buffer_with(&mut pending, &mut typed, |_| {
            Err(crate::unicode_keystroke::TypeError::Partial {
                typed_chars: 3,
                source: Box::new(platform_type_error()),
            })
        });

        assert_eq!(typed, "a你🙂");
        assert!(pending.is_empty());
        assert!(failure.is_some());
    }

    #[cfg(target_os = "macos")]
    fn platform_type_error() -> crate::unicode_keystroke::TypeError {
        crate::unicode_keystroke::TypeError::EventAllocFailed
    }

    #[cfg(target_os = "windows")]
    fn platform_type_error() -> crate::unicode_keystroke::TypeError {
        crate::unicode_keystroke::TypeError::SendInputFailed("fail".into())
    }

    #[test]
    fn streamed_completion_keeps_partial_prefix_and_first_character_fallback() {
        let partial = super::complete_streaming_polish(
            "whole".into(),
            "wh".into(),
            Some("typing failed".into()),
        );
        assert_eq!(
            partial,
            (
                "wh".into(),
                Some("typing partially failed: typing failed".into()),
                true
            )
        );
        let first = super::complete_streaming_polish(
            "whole".into(),
            String::new(),
            Some("typing failed".into()),
        );
        assert_eq!(first, ("whole".into(), Some("typing failed".into()), false));
    }

    #[test]
    fn streamed_completion_without_deltas_uses_one_shot() {
        assert_eq!(
            super::complete_streaming_polish("completed-only response".into(), String::new(), None),
            ("completed-only response".into(), None, false)
        );
    }
}
