//! Direct Insert Template Request lifecycle.
//!
//! Product seam: [`publish_template_request`] → [`resolve_template_request`]
//! (values, cancel, or error) / TTL expiry. [`PendingTemplateJobStore`] is an
//! internal implementation detail of that seam — Session release, capture
//! guard, replace, and expire live inside publish/resolve/timer, not in
//! callers.
//!
//! When a trigger expression references template variables
//! (`*-123 {{name}}`), the backend emits a
//! [`pi://template_values_requested`](crate::events::PI_TEMPLATE_VALUES_REQUESTED)
//! event and returns immediately. A one-shot task expires each request five
//! minutes after creation, even if the frontend stops responding.
//!
//! Request IDs use UUID v4 so callers cannot guess a pending request ID.

use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager, Runtime};

use super::insert::{execute_trigger_job_phase2, DirectInsertError, PendingTemplateJob};
use super::types::{
    validate_resolve_input, DirectInsertTemplateValuesRequest,
    ResolveDirectInsertTemplateValuesInput,
};
use super::{emit_direct_insert_cleared_event, emit_lookup_failed_event, recover_from_panic};
use crate::error::PressInsertError;
use crate::events::{PI_TEMPLATE_REQUEST_EXPIRED, PI_TEMPLATE_VALUES_REQUESTED};
use crate::insert_session::InsertSessionGuard;

/// Default TTL for pending template jobs: 5 minutes.
///
/// Generous enough for a user to fill in template variables, but short enough
/// that a stale job (e.g. user closed the window) doesn't hold the keyboard
/// capture guard indefinitely.
pub(crate) const PENDING_TEMPLATE_JOB_TTL: Duration = Duration::from_secs(300);

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct TemplateRequestExpired {
    request_id: String,
}

/// Drop the job (and its keyboard-capture guard) before notifying the frontend.
fn notify_expired<R: Runtime>(app_handle: &AppHandle<R>, job: PendingTemplateJob) {
    let request_id = job.request_id.clone();
    drop(job);
    tracing::info!(request_id = %request_id, "Direct Insert template request expired");
    if let Err(error) = app_handle.emit(
        PI_TEMPLATE_REQUEST_EXPIRED,
        TemplateRequestExpired { request_id },
    ) {
        tracing::error!(event = PI_TEMPLATE_REQUEST_EXPIRED, error = %error, "Failed to emit event");
    }
}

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

    /// Replace the pending job, classifying the old job at the instant it is
    /// removed so a replacement racing its deadline has one terminal outcome.
    pub(crate) fn insert(&self, job: PendingTemplateJob) -> Option<(PendingTemplateJob, bool)> {
        let mut pending = self.job.lock().unwrap_or_else(|e| e.into_inner());
        let expired = pending
            .as_ref()
            .is_some_and(|old| old.created_at.elapsed() >= self.ttl);
        let previous = pending.replace(job);
        if previous.is_some() {
            tracing::info!("Replacing pending template job on new trigger");
        }
        previous.map(|old| (old, expired))
    }

    /// Claim a live job by ID. An expired job stays for the timer to claim and
    /// notify; this path must never silently consume the timeout outcome.
    pub fn remove(&self, request_id: &str) -> Result<Option<PendingTemplateJob>, String> {
        let mut pending = self
            .job
            .lock()
            .map_err(|e| format!("Failed to lock pending template jobs: {}", e))?;

        if pending
            .as_ref()
            .is_some_and(|job| job.request_id == request_id && job.created_at.elapsed() < self.ttl)
        {
            Ok(pending.take())
        } else {
            Ok(None)
        }
    }

    /// Roll back only the job just published. A newer job is never removed.
    fn rollback(&self, request_id: &str) {
        let mut pending = self.job.lock().unwrap_or_else(|e| e.into_inner());
        if pending.as_ref().map(|job| job.request_id.as_str()) == Some(request_id) {
            pending.take();
        }
    }

    /// Claim a specific expired request. A replaced or resolved request is a
    /// no-op, so sleeping tasks cannot affect a newer pending request.
    fn expire_matching(&self, request_id: &str) -> Option<PendingTemplateJob> {
        let mut pending = self.job.lock().unwrap_or_else(|e| e.into_inner());
        if pending
            .as_ref()
            .is_some_and(|job| job.request_id == request_id && job.created_at.elapsed() >= self.ttl)
        {
            pending.take()
        } else {
            None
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
    /// Expired jobs are hidden until their one-shot task claims and notifies.
    pub fn peek_pending_requests(&self) -> Result<Vec<DirectInsertTemplateValuesRequest>, String> {
        let pending = self
            .job
            .lock()
            .map_err(|e| format!("Failed to lock pending template jobs: {}", e))?;

        Ok(pending
            .iter()
            .filter(|job| job.created_at.elapsed() < self.ttl)
            .map(|job| DirectInsertTemplateValuesRequest {
                request_id: job.request_id.clone(),
                variables: job.variables.clone(),
            })
            .collect())
    }
}

/// Store first, release the Insert Session, then emit. An immediate frontend
/// response can reclaim the session; failed publication rolls back its job.
pub(crate) fn publish_template_request<R: Runtime>(
    app_handle: &AppHandle<R>,
    pending_store: &PendingTemplateJobStore,
    job: PendingTemplateJob,
    session_guard: InsertSessionGuard<'_>,
) -> Result<(), String> {
    publish_with_emit(
        app_handle,
        pending_store,
        job,
        session_guard,
        |app, request| {
            app.emit(PI_TEMPLATE_VALUES_REQUESTED, request)
                .map_err(|error| {
                    format!("Failed to request Direct Insert template values: {error}")
                })
        },
    )
}

fn publish_with_emit<R: Runtime, E>(
    app_handle: &AppHandle<R>,
    pending_store: &PendingTemplateJobStore,
    job: PendingTemplateJob,
    session_guard: InsertSessionGuard<'_>,
    emit_request: E,
) -> Result<(), String>
where
    E: FnOnce(&AppHandle<R>, DirectInsertTemplateValuesRequest) -> Result<(), String>,
{
    let request_id = job.request_id.clone();
    let deadline = job.created_at + pending_store.ttl;
    let request = DirectInsertTemplateValuesRequest {
        request_id: request_id.clone(),
        variables: job.variables.clone(),
    };

    let replaced = pending_store.insert(job);
    drop(session_guard);
    if let Some((old, expired)) = replaced {
        if expired {
            notify_expired(app_handle, old);
        } else {
            drop(old);
        }
    }

    if let Err(error) = emit_request(app_handle, request) {
        pending_store.rollback(&request_id);
        return Err(error);
    }

    let timer_app = app_handle.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep_until(tokio::time::Instant::from_std(deadline)).await;
        let store = timer_app.state::<PendingTemplateJobStore>();
        if let Some(expired) = store.expire_matching(&request_id) {
            notify_expired(&timer_app, expired);
        }
    });
    Ok(())
}

/// Consume one live request. Validation leaves the job untouched; a successful
/// claim makes cancellation, error reporting, or Phase 2 the only outcome.
pub(crate) fn resolve_template_request<R: Runtime>(
    app_handle: &AppHandle<R>,
    pending_store: &PendingTemplateJobStore,
    input: ResolveDirectInsertTemplateValuesInput,
) -> Result<(), PressInsertError> {
    validate_resolve_input(&input)?;
    let pending_job = pending_store
        .remove(&input.request_id)?
        .ok_or("Template request not found, expired, or already resolved.")?;

    let Some(values) = input.values else {
        drop(pending_job);
        if let Some(error_message) = input
            .error
            .as_deref()
            .map(str::trim)
            .filter(|message| !message.is_empty())
        {
            tracing::warn!(request_id = %input.request_id, error = %error_message, "Template values resolution failed");
            emit_lookup_failed_event(
                app_handle,
                DirectInsertError::Other(error_message.to_string()),
            );
        } else {
            emit_direct_insert_cleared_event(app_handle);
        }
        return Ok(());
    };

    let app = app_handle.clone();
    std::thread::spawn(move || {
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            execute_trigger_job_phase2(&app, pending_job, values)
        }));
        match result {
            Ok(Ok(())) => {}
            Ok(Err(error)) => emit_lookup_failed_event(&app, error),
            Err(panic_payload) => {
                tracing::error!(panic = ?panic_payload, "Phase 2 panicked during template insert execution");
                recover_from_panic(&app);
            }
        }
    });
    Ok(())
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

    // ── Deadline claims ────────────────────────────────────────────────

    #[test]
    fn peek_does_not_consume_expired_job_before_timeout_notification() {
        let store = PendingTemplateJobStore::with_ttl(Duration::from_millis(1));
        store.insert(make_test_job("job-1"));

        // Wait past the TTL.
        std::thread::sleep(Duration::from_millis(10));

        let requests = store.peek_pending_requests().unwrap();
        assert!(
            requests.is_empty(),
            "expired job should not be offered to the frontend"
        );
        assert!(store.expire_matching("job-1").is_some());
    }

    #[test]
    fn remove_returns_none_for_expired_jobs() {
        let store = PendingTemplateJobStore::with_ttl(Duration::from_millis(1));
        store.insert(make_test_job("job-1"));

        std::thread::sleep(Duration::from_millis(10));

        let result = store.remove("job-1").unwrap();
        assert!(result.is_none(), "expired job should not be retrievable");
        assert!(store.expire_matching("job-1").is_some());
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

    #[cfg(feature = "tauri-test")]
    fn runtime_app(ttl: Duration) -> tauri::App<tauri::test::MockRuntime> {
        use crate::insert_session::ShortcutGlobalState;

        let app = tauri::test::mock_app();
        app.manage(ShortcutGlobalState::new());
        app.manage(PendingTemplateJobStore::with_ttl(ttl));
        app
    }

    #[cfg(feature = "tauri-test")]
    fn publish_test_job(app: &tauri::App<tauri::test::MockRuntime>, request_id: &str) {
        use crate::insert_session::{InsertSessionGuard, InsertSessionOwner, ShortcutGlobalState};

        let handle = app.app_handle();
        let state = handle.state::<ShortcutGlobalState>();
        let session = InsertSessionGuard::new(state.inner(), InsertSessionOwner::DirectInsert)
            .expect("test request should own the Insert Session");
        let store = handle.state::<PendingTemplateJobStore>();
        publish_template_request(handle, store.inner(), make_test_job(request_id), session)
            .expect("test request should publish");
    }

    #[cfg(feature = "tauri-test")]
    #[test]
    fn published_request_releases_session_before_immediate_phase2() {
        use crate::insert_session::{InsertSessionGuard, InsertSessionOwner, ShortcutGlobalState};
        use std::collections::HashMap;
        use std::sync::mpsc;
        use tauri::{Listener, Manager};

        let app = runtime_app(Duration::from_secs(1));
        let listener_app = app.app_handle().clone();
        let (sender, receiver) = mpsc::channel();
        let listener = app.listen(PI_TEMPLATE_VALUES_REQUESTED, move |event| {
            let payload: serde_json::Value = serde_json::from_str(event.payload()).unwrap();
            assert_eq!(payload["requestId"], "job-immediate-phase2");
            let pending = listener_app
                .state::<PendingTemplateJobStore>()
                .remove(payload["requestId"].as_str().unwrap())
                .unwrap()
                .expect("the request must be stored before its event");
            let error = execute_trigger_job_phase2(&listener_app, pending, HashMap::new())
                .expect_err("the empty job must fail after claiming the released session");
            sender.send(error.to_string()).unwrap();
        });

        publish_test_job(&app, "job-immediate-phase2");
        assert_eq!(
            receiver.try_recv().expect("Phase 2 ran during publication"),
            "Assembled direct insert content is empty"
        );
        assert!(app
            .state::<PendingTemplateJobStore>()
            .peek_pending_requests()
            .unwrap()
            .is_empty());
        let state = app.state::<ShortcutGlobalState>();
        assert!(InsertSessionGuard::new(state.inner(), InsertSessionOwner::DirectInsert).is_ok());
        app.unlisten(listener);
    }

    #[cfg(feature = "tauri-test")]
    #[test]
    fn published_request_expires_once_and_rejects_late_resolution() {
        use std::sync::mpsc;
        use tauri::{Listener, Manager};

        let app = runtime_app(Duration::from_millis(40));
        let (sender, receiver) = mpsc::channel();
        let listener = app.listen(PI_TEMPLATE_REQUEST_EXPIRED, move |event| {
            sender.send(event.payload().to_string()).unwrap();
        });

        publish_test_job(&app, "job-expired");
        let payload: serde_json::Value = serde_json::from_str(
            &receiver
                .recv_timeout(Duration::from_secs(2))
                .expect("timeout event"),
        )
        .unwrap();
        assert_eq!(payload["requestId"], "job-expired");

        let store = app.state::<PendingTemplateJobStore>();
        assert!(store.peek_pending_requests().unwrap().is_empty());
        assert!(resolve_template_request(
            app.app_handle(),
            store.inner(),
            ResolveDirectInsertTemplateValuesInput {
                request_id: "job-expired".to_string(),
                values: None,
                error: None,
            },
        )
        .is_err());
        assert!(receiver.recv_timeout(Duration::from_millis(80)).is_err());
        app.unlisten(listener);
    }

    #[cfg(feature = "tauri-test")]
    #[test]
    fn replacing_request_makes_old_timer_harmless() {
        use std::sync::mpsc;
        use tauri::{Listener, Manager};

        let app = runtime_app(Duration::from_millis(300));
        let (sender, receiver) = mpsc::channel();
        let listener = app.listen(PI_TEMPLATE_REQUEST_EXPIRED, move |event| {
            sender.send(event.payload().to_string()).unwrap();
        });

        publish_test_job(&app, "old-job");
        publish_test_job(&app, "new-job");

        let payload: serde_json::Value = serde_json::from_str(
            &receiver
                .recv_timeout(Duration::from_secs(2))
                .expect("new timeout event"),
        )
        .unwrap();
        assert_eq!(payload["requestId"], "new-job");
        assert!(app
            .state::<PendingTemplateJobStore>()
            .peek_pending_requests()
            .unwrap()
            .is_empty());
        assert!(receiver.recv_timeout(Duration::from_millis(80)).is_err());
        app.unlisten(listener);
    }

    #[cfg(feature = "tauri-test")]
    #[test]
    fn replacing_an_already_expired_request_notifies_before_new_deadline() {
        use std::sync::mpsc;
        use tauri::{Listener, Manager};

        let app = runtime_app(Duration::from_millis(250));
        let (sender, receiver) = mpsc::channel();
        let listener = app.listen(PI_TEMPLATE_REQUEST_EXPIRED, move |event| {
            sender.send(event.payload().to_string()).unwrap();
        });
        let mut old = make_test_job("old-expired");
        old.created_at = Instant::now() - Duration::from_secs(1);
        app.state::<PendingTemplateJobStore>().insert(old);

        publish_test_job(&app, "new-live");
        let first: serde_json::Value = serde_json::from_str(
            &receiver
                .recv_timeout(Duration::from_secs(1))
                .expect("old timeout event"),
        )
        .unwrap();
        assert_eq!(first["requestId"], "old-expired");
        let second: serde_json::Value = serde_json::from_str(
            &receiver
                .recv_timeout(Duration::from_secs(1))
                .expect("new timeout event"),
        )
        .unwrap();
        assert_eq!(second["requestId"], "new-live");
        assert!(receiver.recv_timeout(Duration::from_millis(80)).is_err());
        app.unlisten(listener);
    }

    #[cfg(feature = "tauri-test")]
    #[test]
    fn cancellation_claims_request_before_timeout() {
        use std::sync::mpsc;
        use tauri::{Listener, Manager};

        let app = runtime_app(Duration::from_millis(250));
        let (expired_sender, expired_receiver) = mpsc::channel();
        let expired_listener = app.listen(PI_TEMPLATE_REQUEST_EXPIRED, move |_| {
            expired_sender.send(()).unwrap();
        });
        let (cleared_sender, cleared_receiver) = mpsc::channel();
        let cleared_listener = app.listen(crate::events::PI_DIRECT_INSERT_CLEARED, move |_| {
            cleared_sender.send(()).unwrap();
        });
        let (failed_sender, failed_receiver) = mpsc::channel();
        let failed_listener = app.listen(crate::events::PI_LOOKUP_FAILED, move |_| {
            failed_sender.send(()).unwrap();
        });

        publish_test_job(&app, "job-cancelled");
        let store = app.state::<PendingTemplateJobStore>();
        resolve_template_request(
            app.app_handle(),
            store.inner(),
            ResolveDirectInsertTemplateValuesInput {
                request_id: "job-cancelled".to_string(),
                values: None,
                error: None,
            },
        )
        .expect("cancel should consume the request");

        cleared_receiver
            .recv_timeout(Duration::from_secs(1))
            .expect("cancel feedback event");
        assert!(store.peek_pending_requests().unwrap().is_empty());
        assert!(expired_receiver
            .recv_timeout(Duration::from_millis(300))
            .is_err());
        assert!(failed_receiver.try_recv().is_err());
        app.unlisten(expired_listener);
        app.unlisten(cleared_listener);
        app.unlisten(failed_listener);
    }

    #[cfg(feature = "tauri-test")]
    #[test]
    fn system_error_reports_failure_without_cancel_feedback() {
        use std::sync::mpsc;
        use tauri::{Listener, Manager};

        let app = runtime_app(Duration::from_millis(250));
        let (failed_sender, failed_receiver) = mpsc::channel();
        let failed_listener = app.listen(crate::events::PI_LOOKUP_FAILED, move |event| {
            failed_sender.send(event.payload().to_string()).unwrap();
        });
        let (cleared_sender, cleared_receiver) = mpsc::channel();
        let cleared_listener = app.listen(crate::events::PI_DIRECT_INSERT_CLEARED, move |_| {
            cleared_sender.send(()).unwrap();
        });
        let (expired_sender, expired_receiver) = mpsc::channel();
        let expired_listener = app.listen(PI_TEMPLATE_REQUEST_EXPIRED, move |_| {
            expired_sender.send(()).unwrap();
        });

        publish_test_job(&app, "job-system-error");
        let store = app.state::<PendingTemplateJobStore>();
        resolve_template_request(
            app.app_handle(),
            store.inner(),
            ResolveDirectInsertTemplateValuesInput {
                request_id: "job-system-error".to_string(),
                values: None,
                error: Some("detached dialog failed".to_string()),
            },
        )
        .expect("system error should consume the request");

        assert!(failed_receiver
            .recv_timeout(Duration::from_secs(1))
            .expect("failure event")
            .contains("detached dialog failed"));
        assert!(cleared_receiver.try_recv().is_err());
        assert!(expired_receiver
            .recv_timeout(Duration::from_millis(300))
            .is_err());
        assert!(store.peek_pending_requests().unwrap().is_empty());
        app.unlisten(failed_listener);
        app.unlisten(cleared_listener);
        app.unlisten(expired_listener);
    }

    #[cfg(feature = "tauri-test")]
    #[test]
    fn submitted_values_reach_phase2_and_consume_request() {
        use std::collections::HashMap;
        use std::sync::mpsc;
        use tauri::{Listener, Manager};

        let app = runtime_app(Duration::from_millis(250));
        let (failed_sender, failed_receiver) = mpsc::channel();
        let failed_listener = app.listen(crate::events::PI_LOOKUP_FAILED, move |event| {
            failed_sender.send(event.payload().to_string()).unwrap();
        });
        let (cleared_sender, cleared_receiver) = mpsc::channel();
        let cleared_listener = app.listen(crate::events::PI_DIRECT_INSERT_CLEARED, move |_| {
            cleared_sender.send(()).unwrap();
        });
        let (expired_sender, expired_receiver) = mpsc::channel();
        let expired_listener = app.listen(PI_TEMPLATE_REQUEST_EXPIRED, move |_| {
            expired_sender.send(()).unwrap();
        });

        publish_test_job(&app, "job-values");
        let store = app.state::<PendingTemplateJobStore>();
        resolve_template_request(
            app.app_handle(),
            store.inner(),
            ResolveDirectInsertTemplateValuesInput {
                request_id: "job-values".to_string(),
                values: Some(HashMap::new()),
                error: None,
            },
        )
        .expect("submitted values should claim the request");

        // The empty test job makes Phase 2 fail before clipboard or paste work.
        // Its specific error proves the submitted-values branch ran on the worker.
        let failure = failed_receiver
            .recv_timeout(Duration::from_secs(2))
            .expect("Phase 2 failure event");
        assert!(
            failure.contains("Assembled direct insert content is empty"),
            "Expected the Phase 2 empty-content failure, got: {failure}"
        );
        assert!(store.peek_pending_requests().unwrap().is_empty());
        assert!(cleared_receiver.try_recv().is_err());
        assert!(expired_receiver
            .recv_timeout(Duration::from_millis(300))
            .is_err());
        app.unlisten(failed_listener);
        app.unlisten(cleared_listener);
        app.unlisten(expired_listener);
    }

    #[cfg(feature = "tauri-test")]
    #[test]
    fn resolution_and_deadline_produce_one_terminal_outcome() {
        use std::sync::mpsc;
        use tauri::{Listener, Manager};

        let ttl = Duration::from_millis(50);
        let app = runtime_app(ttl);
        let (sender, receiver) = mpsc::channel();
        let expired_sender = sender.clone();
        let expired_listener = app.listen(PI_TEMPLATE_REQUEST_EXPIRED, move |_| {
            expired_sender.send("expired").unwrap();
        });
        let cleared_listener = app.listen(crate::events::PI_DIRECT_INSERT_CLEARED, move |_| {
            sender.send("cancelled").unwrap();
        });

        publish_test_job(&app, "job-race");
        let thread_app = app.app_handle().clone();
        let resolver = std::thread::spawn(move || {
            std::thread::sleep(ttl);
            let store = thread_app.state::<PendingTemplateJobStore>();
            resolve_template_request(
                &thread_app,
                store.inner(),
                ResolveDirectInsertTemplateValuesInput {
                    request_id: "job-race".to_string(),
                    values: None,
                    error: None,
                },
            )
            .is_ok()
        });

        let resolved = resolver.join().unwrap();
        let terminal = receiver
            .recv_timeout(Duration::from_secs(2))
            .expect("one terminal event");
        assert_eq!(terminal == "cancelled", resolved);
        assert!(receiver.recv_timeout(Duration::from_millis(120)).is_err());
        assert!(app
            .state::<PendingTemplateJobStore>()
            .peek_pending_requests()
            .unwrap()
            .is_empty());
        app.unlisten(expired_listener);
        app.unlisten(cleared_listener);
    }

    #[cfg(feature = "tauri-test")]
    #[test]
    fn invalid_resolution_keeps_request_for_its_timeout() {
        use std::sync::mpsc;
        use tauri::{Listener, Manager};

        let app = runtime_app(Duration::from_millis(250));
        let (sender, receiver) = mpsc::channel();
        let listener = app.listen(PI_TEMPLATE_REQUEST_EXPIRED, move |event| {
            sender.send(event.payload().to_string()).unwrap();
        });
        publish_test_job(&app, "job-invalid-input");
        let store = app.state::<PendingTemplateJobStore>();
        let result = resolve_template_request(
            app.app_handle(),
            store.inner(),
            ResolveDirectInsertTemplateValuesInput {
                request_id: "job-invalid-input".to_string(),
                values: None,
                error: Some("e".repeat(super::super::types::MAX_ERROR_LEN + 1)),
            },
        );
        assert!(result.is_err());
        assert_eq!(store.peek_pending_requests().unwrap().len(), 1);
        let payload: serde_json::Value = serde_json::from_str(
            &receiver
                .recv_timeout(Duration::from_secs(1))
                .expect("timeout event"),
        )
        .unwrap();
        assert_eq!(payload["requestId"], "job-invalid-input");
        app.unlisten(listener);
    }

    #[cfg(feature = "tauri-test")]
    #[test]
    fn publication_failure_after_replacement_rolls_back_job_and_session() {
        use crate::insert_session::{InsertSessionGuard, InsertSessionOwner, ShortcutGlobalState};
        use std::sync::mpsc;
        use tauri::{Listener, Manager};

        let app = runtime_app(Duration::from_millis(250));
        let (sender, receiver) = mpsc::channel();
        let listener = app.listen(PI_TEMPLATE_REQUEST_EXPIRED, move |_| {
            sender.send(()).unwrap();
        });
        publish_test_job(&app, "job-replaced");
        let handle = app.app_handle();
        let state = handle.state::<ShortcutGlobalState>();
        let session =
            InsertSessionGuard::new(state.inner(), InsertSessionOwner::DirectInsert).unwrap();
        let store = handle.state::<PendingTemplateJobStore>();

        let error = publish_with_emit(
            handle,
            store.inner(),
            make_test_job("job-not-published"),
            session,
            |_, _| Err("event unavailable".to_string()),
        )
        .expect_err("failed emit must roll back");
        assert_eq!(error, "event unavailable");
        assert!(store.peek_pending_requests().unwrap().is_empty());
        assert!(InsertSessionGuard::new(state.inner(), InsertSessionOwner::DirectInsert).is_ok());
        assert!(receiver.recv_timeout(Duration::from_millis(300)).is_err());
        app.unlisten(listener);
    }
}
