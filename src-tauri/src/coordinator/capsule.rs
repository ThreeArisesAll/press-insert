//! Capsule HUD presentation layer: display strategies (no-activate / fallback), emit_capsule state broadcast,
//! layout snapshot and bottom-center positioning, automatic return to Idle scheduling.
//!
//! Mechanically extracted from `coordinator.rs` (behavior preserved, only visibility promoted). emit_capsule is
//! called ~30Hz from cpal audio callback thread, run_on_main_thread marshaling preserved as-is (SIGTRAP avoidance).

use super::*;

static CAPSULE_NO_ACTIVATE_FALLBACK_WARNED: AtomicBool = AtomicBool::new(false);
static CAPSULE_SUPPRESSED_BY_TOGGLE_LOGGED: AtomicBool = AtomicBool::new(false);
static CAPSULE_SUPPRESSED_BY_MAIN_FOCUS_LOGGED: AtomicBool = AtomicBool::new(false);
static CAPSULE_FIRST_SHOW_LOGGED: AtomicBool = AtomicBool::new(false);
// #470 diagnostic v2: one-shot gate when capsule webview handle cannot be obtained, distinguishes "window never created" (A0).
static CAPSULE_WINDOW_MISSING_LOGGED: AtomicBool = AtomicBool::new(false);

/// Short name for capsule state for #470 diagnostic logs. Explicitly map each variant to &'static str,
/// not using `Debug` — if CapsuleState gains a `String` field someday, `:?` would accidentally flood logs
/// with ASR / polish content (pr_agent raised forward-looking concern); here we only output the state name.
pub(crate) fn capsule_state_log_name(state: CapsuleState) -> &'static str {
    match state {
        CapsuleState::Idle => "idle",
        CapsuleState::Recording => "recording",
        CapsuleState::Transcribing => "transcribing",
        CapsuleState::Polishing => "polishing",
        CapsuleState::Done => "done",
        CapsuleState::Cancelled => "cancelled",
        CapsuleState::Error => "error",
    }
}

pub(crate) fn show_capsule_window_for_recording<R: tauri::Runtime>(
    app: &AppHandle<R>,
    window: &tauri::WebviewWindow<R>,
) {
    if !show_capsule_window_no_activate(app, window) {
        if !CAPSULE_NO_ACTIVATE_FALLBACK_WARNED.swap(true, Ordering::SeqCst) {
            log::warn!("[capsule] no-activate show failed; falling back to window.show()");
        }
        if let Err(e) = window.show() {
            log::warn!("[capsule] show fallback failed: {e}");
        }
    }
}

/// After terminal state (Done / Cancelled / Error), delay N ms to change capsule back to Idle, letting the toast auto-dismiss.
/// User clicks ✕ / ✓ / mid-process error / presses Esc all go here, unified 2 seconds.
pub(crate) const CAPSULE_AUTO_HIDE_DELAY_MS: u64 = 2000;

/// In Toggle mode, after end_session sets phase to Idle, prohibit new begin_session within this duration.
/// Avoids user triple-pressing causing third press to mis-activate new dictation (capsule still in exit animation cycle).
/// Value is capsule EXIT_ANIM_MS (360ms) + margin ≈ 600ms.
pub(crate) const POST_SESSION_COOLDOWN_MS: u64 = 600;

pub(crate) fn schedule_capsule_idle(inner: &Arc<Inner>, delay_ms: u64) {
    let inner_clone = Arc::clone(inner);
    async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(delay_ms)).await;
        // Must have both dictation **and** QA idle to hide capsule. Otherwise old dictation Done timer
        // tail would accidentally hide capsule during new QA recording/thinking (issue #118 v2 reproduction).
        let dictation_idle = inner_clone.state.lock().phase == SessionPhase::Idle;
        let qa_idle = inner_clone.qa_state.lock().phase == QaPhase::Idle;
        if dictation_idle && qa_idle {
            emit_capsule(&inner_clone, CapsuleState::Idle, 0.0, 0, None, None);
        }
    });
}

pub(crate) fn emit_capsule(
    inner: &Arc<Inner>,
    state: CapsuleState,
    level: f32,
    elapsed_ms: u64,
    message: Option<String>,
    inserted_chars: Option<u32>,
) {
    // Log before app handle validation, for GUI-free tests to assert "hotkey pressed → which capsule was shown".
    *inner.last_capsule_state.lock() = Some(state);
    let app_opt = inner.app.lock().clone();
    let Some(app) = app_opt else { return };
    let translation = inner.translation_modifier_seen.load(Ordering::SeqCst);
    let payload = CapsulePayload {
        state,
        level,
        elapsed_ms,
        message,
        inserted_chars,
        translation,
        operating: false,
    };

    // visible / translation are the "this frame's capsule:state event payload" content —
    // must be computed at call-site (when audio thread triggers emit_capsule), otherwise main thread
    // closure would read "next frame's" state, inconsistent with actual payload sent to JS.
    let visible = !matches!(state, CapsuleState::Idle);

    // emit_capsule is called ~30 Hz from cpal process_callback (audio callback thread) — calling
    // NSWindow / HWND API on that thread hits macOS dispatch_assert_queue_fail SIGTRAP or Win32
    // SendMessage deadlock. Marshal window.show/hide + position adjustment to main thread;
    // app.emit_to goes through Tauri internal event bus, inherently thread-safe, keep synchronous call. See audit 3.2.2.
    //
    // Read show_capsule (user preference) at main thread execution time — user can change settings
    // during recording; between closure enqueue and actual execution the window is at most a frame
    // or two (~16-33ms), use latest value to eliminate stale-pref flicker. pr_agent concern — see audit follow-up.
    let inner_for_main = Arc::clone(inner);
    let app_for_main = app.clone();
    let _ = app.run_on_main_thread(move || {
        let Some(window) = app_for_main.get_webview_window("capsule") else {
            // #470 diagnostic v2: blind spot A0, earlier than A/B/C — capsule webview handle cannot be obtained
            // (window not created / already destroyed). Previously returned silently, unobservable. One-shot warn.
            if !CAPSULE_WINDOW_MISSING_LOGGED.swap(true, Ordering::SeqCst) {
                log::warn!(
                    "[capsule] capsule webview window not found — emit_capsule show path skipped (state={})",
                    capsule_state_log_name(state)
                );
            }
            return;
        };
        let show_capsule = inner_for_main.prefs.get().show_capsule;

        // When the PressInsert main window is the focused (active) window, the user is looking at the
        // main app. Instead of showing the standalone capsule window, the CreateContentButton inside the
        // main window flips into an inline recording capsule (see CreateContentButton.tsx). The
        // `capsule:state` event is still emitted to "main" below, so the inline capsule receives state.
        let main_focused = app_for_main
            .get_webview_window("main")
            .and_then(|w| w.is_focused().ok())
            .unwrap_or(false);

        // Cross-platform unified: Done / Cancelled / Error states persist ~1.5s toast
        // (schedule_capsule_idle will return to Idle to hide).
        // Real linger problem on Windows (screenshot selection / dead zone / drag stutter) is handled by
        // `hide_capsule_window_if_present()` Win32 hard-hide added in #140 in visible=false branch,
        // not relying on making Done/Cancelled/Error invisible. See PR #140 comments.
        maybe_position_capsule_bottom_center(&inner_for_main, &window, translation);
        if show_capsule && visible && !main_focused {
            // When user reports "can't see capsule", first thing in log: capsule path ran, show_capsule
            // switch is true, currently entering visible frame — excludes common root causes like
            // prefs not persisted / emit_capsule not triggered / state always Idle. issue #470.
            if !CAPSULE_FIRST_SHOW_LOGGED.swap(true, Ordering::SeqCst) {
                log::info!(
                    "[capsule] first show this session: show_capsule=true visible=true state={}",
                    capsule_state_log_name(state)
                );
            }
            show_capsule_window_for_recording(&app_for_main, &window);
            // macOS/Windows prioritize no-activate show to avoid recording capsule stealing focus from current working app.
            // If falling back to show(), and PressInsert is already foreground app, restore key window to main.
            #[cfg(target_os = "macos")]
            crate::restore_main_window_key_if_active(&app_for_main);
        } else {
            // When the standalone capsule is suppressed because the main window is focused, log once so
            // "capsule not showing" reports are immediately diagnosable — the inline capsule handles UI.
            if main_focused
                && visible
                && !CAPSULE_SUPPRESSED_BY_MAIN_FOCUS_LOGGED.swap(true, Ordering::SeqCst)
            {
                log::info!(
                    "[capsule] suppressed by main-window focus: main_focused=true visible=true state={}",
                    capsule_state_log_name(state)
                );
            }
            // When show_capsule switch is turned off by user but this time does want to show (visible=true):
            // one-shot info log so when user reports "capsule not showing" they can immediately see root cause in logs —
            // maintainer doesn't need to ask user to "go open settings to confirm". issue #470.
            if !show_capsule
                && visible
                && !CAPSULE_SUPPRESSED_BY_TOGGLE_LOGGED.swap(true, Ordering::SeqCst)
            {
                log::info!(
                    "[capsule] suppressed by user toggle: show_capsule=false visible=true state={}",
                    capsule_state_log_name(state)
                );
            }
            hide_capsule_window_if_present();
            let _ = window.hide();
        }
    });

    let _ = app.emit_to("capsule", "capsule:state", &payload);
    // Main window also needs capsule:state event: AudioCueListener uses it to trigger recording sound.
    // Sound should still work when capsule is hidden, so also send to main window.
    let _ = app.emit_to("main", "capsule:state", &payload);
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct CapsuleLayoutState {
    translation_active: bool,
    monitor_x: i32,
    monitor_y: i32,
    monitor_width: u32,
    monitor_height: u32,
    scale_bits: u64,
}

/// Returns the identifier info for the monitor where the capsule "should be placed".
///
/// The monitor it looks at must match what `position_capsule_bottom_center` actually uses for positioning:
/// Windows looks at "the monitor where the app being typed in resides", other platforms look at the capsule's own monitor.
/// This is the key for the "whether repositioning is needed" deduplication cache (`maybe_position_capsule_bottom_center`);
/// if the wrong monitor is looked at here, it causes the bug where "input focus moves to another screen but capsule
/// doesn't follow".
pub(crate) fn capsule_layout_snapshot<R: tauri::Runtime>(
    window: &tauri::WebviewWindow<R>,
    translation_active: bool,
) -> Option<CapsuleLayoutState> {
    // Windows: based on "the monitor where the app being typed in resides". If using capsule's own
    // current_monitor, when input focus switches to another screen capsule remains on original screen → misjudged "no change"
    // → skip repositioning.
    #[cfg(target_os = "windows")]
    {
        if let Some(mon) = crate::foreground_window_monitor() {
            return Some(CapsuleLayoutState {
                translation_active,
                monitor_x: mon.left,
                monitor_y: mon.top,
                monitor_width: (mon.right - mon.left).max(0) as u32,
                monitor_height: (mon.bottom - mon.top).max(0) as u32,
                scale_bits: mon.scale.to_bits(),
            });
        }
        // Only when Win32 cannot obtain foreground monitor does it fall back to current_monitor below.
    }
    let monitor = window.current_monitor().ok().flatten()?;
    Some(CapsuleLayoutState {
        translation_active,
        monitor_x: monitor.position().x,
        monitor_y: monitor.position().y,
        monitor_width: monitor.size().width,
        monitor_height: monitor.size().height,
        scale_bits: monitor.scale_factor().to_bits(),
    })
}

pub(crate) fn maybe_position_capsule_bottom_center<R: tauri::Runtime>(
    inner: &Arc<Inner>,
    window: &tauri::WebviewWindow<R>,
    translation_active: bool,
) {
    let Some(next) = capsule_layout_snapshot(window, translation_active) else {
        return;
    };
    {
        let last = inner.capsule_layout.lock();
        if last.as_ref() == Some(&next) {
            return;
        }
    }
    if crate::position_capsule_bottom_center(window, translation_active).is_ok() {
        let mut last = inner.capsule_layout.lock();
        *last = Some(next);
    }
}
