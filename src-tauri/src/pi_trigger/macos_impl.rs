//! macOS keyboard-hook implementation using the `rdev` crate.
//!
//! Spawns a background thread that listens for global key events, builds a
//! character buffer, and detects PI trigger patterns (`*-` / `--`). When a
//! trigger is found, it spawns a [`TriggerJob`] for execution.
//!
//! The listener uses **grab** mode — actively intercepts keys (prevents them
//! from reaching the foreground app) while a trigger is being typed. If grab
//! fails (e.g. missing accessibility permissions), Direct Insert is disabled
//! entirely; a passive listen-only mode cannot swallow the Return key and would
//! leave trigger prefixes in the user's input field.

use super::insert::{execute_trigger_job, DirectInsertError};
use super::parsing::{
    apply_trigger_key, clear_runtime_input_buffer,
    reset_buffer_if_idle as shared_reset_buffer_if_idle,
    touch_last_input as shared_touch_last_input, TriggerKey,
};
use crate::insert_types::RapidToken;
use rdev::{grab, simulate, Event, EventType, Key};
use std::panic::{self, AssertUnwindSafe};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU8, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

#[derive(Debug)]
struct TriggerJob {
    tokens: Vec<RapidToken>,
    token_length: usize,
    /// Snapshot of the foreground application captured in the keyboard hook callback,
    /// before any focus change can occur (e.g. template value popup stealing focus).
    focus_snapshot: Option<FocusSnapshot>,
}

/// Lightweight focus snapshot captured at trigger time in the keyboard hook callback.
/// This mirrors the Windows approach of storing `foreground_hwnd` in the TriggerJob,
/// but uses macOS-specific identifiers (bundle identifier, process id) instead.
#[derive(Debug)]
struct FocusSnapshot {
    bundle_identifier: Option<String>,
    process_id: i32,
    /// Stable per-window identifier (`kCGWindowNumber`), captured at trigger
    /// time for cross-Phase identity comparison (P1-3 fix).
    window_id: Option<u32>,
}

const MOD_CTRL: u8 = 1 << 0;
const MOD_ALT: u8 = 1 << 1;
const MOD_META: u8 = 1 << 2;
const MOD_SHIFT: u8 = 1 << 3;

struct PiTriggerRuntime {
    sender: Sender<TriggerJob>,
    input_buffer: Mutex<String>,
    /// Reference count of active capture suspensions. Capture is suspended
    /// when this is > 0. Replaces the previous `capture_suspended: AtomicBool`
    /// to correctly track multiple concurrently-leaked guards (C-1 fix).
    capture_suspend_count: AtomicU32,
    modifiers: AtomicU8,
    last_input_at: Mutex<Option<Instant>>,
    /// Last seen foreground process ID. When the foreground app changes,
    /// the input buffer is cleared to prevent cross-app trigger splicing.
    /// Mirrors Windows' `last_foreground_hwnd`.
    last_foreground_pid: Mutex<Option<i32>>,
    shutdown_requested: AtomicBool,
}

/// Bundled state for the macOS PI trigger listener.
/// OnceLock needed: rdev callbacks run on CoreGraphics CFRunLoop (static lifetime required)
struct MacosPiTriggerState {
    runtime: PiTriggerRuntime,
}

static PI_TRIGGER_STATE: OnceLock<MacosPiTriggerState> = OnceLock::new();

/// AppHandle used by the grab callback to emit Insert/Ctrl+Alt+I shortcut events.
static SHORTCUT_HANDLE: OnceLock<AppHandle> = OnceLock::new();

pub(super) fn init(app_handle: &AppHandle) {
    if PI_TRIGGER_STATE.get().is_some() {
        return;
    }

    let (sender, receiver) = mpsc::channel::<TriggerJob>();

    let _ = SHORTCUT_HANDLE.set(app_handle.clone());

    if PI_TRIGGER_STATE
        .set(MacosPiTriggerState {
            runtime: PiTriggerRuntime {
                sender,
                input_buffer: Mutex::new(String::new()),
                capture_suspend_count: AtomicU32::new(0),
                modifiers: AtomicU8::new(0),
                last_input_at: Mutex::new(None),
                last_foreground_pid: Mutex::new(None),
                shutdown_requested: AtomicBool::new(false),
            },
        })
        .is_err()
    {
        return;
    }

    let worker_app = app_handle.clone();
    thread::spawn(move || {
        super::run_trigger_worker_loop(worker_app, receiver, process_trigger_job);
    });
    thread::spawn(listener_loop);

    tracing::info!("Global trigger listener initialized (macOS)");
}

fn listener_loop() {
    let grab_result = grab(|event| {
        // SAFETY: The rdev::grab callback runs inside a CoreGraphics CFRunLoop C
        // stack frame. If this callback panics, the Rust panic unwinder will attempt
        // to unwind through C frames, which is undefined behavior and causes SIGABRT.
        // catch_unwind prevents that — on panic we simply pass the event through.
        let panic_fallback = event.clone();
        let swallow = match panic::catch_unwind(AssertUnwindSafe(|| handle_event(event))) {
            Ok(should_swallow) => should_swallow,
            Err(panic_payload) => {
                tracing::error!(panic = ?panic_payload, "PANIC in grab callback (suppressed to avoid SIGABRT)");
                // Never swallow after a panic — pass the event through
                false
            }
        };
        if swallow {
            None
        } else {
            Some(panic_fallback)
        }
    });

    if let Err(error) = grab_result {
        tracing::error!(error = ?error, "Global keyboard grab unavailable; Direct Insert is disabled");
    }
}

fn handle_event(event: Event) -> bool {
    let state = match PI_TRIGGER_STATE.get() {
        Some(state) => state,
        None => return false,
    };

    handle_runtime_event(&state.runtime, event)
}

fn handle_runtime_event(runtime: &PiTriggerRuntime, event: Event) -> bool {
    if runtime.shutdown_requested.load(Ordering::Relaxed) {
        return false;
    }

    match event.event_type {
        EventType::KeyPress(key) => handle_key_press(runtime, key, event.name.as_deref()),
        EventType::KeyRelease(key) => {
            if runtime.capture_suspend_count.load(Ordering::Acquire) > 0 {
                return false;
            }
            update_modifier_state(runtime, key, false);
            false
        }
        EventType::ButtonPress(_) | EventType::Wheel { .. } => {
            clear_runtime_input_buffer(&runtime.input_buffer);
            false
        }
        _ => false,
    }
}

fn handle_key_press(runtime: &PiTriggerRuntime, key: Key, key_name: Option<&str>) -> bool {
    if runtime.capture_suspend_count.load(Ordering::Acquire) > 0 {
        return false;
    }

    update_modifier_state(runtime, key, true);

    // Detect global shortcut: Insert key, Ctrl+Alt+I or Cmd+Alt+I on macOS.
    // Uses rdev::grab callback because Carbon RegisterEventHotKey does not
    // deliver events on macOS 26+ in a Tauri context.
    {
        let mods = runtime.modifiers.load(Ordering::Relaxed);
        let is_ctrl_or_cmd = mods & (MOD_CTRL | MOD_META) != 0;
        let is_alt = mods & MOD_ALT != 0;
        if (key == Key::Insert)
            || (key == Key::KeyI && is_ctrl_or_cmd && is_alt && mods & MOD_SHIFT == 0)
        {
            clear_runtime_input_buffer(&runtime.input_buffer);
            if let Some(app) = SHORTCUT_HANDLE.get() {
                let _ = app.emit(crate::events::INSERT_KEY_PRESSED, ());
            }
            // Swallow the key so Ctrl+Alt+I does not propagate to the target app.
            // On macOS, Ctrl+I is the Tab character (ASCII 0x09); without
            // swallowing, the target text field inserts a Tab when the shortcut fires.
            return true;
        }
    }

    let foreground_pid = foreground_process_id();

    if foreground_pid == Some(std::process::id() as i32) {
        clear_runtime_input_buffer(&runtime.input_buffer);
        shared_touch_last_input(&runtime.last_input_at);
        return false;
    }

    // Clear the buffer if the foreground app changed since the last keystroke,
    // mirroring Windows' refresh_foreground_window. Prevents cross-app trigger
    // splicing (e.g. type `*-123` in App A, switch to App B, type `+456\n`).
    if let Ok(mut last_pid) = runtime.last_foreground_pid.lock() {
        if *last_pid != foreground_pid {
            *last_pid = foreground_pid;
            clear_runtime_input_buffer(&runtime.input_buffer);
        }
    }

    shared_reset_buffer_if_idle(&runtime.last_input_at, &runtime.input_buffer);

    let input = classify_trigger_key(
        key,
        key_name,
        has_blocking_modifier(runtime),
        is_shift_pressed(runtime),
    );
    let trigger = runtime
        .input_buffer
        .lock()
        .ok()
        .and_then(|mut buffer| apply_trigger_key(&mut buffer, input));
    shared_touch_last_input(&runtime.last_input_at);
    if let Some((tokens, token_length)) = trigger {
        // Grab mode: swallow the Return key and process the trigger.
        // The token_length backspaces will clean up the trigger prefix
        // (e.g. `*-123`) from the input field.
        //
        // Capture focus snapshot IMMEDIATELY in the keyboard hook
        // callback, while the target application still has focus.
        // This prevents the race condition where focus changes
        // between trigger detection and process_trigger_job execution
        // on the worker thread.
        let focus_snapshot = capture_focus_snapshot();
        let job = TriggerJob {
            tokens,
            token_length,
            focus_snapshot,
        };
        return runtime.sender.send(job).is_ok();
    }

    false
}

fn classify_trigger_key(
    key: Key,
    name: Option<&str>,
    blocking_modifier: bool,
    shift: bool,
) -> TriggerKey {
    if blocking_modifier {
        return TriggerKey::Reset;
    }
    match key {
        Key::Return | Key::KpReturn if !shift => TriggerKey::Submit,
        Key::Backspace if !shift => TriggerKey::Backspace,
        Key::ShiftLeft | Key::ShiftRight => TriggerKey::Shift,
        Key::Return
        | Key::KpReturn
        | Key::Backspace
        | Key::Tab
        | Key::Delete
        | Key::Escape
        | Key::LeftArrow
        | Key::RightArrow
        | Key::UpArrow
        | Key::DownArrow
        | Key::Home
        | Key::End
        | Key::PageUp
        | Key::PageDown => TriggerKey::Reset,
        _ => map_keypress_to_char(name, key, shift)
            .map(TriggerKey::Text)
            .unwrap_or(TriggerKey::Reset),
    }
}

fn process_trigger_job(app_handle: &AppHandle, job: TriggerJob) -> Result<(), DirectInsertError> {
    let TriggerJob {
        tokens,
        token_length,
        focus_snapshot,
    } = job;

    // Abort if focus snapshot could not be captured: no safe focus target
    // means no safe paste target.
    let focus_snapshot = focus_snapshot.ok_or_else(|| {
        DirectInsertError::Other("Failed to capture focus snapshot at trigger time. Aborting insert to avoid pasting to the wrong window.".to_string())
    })?;

    // Resolve window_title on the worker thread (not in the hook callback).
    //
    // We use `macos_front_window_title_for_pid` (CGWindowList API) rather than
    // an osascript-based approach because:
    // 1. It's faster — no subprocess fork/exec overhead.
    // 2. It queries by PID — always returns the title of the process that was
    //    frontmost at trigger time, even if the foreground has since changed.
    // 3. No accessibility permissions required (public CGWindowList API).
    let resolved_window_title =
        crate::shortcut::foreground::macos_front_window_title_for_pid(focus_snapshot.process_id);

    // Build the macOS application handle and focus handle once from the
    // focus snapshot captured in the keyboard hook callback.
    //
    // Prefer a window-level focus_handle (bundle:xxx#wid:<u32>) when the
    // window ID was resolved. Fall back to an app-level window_handle
    // (bundle:xxx or pid:xxx) when the ID could not be resolved.
    let window_handle = crate::insert_session::build_macos_application_handle(
        focus_snapshot.bundle_identifier.as_deref(),
        Some(focus_snapshot.process_id),
    );
    let focus_handle = crate::insert_session::build_macos_focus_handle(
        window_handle.as_deref(),
        focus_snapshot.window_id,
    );

    tracing::debug!(tokens = ?tokens, token_length = token_length, window_title = ?resolved_window_title, "Processing trigger job");

    // Populate focus_handle (window-level) so that
    // `has_target_application_focus` can perform window-level comparison
    // during the paste flow. Note that
    // `restore_focus_to_target_application` on macOS ignores focus_handle (it
    // only uses window_handle for app-level activation), so this doesn't
    // affect how focus is restored — only how it is validated.
    let target_application = crate::insert_session::ForegroundWindowInfo {
        window_title: resolved_window_title,
        process_name: Some(format!("PID: {}", focus_snapshot.process_id)),
        window_handle: window_handle.clone(),
        focus_handle: focus_handle.clone(),
    };
    execute_trigger_job(
        app_handle,
        &tokens,
        token_length,
        Some(target_application),
        simulate_backspace,
    )
}

/// Maximum retry attempts for each individual `rdev::simulate` call.
///
/// `rdev::simulate` on macOS uses `CGEvent::post(CGEventTapLocation::HID)`,
/// which can fail transiently when the CGEvent cannot be created (e.g.
/// `CGEventSource` allocation failure under memory pressure). Retrying
/// improves reliability without adding significant latency.
///
/// **Important**: `rdev::simulate` returning `Ok(())` only means the event
/// was *posted* to the HID event tap — it does **not** guarantee the target
/// application processed it. If accessibility permissions are missing or
/// the target app is not focused, the event is silently dropped and
/// `simulate` still returns `Ok`. This is a known limitation of the
/// `CGEvent` API that cannot be resolved at the `simulate` layer; the
/// caller (`restore_focus_and_backspace`) mitigates this by ensuring focus
/// is on the target before calling `simulate_backspace`.
const SIMULATE_RETRY_MAX: usize = 3;
const SIMULATE_RETRY_DELAY: Duration = Duration::from_millis(5);
const BACKSPACE_INTER_KEY_DELAY: Duration = Duration::from_millis(5);
const BACKSPACE_SETTLING_DELAY: Duration = Duration::from_millis(10);
// ponytail: Delay constants maintained for reliability; could use config if tuning needed

fn simulate_backspace(count: usize) -> Result<(), String> {
    if count == 0 {
        return Ok(());
    }

    tracing::debug!(count = count, "Sending backspace to clear trigger prefix");

    for _ in 0..count {
        simulate_with_retry(&EventType::KeyPress(Key::Backspace), "Backspace press")?;
        simulate_with_retry(&EventType::KeyRelease(Key::Backspace), "Backspace release")?;
        thread::sleep(BACKSPACE_INTER_KEY_DELAY);
    }

    // Settling delay: allow the target application to process all backspace
    // events before the caller proceeds. See BACKSPACE_SETTLING_DELAY docs.
    thread::sleep(BACKSPACE_SETTLING_DELAY);

    Ok(())
}

/// Send a single event via `rdev::simulate`, retrying on transient failures.
///
/// `rdev::simulate` returns `Err(SimulateError)` only when the CGEvent cannot
/// be created (e.g. `CGEventSource` allocation failure). `CGEvent::post` itself
/// does not report errors — it silently drops events when accessibility
/// permissions are missing, which we cannot detect at this layer.
fn simulate_with_retry(event_type: &EventType, stage: &'static str) -> Result<(), String> {
    for attempt in 0..SIMULATE_RETRY_MAX {
        match simulate(event_type) {
            Ok(()) => return Ok(()),
            Err(_) => {
                if attempt + 1 < SIMULATE_RETRY_MAX {
                    tracing::warn!(
                        attempt = attempt + 1,
                        max_attempts = SIMULATE_RETRY_MAX,
                        stage = stage,
                        "rdev::simulate failed, retrying"
                    );
                    thread::sleep(SIMULATE_RETRY_DELAY);
                } else {
                    return Err(format!("Failed to simulate {}", stage));
                }
            }
        }
    }
    Err(format!("Failed to simulate {}", stage))
}

// ponytail: Simple accessors inlined where called; keeping modifier functions for clarity
fn has_blocking_modifier(runtime: &PiTriggerRuntime) -> bool {
    runtime.modifiers.load(Ordering::Relaxed) & (MOD_CTRL | MOD_ALT | MOD_META) != 0
}

fn is_shift_pressed(runtime: &PiTriggerRuntime) -> bool {
    runtime.modifiers.load(Ordering::Relaxed) & MOD_SHIFT != 0
}

fn update_modifier_state(runtime: &PiTriggerRuntime, key: Key, pressed: bool) {
    let bit = match key {
        Key::ControlLeft | Key::ControlRight => MOD_CTRL,
        Key::Alt | Key::AltGr => MOD_ALT,
        Key::MetaLeft | Key::MetaRight => MOD_META,
        Key::ShiftLeft | Key::ShiftRight => MOD_SHIFT,
        _ => return,
    };
    if pressed {
        runtime.modifiers.fetch_or(bit, Ordering::Relaxed);
    } else {
        runtime.modifiers.fetch_and(!bit, Ordering::Relaxed);
    }
}

fn is_private_use_char(ch: char) -> bool {
    let code = ch as u32;
    (0xE000..=0xF8FF).contains(&code)
        || (0xF0000..=0xFFFFD).contains(&code)
        || (0x100000..=0x10FFFD).contains(&code)
}

fn map_keypress_to_char(key_name: Option<&str>, key: Key, shift_pressed: bool) -> Option<char> {
    // Prefer the layout-aware key name from rdev. Since rdev now uses
    // CGEventKeyboardGetUnicodeString (thread-safe, layout-aware) instead of
    // the TIS API, event.name is populated correctly for the current keyboard
    // layout on macOS 15+. The fallback mappings below serve as a defensive
    // fallback if CGEventKeyboardGetUnicodeString ever returns None (e.g. for
    // modifier-only events, or in rare edge cases).
    if let Some(name) = key_name {
        let mut chars = name.chars();
        if let Some(ch) = chars.next() {
            if chars.next().is_none() && !ch.is_control() && !is_private_use_char(ch) {
                return Some(ch);
            }
        }
    }

    fn map_key_to_digit(key: Key) -> Option<char> {
        match key {
            Key::Num0 | Key::Kp0 => Some('0'),
            Key::Num1 | Key::Kp1 => Some('1'),
            Key::Num2 | Key::Kp2 => Some('2'),
            Key::Num3 | Key::Kp3 => Some('3'),
            Key::Num4 | Key::Kp4 => Some('4'),
            Key::Num5 | Key::Kp5 => Some('5'),
            Key::Num6 | Key::Kp6 => Some('6'),
            Key::Num7 | Key::Kp7 => Some('7'),
            Key::Num8 | Key::Kp8 => Some('8'),
            Key::Num9 | Key::Kp9 => Some('9'),
            _ => None,
        }
    }

    // Defensive fallback: when Shift is held and rdev did not provide a key
    // name (e.g. CGEventKeyboardGetUnicodeString returned empty, or running
    // on an older/unpatched rdev), map shifted digit keys to their US keyboard
    // layout symbols. This is primarily needed for detecting the *- trigger,
    // where * is typed as Shift+8 on a US keyboard. Normally this path is not
    // reached because CGEventKeyboardGetUnicodeString correctly returns the
    // layout-aware character.
    //
    // M4 fix: this fallback is US-layout only. On non-US layouts (e.g. German
    // where Shift+8 is also '*', but French where Shift+8 is '_'), this can
    // produce wrong characters. Log a warning when the fallback fires so
    // non-US users can diagnose trigger-detection issues.
    fn map_shifted_digit_key(key: Key) -> Option<char> {
        let mapped = match key {
            Key::Num1 => Some('!'),
            Key::Num2 => Some('@'),
            Key::Num3 => Some('#'),
            Key::Num4 => Some('$'),
            Key::Num5 => Some('%'),
            Key::Num6 => Some('^'),
            Key::Num7 => Some('&'),
            Key::Num8 => Some('*'),
            Key::Num9 => Some('('),
            Key::Num0 => Some(')'),
            _ => None,
        };
        if mapped.is_some() {
            tracing::warn!(
                key = ?key,
                mapped = ?mapped,
                "US-layout fallback fired (CGEventKeyboardGetUnicodeString returned empty); \
                 character may be wrong on non-US keyboards"
            );
        }
        mapped
    }

    match key {
        Key::Space => Some(' '),
        Key::KpMinus => Some('-'),
        // Shift+Minus produces '_' on US layout; return '-' only without Shift
        // to prevent false trigger detection when the user types *_ (Shift+8,
        // Shift+Minus) which would otherwise be misinterpreted as *-.
        Key::Minus => Some(if shift_pressed { '_' } else { '-' }),
        Key::KpPlus => Some('+'),
        Key::KpMultiply => Some('*'),
        Key::Equal => Some(if shift_pressed { '+' } else { '=' }),
        _ => {
            if shift_pressed {
                if let Some(ch) = map_shifted_digit_key(key) {
                    return Some(ch);
                }
            }
            map_key_to_digit(key)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn navigation_and_editing_shortcuts_invalidate_pending_trigger() {
        for (key, modifiers, shift) in [
            (Key::LeftArrow, false, false),
            (Key::RightArrow, false, false),
            (Key::Home, false, false),
            (Key::End, false, false),
            (Key::Tab, false, false),
            (Key::Delete, false, false),
            (Key::Escape, false, false),
            (Key::KeyA, true, false),
            (Key::KeyV, true, false),
            (Key::Backspace, true, false),
            (Key::Return, true, false),
            (Key::Return, false, true),
        ] {
            let mut buffer = String::from("KEEP*-1");
            apply_trigger_key(
                &mut buffer,
                classify_trigger_key(key, None, modifiers, shift),
            );
            assert_eq!(
                apply_trigger_key(&mut buffer, TriggerKey::Submit),
                None,
                "{key:?}"
            );
        }
    }

    #[test]
    fn shift_and_printable_input_keep_valid_trigger() {
        let mut buffer = String::new();
        for (key, name, shift) in [
            (Key::ShiftLeft, None, true),
            (Key::Num8, Some("*"), true),
            (Key::Minus, Some("-"), false),
            (Key::Num1, Some("1"), false),
        ] {
            apply_trigger_key(&mut buffer, classify_trigger_key(key, name, false, shift));
        }
        assert_eq!(
            apply_trigger_key(&mut buffer, TriggerKey::Submit),
            Some((vec![RapidToken::Id(1)], 3))
        );
    }

    #[test]
    fn mouse_click_and_scroll_clear_trigger_without_swallowing_events() {
        let (sender, receiver) = mpsc::channel();
        let runtime = PiTriggerRuntime {
            sender,
            input_buffer: Mutex::new(String::new()),
            capture_suspend_count: AtomicU32::new(0),
            modifiers: AtomicU8::new(0),
            last_input_at: Mutex::new(None),
            last_foreground_pid: Mutex::new(None),
            shutdown_requested: AtomicBool::new(false),
        };
        for event_type in [
            EventType::ButtonPress(rdev::Button::Left),
            EventType::ButtonPress(rdev::Button::Right),
            EventType::ButtonPress(rdev::Button::Middle),
            EventType::ButtonPress(rdev::Button::Unknown(4)),
            EventType::Wheel {
                delta_x: 0,
                delta_y: 1,
            },
        ] {
            *runtime.input_buffer.lock().unwrap() = "KEEP*-1".into();
            assert!(!handle_runtime_event(
                &runtime,
                Event {
                    event_type,
                    name: None,
                    time: std::time::SystemTime::now()
                }
            ));
            assert_eq!(
                apply_trigger_key(
                    &mut runtime.input_buffer.lock().unwrap(),
                    TriggerKey::Submit
                ),
                None
            );
            assert!(receiver.try_recv().is_err());
        }
    }

    #[test]
    fn arrow_keys_with_macos_private_use_names_are_not_text_input() {
        assert_eq!(
            map_keypress_to_char(Some("\u{F700}"), Key::UpArrow, false),
            None
        );
        assert_eq!(
            map_keypress_to_char(Some("\u{F701}"), Key::DownArrow, false),
            None
        );
        assert_eq!(
            map_keypress_to_char(Some("\u{F702}"), Key::LeftArrow, false),
            None
        );
        assert_eq!(
            map_keypress_to_char(Some("\u{F703}"), Key::RightArrow, false),
            None
        );
    }

    #[test]
    fn printable_key_names_and_trigger_fallbacks_still_map_to_chars() {
        assert_eq!(map_keypress_to_char(Some("é"), Key::KeyE, false), Some('é'));
        assert_eq!(map_keypress_to_char(None, Key::Num8, true), Some('*')); // US layout fallback
        assert_eq!(map_keypress_to_char(None, Key::Minus, false), Some('-'));
    }

    // Keys previously caught by is_non_text_key now return None via the
    // match `_` default branch (key_name=None) or the is_control filter
    // (key_name=control char). This test pins that behavior-preserving
    // deletion: none of these keys appear in the match's concrete arms.
    #[test]
    fn function_keys_return_none_without_blacklist_guard() {
        // key_name=None: match `_` → map_key_to_digit → None
        assert_eq!(map_keypress_to_char(None, Key::F1, false), None);
        assert_eq!(map_keypress_to_char(None, Key::Escape, false), None);
        assert_eq!(map_keypress_to_char(None, Key::Delete, false), None);
        assert_eq!(map_keypress_to_char(None, Key::ShiftLeft, false), None);
        assert_eq!(map_keypress_to_char(None, Key::Home, false), None);
        // key_name=control char: is_control filter → match `_` → None
        assert_eq!(map_keypress_to_char(Some("\t"), Key::Tab, false), None);
        assert_eq!(
            map_keypress_to_char(Some("\u{1B}"), Key::Escape, false),
            None
        );
    }

    // ── InputCaptureSuspendGuard leak/resume tests ──
    //
    // In the test environment, `PI_TRIGGER_STATE` is not initialized, so
    // `InputCaptureSuspendGuard::new()` returns `resume_needed: false` and
    // `resume_input_capture()` is a no-op. These tests verify the methods
    // don't panic and the leak/drop interaction is correct.

    #[test]
    fn input_capture_suspend_guard_new_without_state_is_noop() {
        // Without PI_TRIGGER_STATE initialized, new() should return
        // resume_needed: false (no-op guard).
        let guard = super::InputCaptureSuspendGuard::new();
        // Drop should be safe — resume_needed is false.
        drop(guard);
    }

    #[test]
    fn force_resume_input_capture_does_not_panic_without_state() {
        // Without PI_TRIGGER_STATE initialized, this should be a safe no-op.
        super::force_resume_input_capture();
    }
}

/// Get the frontmost application's process identifier via NSWorkspace.
/// Returns `None` if the workspace or frontmost application is unavailable.
/// Runs inside the rdev::grab callback — uses catch_unwind for panic safety.
fn foreground_process_id() -> Option<i32> {
    use cocoa::base::{id, nil};
    use cocoa::foundation::NSAutoreleasePool;
    use objc::{class, msg_send, sel, sel_impl};

    let result = panic::catch_unwind(AssertUnwindSafe(|| unsafe {
        let pool = NSAutoreleasePool::new(nil);
        let workspace: id = msg_send![class!(NSWorkspace), sharedWorkspace];
        let pid = if workspace != nil {
            let application: id = msg_send![workspace, frontmostApplication];
            if application != nil {
                // processIdentifier returns NSInteger (i64 on 64-bit macOS).
                // Real PIDs always fit in i32 (pid_t).
                let process_id: i64 = msg_send![application, processIdentifier];
                Some(process_id as i32)
            } else {
                None
            }
        } else {
            None
        };
        let _: () = msg_send![pool, drain];
        pid
    }));

    match result {
        Ok(pid) => pid,
        Err(panic_payload) => {
            tracing::error!(panic = ?panic_payload, "PANIC in foreground_process_id (suppressed)");
            None
        }
    }
}

/// Capture a lightweight focus snapshot in the keyboard hook callback thread.
/// This runs inside the rdev::grab callback on a CoreGraphics CFRunLoop thread,
/// so we use the same panic-safety pattern as `is_current_process_foreground_macos`.
/// The snapshot captures bundle_identifier + process_id, which is sufficient to
/// build the immutable foreground-window snapshot on the worker thread.
fn capture_focus_snapshot() -> Option<FocusSnapshot> {
    use cocoa::base::{id, nil};
    use cocoa::foundation::NSAutoreleasePool;
    use objc::{class, msg_send, sel, sel_impl};
    use std::ffi::CStr;

    let result = panic::catch_unwind(AssertUnwindSafe(|| unsafe {
        let pool = NSAutoreleasePool::new(nil);
        let workspace: id = msg_send![class!(NSWorkspace), sharedWorkspace];
        if workspace == nil {
            let _: () = msg_send![pool, drain];
            return None;
        }

        let application: id = msg_send![workspace, frontmostApplication];
        if application == nil {
            let _: () = msg_send![pool, drain];
            return None;
        }

        let process_id: i32 = msg_send![application, processIdentifier];
        let bundle_identifier_nsstring: id = msg_send![application, bundleIdentifier];

        let bundle_identifier = if bundle_identifier_nsstring != nil {
            let utf8: *const std::os::raw::c_char =
                msg_send![bundle_identifier_nsstring, UTF8String];
            if !utf8.is_null() {
                crate::insert_session::trim_non_empty(Some(
                    CStr::from_ptr(utf8).to_string_lossy().as_ref(),
                ))
            } else {
                None
            }
        } else {
            None
        };

        let snapshot = FocusSnapshot {
            bundle_identifier,
            process_id,
            // Capture the stable kCGWindowNumber at trigger time for cross-Phase
            // identity comparison. CGWindowList is a direct CoreGraphics call
            // (no subprocess), fast enough for the hook callback.
            window_id: crate::shortcut::foreground::capture_frontmost_window_id(process_id),
        };

        let _: () = msg_send![pool, drain];
        Some(snapshot)
    }));

    match result {
        Ok(snapshot) => snapshot,
        Err(panic_payload) => {
            tracing::error!(panic = ?panic_payload, "PANIC in capture_focus_snapshot (suppressed)");
            None
        }
    }
}

#[derive(Debug)]
pub struct InputCaptureSuspendGuard {
    resume_needed: bool,
}

impl Default for InputCaptureSuspendGuard {
    fn default() -> Self {
        Self::new()
    }
}

impl InputCaptureSuspendGuard {
    pub fn new() -> Self {
        let mut resume_needed = false;
        if let Some(state) = PI_TRIGGER_STATE.get() {
            state
                .runtime
                .capture_suspend_count
                .fetch_add(1, Ordering::AcqRel);
            resume_needed = true;
        }
        Self { resume_needed }
    }
    // When the job is dropped (evicted, cancelled), the guard's Drop fires
    // automatically, resuming capture.
}

impl Drop for InputCaptureSuspendGuard {
    fn drop(&mut self) {
        if !self.resume_needed {
            return;
        }
        if let Some(state) = PI_TRIGGER_STATE.get() {
            state
                .runtime
                .capture_suspend_count
                .fetch_sub(1, Ordering::AcqRel);
        }
    }
}

/// Forcefully reset the capture suspend count to 0.
///
/// Used by panic handlers where the exact number of leaked guards is unknown.
/// In normal operation, prefer [`resume_input_capture`] which decrements by 1.
pub(crate) fn force_resume_input_capture() {
    if let Some(state) = PI_TRIGGER_STATE.get() {
        state
            .runtime
            .capture_suspend_count
            .store(0, Ordering::Release);
    }
}

pub(super) fn shutdown() {
    if let Some(state) = PI_TRIGGER_STATE.get() {
        state
            .runtime
            .shutdown_requested
            .store(true, Ordering::SeqCst);
        tracing::info!("Shutdown requested for macOS listener");
    }
    // Wake the rdev grab loop with a harmless synthetic key event
    let _ = simulate(&EventType::KeyPress(Key::CapsLock));
    let _ = simulate(&EventType::KeyRelease(Key::CapsLock));

    tracing::info!("macOS listener shutdown complete");
}
