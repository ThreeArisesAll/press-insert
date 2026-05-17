use tauri::{AppHandle, Emitter};

use super::{
    DataTransferCompletedEvent, DataTransferFailedEvent, DataTransferProgressEvent,
    COMPLETED_EVENT, FAILED_EVENT, PROGRESS_EVENT,
};

pub(super) fn emit_progress(
    app_handle: &AppHandle,
    operation: &str,
    phase: &str,
    current: usize,
    total: usize,
    message: impl Into<String>,
) {
    let max_total = total.max(1);
    let percent = ((current.min(max_total) as f64 / max_total as f64) * 100.0).clamp(0.0, 100.0);
    let payload = DataTransferProgressEvent {
        operation: operation.to_string(),
        phase: phase.to_string(),
        current,
        total,
        percent,
        message: message.into(),
    };
    let _ = app_handle.emit(PROGRESS_EVENT, payload);
}

pub(super) fn emit_completed(app_handle: &AppHandle, operation: &str, message: impl Into<String>) {
    let _ = app_handle.emit(
        COMPLETED_EVENT,
        DataTransferCompletedEvent {
            operation: operation.to_string(),
            message: message.into(),
        },
    );
}

pub(super) fn emit_failed(
    app_handle: &AppHandle,
    operation: &str,
    code: &str,
    message: impl Into<String>,
) {
    let _ = app_handle.emit(
        FAILED_EVENT,
        DataTransferFailedEvent {
            operation: operation.to_string(),
            code: code.to_string(),
            message: message.into(),
        },
    );
}
