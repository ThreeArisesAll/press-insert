//! Trigger execution: looks up content by rapid-ID from the database, resolves
//! template variables (`{{variable_name}}`), builds the final insert payload,
//! and hands it to the shortcut subsystem for clipboard copy + paste.
//!
//! Key functions:
//! * [`execute_trigger_job`] — main entry point: look up content, resolve
//!   templates, build parts, execute insert.

use std::collections::{HashMap, HashSet};
use std::thread;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager, Runtime};

use crate::insert_session::{
    ForegroundWindowInfo, InsertSessionGuard, InsertSessionOwner, ShortcutGlobalState,
};
use crate::shortcut::foreground::InsertTarget;
use crate::shortcut::insert_flow::{
    execute_insert_transaction, InsertExecutionLifecycle, InsertSequenceError,
    InsertTransactionRequest,
};

use super::emit_direct_insert_cleared_event;
use super::emit_insert_success_event;
use super::template::{publish_template_request, PendingTemplateJobStore};

use crate::insert_types::{content_matches_token, InsertPart, RapidToken};
use crate::shortcut::types::{
    assemble_insertable, renderable_text_for_content, InsertAssembleSource,
};
use uuid::Uuid;

#[derive(Debug)]
pub struct DirectInsertLookupContext {
    pub contents: Vec<crate::database::Content>,
    pub separator: String,
    pub sentence_end: String,
}

/// Context persisted between Phase 1 and Phase 2 of an async template insert.
///
/// Created by Phase 1 (worker thread) when the trigger expression contains
/// template variables. Consumed by Phase 2 (resolve callback thread) after
/// the frontend submits template values.
#[derive(Debug)]
pub struct PendingTemplateJob {
    pub tokens: Vec<RapidToken>,
    /// Snapshot of the foreground window at trigger time.
    ///
    /// Phase 2 passes this immutable snapshot directly to
    /// `execute_insert_transaction` so shared foreground tracking cannot redirect
    /// the in-flight paste.
    pub target_application: Option<ForegroundWindowInfo>,
    /// Lookup results from Phase 1 (contents + multi-token separator).
    pub lookup_context: DirectInsertLookupContext,
    /// The template request ID (UUID v4, prefixed with `direct-insert-template-`).
    pub request_id: String,
    /// The template variable names that the frontend must fill in.
    ///
    /// Stored so that [`PendingTemplateJobStore::peek_pending_requests`] can
    /// return them to the frontend on mount-time recovery (P1-5 fix), without
    /// needing to re-derive them from `lookup_context.contents`.
    pub variables: Vec<String>,
    /// RAII guard that keeps keyboard capture suspended across the
    /// Phase 1 → Phase 2 gap. Phase 2 takes ownership and lets it drop
    /// after paste. If Phase 2 never runs, the guard drops when the
    /// job is evicted or cancelled — automatically resuming capture.
    pub capture_guard: crate::pi_trigger::InputCaptureSuspendGuard,
    /// When the job was created. Used by [`PendingTemplateJobStore`] for its
    /// one-shot expiration deadline.
    pub created_at: Instant,
}

/// Structured error for the entire direct-insert pipeline.
///
/// # Suppression semantics
///
/// | Variant | Suppressed? | Reason |
/// |---------|-------------|--------|
/// | `NotFound` | yes | Silent-clear (backspace) already handled it |
/// | `FocusDrift` | yes | Common user behaviour (Alt-Tab); logged as warning |
/// | `Other` | no | Unknown errors need user attention |
#[derive(Debug)]
pub enum DirectInsertError {
    NotFound { token: RapidToken },
    FocusDrift,
    Other(String),
}

impl DirectInsertError {
    pub(crate) fn should_suppress_notification(&self) -> bool {
        matches!(self, Self::NotFound { .. } | Self::FocusDrift)
    }
}

impl std::fmt::Display for DirectInsertError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotFound { token } => write!(f, "Content for token '{}' was not found.", token),
            Self::FocusDrift => write!(f, "Focus changed before insertion finished."),
            Self::Other(msg) => write!(f, "{msg}"),
        }
    }
}

pub(crate) fn collect_direct_insert_template_variables(
    tokens: &[RapidToken],
    contents: &[crate::database::Content],
) -> Vec<String> {
    let mut variables = Vec::new();
    let mut seen = HashSet::new();

    for token in tokens {
        let content = contents
            .iter()
            .find(|content| content_matches_token(content, token))
            .expect("token presence validated by lookup_direct_insert_context");
        let Some(text) = renderable_text_for_content(content) else {
            continue;
        };
        for variable in crate::template::extract_variables(text) {
            if seen.insert(variable.clone()) {
                variables.push(variable);
            }
        }
    }

    variables
}

fn validate_direct_insert_tokens(tokens: &[RapidToken]) -> Result<(), DirectInsertError> {
    if tokens.is_empty() {
        return Err(DirectInsertError::Other(
            "Assembled direct insert content is empty".to_string(),
        ));
    }
    Ok(())
}

fn lookup_direct_insert_context<R: Runtime>(
    app_handle: &AppHandle<R>,
    tokens: &[RapidToken],
) -> Result<DirectInsertLookupContext, DirectInsertError> {
    validate_direct_insert_tokens(tokens)?;
    let coordinator = app_handle
        .try_state::<std::sync::Arc<crate::coordinator::Coordinator>>()
        .ok_or_else(|| DirectInsertError::Other("Preferences are not initialized".into()))?;
    let (separator, sentence_end) = coordinator.prefs().get().rapid_rules.effective();

    let contents = crate::services::get_contents_by_tokens(app_handle, tokens)
        .map_err(DirectInsertError::Other)?;

    for token in tokens {
        if !contents
            .iter()
            .any(|content| content_matches_token(content, token))
        {
            return Err(DirectInsertError::NotFound {
                token: token.clone(),
            });
        }
    }

    Ok(DirectInsertLookupContext {
        contents,
        separator,
        sentence_end,
    })
}

// Restore focus to the target application and delete the *-/--/=- trigger
// text via backspace. Shared by the happy path and the template-values
// failure path so a cancelled/timed-out trigger does not leave its token
// behind in the user's input field.
fn restore_focus_and_backspace<B>(
    target_application: Option<&ForegroundWindowInfo>,
    token_length: usize,
    simulate_backspace: &B,
) -> Result<(), String>
where
    B: Fn(usize) -> Result<(), String>,
{
    let prev_window = crate::shortcut::foreground::validate_insert_target(target_application)?;
    let handle = prev_window
        .window_handle
        .as_deref()
        .map(str::trim)
        .filter(|handle| !handle.is_empty())
        .ok_or_else(|| {
            crate::shortcut::foreground::TARGET_APPLICATION_UNAVAILABLE_MESSAGE.to_string()
        })?;
    const PLATFORM: &str = if cfg!(target_os = "macos") {
        "macOS"
    } else {
        "Windows"
    };

    if !crate::shortcut::foreground::has_target_application_focus(prev_window) {
        tracing::warn!(handle = %handle, "{PLATFORM}: focus not on target before backspace, restoring");
        match crate::shortcut::restore_focus_to_target_application(
            handle,
            prev_window.focus_handle.as_deref(),
        ) {
            Ok(()) => {
                if !poll_target_focus_after_restore(prev_window) {
                    tracing::error!(
                        handle = %handle,
                        "{PLATFORM}: focus still not on target after restore, \
                         skipping backspace to avoid deleting in wrong window"
                    );
                    return Err("Focus restoration failed, trigger prefix may remain".to_string());
                }
            }
            Err(e) => {
                tracing::error!(
                    error = %e,
                    handle = %handle,
                    "{PLATFORM}: failed to restore focus, skipping backspace"
                );
                return Err("Focus restoration failed, trigger prefix may remain".to_string());
            }
        }
    }

    simulate_backspace(token_length)
}

/// Poll until the restored target owns focus, matching insert_flow's per-part budget.
fn poll_target_focus_after_restore(target_application: &ForegroundWindowInfo) -> bool {
    use crate::shortcut::types::{
        PER_PART_FOCUS_RESTORE_POLL_MS, PER_PART_FOCUS_RESTORE_TIMEOUT_MS,
    };

    if crate::shortcut::foreground::has_target_application_focus(target_application) {
        return true;
    }

    let timeout = Duration::from_millis(PER_PART_FOCUS_RESTORE_TIMEOUT_MS);
    let poll = Duration::from_millis(PER_PART_FOCUS_RESTORE_POLL_MS.max(10));
    let started = Instant::now();
    while started.elapsed() < timeout {
        let remaining = timeout.saturating_sub(started.elapsed());
        if remaining.is_zero() {
            break;
        }
        thread::sleep(std::cmp::min(poll, remaining));
        if crate::shortcut::foreground::has_target_application_focus(target_application) {
            return true;
        }
    }

    crate::shortcut::foreground::has_target_application_focus(target_application)
}

pub fn execute_trigger_job<R, B>(
    app_handle: &AppHandle<R>,
    tokens: &[RapidToken],
    token_length: usize,
    target_application: Option<ForegroundWindowInfo>,
    simulate_backspace: B,
) -> Result<(), DirectInsertError>
where
    R: Runtime,
    B: Fn(usize) -> Result<(), String>,
{
    let shortcut_state = app_handle.state::<ShortcutGlobalState>();
    let pending_store = app_handle.state::<PendingTemplateJobStore>();

    let _session_guard =
        InsertSessionGuard::new(shortcut_state.inner(), InsertSessionOwner::DirectInsert)
            .map_err(DirectInsertError::Other)?;

    // Capture guard lifecycle: RAII token, drops → capture resumes.
    // Sync: on stack through execute_trigger_job_sync.
    // Async: moved into PendingTemplateJob, drops on consume/evict/cancel.
    let _capture_guard = crate::pi_trigger::InputCaptureSuspendGuard::new();

    // NOTE: `begin_clipboard_prepare()` is intentionally NOT called here.
    // The shared lookup/validation/variable-collection steps below do not
    // touch the clipboard. Clipboard operations occur only in the sync path
    // (`execute_trigger_job_sync`) and Phase 2 (`execute_trigger_job_phase2`).

    // ── Lookup phase (shared by both paths) ──
    let lookup_context = match lookup_direct_insert_context(app_handle, tokens) {
        Ok(ctx) => ctx,
        Err(error) => {
            if matches!(error, DirectInsertError::NotFound { .. }) {
                match restore_focus_and_backspace(
                    target_application.as_ref(),
                    token_length,
                    &simulate_backspace,
                ) {
                    Ok(()) => {
                        emit_direct_insert_cleared_event(app_handle);
                        return Err(error);
                    }
                    Err(clear_error) => {
                        return Err(DirectInsertError::Other(format!(
                            "{error} Failed to clear invalid *-/--/=- input: {clear_error}"
                        )));
                    }
                }
            } else {
                return Err(error);
            }
        }
    };

    // ── Collect template variables ──
    let variables = collect_direct_insert_template_variables(tokens, &lookup_context.contents);

    if variables.is_empty() {
        // ── Fast path: no template variables → execute synchronously ──
        return execute_trigger_job_sync(
            app_handle,
            tokens,
            &lookup_context,
            token_length,
            &simulate_backspace,
            _session_guard,
            target_application.as_ref(),
        );
    }

    // ── Async path: template variables present → two-phase split ──
    // Phase 1: clean up trigger prefix, store context, release session, emit
    // request.
    //
    // Clean up the trigger prefix BEFORE storing the pending job or emitting
    // the template-values request. If focus restoration fails (user Alt-Tabbed
    // between typing *-123 and Phase 1 execution), abort the entire flow —
    // Phase 2 assumes the token was already cleaned and will not clean it up.
    // Aborting before the emit avoids a race where the frontend opens a dialog
    // for a job that will never exist.
    if let Err(clear_error) = restore_focus_and_backspace(
        target_application.as_ref(),
        token_length,
        &simulate_backspace,
    ) {
        // Without a validated target or successful trigger cleanup, Phase 2
        // cannot safely continue, so no pending request is published.
        return Err(DirectInsertError::Other(clear_error));
    }

    let request_id = format!("direct-insert-template-{}", Uuid::new_v4());

    let pending_job = PendingTemplateJob {
        tokens: tokens.to_vec(),
        target_application,
        lookup_context,
        request_id: request_id.clone(),
        variables: variables.clone(),
        capture_guard: _capture_guard,
        created_at: Instant::now(),
    };
    publish_template_request(
        app_handle,
        pending_store.inner(),
        pending_job,
        _session_guard,
    )
    .map_err(DirectInsertError::Other)?;

    // NOTE: Do NOT emit `direct_insert_cleared` here. That event triggers a
    // cancel sound in the frontend; Phase 1's backspace cleanup is a normal
    // flow step, not a cancellation. The `direct_insert_cleared` event is
    // only emitted when the user cancels (resolve_pi_direct_insert_template_values
    // with no values and no error). System errors (error field present) emit
    // `lookup_failed` instead, so the user sees a notification.

    Ok(())
}

struct DirectInsertLifecycle<P> {
    prepare: Option<P>,
}

impl<P> DirectInsertLifecycle<P> {
    fn new(prepare: P) -> Self {
        Self {
            prepare: Some(prepare),
        }
    }
}

impl<P> InsertExecutionLifecycle for DirectInsertLifecycle<P>
where
    P: FnOnce() -> Result<(), InsertSequenceError>,
{
    async fn prepare(&mut self) -> Result<(), InsertSequenceError> {
        let result = self
            .prepare
            .take()
            .expect("direct insert preparation runs exactly once")();
        if result.is_ok() {
            thread::sleep(Duration::from_millis(20));
        }
        result
    }

    async fn finalize(self, _post_paste_restore_delay_ms: u64) {}
}

/// Execute a finalized insert transaction and emit the result event.
///
/// Shared by the sync path and Phase 2. All paste failures are treated as
/// errors — no degraded-success path. `FocusDriftAbort` maps to
/// `DirectInsertError::FocusDrift` (suppressed notification); other failures
/// map to `DirectInsertError::Other` (notification shown).
fn execute_paste_and_emit<R, P>(
    app_handle: &AppHandle<R>,
    target: &InsertTarget,
    sequence_parts: &[InsertPart],
    separator: &str,
    sentence_end: &str,
    phase_label: &str,
    prepare: P,
) -> Result<(), DirectInsertError>
where
    R: Runtime,
    P: FnOnce() -> Result<(), InsertSequenceError>,
{
    let result = tauri::async_runtime::block_on(execute_insert_transaction(
        app_handle,
        DirectInsertLifecycle::new(prepare),
        InsertTransactionRequest {
            sequence_parts,
            target,
            log_prefix: "[pi_trigger]",
            error_part_label: "insert part",
            separator,
            sentence_end,
        },
    ));

    if let Err(error) = result {
        let cleanup_failed = error.cleanup_failed();
        let error = error.into_sequence_error();
        return Err(map_insert_failure(error, cleanup_failed, phase_label));
    }

    emit_insert_success_event(app_handle);
    Ok(())
}

fn map_insert_failure(
    error: InsertSequenceError,
    cleanup_failed: bool,
    phase_label: &str,
) -> DirectInsertError {
    if cleanup_failed {
        tracing::error!(error = %error, "[pi_trigger] {} clipboard transaction cleanup failed", phase_label);
        return DirectInsertError::Other(error.to_string());
    }

    match error {
        InsertSequenceError::TargetUnavailable(msg) => {
            tracing::warn!(error = %msg, "[pi_trigger] {} target unavailable", phase_label);
            DirectInsertError::Other(msg)
        }
        InsertSequenceError::FocusDriftAbort(msg) => {
            tracing::warn!(error = %msg, "[pi_trigger] {} focus drift abort, clipboard transaction finalized", phase_label);
            DirectInsertError::FocusDrift
        }
        InsertSequenceError::PasteSimulation(msg) => {
            tracing::error!(error = %msg, "[pi_trigger] {} paste simulation failed", phase_label);
            DirectInsertError::Other(msg)
        }
        InsertSequenceError::ClipboardCopy(msg) => {
            tracing::error!(error = %msg, "[pi_trigger] {} insert failed during clipboard preparation", phase_label);
            DirectInsertError::Other(msg)
        }
    }
}

/// Verify the foreground window still matches the trigger-time target on
/// Windows. Aborts before the first clipboard write if the foreground window
/// has changed; the owning transaction restores the clipboard snapshot.
#[cfg(windows)]
fn check_windows_focus_drift(
    target_application: &ForegroundWindowInfo,
    label: &str,
) -> Result<(), InsertSequenceError> {
    if let Some(handle) = target_application.window_handle.as_deref() {
        if let Ok(expected_hwnd) = isize::from_str_radix(handle.trim_start_matches("0x"), 16) {
            if crate::pi_trigger::windows_impl::is_same_foreground_window(expected_hwnd) {
                return Ok(());
            }
        }
    }
    tracing::warn!(
        target = ?target_application.window_handle,
        "[pi_trigger] {}: aborting — focus drifted",
        label
    );
    Err(InsertSequenceError::FocusDriftAbort(
        "Focus changed before paste; insert was cancelled".to_string(),
    ))
}

/// Synchronous insert path for triggers without template variables.
///
/// Called by Phase 1 when `collect_direct_insert_template_variables` returns
/// an empty Vec. Executes the full insert pipeline in one shot: build parts,
/// backspace token, paste, emit success.
fn execute_trigger_job_sync<R, B>(
    app_handle: &AppHandle<R>,
    tokens: &[RapidToken],
    lookup_context: &DirectInsertLookupContext,
    token_length: usize,
    simulate_backspace: &B,
    _session_guard: InsertSessionGuard<'_>,
    target_application: Option<&ForegroundWindowInfo>,
) -> Result<(), DirectInsertError>
where
    R: Runtime,
    B: Fn(usize) -> Result<(), String>,
{
    let target = InsertTarget::resolve(target_application).map_err(DirectInsertError::Other)?;
    let target_application = target.application();
    let template_values = HashMap::new();
    let sequence_parts = assemble_insertable(
        InsertAssembleSource::Contents {
            tokens,
            contents: &lookup_context.contents,
            template_values: &template_values,
        },
        target.is_terminal(),
    )
    .map_err(DirectInsertError::Other)?;

    execute_paste_and_emit(
        app_handle,
        &target,
        &sequence_parts,
        &lookup_context.separator,
        &lookup_context.sentence_end,
        "sync",
        || {
            restore_focus_and_backspace(Some(target_application), token_length, simulate_backspace)
                .map_err(InsertSequenceError::ClipboardCopy)?;

            // Fail closed before the first clipboard write if focus already
            // differs from the immutable trigger-time target.
            #[cfg(windows)]
            check_windows_focus_drift(target.application(), "sync path")?;
            #[cfg(target_os = "macos")]
            {
                if let Err(message) = target.require_focus_for_write() {
                    return Err(InsertSequenceError::FocusDriftAbort(message));
                }
            }

            Ok(())
        },
    )
}

/// Phase 2 of the two-phase async template insert.
///
/// Called by `resolve_pi_direct_insert_template_values` on a background
/// thread after the frontend submits template values. Re-acquires the
/// session lock, re-validates focus, builds parts, and executes the paste.
pub fn execute_trigger_job_phase2<R: Runtime>(
    app_handle: &AppHandle<R>,
    pending_job: PendingTemplateJob,
    template_values: HashMap<String, String>,
) -> Result<(), DirectInsertError> {
    let shortcut_state = app_handle.state::<ShortcutGlobalState>();

    // Take the capture guard from the job — its Drop fires when Phase 2
    // completes (success or error), resuming capture.
    let _capture_guard = pending_job.capture_guard;

    // ── Re-acquire session lock ──
    // The session was released at the end of Phase 1. Another insert may have
    // acquired it in the meantime. If so, we must abort.
    let _session_guard =
        match InsertSessionGuard::new(shortcut_state.inner(), InsertSessionOwner::DirectInsert) {
            Ok(guard) => guard,
            Err(e) => {
                return Err(DirectInsertError::Other(e));
            }
        };

    validate_direct_insert_tokens(&pending_job.tokens)?;
    let target = InsertTarget::resolve(pending_job.target_application.as_ref())
        .map_err(DirectInsertError::Other)?;
    let sequence_parts = assemble_insertable(
        InsertAssembleSource::Contents {
            tokens: &pending_job.tokens,
            contents: &pending_job.lookup_context.contents,
            template_values: &template_values,
        },
        target.is_terminal(),
    )
    .map_err(DirectInsertError::Other)?;

    // ── Execute paste (no backspace needed — token was cleaned in Phase 1) ──
    execute_paste_and_emit(
        app_handle,
        &target,
        &sequence_parts,
        &pending_job.lookup_context.separator,
        &pending_job.lookup_context.sentence_end,
        "Phase 2",
        || {
            // Verify the immutable trigger-time target before the first
            // clipboard write. The user may have switched windows while
            // entering template values.
            #[cfg(target_os = "macos")]
            {
                if let Err(message) = target.require_focus_for_write() {
                    tracing::warn!("Phase 2: focus drifted just before paste, aborting");
                    return Err(InsertSequenceError::FocusDriftAbort(message));
                }
            }

            #[cfg(windows)]
            check_windows_focus_drift(target.application(), "Phase 2")?;

            Ok(())
        },
    )
}

#[cfg(test)]
mod tests;
