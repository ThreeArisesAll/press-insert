//! Direct-insert template variable resolution.
//!
//! When a trigger expression references template variables
//! (`*-123 {{name}}`), the backend emits a
//! [`pi://template_values_requested`](crate::events::PI_TEMPLATE_VALUES_REQUESTED)
//! event and returns immediately. The caller stores the request context in
//! [`PendingTemplateJobStore`]; Phase 2 is triggered when the frontend
//! resolves the request via `resolve_pi_direct_insert_template_values`.
//!
//! ## Eviction
//!
//! Pending jobs are evicted by two mechanisms (no background timer — respects
//! ADR-0004's "no background timer" constraint):
//!
//! 1. **New-trigger eviction**: `insert()` clears all existing jobs before
//!    inserting. This implements the design intention that a new trigger
//!    terminates any pending job. The old job's `capture_guard` drops,
//!    automatically resuming keyboard capture.
//! 2. **TTL-based lazy eviction**: `remove()` and `peek_pending_requests()`
//!    evict jobs older than [`PENDING_TEMPLATE_JOB_TTL`] before operating.
//!    This handles the case where a user closes the window without submitting
//!    or cancelling — the stale job is cleaned up on the next access.
//!
//! Request IDs are cryptographically random (UUID v4) so that a malicious
//! webview cannot enumerate or guess a valid `request_id` to forge an IPC
//! `resolve` call.

use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, Emitter, Runtime};

use super::insert::PendingTemplateJob;
use super::types::DirectInsertTemplateValuesRequest;
use crate::events::PI_TEMPLATE_VALUES_REQUESTED;

/// Default TTL for pending template jobs: 5 minutes.
///
/// Generous enough for a user to fill in template variables, but short enough
/// that a stale job (e.g. user closed the window) doesn't hold the keyboard
/// capture guard indefinitely.
pub(crate) const PENDING_TEMPLATE_JOB_TTL: Duration = Duration::from_secs(300);

/// Thread-safe store for Phase 1 → Phase 2 context handoff.
///
/// Phase 1 inserts a [`PendingTemplateJob`] keyed by `request_id`. Phase 2
/// (triggered by `resolve_pi_direct_insert_template_values`) removes and
/// consumes it.
pub struct PendingTemplateJobStore {
    job: Mutex<Option<PendingTemplateJob>>,
    ttl: Duration,
}

impl Default for PendingTemplateJobStore {
    fn default() -> Self {
        Self::new()
    }
}

impl PendingTemplateJobStore {
    pub fn new() -> Self {
        Self::with_ttl(PENDING_TEMPLATE_JOB_TTL)
    }

    /// Create a store with a custom TTL (for testing).
    pub(crate) fn with_ttl(ttl: Duration) -> Self {
        Self {
            job: Mutex::new(None),
            ttl,
        }
    }

    /// Insert a pending job, evicting all existing jobs first.
    ///
    /// A new trigger terminates any pending job — the old job's
    /// `capture_guard` drops, automatically resuming keyboard capture.
    pub fn insert(&self, job: PendingTemplateJob) {
        let mut pending = self.job.lock().unwrap_or_else(|e| e.into_inner());
        if pending.is_some() {
            tracing::info!("Evicting stale pending template job on new trigger");
        }
        *pending = Some(job);
    }

    /// Remove and return a pending job by `request_id`.
    ///
    /// Returns `None` if the job doesn't exist or has expired (TTL-based
    /// lazy eviction runs before the lookup).
    pub fn remove(&self, request_id: &str) -> Result<Option<PendingTemplateJob>, String> {
        let mut pending = self
            .job
            .lock()
            .map_err(|e| format!("Failed to lock pending template jobs: {}", e))?;

        evict_expired(&mut pending, self.ttl);
        if pending.as_ref().map(|job| job.request_id.as_str()) == Some(request_id) {
            Ok(pending.take())
        } else {
            Ok(None)
        }
    }

    /// Return all pending requests **without removing them** from the store.
    ///
    /// Used by the `check_pending_template_requests` Tauri command to let the
    /// frontend recover template-value requests that were emitted before its
    /// event listener was registered (P1-5 race-condition fix). The jobs
    /// remain in the store so that the subsequent `resolve_pi_direct_insert_template_values`
    /// call can still find and consume them.
    ///
    /// Expired jobs are evicted before returning.
    pub fn peek_pending_requests(&self) -> Result<Vec<DirectInsertTemplateValuesRequest>, String> {
        let mut pending = self
            .job
            .lock()
            .map_err(|e| format!("Failed to lock pending template jobs: {}", e))?;

        evict_expired(&mut pending, self.ttl);
        Ok(pending
            .iter()
            .map(|job| DirectInsertTemplateValuesRequest {
                request_id: job.request_id.clone(),
                variables: job.variables.clone(),
            })
            .collect())
    }
}

/// Evict jobs whose `created_at` is older than `ttl`.
///
/// Dropping an evicted job triggers `InputCaptureSuspendGuard::drop`,
/// decrementing the capture suspend count and resuming capture when the
/// count reaches zero.
fn evict_expired(pending: &mut Option<PendingTemplateJob>, ttl: Duration) {
    if pending
        .as_ref()
        .is_some_and(|job| job.created_at.elapsed() >= ttl)
    {
        *pending = None;
        tracing::info!("Evicted expired pending template job");
    }
}

/// Emit a `template_values_requested` event for a pre-allocated `request_id`.
///
/// This is the emit half of the two-step Phase 1 flow (C2 fix):
/// 1. Allocate a UUID v4 request ID
/// 2. `PendingTemplateJobStore::insert(...)` — store the job
/// 3. `emit_template_values_request(...)` — notify the frontend (this fn)
///
/// The store-insert happens **before** the emit so that the frontend never
/// opens a dialog for a request that doesn't exist on the backend. If the
/// emit itself fails, the caller must roll back the store insert.
///
/// Does **not** block — Phase 1 returns immediately after emit. Phase 2 is
/// triggered when the frontend calls `resolve_pi_direct_insert_template_values`.
pub(crate) fn emit_template_values_request<R: Runtime>(
    app_handle: &AppHandle<R>,
    request_id: &str,
    variables: Vec<String>,
) -> Result<(), String> {
    app_handle
        .emit(
            PI_TEMPLATE_VALUES_REQUESTED,
            DirectInsertTemplateValuesRequest {
                request_id: request_id.to_string(),
                variables,
            },
        )
        .map_err(|error| format!("Failed to request Direct Insert template values: {}", error))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pi_trigger::insert::DirectInsertLookupContext;
    use crate::pi_trigger::InputCaptureSuspendGuard;
    use std::time::Instant;

    /// Build a minimal `PendingTemplateJob` for store-level testing.
    ///
    /// The `capture_guard` is a no-op in test environments (no `PI_TRIGGER_STATE`
    /// initialised), so dropping the job does not affect any global state.
    fn make_test_job(request_id: &str) -> PendingTemplateJob {
        PendingTemplateJob {
            tokens: vec![],
            target_application: None,
            lookup_context: DirectInsertLookupContext {
                contents: vec![],
                separator: String::new(),
                sentence_end: String::new(),
            },
            request_id: request_id.to_string(),
            variables: vec![],
            capture_guard: InputCaptureSuspendGuard::new(),
            created_at: Instant::now(),
        }
    }

    // ── insert() evicts existing jobs ──────────────────────────────────

    #[test]
    fn insert_evicts_existing_jobs() {
        let store = PendingTemplateJobStore::new();
        store.insert(make_test_job("job-1"));
        assert_eq!(store.peek_pending_requests().unwrap().len(), 1);

        // A new trigger should terminate the old pending job.
        store.insert(make_test_job("job-2"));
        let requests = store.peek_pending_requests().unwrap();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].request_id, "job-2");
    }

    #[test]
    fn insert_into_empty_store_is_noop_eviction() {
        let store = PendingTemplateJobStore::new();
        store.insert(make_test_job("job-1"));
        let requests = store.peek_pending_requests().unwrap();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].request_id, "job-1");
    }

    // ── TTL-based lazy eviction ────────────────────────────────────────

    #[test]
    fn peek_evicts_expired_jobs() {
        let store = PendingTemplateJobStore::with_ttl(Duration::from_millis(1));
        store.insert(make_test_job("job-1"));

        // Wait past the TTL.
        std::thread::sleep(Duration::from_millis(10));

        let requests = store.peek_pending_requests().unwrap();
        assert!(requests.is_empty(), "expired job should be evicted");
    }

    #[test]
    fn remove_returns_none_for_expired_jobs() {
        let store = PendingTemplateJobStore::with_ttl(Duration::from_millis(1));
        store.insert(make_test_job("job-1"));

        std::thread::sleep(Duration::from_millis(10));

        let result = store.remove("job-1").unwrap();
        assert!(result.is_none(), "expired job should not be retrievable");
    }

    #[test]
    fn remove_returns_job_when_not_expired() {
        let store = PendingTemplateJobStore::new();
        store.insert(make_test_job("job-1"));

        let result = store.remove("job-1").unwrap();
        assert!(result.is_some());
        assert_eq!(result.unwrap().request_id, "job-1");
    }

    #[test]
    fn peek_returns_jobs_when_not_expired() {
        let store = PendingTemplateJobStore::new();
        store.insert(make_test_job("job-1"));

        let requests = store.peek_pending_requests().unwrap();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].request_id, "job-1");
    }

    #[test]
    fn remove_nonexistent_returns_none() {
        let store = PendingTemplateJobStore::new();
        let result = store.remove("does-not-exist").unwrap();
        assert!(result.is_none());
    }
}
