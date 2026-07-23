//! Trigger execution: looks up content by rapid-ID from the database, resolves
//! template variables (`{{variable_name}}`), builds the final insert payload,
//! and hands it to the shortcut subsystem for clipboard copy + paste.
//!
//! Key functions:
//! * [`execute_trigger_job`] — main entry point: look up content, resolve
//!   templates, build parts, execute insert.
//! * [`derive_direct_insert_target`] — builds a focus target identity from the
//!   snapshot captured at trigger time.

use std::collections::{HashMap, HashSet};
use std::thread;
use std::time::Duration;

use tauri::{AppHandle, Manager, Runtime};

use crate::insert_session::{
    ForegroundWindowInfo, InsertSessionGuard, InsertSessionOwner, InsertTargetIdentity,
    InsertTargetStrength, ShortcutGlobalState,
};

use super::emit_direct_insert_cleared_event;
use super::emit_insert_success_event;
use super::template::{emit_template_values_request, PendingTemplateJobStore};
use super::types::{
    MULTI_TOKEN_SENTENCE_END_DEFAULT, MULTI_TOKEN_SENTENCE_END_SETTING_KEY,
    MULTI_TOKEN_SEPARATOR_DEFAULT, MULTI_TOKEN_SEPARATOR_SETTING_KEY,
};
use crate::insert_types::{content_matches_token, InsertPart, RapidToken};
use crate::shortcut::types::{prepare_insert_parts_from_contents, renderable_text_for_content};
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
    /// Snapshot of the focus target at trigger time, for Phase 2 re-validation.
    pub target: Option<InsertTargetIdentity>,
    /// Snapshot of the foreground window at trigger time.
    ///
    /// Phase 2 writes this into `shortcut_state.target_application` before paste
    /// so `execute_insert_sequence` restores focus to the correct window.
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

pub(crate) fn load_multi_token_separator_from_db<R: Runtime>(app_handle: &AppHandle<R>) -> String {
    crate::services::get_setting(app_handle, MULTI_TOKEN_SEPARATOR_SETTING_KEY)
        .ok()
        .flatten()
        .unwrap_or_else(|| MULTI_TOKEN_SEPARATOR_DEFAULT.to_string())
}

pub(crate) fn load_multi_token_sentence_end_from_db<R: Runtime>(
    app_handle: &AppHandle<R>,
) -> String {
    crate::services::get_setting(app_handle, MULTI_TOKEN_SENTENCE_END_SETTING_KEY)
        .ok()
        .flatten()
        .unwrap_or_else(|| MULTI_TOKEN_SENTENCE_END_DEFAULT.to_string())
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

fn lookup_direct_insert_context<R: Runtime>(
    app_handle: &AppHandle<R>,
    tokens: &[RapidToken],
) -> Result<DirectInsertLookupContext, DirectInsertError> {
    let separator = load_multi_token_separator_from_db(app_handle);
    let sentence_end = load_multi_token_sentence_end_from_db(app_handle);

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
    shortcut_state: &ShortcutGlobalState,
    token_length: usize,
    simulate_backspace: &B,
) -> Result<(), String>
where
    B: Fn(usize) -> Result<(), String>,
{
    let prev_window = shortcut_state
        .target_application
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();

    if let Some(prev_window) = prev_window {
        if let Some(handle) = &prev_window.window_handle {
            const PLATFORM: &str = if cfg!(target_os = "macos") {
                "macOS"
            } else {
                "Windows"
            };

            if !crate::shortcut::foreground::has_target_application_focus(shortcut_state) {
                tracing::warn!(handle = %handle, "{PLATFORM}: focus not on target before backspace, restoring");
                match crate::shortcut::restore_focus_to_target_application(
                    handle,
                    prev_window.focus_handle.as_deref(),
                ) {
                    Ok(()) => {
                        thread::sleep(Duration::from_millis(50));
                        if !crate::shortcut::foreground::has_target_application_focus(
                            shortcut_state,
                        ) {
                            tracing::error!(
                                handle = %handle,
                                "{PLATFORM}: focus still not on target after restore, \
                                 skipping backspace to avoid deleting in wrong window"
                            );
                            return Err(
                                "Focus restoration failed, trigger prefix may remain".to_string()
                            );
                        }
                    }
                    Err(e) => {
                        tracing::error!(
                            error = %e,
                            handle = %handle,
                            "{PLATFORM}: failed to restore focus, skipping backspace"
                        );
                        return Err(
                            "Focus restoration failed, trigger prefix may remain".to_string()
                        );
                    }
                }
            }
        }
    }

    simulate_backspace(token_length)
}

pub fn execute_trigger_job<R, B>(
    app_handle: &AppHandle<R>,
    tokens: &[RapidToken],
    token_length: usize,
    target: Option<InsertTargetIdentity>,
    simulate_backspace: B,
) -> Result<(), DirectInsertError>
where
    R: Runtime,
    B: Fn(usize) -> Result<(), String>,
{
    let shortcut_state = app_handle.state::<ShortcutGlobalState>();
    let pending_store = app_handle.state::<PendingTemplateJobStore>();

    // Capture guard lifecycle: RAII token, drops → capture resumes.
    // Sync: on stack through execute_trigger_job_sync.
    // Async: moved into PendingTemplateJob, drops on consume/evict/cancel.
    let _capture_guard = crate::pi_trigger::InputCaptureSuspendGuard::new();

    let _session_guard = InsertSessionGuard::new(
        shortcut_state.inner(),
        InsertSessionOwner::DirectInsert,
        target.clone(),
    )
    .map_err(DirectInsertError::Other)?;

    // NOTE: `begin_clipboard_prepare()` is intentionally NOT called here.
    // The shared lookup/validation/variable-collection steps below do not
    // touch the clipboard. Clipboard operations occur only in the sync path
    // (`execute_trigger_job_sync`) and Phase 2 (`execute_trigger_job_phase2`).

    // ── Lookup phase (shared by both paths) ──
    let lookup_context = match lookup_direct_insert_context(app_handle, tokens) {
        Ok(ctx) => ctx,
        Err(error) => {
            if matches!(error, DirectInsertError::NotFound { .. }) {
                match simulate_backspace(token_length) {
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
            shortcut_state.inner(),
            tokens,
            &lookup_context,
            token_length,
            &simulate_backspace,
            _session_guard,
            &target,
        );
    }

    // ── Async path: template variables present → two-phase split ──
    // Phase 1: clean up trigger prefix, store context, emit request, release
    // session.
    //
    // Clean up the trigger prefix BEFORE storing the pending job or emitting
    // the template-values request. If focus restoration fails (user Alt-Tabbed
    // between typing *-123 and Phase 1 execution), abort the entire flow —
    // Phase 2 assumes the token was already cleaned and will not clean it up.
    // Aborting before the emit avoids a race where the frontend opens a dialog
    // for a job that will never exist.
    if let Err(clear_error) =
        restore_focus_and_backspace(shortcut_state.inner(), token_length, &simulate_backspace)
    {
        // restore_focus_and_backspace returns focus-restoration failures
        // ("Focus restoration failed, trigger prefix may remain"), not
        // focus-drift or paste-simulation errors.
        return Err(DirectInsertError::Other(clear_error));
    }

    // Insert into the pending store BEFORE emitting the event.
    // If the emit fails after a successful insert, we roll back the store.
    let request_id = format!("direct-insert-template-{}", Uuid::new_v4());

    let pending_job = PendingTemplateJob {
        tokens: tokens.to_vec(),
        target: target.clone(),
        target_application: shortcut_state.target_application_snapshot(),
        lookup_context,
        request_id: request_id.clone(),
        variables: variables.clone(),
        capture_guard: _capture_guard,
    };
    pending_store.insert(pending_job);

    if let Err(e) = emit_template_values_request(app_handle, &request_id, variables) {
        // Roll back the store insert so the pending job doesn't linger.
        let _ = pending_store.remove(&request_id);
        return Err(DirectInsertError::Other(e));
    }

    // Release the session guard explicitly — Phase 2 will re-acquire.
    drop(_session_guard);

    // NOTE: Do NOT emit `direct_insert_cleared` here. That event triggers a
    // cancel sound in the frontend; Phase 1's backspace cleanup is a normal
    // flow step, not a cancellation. The `direct_insert_cleared` event is
    // only emitted when the user cancels (resolve_pi_direct_insert_template_values
    // with no values and no error). System errors (error field present) emit
    // `lookup_failed` instead, so the user sees a notification.

    Ok(())
}

/// Execute paste via `execute_insert_sequence` and emit the result event.
///
/// Shared by the sync path and Phase 2. All paste failures are treated as
/// errors — no degraded-success path. `FocusDriftAbort` maps to
/// `DirectInsertError::FocusDrift` (suppressed notification); other failures
/// map to `DirectInsertError::Other` (notification shown).
fn execute_paste_and_emit<R: Runtime>(
    app_handle: &AppHandle<R>,
    shortcut_state: &ShortcutGlobalState,
    sequence_parts: &[InsertPart],
    separator: &str,
    sentence_end: &str,
    clipboard_guard: &mut crate::shortcut::ClipboardMonitoringPauseGuard<R>,
    phase_label: &str,
) -> Result<(), DirectInsertError> {
    thread::sleep(Duration::from_millis(20));
    let paste_error = tauri::async_runtime::block_on(crate::shortcut::execute_insert_sequence(
        sequence_parts,
        app_handle,
        shortcut_state,
        "[pi_trigger]",
        "insert part",
        // ponytail: direct insert never uses focus_confirm_supported —
        // paste_sequence_part's per-part check is sufficient.
        false,
        separator,
        sentence_end,
    ));

    if let Some(error) = paste_error {
        match error {
            crate::shortcut::insert_flow::InsertSequenceError::FocusDriftAbort(msg) => {
                tracing::warn!(error = %msg, "[pi_trigger] {} focus drift abort, content is in clipboard", phase_label);
                return Err(DirectInsertError::FocusDrift);
            }
            crate::shortcut::insert_flow::InsertSequenceError::PasteSimulation(msg) => {
                tracing::error!(error = %msg, "[pi_trigger] {} paste simulation failed", phase_label);
                return Err(DirectInsertError::Other(msg));
            }
            crate::shortcut::insert_flow::InsertSequenceError::ClipboardCopy(msg) => {
                clipboard_guard.restore_clipboard();
                tracing::error!(error = %msg, "[pi_trigger] {} insert failed, no content in clipboard", phase_label);
                return Err(DirectInsertError::Other(msg));
            }
        }
    }

    emit_insert_success_event(app_handle);
    Ok(())
}

/// Synchronous insert path for triggers without template variables.
///
/// Called by Phase 1 when `collect_direct_insert_template_variables` returns
/// an empty Vec. Executes the full insert pipeline in one shot: build parts,
/// backspace token, paste, emit success.
fn execute_trigger_job_sync<R, B>(
    app_handle: &AppHandle<R>,
    shortcut_state: &ShortcutGlobalState,
    tokens: &[RapidToken],
    lookup_context: &DirectInsertLookupContext,
    token_length: usize,
    simulate_backspace: &B,
    _session_guard: InsertSessionGuard<'_>,
    #[cfg_attr(not(windows), allow(unused_variables))] target: &Option<InsertTargetIdentity>,
) -> Result<(), DirectInsertError>
where
    R: Runtime,
    B: Fn(usize) -> Result<(), String>,
{
    let template_values = HashMap::new();

    // Sync path has no template variables, so target_is_terminal is
    // irrelevant — sanitize_template_values is a no-op on an empty map.
    let sequence_parts = match prepare_insert_parts_from_contents(
        tokens,
        &lookup_context.contents,
        &template_values,
        false,
    ) {
        Ok(parts) => parts,
        Err(e) => {
            return Err(DirectInsertError::Other(e));
        }
    };

    let mut _clipboard_guard =
        crate::shortcut::ClipboardMonitoringPauseGuard::pause(app_handle, "[pi_trigger]");

    if let Err(e) = restore_focus_and_backspace(shortcut_state, token_length, simulate_backspace) {
        _clipboard_guard.restore_clipboard();
        // restore_focus_and_backspace returns focus-restoration failures,
        // not focus-drift or paste-simulation errors.
        return Err(DirectInsertError::Other(e));
    }

    // Fail-closed on Windows sync path: verify the foreground window still
    // matches the trigger-time target. target.key is always "focus:<isize>"
    // (from derive_direct_insert_target), so strip_prefix and parse always
    // succeed — the only reachable abort path is FocusDrift.
    //
    // This check is an early-out optimization: it fails fast before the paste
    // attempt and restores the clipboard guard, avoiding a wasted paste cycle.
    // paste_sequence_part's per-part check now also returns FocusDriftAbort
    // (mapped to FocusDrift), so both paths produce the same user-facing
    // result — but this check avoids the clipboard write + paste attempt
    // entirely when focus is already wrong.
    #[cfg(windows)]
    {
        if let Some(target) = target {
            if let Some(hwnd_str) = target.key.strip_prefix("focus:") {
                if let Ok(expected_hwnd) = hwnd_str.parse::<isize>() {
                    if !crate::pi_trigger::windows_impl::is_same_foreground_window(expected_hwnd) {
                        _clipboard_guard.restore_clipboard();
                        tracing::warn!(
                            target = %target.key,
                            "[pi_trigger] sync path: aborting — focus drifted"
                        );
                        return Err(DirectInsertError::FocusDrift);
                    }
                }
            }
        }
    }

    execute_paste_and_emit(
        app_handle,
        shortcut_state,
        &sequence_parts,
        &lookup_context.separator,
        &lookup_context.sentence_end,
        &mut _clipboard_guard,
        "sync",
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
    let _session_guard = match InsertSessionGuard::new(
        shortcut_state.inner(),
        InsertSessionOwner::DirectInsert,
        pending_job.target.clone(),
    ) {
        Ok(guard) => guard,
        Err(e) => {
            return Err(DirectInsertError::Other(e));
        }
    };

    // ── Re-validate focus ──
    // The user may have switched windows during template input. The
    // InsertSessionGuard already checked the target identity.
    //
    // On macOS, re-validate using the per-job `target` stored in
    // `PendingTemplateJob`. This is preferable to reading from
    // `target_application` (a shared mutable state that may have been overwritten
    // by a concurrent insert flow during the Phase 1 → Phase 2 gap).
    //
    // The target key may contain a window-level focus_handle
    // (`focus:bundle:com.example#wid:<u32>`) when the window ID was resolved
    // at trigger time, or an app-level window_handle
    // (`focus:bundle:com.example`) as a fallback.

    // ── Build parts ──
    // Determine if the paste target is a terminal so that template variable
    // values can be sanitized (\n → space, \t → space) to prevent command
    // injection via newline injection in terminal apps.
    // When the target is `None` (focus target could not be captured at
    // trigger time), conservatively assume the target IS a terminal. This
    // is the safe default: sanitizing non-terminal input is harmless
    // (newlines are preserved in non-terminal mode regardless), but failing
    // to sanitize terminal input could allow command injection.
    #[cfg(target_os = "macos")]
    let target_is_terminal = pending_job
        .target
        .as_ref()
        .map(|t| crate::shortcut::foreground::is_terminal_target(Some(&t.key)))
        .unwrap_or(true);
    // Windows window handles (HWND) don't carry the executable name, so
    // is_terminal_target always returns false. Use is_foreground_terminal_app
    // at paste time for reliable terminal detection.
    #[cfg(windows)]
    let target_is_terminal = crate::shortcut::foreground::is_foreground_terminal_app();

    let sequence_parts = match prepare_insert_parts_from_contents(
        &pending_job.tokens,
        &pending_job.lookup_context.contents,
        &template_values,
        target_is_terminal,
    ) {
        Ok(parts) => parts,
        Err(e) => {
            return Err(DirectInsertError::Other(e));
        }
    };

    // ── Execute paste (no backspace needed — token was cleaned in Phase 1) ──
    let mut _clipboard_guard =
        crate::shortcut::ClipboardMonitoringPauseGuard::pause(app_handle, "[pi_trigger]");

    // Re-verify focus immediately before paste. The user may have switched
    // windows during the time between the initial focus validation above and
    // the actual paste (building parts, pausing clipboard monitor, etc.).
    //
    // This check is an early-out optimization: it fails fast and restores
    // the clipboard guard before any paste attempt. `paste_sequence_part`'s
    // per-part check now also returns `FocusDriftAbort` (mapped to
    // `FocusDrift`), so both paths produce the same user-facing result —
    // but this check avoids the clipboard write + paste attempt entirely
    // when focus is already wrong.
    #[cfg(target_os = "macos")]
    {
        if let Some(ref prev_window) = pending_job.target_application {
            let current_fg = crate::shortcut::get_foreground_window_info_internal();
            if !crate::insert_session::foreground_matches_target_application(
                prev_window,
                &current_fg,
            ) {
                _clipboard_guard.restore_clipboard();
                tracing::warn!("Phase 2: focus drifted just before paste, aborting");
                return Err(DirectInsertError::FocusDrift);
            }
        }
    }

    // Windows: verify the foreground window still matches the trigger-time
    // target. Mirrors the sync path's pre-paste FocusDrift check (see
    // `execute_trigger_job_sync`). The per-job `target` key is always
    // `focus:<isize>` (from `derive_direct_insert_target`), so strip_prefix
    // and parse always succeed — the only reachable abort path is
    // FocusDrift when the user Alt-Tabs during the template dialog.
    #[cfg(windows)]
    {
        if let Some(ref target) = pending_job.target {
            if let Some(hwnd_str) = target.key.strip_prefix("focus:") {
                if let Ok(expected_hwnd) = hwnd_str.parse::<isize>() {
                    if !crate::pi_trigger::windows_impl::is_same_foreground_window(expected_hwnd) {
                        _clipboard_guard.restore_clipboard();
                        tracing::warn!(
                            target = %target.key,
                            "[pi_trigger] Phase 2: aborting — focus drifted"
                        );
                        return Err(DirectInsertError::FocusDrift);
                    }
                }
            }
        }
    }

    // Restore target_application from the per-job snapshot before paste.
    //
    // `execute_insert_sequence` calls `ensure_focus_on_target_application`,
    // which reads `shortcut_state.target_application`. Between Phase 1 and
    // Phase 2, another insert flow may have overwritten it. Use the
    // immutable snapshot captured at trigger time.
    //
    // If the lock fails (poisoned mutex), abort the paste rather than
    // proceeding with stale `target_application` data — the paste could land
    // in the wrong window.
    match shortcut_state.target_application.lock() {
        Ok(mut guard) => {
            *guard = pending_job.target_application.clone();
        }
        Err(e) => {
            _clipboard_guard.restore_clipboard();
            tracing::error!(error = %e, "[pi_trigger] Phase 2: target_application lock poisoned, aborting paste");
            return Err(DirectInsertError::Other(
                "Failed to restore target application state: lock poisoned".to_string(),
            ));
        }
    }

    execute_paste_and_emit(
        app_handle,
        shortcut_state.inner(),
        &sequence_parts,
        &pending_job.lookup_context.separator,
        &pending_job.lookup_context.sentence_end,
        &mut _clipboard_guard,
        "Phase 2",
    )
}

/// Build a focus target identity from the snapshot captured at trigger time.
///
/// ponytail: thin wrapper — trims + formats the token as `focus:<token>`.
/// Exists because both macOS and Windows call sites need the same trim/empty
/// filter before constructing the identity.
pub(crate) fn derive_direct_insert_target(
    focus_token: Option<&str>,
) -> Option<InsertTargetIdentity> {
    let focus_token = focus_token
        .map(str::trim)
        .filter(|value| !value.is_empty())?;
    Some(InsertTargetIdentity {
        key: format!("focus:{focus_token}"),
        strength: InsertTargetStrength::Strong,
    })
}

#[cfg(test)]
mod tests;
