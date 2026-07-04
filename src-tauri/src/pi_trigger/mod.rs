//! PI (PressInsert) trigger system: captures global keyboard input, detects
//! trigger patterns (`*-123` or `--456`), and dispatches content-insert jobs
//! without the quick-insert popup window.
//!
//! # Architecture
//!
//! * [`parsing`] — extracts trigger expressions from the character buffer.
//! * [`insert`] — executes a trigger job: looks up content by rapid-ID, resolves
//!   template variables, builds the insert payload.
//! * [`template`] — manages in-flight template-value requests
//!   (`{{variable_name}}`) with two-phase async resolution via PendingTemplateJobStore.
//! * Platform backends — [`unix_impl`] (macOS, `rdev` crate) and
//!   [`windows_impl`] (Win32 `WH_KEYBOARD_LL` hook) provide the low-level
//!   keyboard listener.
//! * [`types`] — shared constants, event names, and status types.

mod insert;
mod parsing;
mod template;
mod types;

#[cfg(not(feature = "tauri-test"))]
#[allow(unused_imports)]
pub(crate) use insert::DirectInsertError;
#[cfg(feature = "tauri-test")]
pub use insert::DirectInsertError;

#[cfg(feature = "tauri-test")]
pub use insert::DirectInsertLookupError;

#[cfg(not(feature = "tauri-test"))]
#[allow(unused_imports)]
pub(crate) use insert::execute_trigger_job;
#[cfg(feature = "tauri-test")]
pub use insert::execute_trigger_job;

#[cfg(feature = "tauri-test")]
pub use insert::execute_trigger_job_phase2;

pub use template::DirectInsertTemplateState;
pub use template::{init_pending_template_job_store, PendingTemplateJobStore};
#[cfg(not(feature = "tauri-test"))]
#[allow(unused_imports)]
pub(crate) use types::DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE;

#[cfg(windows)]
mod windows_impl;

#[cfg(target_os = "macos")]
mod unix_impl;

use tauri::{AppHandle, Emitter, Manager, Runtime};

use types::{
    validate_resolve_input, DirectInsertTemplateValuesRequest,
    ResolveDirectInsertTemplateValuesInput, DIRECT_INSERT_CLEARED_EVENT, INSERT_SUCCESS_EVENT,
    LOOKUP_FAILED_EVENT,
};

pub(crate) use insert::{join_combo_text_parts, load_auto_append_combo_space_from_db};

pub use template::init_direct_insert_template_state;
pub use types::DirectInsertListenerStatus;

fn emit_lookup_failed_event_impl<R: Runtime>(app_handle: &AppHandle<R>, error: DirectInsertError) {
    tracing::warn!(message = %error, "lookup_failed");
    if error.should_suppress_notification() {
        return;
    }
    if let Err(emit_error) = app_handle.emit(LOOKUP_FAILED_EVENT, error.to_string()) {
        tracing::error!(event = LOOKUP_FAILED_EVENT, error = %emit_error, "Failed to emit event");
    }
}

#[cfg(not(feature = "tauri-test"))]
pub(crate) fn emit_lookup_failed_event<R: Runtime>(
    app_handle: &AppHandle<R>,
    error: DirectInsertError,
) {
    emit_lookup_failed_event_impl(app_handle, error)
}

#[cfg(feature = "tauri-test")]
pub fn emit_lookup_failed_event<R: Runtime>(app_handle: &AppHandle<R>, error: DirectInsertError) {
    emit_lookup_failed_event_impl(app_handle, error)
}

fn emit_insert_success_event_impl<R: Runtime>(app_handle: &AppHandle<R>) {
    tracing::info!("insert_success");
    if let Err(error) = app_handle.emit(INSERT_SUCCESS_EVENT, ()) {
        tracing::error!(event = INSERT_SUCCESS_EVENT, error = %error, "Failed to emit event");
    }
}

#[cfg(not(feature = "tauri-test"))]
pub(crate) fn emit_insert_success_event<R: Runtime>(app_handle: &AppHandle<R>) {
    emit_insert_success_event_impl(app_handle)
}

#[cfg(feature = "tauri-test")]
pub fn emit_insert_success_event<R: Runtime>(app_handle: &AppHandle<R>) {
    emit_insert_success_event_impl(app_handle)
}

fn emit_direct_insert_cleared_event_impl<R: Runtime>(app_handle: &AppHandle<R>) {
    tracing::info!("direct_insert_cleared");
    if let Err(error) = app_handle.emit(DIRECT_INSERT_CLEARED_EVENT, ()) {
        tracing::error!(
            event = DIRECT_INSERT_CLEARED_EVENT,
            error = %error,
            "Failed to emit event"
        );
    }
}

#[cfg(not(feature = "tauri-test"))]
pub(crate) fn emit_direct_insert_cleared_event<R: Runtime>(app_handle: &AppHandle<R>) {
    emit_direct_insert_cleared_event_impl(app_handle)
}

#[cfg(feature = "tauri-test")]
pub fn emit_direct_insert_cleared_event<R: Runtime>(app_handle: &AppHandle<R>) {
    emit_direct_insert_cleared_event_impl(app_handle)
}

/// Decrement the capture suspend count by 1 (saturating, never below 0).
///
/// On macOS, this decrements `capture_suspend_count` in the keyboard hook
/// runtime. On other platforms, it is a no-op (Windows uses `LLKHF_INJECTED`
/// to filter injected keystrokes and does not have a capture-suspend
/// mechanism).
///
/// Called when Phase 2 of the two-phase async template insert does not run:
/// - User cancels the template dialog (`resolve_pi_direct_insert_template_values`
///   with no values)
/// - Job not found or expired (`pending_store.remove` returns `None`)
/// - Job is evicted from the pending store (capacity cap)
/// Also called by Phase 2 itself to consume Phase 1's leaked count before
/// creating its own guard.
#[cfg(target_os = "macos")]
pub(crate) fn resume_input_capture() {
    unix_impl::resume_input_capture();
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn resume_input_capture() {}

/// Forcefully reset the capture suspend count to 0.
///
/// Used by panic handlers where the exact number of leaked guards is unknown.
/// In normal operation, prefer [`resume_input_capture`] which decrements by 1.
#[cfg(target_os = "macos")]
pub(crate) fn force_resume_input_capture() {
    unix_impl::force_resume_input_capture();
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn force_resume_input_capture() {}

/// Worker loop that receives trigger jobs and dispatches them.
///
/// Intentionally uses a concrete `AppHandle` (not `AppHandle<R: Runtime>`) because
/// it is only called from the platform-specific keyboard hook initializers
/// (`init_pi_trigger_listener`), which run in the production `Wry` runtime.
/// Tests exercise `execute_trigger_job` directly instead of going through this loop.
fn run_trigger_worker_loop<T, F>(
    app_handle: AppHandle,
    receiver: std::sync::mpsc::Receiver<T>,
    process_job: F,
) where
    F: Fn(&AppHandle, T) -> Result<(), DirectInsertError>,
{
    while let Ok(job) = receiver.recv() {
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            process_job(&app_handle, job)
        }));
        match result {
            Ok(Ok(())) => {}
            Ok(Err(error)) => {
                emit_lookup_failed_event(&app_handle, error);
            }
            Err(panic_payload) => {
                tracing::error!(
                    panic = ?panic_payload,
                    "Trigger job panicked in worker loop"
                );
                if let Some(state) =
                    app_handle.try_state::<crate::insert_session::ShortcutGlobalState>()
                {
                    state.cancel();
                }
                force_resume_input_capture();
                emit_lookup_failed_event(
                    &app_handle,
                    DirectInsertError::Other(
                        "Internal error during insert. Please try again.".to_string(),
                    ),
                );
            }
        }
    }

    // The channel sender was dropped, so `recv()` returned `Err` and the loop
    // exited. The sender lives inside `PiTriggerRuntime` (held by a platform
    // `OnceLock`), so this only happens when the runtime is destroyed —
    // typically a listener panic that tore down the runtime, or process exit.
    //
    // On process exit the frontend is already gone and the `emit` below is a
    // harmless no-op. In the panic scenario, however, the worker thread is now
    // permanently dead: every subsequent trigger will be silently ignored by
    // the keyboard hook (`sender.send(job).is_ok()` returns `false`, so Enter
    // is not swallowed and the trigger token is left in the input field).
    //
    // Surface this to the user so they know Direct Insert is disabled and a
    // restart is needed, rather than leaving them with no feedback.
    tracing::error!(
        "Trigger worker loop exited: channel sender dropped. Direct Insert is now disabled."
    );
    if let Some(state) = app_handle.try_state::<crate::insert_session::ShortcutGlobalState>() {
        state.cancel();
    }
    force_resume_input_capture();
    if let Err(error) = app_handle.emit(crate::events::PI_LISTENER_DIED, ()) {
        tracing::error!(
            event = crate::events::PI_LISTENER_DIED,
            error = %error,
            "Failed to emit event"
        );
    }
}

/// Resolve a pending direct-insert template request with values or error.
///
/// Called by the frontend after the user fills (or cancels) the template
/// variables dialog. Retrieves the Phase 1 context from
/// [`PendingTemplateJobStore`] and either:
/// - Spawns a Phase 2 thread to execute the insert (on success),
/// - Emits `direct_insert_cleared` (on user cancel — no error field), or
/// - Emits `lookup_failed` with the error message (on system error — error
///   field is present, e.g. detached dialog crash or IPC failure).
#[tauri::command]
pub async fn resolve_pi_direct_insert_template_values(
    input: ResolveDirectInsertTemplateValuesInput,
    pending_store: tauri::State<'_, PendingTemplateJobStore>,
    app_handle: AppHandle,
) -> Result<(), String> {
    use insert::execute_trigger_job_phase2;

    // H-1: Validate frontend input at the IPC trust boundary before any state
    // mutation. `resume_input_capture` is saturating (never below 0), so it is
    // safe to call here regardless of whether the pending job still exists —
    // Phase 1 leaked the capture guard and Phase 2 will not run on rejection.
    if let Err(e) = validate_resolve_input(&input) {
        resume_input_capture();
        return Err(e);
    }

    let pending_job = match pending_store.remove(&input.request_id)? {
        Some(job) => job,
        None => {
            // Job not found or expired. Phase 1 leaked the capture guard,
            // so we must resume capture explicitly — Phase 2 will not run.
            resume_input_capture();
            return Err("Template request not found or already resolved.".to_string());
        }
    };

    let has_values = input.values.is_some();

    if !has_values {
        // No values — either the user cancelled the template dialog or
        // a system error occurred while collecting values.
        //
        // Phase 1 leaked the capture guard, and Phase 2 will not run,
        // so we must resume capture explicitly.
        resume_input_capture();

        if let Some(error_message) = input
            .error
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            // System error: the frontend failed to collect template values
            // (e.g. detached dialog crash, IPC failure). Log the error for
            // backend diagnostics and emit `lookup_failed` so the frontend
            // shows a user-facing notification with the error context.
            tracing::warn!(
                request_id = %input.request_id,
                error = %error_message,
                "Template values resolution failed"
            );
            emit_lookup_failed_event(
                &app_handle,
                DirectInsertError::Other(error_message.to_string()),
            );
        } else {
            // User cancelled — emit `direct_insert_cleared` for audible
            // feedback without a notification popup.
            emit_direct_insert_cleared_event(&app_handle);
        }
        return Ok(());
    }

    let values = input.values.unwrap();

    // Spawn Phase 2 on a background thread so the IPC handler returns
    // immediately. Phase 2 re-acquires the session lock and may fail if
    // another insert has taken over.
    let app = app_handle.clone();
    std::thread::spawn(move || {
        // Catch panics from Phase 2 so a failure inside `execute_trigger_job_phase2`
        // (e.g. `block_on` called from within a tokio context, or an unexpected
        // panic in platform FFI) does not silently terminate the thread without
        // user feedback.  The `_capture_guard` and `_session_guard` inside
        // Phase 2 use RAII, so they are still cleaned up during unwind.
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            execute_trigger_job_phase2(&app, pending_job, values)
        }));

        match result {
            Ok(Ok(())) => {}
            Ok(Err(error)) => {
                emit_lookup_failed_event(&app, error);
            }
            Err(panic_payload) => {
                tracing::error!(
                    panic = ?panic_payload,
                    "Phase 2 panicked during template insert execution"
                );
                // Reset coordinator state and resume capture — Phase 2 may have
                // panicked mid-transition, leaving the coordinator in a non-Idle
                // phase and keyboard capture suspended.
                if let Some(state) = app.try_state::<crate::insert_session::ShortcutGlobalState>() {
                    state.cancel();
                }
                force_resume_input_capture();
                emit_lookup_failed_event(
                    &app,
                    DirectInsertError::Other(
                        "Internal error during insert. Please try again.".to_string(),
                    ),
                );
            }
        }
    });

    Ok(())
}

/// Check for pending template-value requests that were emitted before the
/// frontend event listener was registered (P1-5 race-condition fix).
///
/// Called by the frontend on mount. Returns all non-expired pending requests
/// without removing them from the store — the frontend processes each one via
/// `handleDirectInsertTemplateValuesRequest`, which eventually calls
/// `resolve_pi_direct_insert_template_values` to consume the job.
#[tauri::command]
pub fn check_pending_template_requests(
    pending_store: tauri::State<'_, PendingTemplateJobStore>,
) -> Result<Vec<DirectInsertTemplateValuesRequest>, String> {
    let requests = pending_store.peek_pending_requests()?;
    Ok(requests)
}

pub fn init_pi_trigger_listener(app_handle: &AppHandle) {
    #[cfg(windows)]
    windows_impl::init(app_handle);

    #[cfg(target_os = "macos")]
    unix_impl::init(app_handle);

    #[cfg(not(any(windows, target_os = "macos")))]
    let _ = app_handle;
}

pub fn shutdown_pi_trigger_listener() {
    #[cfg(windows)]
    windows_impl::shutdown();

    #[cfg(target_os = "macos")]
    unix_impl::shutdown();
}

pub fn get_direct_insert_listener_status() -> DirectInsertListenerStatus {
    #[cfg(windows)]
    {
        return windows_impl::listener_status();
    }

    #[cfg(target_os = "macos")]
    {
        return unix_impl::listener_status();
    }

    #[cfg(not(any(windows, target_os = "macos")))]
    {
        DirectInsertListenerStatus {
            ready: false,
            mode: "unsupported".to_string(),
            detail: Some(
                "Direct Insert trigger listener is not implemented on this platform.".to_string(),
            ),
        }
    }
}
