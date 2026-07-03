//! Direct-insert template variable resolution.
//!
//! When a trigger expression references template variables
//! (`*-123 {{name}}`), the backend emits a
//! [`pi://template_values_requested`](super::types::DIRECT_INSERT_TEMPLATE_VALUES_REQUEST_EVENT)
//! event and returns immediately. The caller stores the request context in
//! [`PendingTemplateJobStore`]; Phase 2 is triggered when the frontend
//! resolves the request via `resolve_pi_direct_insert_template_values`.
//! Jobs are evicted automatically after a TTL (see [`PendingTemplateJobStore`])
//! to prevent unbounded accumulation from orphaned requests (P1-4 fix).
//!
//! [`DirectInsertTemplateState`] allocates cryptographically random
//! request IDs (UUID v4) so that a malicious webview cannot enumerate or
//! guess a valid `request_id` to forge an IPC `resolve` call.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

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
/// exists as a Tauri managed state so that `request_direct_insert_template_values`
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
    fn allocate_request_id(&self) -> String {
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
/// # Eviction (P1-4 fix)
///
/// To prevent orphan jobs from accumulating indefinitely (e.g. when the
/// frontend fails to call `resolve`, the app crashes, or the event listener
/// is never registered), the store enforces two safeguards:
///
/// * **TTL** — jobs older than [`PendingTemplateJobStore::TTL`] are evicted
///   lazily on every `insert` and `remove` call, and can be evicted
///   explicitly via [`PendingTemplateJobStore::cleanup_expired`].
/// * **Capacity cap** — at most [`PendingTemplateJobStore::MAX_JOBS`] pending
///   jobs may exist simultaneously. An `insert` that would exceed this limit
///   is rejected with an error.
pub struct PendingTemplateJobStore {
    jobs: Mutex<HashMap<String, PendingTemplateJob>>,
}

impl PendingTemplateJobStore {
    /// Maximum time a pending job may live before it is eligible for eviction.
    ///
    /// 5 minutes is generous enough for a user to fill in template variables,
    /// while ensuring that orphaned jobs (crash, IPC failure, missing listener)
    /// are eventually reclaimed.
    pub const TTL: Duration = Duration::from_secs(300);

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

    /// Insert a pending job, first evicting any expired entries and enforcing
    /// the capacity cap.
    ///
    /// # Errors
    ///
    /// Returns `Err` if the store is at capacity after eviction, or if the
    /// mutex is poisoned.
    pub fn insert(&self, job: PendingTemplateJob) -> Result<(), String> {
        let mut jobs = self
            .jobs
            .lock()
            .map_err(|e| format!("Failed to lock pending template jobs: {}", e))?;

        // Evict expired jobs on every insert so orphans don't accumulate.
        Self::evict_expired_internal(&mut jobs);

        if jobs.len() >= Self::MAX_JOBS {
            return Err(format!(
                "Too many pending template requests (max {}). Rejecting new request {}.",
                Self::MAX_JOBS,
                job.request_id
            ));
        }

        jobs.insert(job.request_id.clone(), job);
        Ok(())
    }

    /// Remove and return a pending job by `request_id`.
    ///
    /// If the job exists but has exceeded the TTL, it is treated as expired
    /// and `None` is returned (the stale entry is also removed).
    pub fn remove(&self, request_id: &str) -> Result<Option<PendingTemplateJob>, String> {
        let mut jobs = self
            .jobs
            .lock()
            .map_err(|e| format!("Failed to lock pending template jobs: {}", e))?;

        match jobs.remove(request_id) {
            Some(job) if job.created_at.elapsed() < Self::TTL => Ok(Some(job)),
            Some(_) => {
                // Job existed but is expired — treat as not found.
                Ok(None)
            }
            None => Ok(None),
        }
    }

    /// Return all non-expired pending requests **without removing them** from
    /// the store.
    ///
    /// Used by the `check_pending_template_requests` Tauri command to let the
    /// frontend recover template-value requests that were emitted before its
    /// event listener was registered (P1-5 race-condition fix). The jobs
    /// remain in the store so that the subsequent `resolve_pi_direct_insert_template_values`
    /// call can still find and consume them.
    ///
    /// Expired jobs are evicted as a side effect.
    pub fn peek_pending_requests(&self) -> Result<Vec<DirectInsertTemplateValuesRequest>, String> {
        let mut jobs = self
            .jobs
            .lock()
            .map_err(|e| format!("Failed to lock pending template jobs: {}", e))?;

        // Evict expired jobs so the frontend doesn't receive stale requests.
        Self::evict_expired_internal(&mut jobs);

        Ok(jobs
            .values()
            .map(|job| DirectInsertTemplateValuesRequest {
                request_id: job.request_id.clone(),
                variables: job.variables.clone(),
            })
            .collect())
    }

    /// Evict all expired jobs from the store. Returns the number of jobs
    /// removed.
    ///
    /// This is called automatically by [`insert`](Self::insert), but can be
    /// invoked explicitly for deterministic cleanup (e.g. in tests or periodic
    /// maintenance).
    pub fn cleanup_expired(&self) -> Result<usize, String> {
        let mut jobs = self
            .jobs
            .lock()
            .map_err(|e| format!("Failed to lock pending template jobs: {}", e))?;
        Ok(Self::evict_expired_internal(&mut jobs))
    }

    /// Evict expired entries from the map (caller must hold the lock).
    fn evict_expired_internal(jobs: &mut HashMap<String, PendingTemplateJob>) -> usize {
        let before = jobs.len();
        jobs.retain(|_, job| job.created_at.elapsed() < Self::TTL);
        before - jobs.len()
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
