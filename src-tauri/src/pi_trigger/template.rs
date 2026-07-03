//! Direct-insert template variable resolution.
//!
//! When a trigger expression references template variables
//! (`*-123 {{name}}`), the backend emits a
//! [`pi://template_values_requested`](super::types::DIRECT_INSERT_TEMPLATE_VALUES_REQUEST_EVENT)
//! event and **blocks** the insert on an mpsc channel until the frontend
//! responds with resolved values (or cancels / times out after
//! 300 seconds).
//!
//! [`DirectInsertTemplateState`] is the shared state (behind a Tauri managed
//! state) that coordinates in-flight requests via an atomic request-ID counter
//! and a `HashMap` of pending senders.

use std::collections::HashMap;
use std::sync::{
    atomic::{AtomicU64, Ordering},
    mpsc, Mutex,
};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Runtime};

use super::insert::PendingTemplateJob;
use super::types::{
    DirectInsertTemplateValuesRequest, DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE,
    DIRECT_INSERT_TEMPLATE_VALUES_REQUEST_EVENT, DIRECT_INSERT_TEMPLATE_VALUES_TIMEOUT,
};

#[derive(Debug)]
pub(super) enum DirectInsertTemplateResolution {
    Submitted(HashMap<String, String>),
    Cancelled,
    Failed(String),
}

type PendingDirectInsertTemplateRequestSender = mpsc::SyncSender<DirectInsertTemplateResolution>;

pub struct DirectInsertTemplateState {
    next_request_id: AtomicU64,
    pending_requests: Mutex<HashMap<String, PendingDirectInsertTemplateRequestSender>>,
}

impl DirectInsertTemplateState {
    pub fn new() -> Self {
        Self {
            next_request_id: AtomicU64::new(1),
            pending_requests: Mutex::new(HashMap::new()),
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

fn insert_pending_direct_insert_template_request(
    state: &DirectInsertTemplateState,
    request_id: &str,
    sender: PendingDirectInsertTemplateRequestSender,
) -> Result<(), String> {
    state
        .pending_requests
        .lock()
        .map_err(|error| format!("Failed to lock Direct Insert template requests: {}", error))?
        .insert(request_id.to_string(), sender);
    Ok(())
}

pub(crate) fn remove_pending_direct_insert_template_request(
    state: &DirectInsertTemplateState,
    request_id: &str,
) -> Result<Option<PendingDirectInsertTemplateRequestSender>, String> {
    Ok(state
        .pending_requests
        .lock()
        .map_err(|error| format!("Failed to lock Direct Insert template requests: {}", error))?
        .remove(request_id))
}

/// Cancels an in-flight template request by ID.
///
/// Intended for integration tests that need to simulate a user cancelling the
/// template dialog without going through the frontend command layer.
#[cfg_attr(not(feature = "tauri-test"), allow(dead_code))]
pub fn cancel_direct_insert_template_request(
    state: &DirectInsertTemplateState,
    request_id: &str,
) -> Result<(), String> {
    if let Some(sender) = remove_pending_direct_insert_template_request(state, request_id)? {
        sender
            .send(DirectInsertTemplateResolution::Cancelled)
            .map_err(|_| "Failed to send template cancellation".to_string())?;
    }
    Ok(())
}

pub(crate) fn request_direct_insert_template_values<R: Runtime>(
    app_handle: &AppHandle<R>,
    template_state: &DirectInsertTemplateState,
    variables: Vec<String>,
) -> Result<HashMap<String, String>, String> {
    if variables.is_empty() {
        return Ok(HashMap::new());
    }

    let request_id = template_state.allocate_request_id();
    let (sender, receiver) = mpsc::sync_channel::<DirectInsertTemplateResolution>(1);
    insert_pending_direct_insert_template_request(template_state, &request_id, sender)?;

    let emit_result = app_handle.emit(
        DIRECT_INSERT_TEMPLATE_VALUES_REQUEST_EVENT,
        DirectInsertTemplateValuesRequest {
            request_id: request_id.clone(),
            variables,
        },
    );
    if let Err(error) = emit_result {
        let _ = remove_pending_direct_insert_template_request(template_state, &request_id);
        return Err(format!(
            "Failed to request Direct Insert template values: {}",
            error
        ));
    }

    match receiver.recv_timeout(DIRECT_INSERT_TEMPLATE_VALUES_TIMEOUT) {
        Ok(DirectInsertTemplateResolution::Submitted(values)) => Ok(values),
        Ok(DirectInsertTemplateResolution::Cancelled) => {
            Err(DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE.to_string())
        }
        Ok(DirectInsertTemplateResolution::Failed(error)) => Err(format!(
            "Failed to resolve Direct Insert template values: {}",
            error
        )),
        Err(mpsc::RecvTimeoutError::Timeout) => {
            let _ = remove_pending_direct_insert_template_request(template_state, &request_id);
            Err("Timed out waiting for Direct Insert template input.".to_string())
        }
        Err(mpsc::RecvTimeoutError::Disconnected) => {
            let _ = remove_pending_direct_insert_template_request(template_state, &request_id);
            Err("Direct Insert template input channel closed unexpectedly.".to_string())
        }
    }
}
