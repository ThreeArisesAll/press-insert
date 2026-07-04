//! macOS (and generic Unix) keyboard-hook implementation using the `rdev`
//! crate.
//!
//! Spawns a background thread that listens for global key events, builds a
//! character buffer, and detects PI trigger patterns (`*-` / `--`). When a
//! trigger is found, it spawns a [`TriggerJob`] for execution.
//!
//! The listener supports two modes:
//! * **Grab** — actively intercepts keys (prevents them from reaching the
//!   foreground app) while a trigger is being typed.
//! * **Listen** (passive fallback) — only monitors keys without interception.

use super::insert::{execute_trigger_job, DirectInsertError};
use super::parsing::{
    append_buffer_char_with_limit, clear_runtime_input_buffer, extract_trigger_from_buffer,
    reset_buffer_if_idle as shared_reset_buffer_if_idle,
    touch_last_input as shared_touch_last_input,
};
use super::types::DirectInsertListenerStatus;
use crate::insert_session::InsertTargetStrength;
use rdev::{grab, listen, simulate, Event, EventType, Key};
use std::panic::{self, AssertUnwindSafe};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU8, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

use super::types::FOCUS_CHANGED_ERROR_MESSAGE;

#[derive(Debug, Clone)]
struct TriggerJob {
    rapid_ids: Vec<i64>,
    token_length: usize,
    /// Snapshot of the foreground application captured in the keyboard hook callback,
    /// before any focus change can occur (e.g. template value popup stealing focus).
    focus_snapshot: Option<FocusSnapshot>,
}

/// Lightweight focus snapshot captured at trigger time in the keyboard hook callback.
/// This mirrors the Windows approach of storing `foreground_hwnd` in the TriggerJob,
/// but uses macOS-specific identifiers (bundle identifier, process id) instead.
#[derive(Debug, Clone)]
struct FocusSnapshot {
    bundle_identifier: Option<String>,
    process_id: i32,
    window_title: Option<String>,
    /// Stable per-window identifier (`kCGWindowNumber`), captured at trigger
    /// time for cross-Phase identity comparison (P1-3 fix). Unlike
    /// `window_title`, this ID is stable for the window's lifetime.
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
    shutdown_requested: AtomicBool,
}

/// Bundled state for the macOS PI trigger listener.
///
/// Contains the PiTriggerRuntime (channel, buffer, flags), the listener status
/// (ready state, mode description), and the join handle for the listener thread.
///
/// **Why OnceLock**: Cannot be eliminated because the rdev grab/listen callbacks
/// run on a CoreGraphics CFRunLoop thread and require static-lifetime access to
/// the runtime state.
///
/// **Initialization**: Called once during app startup via
/// `pi_trigger::init_pi_trigger_listener(app_handle)` in `main.rs` setup.
/// **Shutdown**: `shutdown()` is called during exit via
/// `pi_trigger::shutdown_pi_trigger_listener()`.
struct UnixPiTriggerState {
    runtime: PiTriggerRuntime,
    listener_status: Mutex<DirectInsertListenerStatus>,
    listener_join_handle: Mutex<Option<std::thread::JoinHandle<()>>>,
}

static PI_TRIGGER_STATE: OnceLock<UnixPiTriggerState> = OnceLock::new();

/// AppHandle used by the grab callback to emit Insert/Ctrl+Alt+I shortcut events.
static SHORTCUT_HANDLE: OnceLock<AppHandle> = OnceLock::new();

fn with_listener_status<F, R>(f: F) -> Option<R>
where
    F: FnOnce(&mut DirectInsertListenerStatus) -> R,
{
    let state = PI_TRIGGER_STATE.get()?;
    let mut status = state.listener_status.lock().ok()?;
    Some(f(&mut status))
}

fn update_listener_status(ready: bool, mode: &str, detail: Option<String>) {
    with_listener_status(|status| {
        *status = DirectInsertListenerStatus {
            ready,
            mode: mode.to_string(),
            detail,
        };
    });
}

pub(super) fn listener_status() -> DirectInsertListenerStatus {
    PI_TRIGGER_STATE
        .get()
        .and_then(|state| state.listener_status.lock().ok())
        .map(|status| status.clone())
        .unwrap_or(DirectInsertListenerStatus {
            ready: false,
            mode: "unknown".to_string(),
            detail: Some("Direct Insert listener status is temporarily unavailable.".to_string()),
        })
}

pub(super) fn init(app_handle: &AppHandle) {
    if PI_TRIGGER_STATE.get().is_some() {
        return;
    }

    let (sender, receiver) = mpsc::channel::<TriggerJob>();

    let _ = SHORTCUT_HANDLE.set(app_handle.clone());

    if PI_TRIGGER_STATE
        .set(UnixPiTriggerState {
            runtime: PiTriggerRuntime {
                sender,
                input_buffer: Mutex::new(String::new()),
                capture_suspend_count: AtomicU32::new(0),
                modifiers: AtomicU8::new(0),
                last_input_at: Mutex::new(None),
                shutdown_requested: AtomicBool::new(false),
            },
            listener_status: Mutex::new(DirectInsertListenerStatus {
                ready: false,
                mode: "starting".to_string(),
                detail: Some("Direct Insert listener is still starting.".to_string()),
            }),
            listener_join_handle: Mutex::new(None),
        })
        .is_err()
    {
        return;
    }

    let worker_app = app_handle.clone();
    thread::spawn(move || {
        super::run_trigger_worker_loop(worker_app, receiver, process_trigger_job);
    });
    let listener_handle = thread::spawn(listener_loop);
    if let Some(state) = PI_TRIGGER_STATE.get() {
        if let Ok(mut guard) = state.listener_join_handle.lock() {
            *guard = Some(listener_handle);
        }
    }

    tracing::info!("Global trigger listener initialized (macOS)");
}

fn listener_loop() {
    update_listener_status(
        true,
        "grab",
        Some("Direct Insert listener is using global keyboard grab mode.".to_string()),
    );
    let grab_result = grab(|event| {
        // SAFETY: The rdev::grab callback runs inside a CoreGraphics CFRunLoop C
        // stack frame. If this callback panics, the Rust panic unwinder will attempt
        // to unwind through C frames, which is undefined behavior and causes SIGABRT.
        // catch_unwind prevents that — on panic we simply pass the event through.
        let panic_fallback = event.clone();
        let swallow = match panic::catch_unwind(AssertUnwindSafe(|| handle_event(event, true))) {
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
        update_listener_status(
            false,
            "grab-failed",
            Some(format!("Global keyboard grab failed: {:?}", error)),
        );
        tracing::warn!(error = ?error, "Global keyboard grab unavailable, falling back to passive listener");
        update_listener_status(
            false,
            "listen",
            Some(
                "Passive listener mode: trigger processing is disabled because \
                 key interception (grab) is unavailable. The Return key cannot \
                 be swallowed, so triggers would leave residual text in the \
                 input field."
                    .to_string(),
            ),
        );
        if let Err(listen_error) = listen(|event| {
            // Same panic guard for listen callback
            let _ = panic::catch_unwind(AssertUnwindSafe(|| handle_event(event, false)));
        }) {
            update_listener_status(
                false,
                "unavailable",
                Some(format!(
                    "Direct Insert listener failed in both grab and passive modes: {:?}",
                    listen_error
                )),
            );
            tracing::error!(error = ?listen_error, "Failed to start passive keyboard listener");
        }
    }
}

fn handle_event(event: Event, can_swallow_enter: bool) -> bool {
    let state = match PI_TRIGGER_STATE.get() {
        Some(state) => state,
        None => return false,
    };

    if state.runtime.shutdown_requested.load(Ordering::Relaxed) {
        return false;
    }

    match event.event_type {
        EventType::KeyPress(key) => handle_key_press(
            &state.runtime,
            key,
            event.name.as_deref(),
            can_swallow_enter,
        ),
        EventType::KeyRelease(key) => {
            if state.runtime.capture_suspend_count.load(Ordering::Acquire) > 0 {
                return false;
            }
            update_modifier_state(&state.runtime, key, false);
            false
        }
        _ => false,
    }
}

fn handle_key_press(
    runtime: &PiTriggerRuntime,
    key: Key,
    key_name: Option<&str>,
    can_swallow_enter: bool,
) -> bool {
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
            if let Some(app) = SHORTCUT_HANDLE.get() {
                let _ = app.emit(crate::events::INSERT_KEY_PRESSED, ());
            }
            // Don't swallow — let the key pass through to the foreground app
        }
    }

    if is_current_process_foreground_macos() {
        clear_runtime_input_buffer(runtime, |rt| &rt.input_buffer);
        touch_last_input(runtime);
        return false;
    }

    reset_buffer_if_idle(runtime);

    if matches!(key, Key::Return | Key::KpReturn) {
        let mut swallow_enter = false;
        if let Ok(mut buffer) = runtime.input_buffer.lock() {
            if let Some((rapid_ids, token_length)) = extract_trigger_from_buffer(&buffer) {
                if can_swallow_enter {
                    // Grab mode: swallow the Return key and process the trigger.
                    // The token_length backspaces will clean up the trigger token
                    // (e.g. `*-123`) from the input field.
                    //
                    // Capture focus snapshot IMMEDIATELY in the keyboard hook
                    // callback, while the target application still has focus.
                    // This prevents the race condition where focus changes
                    // between trigger detection and process_trigger_job execution
                    // on the worker thread.
                    let focus_snapshot = capture_focus_snapshot();
                    let job = TriggerJob {
                        rapid_ids,
                        token_length,
                        focus_snapshot,
                    };
                    swallow_enter = runtime.sender.send(job).is_ok();
                } else {
                    // Listen (passive fallback) mode: cannot swallow the Return
                    // key. If we processed the trigger, the unswallowed Return
                    // would reach the target application's input field, causing
                    // `*-123\n` to appear and potentially triggering premature
                    // form submission or message sending before the backspace
                    // cleanup could run. Skip trigger processing entirely —
                    // the user's input passes through unchanged.
                    tracing::warn!(
                        "Trigger pattern detected but ignored: listen mode \
                         cannot swallow the Return key. Trigger processing \
                         requires grab mode."
                    );
                }
            }
            buffer.clear();
        }

        touch_last_input(runtime);
        return swallow_enter;
    }

    if key == Key::Backspace {
        if let Ok(mut buffer) = runtime.input_buffer.lock() {
            buffer.pop();
        }
        touch_last_input(runtime);
        return false;
    }

    if has_blocking_modifier(runtime) {
        touch_last_input(runtime);
        return false;
    }

    if let Some(ch) = map_keypress_to_char(key_name, key, is_shift_pressed(runtime)) {
        if let Ok(mut buffer) = runtime.input_buffer.lock() {
            append_buffer_char_with_limit(&mut buffer, ch);
        }
        touch_last_input(runtime);
    }

    false
}

fn process_trigger_job(app_handle: &AppHandle, job: TriggerJob) -> Result<(), DirectInsertError> {
    let TriggerJob {
        rapid_ids,
        token_length,
        focus_snapshot,
    } = job;

    // H3 fix: fail-closed when focus snapshot could not be captured.
    //
    // `capture_focus_snapshot` returns None when NSWorkspace.frontmostApplication
    // is nil, the Objective-C bridge panics, or the app handle is unavailable.
    // Previously the function continued with `focus_target = None`, which
    // caused every downstream focus check to be skipped (validate_focus
    // closure, InsertSessionGuard target comparison, restore_focus_and_backspace
    // guard). The paste would then inject into whatever window happened to be
    // foreground at execution time — a fail-open security gap.
    //
    // Abort instead: no safe focus target means no safe paste target.
    let focus_snapshot = focus_snapshot.ok_or_else(|| {
        DirectInsertError::Other("Failed to capture focus snapshot at trigger time. Aborting insert to avoid pasting to the wrong window.".to_string())
    })?;

    // Resolve window_title on the worker thread (not in the hook callback).
    //
    // The keyboard hook callback (`capture_focus_snapshot`) intentionally skips
    // window_title because osascript/CGWindowList would be too slow for a
    // keyboard hook. Here on the worker thread we can afford the latency.
    //
    // We use `macos_front_window_title_for_pid` (CGWindowList API) rather than
    // `macos_front_window_title()` (osascript) because:
    // 1. It's faster — no subprocess fork/exec overhead.
    // 2. It queries by PID — always returns the title of the process that was
    //    frontmost at trigger time, even if the foreground has since changed.
    // 3. No accessibility permissions required (public CGWindowList API).
    let resolved_window_title = if focus_snapshot.window_title.is_some() {
        focus_snapshot.window_title.clone()
    } else {
        crate::shortcut::foreground::macos_front_window_title_for_pid(focus_snapshot.process_id)
    };

    // Build the macOS application handle and focus handle once from the
    // focus snapshot captured in the keyboard hook callback. These are reused
    // for both `focus_target` derivation and `previous_window` population,
    // avoiding redundant calls to `build_macos_application_handle` /
    // `build_macos_focus_handle` (A-2 fix).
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

    // Derive the InsertTargetIdentity for focus validation (Phase 2
    // re-validation and InsertSessionGuard target comparison).
    let focus_target = {
        let handle = focus_handle.as_deref().or(window_handle.as_deref());
        super::insert::derive_direct_insert_target(handle, InsertTargetStrength::Strong)
    };

    tracing::debug!(ids = ?rapid_ids, token_length = token_length, focus_target = ?focus_target, window_title = ?resolved_window_title, "Processing trigger job");

    // Set previous_window in ShortcutGlobalState from the same handles.
    // This is critical for macOS: the paste flow (execute_insert_sequence →
    // paste_sequence_part) relies on state.previous_window to restore focus
    // before pasting. Without this, the focus restoration mechanisms
    // (ensure_focus_on_previous_window, has_previous_window_focus,
    // is_focus_confirmation_supported) have no target to restore to.
    //
    // We also populate focus_handle (window-level) so that
    // `has_previous_window_focus` and `is_focus_confirmation_supported` can
    // perform window-level comparison during the paste flow. Note that
    // `restore_focus_to_previous_window` on macOS ignores focus_handle (it
    // only uses window_handle for app-level activation), so this doesn't
    // affect how focus is restored — only how it is validated.
    if let Some(state) = app_handle.try_state::<crate::insert_session::ShortcutGlobalState>() {
        let previous_window = crate::insert_session::ForegroundWindowInfo {
            window_title: resolved_window_title
                .clone()
                .or_else(|| focus_snapshot.window_title.clone()),
            process_name: focus_snapshot
                .bundle_identifier
                .clone()
                .or_else(|| Some(format!("PID: {}", focus_snapshot.process_id))),
            window_handle: window_handle.clone(),
            focus_handle: focus_handle.clone(),
            window_id: focus_snapshot.window_id,
        };
        if let Ok(mut guard) = state.previous_window.lock() {
            tracing::debug!(window = ?previous_window, "Setting previous_window for focus restoration");
            *guard = Some(previous_window);
        }
    }

    // Clone the snapshot for use in the focus validation closure.
    let snapshot_for_validation = focus_snapshot.clone();

    execute_trigger_job(
        app_handle,
        &rapid_ids,
        token_length,
        focus_target.clone(),
        move || {
            // Validate focus by comparing the current foreground application's
            // window_handle against the snapshot captured at trigger time.
            //
            // Previous implementation compared InsertTargetIdentity keys, but this
            // always failed because the keys used different prefixes:
            // - Expected: derive_direct_insert_target → "focus:bundle:com.example"
            // - Current:  derive_focus_target → "focus:bundle:com.example#wid:<u32>"
            //            or "window:bundle:com.example"
            // By comparing window_handle strings directly (both built via
            // build_macos_application_handle), we get a reliable application-level
            // comparison that correctly detects when the user has switched apps.
            let expected = &snapshot_for_validation;
            let expected_app_handle = crate::insert_session::build_macos_application_handle(
                expected.bundle_identifier.as_deref(),
                Some(expected.process_id),
            );
            let current_foreground = crate::shortcut::get_foreground_window_info_internal();
            let current_app_handle = current_foreground.window_handle.as_deref();

            match (expected_app_handle.as_deref(), current_app_handle) {
                (Some(expected_handle), Some(current_handle))
                    if expected_handle == current_handle => {}
                (None, None) => {}
                _ => {
                    return Err(FOCUS_CHANGED_ERROR_MESSAGE.to_string());
                }
            }
            Ok(())
        },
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

/// Delay between retry attempts for a single `rdev::simulate` call.
const SIMULATE_RETRY_DELAY: Duration = Duration::from_millis(5);

/// Delay between each backspace key press / release pair.
///
/// Some target applications (notably Electron-based editors) need time to
/// process each key event. The previous 2 ms delay was too fast and could
/// cause events to be coalesced or dropped.
const BACKSPACE_INTER_KEY_DELAY: Duration = Duration::from_millis(5);

/// Post-sequence settling delay.
///
/// After all backspace keys are sent, wait for the target application to
/// process them before returning. Without this delay, the caller may proceed
/// to the next step (e.g. clipboard paste) before the target app has finished
/// deleting characters, causing the pasted content to be inserted at the wrong
/// cursor position or interleaved with residual token characters.
const BACKSPACE_SETTLING_DELAY: Duration = Duration::from_millis(10);

fn simulate_backspace(count: usize) -> Result<(), String> {
    if count == 0 {
        return Ok(());
    }

    tracing::debug!(count = count, "Sending backspace to clear trigger token");

    let primary_result = simulate_backspace_with_rdev(count);
    if primary_result.is_ok() {
        // rdev::simulate on macOS posts events via CGEvent::post(HID), which
        // returns Ok even when the event is silently dropped (e.g. missing
        // accessibility permissions). We cannot verify deletion without
        // reading the target app's text field (impractical without full
        // accessibility APIs). The settling delay in simulate_backspace_with_rdev
        // gives the target app time to process events, and the caller
        // (restore_focus_and_backspace) ensures focus is on the target before
        // calling us. If the token still remains, the user will see it in
        // their input field and can manually delete it.
        tracing::debug!(
            count = count,
            "Backspace sent via rdev; deletion effectiveness could not be verified"
        );
        return Ok(());
    }

    let primary_error = primary_result
        .err()
        .unwrap_or_else(|| "backspace simulation failed".to_string());

    tracing::warn!(
        count = count,
        error = %primary_error,
        "rdev backspace failed, falling back to osascript"
    );

    #[cfg(target_os = "macos")]
    {
        return simulate_backspace_with_osascript(count).map_err(|fallback_error| {
            format!(
                "Failed to clear trigger token ({} characters). \
                 rdev: {}; osascript fallback: {}. \
                 The trigger token may remain in the input field.",
                count, primary_error, fallback_error,
            )
        });
    }

    #[cfg(not(target_os = "macos"))]
    Err(format!(
        "Failed to clear trigger token ({} characters): {}. \
         The trigger token may remain in the input field.",
        count, primary_error,
    ))
}

fn simulate_backspace_with_rdev(count: usize) -> Result<(), String> {
    for i in 0..count {
        simulate_with_retry(
            &EventType::KeyPress(Key::Backspace),
            "Backspace press",
            i + 1,
            count,
        )?;
        simulate_with_retry(
            &EventType::KeyRelease(Key::Backspace),
            "Backspace release",
            i + 1,
            count,
        )?;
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
fn simulate_with_retry(
    event_type: &EventType,
    stage: &'static str,
    key_index: usize,
    total_keys: usize,
) -> Result<(), String> {
    for attempt in 0..SIMULATE_RETRY_MAX {
        match simulate(event_type) {
            Ok(()) => return Ok(()),
            Err(error) => {
                if attempt + 1 < SIMULATE_RETRY_MAX {
                    tracing::warn!(
                        attempt = attempt + 1,
                        max_attempts = SIMULATE_RETRY_MAX,
                        stage = stage,
                        key_index = key_index,
                        total_keys = total_keys,
                        "rdev::simulate failed, retrying"
                    );
                    thread::sleep(SIMULATE_RETRY_DELAY);
                } else {
                    return Err(map_simulate_error(stage)(error));
                }
            }
        }
    }
    // Unreachable: the loop returns Ok on success or Err on the final attempt.
    Err(format!(
        "Failed to simulate {} after {} retries",
        stage, SIMULATE_RETRY_MAX
    ))
}

fn map_simulate_error(stage: &'static str) -> impl Fn(rdev::SimulateError) -> String {
    move |_| format!("Failed to simulate {}", stage)
}

#[cfg(target_os = "macos")]
fn simulate_backspace_with_osascript(count: usize) -> Result<(), String> {
    let script = format!(
        "tell application \"System Events\"\nrepeat {} times\nkey code 51\nend repeat\nend tell",
        count
    );
    let output = Command::new("osascript")
        .arg("-e")
        .arg(script)
        .output()
        .map_err(|error| format!("Failed to execute osascript for Backspace: {}", error))?;

    if output.status.success() {
        Ok(())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr);
        Err(format!(
            "osascript Backspace simulation failed: {}",
            stderr.trim()
        ))
    }
}

fn touch_last_input(runtime: &PiTriggerRuntime) {
    shared_touch_last_input(runtime, |rt| &rt.last_input_at);
}

fn reset_buffer_if_idle(runtime: &PiTriggerRuntime) {
    shared_reset_buffer_if_idle(runtime, |rt| &rt.last_input_at, |rt| &rt.input_buffer);
}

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

fn is_non_text_key(key: Key) -> bool {
    matches!(
        key,
        Key::Alt
            | Key::AltGr
            | Key::Backspace
            | Key::CapsLock
            | Key::ControlLeft
            | Key::ControlRight
            | Key::Delete
            | Key::DownArrow
            | Key::End
            | Key::Escape
            | Key::F1
            | Key::F2
            | Key::F3
            | Key::F4
            | Key::F5
            | Key::F6
            | Key::F7
            | Key::F8
            | Key::F9
            | Key::F10
            | Key::F11
            | Key::F12
            | Key::Function
            | Key::Home
            | Key::Insert
            | Key::KpDelete
            | Key::KpReturn
            | Key::LeftArrow
            | Key::MetaLeft
            | Key::MetaRight
            | Key::NumLock
            | Key::PageDown
            | Key::PageUp
            | Key::Pause
            | Key::PrintScreen
            | Key::Return
            | Key::RightArrow
            | Key::ScrollLock
            | Key::ShiftLeft
            | Key::ShiftRight
            | Key::Tab
            | Key::UpArrow
    )
}

fn is_private_use_char(ch: char) -> bool {
    let code = ch as u32;
    (0xE000..=0xF8FF).contains(&code)
        || (0xF0000..=0xFFFFD).contains(&code)
        || (0x100000..=0x10FFFD).contains(&code)
}

fn map_keypress_to_char(key_name: Option<&str>, key: Key, shift_pressed: bool) -> Option<char> {
    if is_non_text_key(key) {
        return None;
    }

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
    use super::map_keypress_to_char;
    use rdev::Key;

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
        assert_eq!(map_keypress_to_char(None, Key::Num8, true), Some('*'));
        assert_eq!(map_keypress_to_char(None, Key::Minus, false), Some('-'));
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
    fn input_capture_suspend_guard_leak_prevents_drop_resume() {
        let mut guard = super::InputCaptureSuspendGuard::new();
        guard.leak();
        // After leak, resume_needed is false — drop is a no-op.
        drop(guard);
    }

    #[test]
    fn resume_input_capture_does_not_panic_without_state() {
        // Without PI_TRIGGER_STATE initialized, this should be a safe no-op.
        super::resume_input_capture();
    }

    #[test]
    fn force_resume_input_capture_does_not_panic_without_state() {
        // Without PI_TRIGGER_STATE initialized, this should be a safe no-op.
        super::force_resume_input_capture();
    }
}

fn is_current_process_foreground_macos() -> bool {
    use cocoa::base::{id, nil};
    use cocoa::foundation::NSAutoreleasePool;
    use objc::{class, msg_send, sel, sel_impl};

    // This function is called inside the rdev::grab callback, which runs on a
    // CoreGraphics CFRunLoop thread. Any panic here would unwind through C frames
    // and cause SIGABRT. Wrap in catch_unwind as a safety net.
    let result = panic::catch_unwind(AssertUnwindSafe(|| unsafe {
        let pool = NSAutoreleasePool::new(nil);
        let workspace: id = msg_send![class!(NSWorkspace), sharedWorkspace];
        let is_foreground = if workspace != nil {
            let application: id = msg_send![workspace, frontmostApplication];
            if application != nil {
                // processIdentifier returns NSInteger which is i64 on 64-bit macOS.
                // Using i64 avoids type mismatch that could panic with verify_message feature.
                let process_id: i64 = msg_send![application, processIdentifier];
                process_id == std::process::id() as i64
            } else {
                false
            }
        } else {
            false
        };
        let _: () = msg_send![pool, drain];
        is_foreground
    }));

    match result {
        Ok(is_foreground) => is_foreground,
        Err(panic_payload) => {
            tracing::error!(panic = ?panic_payload, "PANIC in is_current_process_foreground_macos (suppressed)");
            false
        }
    }
}

/// Capture a lightweight focus snapshot in the keyboard hook callback thread.
/// This runs inside the rdev::grab callback on a CoreGraphics CFRunLoop thread,
/// so we use the same panic-safety pattern as `is_current_process_foreground_macos`.
/// The snapshot captures bundle_identifier + process_id, which is sufficient to
/// build a Strong InsertTarget later on the worker thread.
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
            // NOTE: We intentionally do NOT call macos_front_window_title() here
            // because it spawns an osascript subprocess, which is too slow for a
            // keyboard hook callback. The window_title is optional and can be
            // resolved later if needed for focus_handle construction.
            window_title: None,
            // Capture the stable kCGWindowNumber at trigger time for cross-Phase
            // identity comparison (P1-3 fix). CGWindowList is a direct
            // CoreGraphics call (no subprocess), fast enough for the hook
            // callback. Unlike window_title, this ID is stable for the window's
            // lifetime and does not change on save / dirty marker / tab switch.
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

pub(crate) struct InputCaptureSuspendGuard {
    resume_needed: bool,
}

impl InputCaptureSuspendGuard {
    pub(crate) fn new() -> Self {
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

    /// Prevent the `Drop` impl from decrementing the suspend count.
    ///
    /// Used by Phase 1 of the two-phase async template insert to keep
    /// capture suspended across the Phase 1 → Phase 2 gap. The count
    /// stays incremented; Phase 2 must call [`resume_input_capture`] to
    /// consume it before creating its own guard.
    ///
    /// If Phase 2 never runs (cancel, eviction, or expired job),
    /// [`resume_input_capture`] must be called explicitly to decrement
    /// the count and resume capture.
    pub(crate) fn leak(&mut self) {
        self.resume_needed = false;
    }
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

/// Decrement the capture suspend count by 1 (saturating, never below 0).
///
/// This is the counterpart to [`InputCaptureSuspendGuard::leak`]. It is
/// called when Phase 2 of the two-phase async template insert does not run
/// (user cancels, job is evicted, or the frontend never resolves the request),
/// and by Phase 2 itself to consume Phase 1's leaked count before creating
/// a new guard.
///
/// On non-macOS platforms or when the listener is not initialized, this
/// is a no-op.
pub(crate) fn resume_input_capture() {
    if let Some(state) = PI_TRIGGER_STATE.get() {
        let _ = state.runtime.capture_suspend_count.fetch_update(
            Ordering::AcqRel,
            Ordering::Acquire,
            |v| if v > 0 { Some(v - 1) } else { None },
        );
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

    // Detach the listener thread -- OS reclaims resources on process exit
    if let Some(state) = PI_TRIGGER_STATE.get() {
        if let Ok(mut guard) = state.listener_join_handle.lock() {
            if let Some(handle) = guard.take() {
                std::mem::drop(handle);
            }
        }
    }
    tracing::info!("macOS listener shutdown complete");
}
