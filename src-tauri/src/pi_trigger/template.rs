//! Direct-insert template variable resolution.
//!
//! When a trigger expression references template variables
//! (`*-123 {{name}}`), the backend emits a
//! [`pi://template_values_requested`](super::types::DIRECT_INSERT_TEMPLATE_VALUES_REQUEST_EVENT)
//! event and returns immediately. The caller stores the request context in
//! [`PendingTemplateJobStore`]; Phase 2 is triggered when the frontend
//! resolves the request via `resolve_pi_direct_insert_template_values`.
//!
//! Per ADR-0004, pending jobs have **no TTL and no background timer** — they
//! are terminated exclusively by user-driven events (resolve, cancel, new
//! trigger, lookup failure). A capacity cap (`MAX_JOBS`) bounds memory usage
//! in pathological scenarios.
//!
//! [`DirectInsertTemplateState`] allocates cryptographically random
//! request IDs (UUID v4) so that a malicious webview cannot enumerate or
//! guess a valid `request_id` to forge an IPC `resolve` call.

use std::collections::HashMap;
use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Runtime};
use uuid::Uuid;

use super::insert::PendingTemplateJob;
use super::types::{
    DirectInsertTemplateValuesRequest, DIRECT_INSERT_TEMPLATE_VALUES_REQUEST_EVENT,
};

/// Managed state that allocates unguessable request IDs for template-value
/// requests.
///
/// The struct itself is a zero-sized type — all allocation logic is
/// stateless, using `uuid::Uuid::new_v4()` for each call. The type still
/// exists as a Tauri managed state so that [`DirectInsertTemplateState::allocate_request_id`]
/// can access it via `app_handle.state::<DirectInsertTemplateState>()`.
pub struct DirectInsertTemplateState;

impl DirectInsertTemplateState {
    pub fn new() -> Self {
        Self
    }

    /// Allocate a cryptographically random request ID.
    ///
    /// Uses UUID v4 (122 bits of entropy) so that a malicious webview
    /// cannot enumerate or predict valid request IDs to forge IPC
    /// `resolve` calls (P0-3 fix).
    pub(crate) fn allocate_request_id(&self) -> String {
        format!("direct-insert-template-{}", Uuid::new_v4())
    }
}

pub fn init_direct_insert_template_state() -> DirectInsertTemplateState {
    DirectInsertTemplateState::new()
}

/// Thread-safe store for Phase 1 → Phase 2 context handoff.
///
/// Phase 1 inserts a [`PendingTemplateJob`] keyed by `request_id`. Phase 2
/// (triggered by `resolve_pi_direct_insert_template_values`) removes and
/// consumes it.
///
/// # Capacity cap
///
/// At most [`PendingTemplateJobStore::MAX_JOBS`] pending jobs may exist
/// simultaneously. When the store is full, `insert` **evicts the oldest
/// pending job** (by `created_at`) to make room, returning it to the caller
/// so it can emit a `lookup_failed` event for the evicted job. This prevents
/// unbounded accumulation of unresolved jobs when the frontend is
/// unresponsive (P2-6 fix), without violating ADR-0004 (no timeout-based
/// eviction).
pub struct PendingTemplateJobStore {
    jobs: Mutex<HashMap<String, PendingTemplateJob>>,
}

impl PendingTemplateJobStore {
    /// Maximum number of concurrently pending jobs.
    ///
    /// In normal usage there is at most one pending job at a time (the user
    /// triggers one template insert, fills the dialog, then triggers the next).
    /// A small cap of 10 bounds memory usage in pathological scenarios.
    pub const MAX_JOBS: usize = 10;

    pub fn new() -> Self {
        Self {
            jobs: Mutex::new(HashMap::new()),
        }
    }

    /// Insert a pending job, enforcing the capacity cap by evicting the
    /// oldest job when the store is full (P2-6 fix).
    ///
    /// When the store is at capacity, the oldest pending job (by
    /// `created_at`) is removed to make room. The evicted job is returned
    /// to the caller so it can emit a `lookup_failed` event, allowing the
    /// frontend to dismiss any stale dialog and notify the user.
    ///
    /// # Returns
    ///
    /// - `Ok(Some(evicted_job))` — the store was full; the oldest job was
    ///   evicted and is returned for cleanup.
    /// - `Ok(None)` — the job was inserted without eviction.
    ///
    /// # Errors
    ///
    /// Returns `Err` only if the mutex is poisoned.
    pub fn insert(&self, job: PendingTemplateJob) -> Result<Option<PendingTemplateJob>, String> {
        let mut jobs = self
            .jobs
            .lock()
            .map_err(|e| format!("Failed to lock pending template jobs: {}", e))?;

        let evicted = if jobs.len() >= Self::MAX_JOBS {
            // Evict the oldest job (by created_at) to make room.
            let oldest_id = jobs
                .iter()
                .min_by_key(|(_, j)| j.created_at)
                .map(|(k, _)| k.clone());

            if let Some(id) = oldest_id {
                tracing::warn!(
                    request_id = %id,
                    max_jobs = Self::MAX_JOBS,
                    "Evicting oldest pending template job to make room (store at capacity)"
                );
                jobs.remove(&id)
            } else {
                None
            }
        } else {
            None
        };

        jobs.insert(job.request_id.clone(), job);
        Ok(evicted)
    }

    /// Remove and return a pending job by `request_id`.
    pub fn remove(&self, request_id: &str) -> Result<Option<PendingTemplateJob>, String> {
        let mut jobs = self
            .jobs
            .lock()
            .map_err(|e| format!("Failed to lock pending template jobs: {}", e))?;

        Ok(jobs.remove(request_id))
    }

    /// Return all pending requests **without removing them** from the store.
    ///
    /// Used by the `check_pending_template_requests` Tauri command to let the
    /// frontend recover template-value requests that were emitted before its
    /// event listener was registered (P1-5 race-condition fix). The jobs
    /// remain in the store so that the subsequent `resolve_pi_direct_insert_template_values`
    /// call can still find and consume them.
    pub fn peek_pending_requests(&self) -> Result<Vec<DirectInsertTemplateValuesRequest>, String> {
        let jobs = self
            .jobs
            .lock()
            .map_err(|e| format!("Failed to lock pending template jobs: {}", e))?;

        Ok(jobs
            .values()
            .map(|job| DirectInsertTemplateValuesRequest {
                request_id: job.request_id.clone(),
                variables: job.variables.clone(),
            })
            .collect())
    }

    /// Cancel and remove a pending job by request_id. Returns `true` if a job
    /// was found and removed.
    ///
    /// This is functionally equivalent to `remove(...).is_some()` but returns
    /// a `bool` for callers that only need to know whether a job existed.
    /// Used by tests; production code uses `remove`.
    #[cfg(test)]
    pub fn cancel(&self, request_id: &str) -> Result<bool, String> {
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

/// Emit a `template_values_requested` event for a pre-allocated `request_id`.
///
/// This is the emit half of the two-step Phase 1 flow (C2 fix):
/// 1. `DirectInsertTemplateState::allocate_request_id()` — allocate the ID
/// 2. `PendingTemplateJobStore::insert(...)` — store the job
/// 3. `emit_template_values_request(...)` — notify the frontend (this fn)
///
/// The store-insert happens **before** the emit so that a capacity-rejection
/// from the store never reaches the frontend as an orphan request. If the
/// emit itself fails, the caller must roll back the store insert.
///
/// Does **not** block — Phase 1 returns immediately after emit. Phase 2 is
/// triggered when the frontend calls `resolve_pi_direct_insert_template_values`.
pub(crate) fn emit_template_values_request<R: Runtime>(
    app_handle: &AppHandle<R>,
    request_id: &str,
    variables: Vec<String>,
) -> Result<(), String> {
    if variables.is_empty() {
        return Ok(());
    }

    app_handle
        .emit(
            DIRECT_INSERT_TEMPLATE_VALUES_REQUEST_EVENT,
            DirectInsertTemplateValuesRequest {
                request_id: request_id.to_string(),
                variables,
            },
        )
        .map_err(|error| format!("Failed to request Direct Insert template values: {}", error))
}

#[cfg(test)]
mod tests {
    use super::DirectInsertTemplateState;

    #[test]
    fn allocate_request_id_has_correct_prefix() {
        let state = DirectInsertTemplateState::new();
        let id = state.allocate_request_id();
        assert!(
            id.starts_with("direct-insert-template-"),
            "request_id should start with 'direct-insert-template-', got: {id}"
        );
    }

    #[test]
    fn allocate_request_id_contains_valid_uuid_v4() {
        let state = DirectInsertTemplateState::new();
        let id = state.allocate_request_id();
        let uuid_part = id
            .strip_prefix("direct-insert-template-")
            .expect("prefix should be present");
        let parsed: uuid::Uuid = uuid_part
            .parse()
            .expect("UUID part should parse as a valid UUID");
        assert_eq!(
            parsed.get_version(),
            Some(uuid::Version::Random),
            "UUID should be version 4 (random)"
        );
    }

    #[test]
    fn allocate_request_id_is_not_sequential() {
        let state = DirectInsertTemplateState::new();
        let id1 = state.allocate_request_id();
        let id2 = state.allocate_request_id();
        assert_ne!(id1, id2, "consecutive request IDs must not be identical");
        // Neither should be a simple numeric suffix like "direct-insert-template-1"
        let suffix1 = id1.strip_prefix("direct-insert-template-").unwrap();
        let suffix2 = id2.strip_prefix("direct-insert-template-").unwrap();
        assert!(
            !suffix1.chars().all(|c| c.is_ascii_digit()),
            "suffix should not be purely numeric (old sequential format), got: {suffix1}"
        );
        assert!(
            !suffix2.chars().all(|c| c.is_ascii_digit()),
            "suffix should not be purely numeric (old sequential format), got: {suffix2}"
        );
    }

    #[test]
    fn allocate_many_request_ids_are_all_unique() {
        let state = DirectInsertTemplateState::new();
        let mut seen = std::collections::HashSet::new();
        for _ in 0..1000 {
            let id = state.allocate_request_id();
            assert!(seen.insert(id), "duplicate request_id detected");
        }
    }
}
