//! PI (PressInsert) trigger system: captures global keyboard input, detects
//! trigger patterns (`*-123` or `=-456`), and dispatches content-insert jobs
//! without the quick-insert popup window.
//!
//! # Architecture
//!
//! * [`parsing`] — extracts trigger expressions from the character buffer.
//! * [`insert`] — executes a trigger job: looks up content by rapid-ID, resolves
//!   template variables, builds the insert payload.
//! * [`template`] — manages in-flight template-value requests
//!   (`{{variable_name}}`) with mpsc-based await and a 300s timeout.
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
pub(crate) use insert::execute_trigger_job;
#[cfg(feature = "tauri-test")]
pub use insert::execute_trigger_job;

pub use template::DirectInsertTemplateState;
pub use template::{init_pending_template_job_store, PendingTemplateJobStore};
#[cfg(not(feature = "tauri-test"))]
#[allow(unused_imports)]
pub(crate) use types::DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE;

#[cfg(windows)]
mod windows_impl;

#[cfg(target_os = "macos")]
mod unix_impl;

use tauri::{AppHandle, Emitter, Runtime};

use insert::should_suppress_lookup_failed_event;
use types::{
    ResolveDirectInsertTemplateValuesInput, DIRECT_INSERT_CLEARED_EVENT, INSERT_SUCCESS_EVENT,
    LOOKUP_FAILED_EVENT,
};

pub(crate) use insert::{join_combo_text_parts, load_auto_append_combo_space_from_db};

#[cfg(not(feature = "tauri-test"))]
#[allow(unused_imports)]
pub(crate) use template::cancel_direct_insert_template_request;
#[cfg(feature = "tauri-test")]
pub use template::cancel_direct_insert_template_request;

pub use template::init_direct_insert_template_state;
pub use types::DirectInsertListenerStatus;

fn emit_lookup_failed_event_impl<R: Runtime>(app_handle: &AppHandle<R>, message: String) {
    tracing::warn!(message = %message, "lookup_failed");
    if should_suppress_lookup_failed_event(&message) {
        return;
    }
    if let Err(error) = app_handle.emit(LOOKUP_FAILED_EVENT, message.clone()) {
        tracing::error!(event = LOOKUP_FAILED_EVENT, error = %error, "Failed to emit event");
    }
}

#[cfg(not(feature = "tauri-test"))]
pub(crate) fn emit_lookup_failed_event<R: Runtime>(app_handle: &AppHandle<R>, message: String) {
    emit_lookup_failed_event_impl(app_handle, message)
}

#[cfg(feature = "tauri-test")]
pub fn emit_lookup_failed_event<R: Runtime>(app_handle: &AppHandle<R>, message: String) {
    emit_lookup_failed_event_impl(app_handle, message)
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
    F: Fn(&AppHandle, T) -> Result<(), String>,
{
    while let Ok(job) = receiver.recv() {
        if let Err(error) = process_job(&app_handle, job) {
            emit_lookup_failed_event(&app_handle, error);
        }
    }
}

/// Resolve a pending direct-insert template request with values or error.
#[tauri::command]
pub async fn resolve_pi_direct_insert_template_values(
    input: ResolveDirectInsertTemplateValuesInput,
    state: tauri::State<'_, DirectInsertTemplateState>,
) -> Result<(), String> {
    use template::{remove_pending_direct_insert_template_request, DirectInsertTemplateResolution};

    let Some(sender) =
        remove_pending_direct_insert_template_request(state.inner(), &input.request_id)?
    else {
        return Ok(());
    };

    let resolution = match (input.values, input.error.as_deref().map(str::trim)) {
        (Some(values), _) => DirectInsertTemplateResolution::Submitted(values),
        (_, Some(error)) if !error.is_empty() => {
            DirectInsertTemplateResolution::Failed(error.to_string())
        }
        _ => DirectInsertTemplateResolution::Cancelled,
    };

    let _ = sender.send(resolution);
    Ok(())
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
