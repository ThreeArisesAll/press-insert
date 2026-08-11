//! macOS trackpad gesture detection module.
//!
//! Detects modifier key (⌘ Cmd) + two-finger scroll up/down gestures
//! to trigger showing the application window.
//!
//! Uses CGEventTap to listen for scroll wheel events and checks for
//! the Cmd modifier key being held. Requires Accessibility permission.
//!
//! # How it works
//!
//! 1. A background thread creates a `CGEventTap` that listens for scroll wheel events.
//! 2. When a scroll event arrives, we check if ⌘ Cmd is held.
//! 3. If the scroll delta exceeds a threshold (either direction), we emit
//!    `insert_key_pressed` to show the application window.
//! 4. Gesture debouncing: only trigger once per continuous scroll sequence
//!    (tracked via the scroll phase: Began → Changed → Ended).

// ---------------------------------------------------------------------------
// Platform gate — the entire module is macOS-only
// ---------------------------------------------------------------------------

#[cfg(target_os = "macos")]
use crate::macos_cg::*;
#[cfg(target_os = "macos")]
use std::os::raw::c_void;
#[cfg(target_os = "macos")]
use std::panic::{self, AssertUnwindSafe};
#[cfg(target_os = "macos")]
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(target_os = "macos")]
use std::sync::OnceLock;
#[cfg(target_os = "macos")]
use std::thread;
use tauri::AppHandle;
#[cfg(target_os = "macos")]
use tauri::Emitter;

// ============================================================
// Constants
// ============================================================

/// Scroll delta threshold — deltaY must exceed this (absolute) to trigger.
/// Using the line-based delta field (kCGScrollWheelEventDeltaAxis1):
/// - Normal scrolling produces delta 1–2 per event
/// - A deliberate swipe produces delta 2–6 per event
/// - Setting to 1 catches light swipes; setting to 3 requires forceful swipes
///
/// We use 1 for maximum sensitivity while still filtering out sub-line noise.
#[cfg(target_os = "macos")]
const SCROLL_THRESHOLD: i64 = 1;

// ============================================================
// Bundled global state
// ============================================================

/// A raw pointer wrapper that is `Send + Sync`.
/// Used to store CoreFoundation/CoreGraphics opaque pointers in `OnceLock`.
/// Safety: these pointers are written once at init and only read afterward;
/// the pointed-to objects are thread-safe (CFRunLoop, CGEventTap).
#[cfg(target_os = "macos")]
struct CfPtr(*mut c_void);

#[cfg(target_os = "macos")]
unsafe impl Send for CfPtr {}
#[cfg(target_os = "macos")]
unsafe impl Sync for CfPtr {}

/// All mutable state for trackpad gesture detection, bundled into a single
/// OnceLock to minimize global statics.
///
/// **Why OnceLock**: Cannot be eliminated because the CGEventTap callback
/// runs on a CoreGraphics CFRunLoop thread and needs thread-safe access to
/// the AppHandle, gesture flags, and CoreFoundation references. Passing
/// these through the CGEventTap user_info pointer would require managing
/// the pointer's lifetime across threads, which is equivalent to OnceLock
/// under the hood.
///
/// **Initialization**: Called once during app startup via
/// `init_trackpad_gesture_listener(app_handle)` in `main.rs` setup.
/// **Shutdown**: `shutdown_trackpad_gesture_listener()` is called during
/// `RunEvent::ExitRequested` to signal the CFRunLoop to stop.
#[cfg(target_os = "macos")]
struct TrackpadGestureState {
    app_handle: AppHandle,
    shutdown_requested: AtomicBool,
    in_gesture: AtomicBool,
    run_loop_ref: OnceLock<CfPtr>,
    event_tap_ref: OnceLock<CfPtr>,
}

#[cfg(target_os = "macos")]
static TRACKPAD_GESTURE_STATE: OnceLock<TrackpadGestureState> = OnceLock::new();

// ============================================================
// Public API
// ============================================================

/// Initialize the trackpad gesture listener.
///
/// Spawns a background thread that runs a CGEventTap to detect
/// modifier key + two-finger scroll gestures.
///
/// On macOS, this requires Accessibility permission. If the permission
/// is not granted, the function logs a warning and returns gracefully.
#[cfg(target_os = "macos")]
pub fn init_trackpad_gesture_listener(app_handle: &AppHandle) {
    if TRACKPAD_GESTURE_STATE.get().is_some() {
        tracing::warn!("Already initialized, skipping");
        return;
    }
    let _ = TRACKPAD_GESTURE_STATE.set(TrackpadGestureState {
        app_handle: app_handle.clone(),
        shutdown_requested: AtomicBool::new(false),
        in_gesture: AtomicBool::new(false),
        run_loop_ref: OnceLock::new(),
        event_tap_ref: OnceLock::new(),
    });

    match thread::Builder::new()
        .name("trackpad-gesture".into())
        .spawn(run_event_tap_loop)
    {
        Ok(_) => tracing::info!("Listener thread started"),
        Err(e) => tracing::error!(error = %e, "Failed to start listener thread"),
    }
}

/// Shut down the trackpad gesture listener.
///
/// Signals the listener thread to stop and breaks out of the CFRunLoop.
#[cfg(target_os = "macos")]
pub fn shutdown_trackpad_gesture_listener() {
    if let Some(state) = TRACKPAD_GESTURE_STATE.get() {
        state.shutdown_requested.store(true, Ordering::SeqCst);

        // Stop the CFRunLoop on the listener thread so it can exit cleanly.
        if let Some(rl) = state.run_loop_ref.get() {
            unsafe { CFRunLoopStop(rl.0 as CGRunLoopRef) };
        }
    }

    tracing::info!("Shutdown complete");
}

/// No-op on non-macOS platforms.
#[cfg(not(target_os = "macos"))]
pub fn init_trackpad_gesture_listener(_app_handle: &AppHandle) {}

/// No-op on non-macOS platforms.
#[cfg(not(target_os = "macos"))]
pub fn shutdown_trackpad_gesture_listener() {}

// ============================================================
// Event tap implementation (macOS only)
// ============================================================

/// Entry point for the listener thread.
///
/// Creates a CGEventTap, adds it to the thread's CFRunLoop, and runs
/// the loop until shutdown is requested.
#[cfg(target_os = "macos")]
fn run_event_tap_loop() {
    let state = match TRACKPAD_GESTURE_STATE.get() {
        Some(s) => s,
        None => {
            tracing::error!("State not initialized, cannot run event tap");
            return;
        }
    };

    let tap = unsafe {
        CGEventTapCreate(
            KCG_SESSION_EVENT_TAP,
            KCG_HEAD_INSERT_EVENT_TAP,
            KCG_EVENT_TAP_OPTION_LISTEN_ONLY,
            1u64 << KCG_EVENT_SCROLL_WHEEL,
            event_tap_callback,
            std::ptr::null_mut(),
        )
    };

    if tap.is_null() {
        tracing::error!(
            "Failed to create CGEventTap. \
             This usually means Accessibility permission is not granted. \
             Trackpad gesture triggers will be unavailable. \
             Grant permission in: System Settings → Privacy & Security → Accessibility"
        );
        return;
    }

    // Store the tap ref so we can re-enable it after a timeout.
    let _ = state.event_tap_ref.set(CfPtr(tap as *mut c_void));

    let source = unsafe { CFMachPortCreateRunLoopSource(std::ptr::null(), tap, 0) };
    if source.is_null() {
        tracing::error!("Failed to create CFRunLoopSource");
        unsafe { CFRelease(tap as *const c_void) };
        return;
    }

    let run_loop = unsafe { CFRunLoopGetCurrent() };
    let _ = state.run_loop_ref.set(CfPtr(run_loop as *mut c_void));

    unsafe {
        CFRunLoopAddSource(run_loop, source, kCFRunLoopCommonModes);
    }

    tracing::info!("Event tap installed, entering run loop");
    unsafe { CFRunLoopRun() };

    // Cleanup (reached after CFRunLoopStop)
    unsafe {
        CFRelease(source as *const c_void);
        CFRelease(tap as *const c_void);
    }
    tracing::info!("Run loop exited, thread ending");
}

/// The CGEventTap callback function.
///
/// Runs on the CoreGraphics CFRunLoop thread. Must not panic — any panic
/// would unwind through C frames and cause SIGABRT.
#[cfg(target_os = "macos")]
unsafe extern "C" fn event_tap_callback(
    _proxy: *mut c_void,
    event_type: CGEventType,
    event: CGEventRef,
    _user_info: *mut c_void,
) -> CGEventRef {
    // Handle tap-disabled-by-timeout: re-enable the tap so it keeps working.
    if event_type == KCG_EVENT_TAP_DISABLED_BY_TIMEOUT {
        tracing::warn!("Event tap disabled by timeout, re-enabling");
        if let Some(state) = TRACKPAD_GESTURE_STATE.get() {
            if let Some(tap_ref) = state.event_tap_ref.get() {
                CGEventTapEnable(tap_ref.0 as CGEventTapRef, true);
            }
        }
        return std::ptr::null_mut();
    }

    // Panic safety: catch_unwind prevents unwinding through C frames.
    let result = panic::catch_unwind(AssertUnwindSafe(|| handle_scroll_event(event)));

    if let Err(panic_payload) = result {
        tracing::error!(
            panic = ?panic_payload,
            "PANIC in event tap callback (suppressed)"
        );
    }

    // Return null to not modify the event (listen-only mode).
    std::ptr::null_mut()
}

/// Process a single scroll wheel event.
///
/// Checks for the Cmd modifier and scroll delta threshold, then emits
/// the appropriate Tauri event.
#[cfg(target_os = "macos")]
fn handle_scroll_event(event: CGEventRef) {
    let state = match TRACKPAD_GESTURE_STATE.get() {
        Some(s) => s,
        None => return,
    };

    if state.shutdown_requested.load(Ordering::Relaxed) {
        return;
    }

    // ---- Modifier key check ----
    let flags = unsafe { CGEventGetFlags(event) };
    if (flags & KCG_EVENT_FLAG_MASK_COMMAND) == 0 {
        // Cmd key not held — skip this event but don't reset IN_GESTURE.
        // The user might momentarily release Cmd mid-swipe; we don't want to
        // lose the gesture state. It will be reset on the next Began phase.
        return;
    }

    // ---- Scroll phase for debouncing ----
    let touch_phase = unsafe { CGEventGetIntegerValueField(event, KCG_SCROLL_WHEEL_EVENT_PHASE) };
    let momentum_phase =
        unsafe { CGEventGetIntegerValueField(event, KCG_SCROLL_WHEEL_EVENT_MOMENTUM_PHASE) };

    // Skip momentum scrolling (inertial scrolling after fingers lift).
    // We only want the intentional, fingers-on-trackpad gesture.
    if momentum_phase != 0 {
        return;
    }

    // Reset gesture tracking when a new touch begins.
    if touch_phase == KCG_SCROLL_PHASE_BEGAN {
        state.in_gesture.store(false, Ordering::Relaxed);
    }

    // Skip "Ended" and "Cancelled" phases — no useful delta.
    if touch_phase == KCG_SCROLL_PHASE_ENDED || touch_phase == KCG_SCROLL_PHASE_CANCELLED {
        return;
    }

    // ---- Scroll delta check ----
    // Note: some macOS versions report non-zero delta on the Began phase.
    let delta_y =
        unsafe { CGEventGetIntegerValueField(event, KCG_SCROLL_WHEEL_EVENT_DELTA_AXIS_1) };

    if delta_y.abs() < SCROLL_THRESHOLD {
        return;
    }

    // ---- Debounce: one trigger per gesture sequence ----
    if state.in_gesture.load(Ordering::Relaxed) {
        return;
    }
    state.in_gesture.store(true, Ordering::Relaxed);

    // ---- Emit Tauri event ----
    // Both scroll-up and scroll-down with Cmd show the window
    // (same event as Insert key).
    if let Err(e) = state.app_handle.emit(crate::events::INSERT_KEY_PRESSED, ()) {
        tracing::error!(error = %e, "Failed to emit insert_key_pressed");
    }
    let direction = if delta_y > 0 { "up" } else { "down" };
    tracing::info!(direction = direction, "Cmd+scroll detected, showing window");
}
