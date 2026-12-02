//! Minimal CLI argument parsing — used to support desktop environment hotkey invocation
//! of PressInsert for dictation / QA.
//!
//! Origin of this path: `pressinsert --toggle-dictation` → CLI path forwarded by
//! tauri-plugin-single-instance. On macOS / Windows, native hotkey listeners are primary;
//! CLI is supplementary, not a replacement.
//!
//! Parsing constraints:
//! - **No clap dependency**. CLI surface is minimal (4 flags, no subcommands); bringing in clap
//!   increases binary size and carries "unknown args cause panic exit" risk — GUI apps must
//!   swallow unknown args and keep running normally, otherwise .desktop launchers or
//!   distro packages passing dragged-in file paths would crash.
//! - **Unknown args are silently ignored**. Returns on the first recognizable flag;
//!   other arguments (paths / auto-injected launcher flags) don't error.
//! - **Same parsing is reused** for both first launch and single-instance callback,
//!   ensuring consistent behavior.

/// Set of actions that desktop environment hotkeys can trigger for PressInsert.
///
/// Aligned with modifier-only / combo hotkeys — only covers "single trigger" semantics,
/// excludes push-to-talk (desktop OS-level hotkeys mostly only trigger on key-press,
/// don't deliver key-release, so "hold to talk" cannot be supported).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CliIntent {
    /// Equivalent to pressing the main dictation hotkey once: Idle → start; Listening → stop.
    ToggleDictation,
    /// Equivalent to pressing the QA hotkey once: toggle QA floating window visibility.
    ToggleQa,
    /// Equivalent to pressing Esc: cancel the current dictation session.
    CancelDictation,
}

/// Scan argv for the first recognizable intent. Unknown args are silently ignored, never panic.
///
/// `args` is typically `std::env::args().collect::<Vec<_>>()` or `Vec<String>` from single-instance
/// callback; both paths reuse the same parsing logic.
pub fn parse_cli_intent<S: AsRef<str>>(args: &[S]) -> Option<CliIntent> {
    // Skip argv[0] (own path), match items one by one. Return on first hit —
    // when multiple flags are present, take the first to avoid contradictory
    // combinations like "toggle + cancel".
    for arg in args.iter().skip(1) {
        match arg.as_ref() {
            "--toggle-dictation" => return Some(CliIntent::ToggleDictation),
            "--toggle-qa" => return Some(CliIntent::ToggleQa),
            "--cancel-dictation" | "--cancel" => return Some(CliIntent::CancelDictation),
            _ => {}
        }
    }
    None
}

// ---------------------------------------------------------------------------
// Intent dispatch
// ---------------------------------------------------------------------------

/// Dispatch a parsed CLI intent to the coordinator.
///
/// Called from two paths:
/// 1. First launch with `--toggle-dictation` / `--toggle-qa` / `--cancel-dictation`.
/// 2. Single-instance callback (another launch attempt while app is running).
///
/// If the coordinator is not yet managed (early startup), the intent is
/// logged and dropped — the caller should ensure this is only called after
/// the coordinator has been registered via `app.manage()`.
pub fn dispatch_cli_intent<R: tauri::Runtime>(app: &tauri::AppHandle<R>, intent: CliIntent) {
    if !crate::voice_input::is_available() {
        log::info!(
            "[cli] drop intent={intent:?}: {}",
            crate::voice_input::UNAVAILABLE_MESSAGE
        );
        return;
    }
    use std::sync::Arc;
    use tauri::Manager;

    let coordinator = app
        .try_state::<Arc<crate::coordinator::Coordinator>>()
        .map(|s| Arc::clone(&*s));
    let Some(coordinator) = coordinator else {
        log::warn!("[cli] coordinator not yet managed; dropping intent={intent:?}");
        return;
    };
    match intent {
        CliIntent::ToggleDictation => {
            let coord = Arc::clone(&coordinator);
            tauri::async_runtime::spawn(async move {
                let phase = coord.dictation_phase_for_cli();
                match phase {
                    crate::coordinator_state::SessionPhase::Idle => {
                        log::info!("[cli] toggle-dictation: Idle → start_dictation");
                        if let Err(e) = coord.start_dictation().await {
                            log::warn!("[cli] start_dictation failed: {e}");
                        }
                    }
                    crate::coordinator_state::SessionPhase::Listening => {
                        log::info!("[cli] toggle-dictation: Listening → stop_dictation");
                        if let Err(e) = coord.stop_dictation().await {
                            log::warn!("[cli] stop_dictation failed: {e}");
                        }
                    }
                    crate::coordinator_state::SessionPhase::Starting => {
                        log::info!("[cli] toggle-dictation: Starting → stop_dictation (pending)");
                        if let Err(e) = coord.stop_dictation().await {
                            log::warn!("[cli] stop_dictation failed: {e}");
                        }
                    }
                    other => {
                        log::info!("[cli] toggle-dictation ignored (phase={other:?})");
                    }
                }
            });
        }
        CliIntent::ToggleQa => {
            let coord = Arc::clone(&coordinator);
            tauri::async_runtime::spawn(async move {
                log::info!("[cli] toggle-qa: dispatching to qa hotkey handler");
                coord.cli_toggle_qa_panel().await;
            });
        }
        CliIntent::CancelDictation => {
            log::info!("[cli] cancel-dictation: invoking cancel");
            coordinator.cancel_dictation();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_returns_none_for_empty_argv() {
        let args: Vec<&str> = vec![];
        assert_eq!(parse_cli_intent(&args), None);
    }

    #[test]
    fn parse_returns_none_when_only_argv0() {
        // GUI double-click launch / Tauri default launch scenario: only argv[0], no intent.
        let args = vec!["press-insert"];
        assert_eq!(parse_cli_intent(&args), None);
    }

    #[test]
    fn parse_recognizes_toggle_dictation() {
        let args = vec!["pressinsert", "--toggle-dictation"];
        assert_eq!(parse_cli_intent(&args), Some(CliIntent::ToggleDictation));
    }

    #[test]
    fn parse_recognizes_toggle_qa() {
        let args = vec!["pressinsert", "--toggle-qa"];
        assert_eq!(parse_cli_intent(&args), Some(CliIntent::ToggleQa));
    }

    #[test]
    fn parse_recognizes_cancel_dictation() {
        let args = vec!["pressinsert", "--cancel-dictation"];
        assert_eq!(parse_cli_intent(&args), Some(CliIntent::CancelDictation));
    }

    #[test]
    fn parse_accepts_cancel_alias() {
        // --cancel is also accepted (research doc section 5 writes it as --cancel; both accepted for compatibility).
        let args = vec!["pressinsert", "--cancel"];
        assert_eq!(parse_cli_intent(&args), Some(CliIntent::CancelDictation));
    }

    #[test]
    fn parse_ignores_unknown_args() {
        // GUI app must keep running normally even when receiving unknown args.
        let args = vec!["pressinsert", "--unknown-flag", "/some/path"];
        assert_eq!(parse_cli_intent(&args), None);
    }

    #[test]
    fn parse_returns_first_matching_intent() {
        // When multiple flags are present, take the first for deterministic behavior.
        let args = vec!["pressinsert", "--toggle-dictation", "--toggle-qa"];
        assert_eq!(parse_cli_intent(&args), Some(CliIntent::ToggleDictation));
    }

    #[test]
    fn parse_skips_argv0_even_if_it_looks_like_a_flag() {
        // argv[0] is the process path, always skipped. Even if someone constructs a weird
        // "argv[0]=--toggle-dictation" it should not be treated as an intent — skip(1) already ensures this.
        let args = vec!["--toggle-dictation"];
        assert_eq!(parse_cli_intent(&args), None);
    }

    #[test]
    fn parse_finds_intent_among_unknown_args() {
        let args = vec![
            "pressinsert",
            "/path/to/file",
            "--toggle-dictation",
            "extra",
        ];
        assert_eq!(parse_cli_intent(&args), Some(CliIntent::ToggleDictation));
    }
}
