//! Direct-insert template variable resolution.
//!
//! When a trigger expression references template variables
//! (`*-123 {{name}}`), the backend emits a
//! [`pi://template_values_requested`](super::types::DIRECT_INSERT_TEMPLATE_VALUES_REQUEST_EVENT)
//! event and returns immediately. The caller stores the request context in
//! [`PendingTemplateJobStore`]; Phase 2 is triggered when the frontend
//! resolves the request via `resolve_pi_direct_insert_template_values`.
//! A background timer expires the job after
//! [`PENDING_TEMPLATE_JOB_TIMEOUT`] (120 seconds).
//!
//! [`DirectInsertTemplateState`] is the shared state (behind a Tauri managed
//! state) that coordinates in-flight requests via an atomic request-ID
//! counter.

use std::collections::HashMap;
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Mutex,
};
use std::time::Duration;

use tauri::{AppHandle, Emitter, Runtime};

use super::insert::PendingTemplateJob;
use super::types::{
    DirectInsertTemplateValuesRequest, DIRECT_INSERT_TEMPLATE_VALUES_REQUEST_EVENT,
};

pub struct DirectInsertTemplateState {
    next_request_id: AtomicU64,
}

impl DirectInsertTemplateState {
    pub fn new() -> Self {
        Self {
            next_request_id: AtomicU64::new(1),
        }
    }

    fn allocate_request_id(&self) -> String {
        format!(
            "direct-insert-template-{}",
            self.next_request_id.fetch_add(1, Ordering::Relaxed)
        )
    }
}

pub fn init_direct_insert_template_state() -> DirectInsertTemplateState {
    DirectInsertTemplateState::new()
}

/// Maximum time a pending template job lives before being expired by a
/// background timer. Because the worker thread is no longer blocked, this
/// can be generous without impacting system responsiveness.
pub(crate) const PENDING_TEMPLATE_JOB_TIMEOUT: Duration = Duration::from_secs(120);

/// Thread-safe store for Phase 1 → Phase 2 context handoff.
///
/// Phase 1 inserts a [`PendingTemplateJob`] keyed by `request_id`. Phase 2
/// (triggered by `resolve_pi_direct_insert_template_values`) removes and
/// consumes it. A background timer thread calls [`PendingTemplateJobStore::cancel`]
/// on expiry to clean up abandoned jobs.
pub struct PendingTemplateJobStore {
    jobs: Mutex<HashMap<String, PendingTemplateJob>>,
}

impl PendingTemplateJobStore {
    pub fn new() -> Self {
        Self {
            jobs: Mutex::new(HashMap::new()),
        }
    }

    pub(crate) fn insert(&self, job: PendingTemplateJob) -> Result<(), String> {
        self.jobs
            .lock()
            .map_err(|e| format!("Failed to lock pending template jobs: {}", e))?
            .insert(job.request_id.clone(), job);
        Ok(())
    }

    pub(crate) fn remove(&self, request_id: &str) -> Result<Option<PendingTemplateJob>, String> {
        Ok(self
            .jobs
            .lock()
            .map_err(|e| format!("Failed to lock pending template jobs: {}", e))?
            .remove(request_id))
    }

    /// Cancel and remove a pending job by request_id. Returns `true` if a job
    /// was found and removed (used by the timeout timer to decide whether to
    /// emit a `direct_insert_cleared` event).
    pub(crate) fn cancel(&self, request_id: &str) -> Result<bool, String> {
        Ok(self
            .jobs
            .lock()
            .map_err(|e| format!("Failed to lock pending template jobs: {}", e))?
            .remove(request_id)
            .is_some())
    }
}

pub fn init_pending_template_job_store() -> PendingTemplateJobStore {
    PendingTemplateJobStore::new()
}

/// Emit a template-values request event and return the allocated `request_id`.
///
/// Does **not** block — the caller (Phase 1) stores the `request_id` in a
/// [`PendingTemplateJobStore`] and returns immediately. Phase 2 is triggered
/// when the frontend calls `resolve_pi_direct_insert_template_values`.
pub(crate) fn request_direct_insert_template_values<R: Runtime>(
    app_handle: &AppHandle<R>,
    template_state: &DirectInsertTemplateState,
    variables: Vec<String>,
) -> Result<String, String> {
    if variables.is_empty() {
        // No variables → caller should not call this function at all,
        // but handle defensively by returning a sentinel empty request_id.
        return Ok(String::new());
    }

    let request_id = template_state.allocate_request_id();

    let emit_result = app_handle.emit(
        DIRECT_INSERT_TEMPLATE_VALUES_REQUEST_EVENT,
        DirectInsertTemplateValuesRequest {
            request_id: request_id.clone(),
            variables,
        },
    );
    if let Err(error) = emit_result {
        return Err(format!(
            "Failed to request Direct Insert template values: {}",
            error
        ));
    }

    Ok(request_id)
}
