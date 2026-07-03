//! Trigger execution: looks up content by rapid-ID from the database, resolves
//! template variables (`{{variable_name}}`), builds the final insert payload,
//! and hands it to the shortcut subsystem for clipboard copy + paste.
//!
//! Key functions:
//! * [`execute_trigger_job`] — main entry point: look up content, resolve
//!   templates, build parts, execute insert.
//! * [`join_combo_text_parts`] — merges text fragments with an optional
//!   auto-append space between them.
//! * [`derive_direct_insert_target`] — builds a focus target identity from the
//!   snapshot captured at trigger time.

use std::collections::{HashMap, HashSet};
use std::thread;
use std::time::Duration;

use tauri::{AppHandle, Manager, Runtime};

use crate::insert_session::{
    trim_non_empty, ForegroundWindowInfo, InsertSessionGuard, InsertSessionOwner,
    InsertTargetIdentity, InsertTargetStrength, ShortcutGlobalState,
};

use super::emit_direct_insert_cleared_event;
use super::emit_insert_success_event;
use super::template::{
    request_direct_insert_template_values, DirectInsertTemplateState, PendingTemplateJobStore,
};
use super::types::{
    parse_bool_setting, DirectInsertPart, AUTO_APPEND_COMBO_SPACE_DEFAULT,
    AUTO_APPEND_COMBO_SPACE_SETTING_KEY, DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE,
};

#[derive(Debug, Clone)]
pub struct DirectInsertLookupContext {
    pub contents: Vec<crate::database::Content>,
    pub auto_append_space: bool,
}

/// Context persisted between Phase 1 and Phase 2 of an async template insert.
///
/// Created by Phase 1 (worker thread) when the trigger expression contains
/// template variables. Consumed by Phase 2 (resolve callback thread) after
/// the frontend submits template values.
#[derive(Debug, Clone)]
pub struct PendingTemplateJob {
    pub rapid_ids: Vec<i64>,
    /// Snapshot of the focus target at trigger time, for Phase 2 re-validation.
    pub target: Option<InsertTargetIdentity>,
    /// Lookup results from Phase 1 (contents + auto_append_space setting).
    pub lookup_context: DirectInsertLookupContext,
    /// The template request ID assigned by `DirectInsertTemplateState`.
    pub request_id: String,
    /// The template variable names that the frontend must fill in.
    ///
    /// Stored so that [`PendingTemplateJobStore::peek_pending_requests`] can
    /// return them to the frontend on mount-time recovery (P1-5 fix), without
    /// needing to re-derive them from `lookup_context.contents`.
    pub variables: Vec<String>,
}

/// Shared prefix/suffix for the "Content ID not found" error message.
///
/// Both the [`DirectInsertLookupError::NotFound`] `Display` impl and
/// [`should_suppress_lookup_failed_event`] reference these constants so that
/// format changes stay in sync.
pub(crate) const DIRECT_INSERT_NOT_FOUND_ERROR_PREFIX: &str = "Content ID ";
pub(crate) const DIRECT_INSERT_NOT_FOUND_ERROR_SUFFIX: &str = " was not found.";

/// Structured error for the direct-insert content-lookup phase.
///
/// Replaces fragile `starts_with` / `ends_with` string matching with a
/// type-safe `is_not_found()` predicate.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum DirectInsertLookupError {
    /// The trigger expression contained no Rapid IDs.
    NoContentIds,
    /// A Rapid ID was not found in the database.
    NotFound { rapid_id: i64 },
    /// A database query failed.
    DatabaseError(String),
    /// Any other error (e.g. backspace-clear failure appended to a
    /// `NotFound` error).
    Other(String),
}

impl DirectInsertLookupError {
    /// Returns `true` when the error is a "Content ID not found" lookup
    /// failure that should trigger the silent-clear (backspace) path.
    pub(crate) fn is_not_found(&self) -> bool {
        matches!(self, Self::NotFound { .. })
    }
}

impl std::fmt::Display for DirectInsertLookupError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NoContentIds => {
                write!(f, "No content IDs found in *- or =- trigger.")
            }
            Self::NotFound { rapid_id } => write!(
                f,
                "{prefix}{rapid_id}{suffix}",
                prefix = DIRECT_INSERT_NOT_FOUND_ERROR_PREFIX,
                suffix = DIRECT_INSERT_NOT_FOUND_ERROR_SUFFIX,
            ),
            Self::DatabaseError(msg) => write!(f, "{msg}"),
            Self::Other(msg) => write!(f, "{msg}"),
        }
    }
}

pub(crate) fn load_auto_append_combo_space_from_db<R: Runtime>(app_handle: &AppHandle<R>) -> bool {
    let raw_value = crate::services::get_setting(app_handle, AUTO_APPEND_COMBO_SPACE_SETTING_KEY)
        .ok()
        .flatten();
    parse_bool_setting(raw_value, AUTO_APPEND_COMBO_SPACE_DEFAULT)
}

pub(crate) fn join_combo_text_parts(parts: &[String], auto_append_space: bool) -> String {
    let mut combined = String::new();

    for part in parts {
        if part.is_empty() {
            continue;
        }

        if combined.is_empty() {
            combined.push_str(part);
            continue;
        }

        if !auto_append_space {
            combined.push_str(part);
            continue;
        }

        if part
            .chars()
            .next()
            .map(|ch| ch.is_whitespace())
            .unwrap_or(false)
        {
            combined.push_str(part);
            continue;
        }

        if combined
            .chars()
            .last()
            .map(|ch| ch.is_whitespace())
            .unwrap_or(false)
        {
            combined.push_str(part);
        } else {
            combined.push(' ');
            combined.push_str(part);
        }
    }

    combined
}

fn flush_pending_text_parts(
    pending_text_parts: &mut Vec<String>,
    auto_append_space: bool,
    sequence_parts: &mut Vec<DirectInsertPart>,
    template_values: &HashMap<String, String>,
    target_is_terminal: bool,
) -> Result<(), String> {
    if pending_text_parts.is_empty() {
        return Ok(());
    }

    let combined_text = join_combo_text_parts(pending_text_parts, auto_append_space);
    pending_text_parts.clear();

    if combined_text.is_empty() {
        return Ok(());
    }

    // Sanitize template variable values before rendering to prevent control
    // character injection (e.g. \n in terminal scenarios causing command
    // execution). See `template::sanitize_template_values` for details.
    let sanitized_values =
        crate::template::sanitize_template_values(template_values, target_is_terminal);

    let rendered = crate::template::render_text(&combined_text, &sanitized_values)
        .map_err(|error| format!("Template rendering failed: {}", error))?;

    if !rendered.is_empty() {
        sequence_parts.push(DirectInsertPart::Text(rendered));
    }

    Ok(())
}

fn build_direct_media_insert_part(content: &crate::database::Content) -> Option<DirectInsertPart> {
    match content.content_type {
        crate::database::ContentType::File => Some(DirectInsertPart::FilePath(
            crate::insert_session::trim_non_empty(content.file_path.as_deref())?,
        )),
        _ => None,
    }
}

fn build_direct_insert_parts_from_contents(
    rapid_ids: &[i64],
    contents: &[crate::database::Content],
    auto_append_space: bool,
    template_values: &HashMap<String, String>,
    target_is_terminal: bool,
) -> Result<Vec<DirectInsertPart>, String> {
    let mut sequence_parts: Vec<DirectInsertPart> = Vec::new();
    let mut pending_text_parts: Vec<String> = Vec::new();

    for rapid_id in rapid_ids {
        let content = contents
            .iter()
            .find(|content| content.rapid_id == *rapid_id)
            .ok_or_else(|| format!("Content ID {} was not found.", rapid_id))?;

        match content.content_type {
            crate::database::ContentType::Text => {
                if let Some(text) = content.text_value.as_deref() {
                    if !text.is_empty() {
                        pending_text_parts.push(text.to_string());
                    }
                }
            }
            crate::database::ContentType::Url => {
                if let Some(url) = content.url_value.as_deref() {
                    if !url.is_empty() {
                        pending_text_parts.push(url.to_string());
                    }
                }
            }
            crate::database::ContentType::File => {
                flush_pending_text_parts(
                    &mut pending_text_parts,
                    auto_append_space,
                    &mut sequence_parts,
                    template_values,
                    target_is_terminal,
                )?;
                if let Some(media_part) = build_direct_media_insert_part(content) {
                    sequence_parts.push(media_part);
                }
            }
        }
    }

    flush_pending_text_parts(
        &mut pending_text_parts,
        auto_append_space,
        &mut sequence_parts,
        template_values,
        target_is_terminal,
    )?;

    if sequence_parts.is_empty() {
        return Err("Assembled direct insert content is empty".to_string());
    }

    Ok(sequence_parts)
}

pub(crate) fn collect_direct_insert_template_variables(
    rapid_ids: &[i64],
    contents: &[crate::database::Content],
) -> Result<Vec<String>, String> {
    let mut variables = Vec::new();
    let mut seen = HashSet::new();

    for rapid_id in rapid_ids {
        let content = contents
            .iter()
            .find(|content| content.rapid_id == *rapid_id)
            .ok_or_else(|| format!("Content ID {} was not found.", rapid_id))?;
        let Some(text) = renderable_text_for_content(content) else {
            continue;
        };
        for variable in crate::template::extract_variables(text) {
            if seen.insert(variable.clone()) {
                variables.push(variable);
            }
        }
    }

    Ok(variables)
}

// Mirrors the fields that `build_direct_insert_parts_from_contents` feeds into
// `render_text`: Text renders `text_value`, Url renders `url_value`, and File
// only inserts a file path (no template rendering). Collecting variables from
// any other field causes either unfilled prompts (Url) or wasted prompts whose
// values are silently dropped (File).
fn renderable_text_for_content(content: &crate::database::Content) -> Option<&str> {
    match content.content_type {
        crate::database::ContentType::Text => content.text_value.as_deref(),
        crate::database::ContentType::Url => content.url_value.as_deref(),
        crate::database::ContentType::File => None,
    }
}

fn lookup_direct_insert_context<R: Runtime>(
    app_handle: &AppHandle<R>,
    rapid_ids: &[i64],
) -> Result<DirectInsertLookupContext, DirectInsertLookupError> {
    if rapid_ids.is_empty() {
        return Err(DirectInsertLookupError::NoContentIds);
    }

    let auto_append_space = load_auto_append_combo_space_from_db(app_handle);

    let contents = crate::services::get_contents_by_rapid_ids(app_handle, rapid_ids)
        .map_err(DirectInsertLookupError::DatabaseError)?;

    for rapid_id in rapid_ids {
        if !contents.iter().any(|content| content.rapid_id == *rapid_id) {
            return Err(DirectInsertLookupError::NotFound {
                rapid_id: *rapid_id,
            });
        }
    }

    Ok(DirectInsertLookupContext {
        contents,
        auto_append_space,
    })
}

pub(crate) fn should_suppress_lookup_failed_event(error: &str) -> bool {
    (error.starts_with(DIRECT_INSERT_NOT_FOUND_ERROR_PREFIX)
        && error.ends_with(DIRECT_INSERT_NOT_FOUND_ERROR_SUFFIX))
        || error == DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE
        || is_paste_simulation_error(error)
}

/// Check whether a string error originated from a paste-simulation failure.
///
/// Paste failures are non-fatal: the content has already been written to the
/// clipboard, so the user can paste manually.  Callers use this predicate to
/// decide whether to emit `insert_success` (content is in clipboard) instead
/// of `lookup_failed` (which implies nothing was inserted).
pub(crate) fn is_paste_simulation_error(error: &str) -> bool {
    error.contains("Failed to paste")
        || error.contains("Failed to send all input events")
        || error.contains("AppleScript failed")
}

fn resolve_direct_insert_lookup_or_clear_invalid_input<T, B>(
    lookup_result: Result<T, DirectInsertLookupError>,
    token_length: usize,
    simulate_backspace: &B,
) -> (Result<T, DirectInsertLookupError>, bool)
where
    B: Fn(usize) -> Result<(), String>,
{
    match lookup_result {
        Ok(value) => (Ok(value), false),
        Err(error) => {
            if error.is_not_found() {
                match simulate_backspace(token_length) {
                    Ok(()) => (Err(error), true),
                    Err(clear_error) => (
                        Err(DirectInsertLookupError::Other(format!(
                            "{error} Failed to clear invalid *-/=- input: {clear_error}"
                        ))),
                        false,
                    ),
                }
            } else {
                (Err(error), false)
            }
        }
    }
}

// Restore focus to the target window (macOS) and delete the *-/=- trigger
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
    #[cfg(target_os = "macos")]
    {
        if let Some(prev_window) = shortcut_state
            .previous_window
            .lock()
            .ok()
            .and_then(|guard| guard.clone())
        {
            if let Some(handle) = &prev_window.window_handle {
                let current_fg = crate::shortcut::get_foreground_window_info_internal();
                let is_focused = crate::insert_session::foreground_matches_previous_window(
                    &prev_window,
                    &current_fg,
                );
                if !is_focused {
                    tracing::warn!(handle = %handle, "macOS: focus not on target before backspace, restoring");
                    match crate::shortcut::restore_focus_to_previous_window(
                        handle,
                        prev_window.focus_handle.as_deref(),
                    ) {
                        Ok(()) => {
                            thread::sleep(Duration::from_millis(50));
                            // Re-verify: restore_focus_to_previous_window may
                            // report success (e.g. osascript exit code 0) even
                            // when the wrong window ended up foreground. If we
                            // cannot confirm the target is focused, skip the
                            // backspace rather than risk deleting text in the
                            // wrong application.
                            let post_fg = crate::shortcut::get_foreground_window_info_internal();
                            let now_focused =
                                crate::insert_session::foreground_matches_previous_window(
                                    &prev_window,
                                    &post_fg,
                                );
                            if !now_focused {
                                tracing::error!(
                                    handle = %handle,
                                    "macOS: focus still not on target after restore, \
                                     skipping backspace to avoid deleting in wrong window"
                                );
                                return Err("Focus restoration failed, trigger token may remain"
                                    .to_string());
                            }
                        }
                        Err(e) => {
                            tracing::error!(
                                error = %e,
                                handle = %handle,
                                "macOS: failed to restore focus, skipping backspace to \
                                 avoid deleting in wrong window"
                            );
                            // Do NOT execute backspace — let the trigger token
                            // remain rather than deleting text in the wrong app.
                            return Err(
                                "Focus restoration failed, trigger token may remain".to_string()
                            );
                        }
                    }
                }
            }
        }
    }

    #[cfg(windows)]
    {
        if let Some(prev_window) = shortcut_state
            .previous_window
            .lock()
            .ok()
            .and_then(|guard| guard.clone())
        {
            if let Some(handle) = &prev_window.window_handle {
                if !crate::shortcut::foreground::has_previous_window_focus(shortcut_state) {
                    tracing::warn!(handle = %handle, "Windows: focus not on target before backspace, restoring");
                    match crate::shortcut::restore_focus_to_previous_window(
                        handle,
                        prev_window.focus_handle.as_deref(),
                    ) {
                        Ok(()) => {
                            thread::sleep(Duration::from_millis(50));
                            if !crate::shortcut::foreground::has_previous_window_focus(
                                shortcut_state,
                            ) {
                                tracing::error!(
                                    handle = %handle,
                                    "Windows: focus still not on target after restore, \
                                     skipping backspace to avoid deleting in wrong window"
                                );
                                return Err("Focus restoration failed, trigger token may remain"
                                    .to_string());
                            }
                        }
                        Err(e) => {
                            tracing::error!(
                                error = %e,
                                handle = %handle,
                                "Windows: failed to restore focus, skipping backspace"
                            );
                            return Err(
                                "Focus restoration failed, trigger token may remain".to_string()
                            );
                        }
                    }
                }
            }
        }
    }

    simulate_backspace(token_length)
}

pub fn execute_trigger_job<R, F, B>(
    app_handle: &AppHandle<R>,
    rapid_ids: &[i64],
    token_length: usize,
    target: Option<InsertTargetIdentity>,
    validate_focus: F,
    simulate_backspace: B,
) -> Result<(), String>
where
    R: Runtime,
    F: FnOnce() -> Result<(), String>,
    B: Fn(usize) -> Result<(), String>,
{
    let shortcut_state = app_handle.state::<ShortcutGlobalState>();
    let template_state = app_handle.state::<DirectInsertTemplateState>();
    let pending_store = app_handle.state::<PendingTemplateJobStore>();

    // Suspend keyboard capture for the entire trigger execution (macOS).
    // Previously this guard was created in `process_trigger_job` (platform
    // code). Moving it here gives `execute_trigger_job` full control over
    // the guard's lifecycle, allowing the async template path to `leak()`
    // the guard so capture stays suspended across the Phase 1 → Phase 2 gap.
    //
    // Lifecycle:
    // - Sync path (no template variables): guard stays on the stack through
    //   `execute_trigger_job_sync`, drops after paste → capture resumes.
    // - Async path (template variables): guard is `leak()`ed before return →
    //   capture stays suspended. Phase 2 creates its own guard (which
    //   "takes ownership" of the suspend state) and drops it after paste →
    //   capture resumes. If Phase 2 never runs (cancel/timeout),
    //   `resume_input_capture()` is called explicitly.
    // - Error paths: guard drops normally → capture resumes.
    #[cfg(target_os = "macos")]
    let mut _capture_guard = crate::pi_trigger::unix_impl::InputCaptureSuspendGuard::new();

    let _session_guard = InsertSessionGuard::new(
        shortcut_state.inner(),
        InsertSessionOwner::DirectInsert,
        target.clone(),
    )?;

    // NOTE: `begin_clipboard_prepare()` is intentionally NOT called here.
    // The shared lookup/validation/variable-collection steps below do not
    // touch the clipboard. Calling `begin_clipboard_prepare()` here would
    // emit a transient, inaccurate `PreparingClipboard` phase in the async
    // path (template variables present), where no clipboard operation
    // occurs until Phase 2. Instead, `begin_clipboard_prepare()` is called
    // inside `execute_trigger_job_sync` — the only path that actually
    // prepares clipboard content. This keeps the coordinator phase
    // accurate in both paths (P2-5 fix).

    if let Err(e) = validate_focus() {
        shortcut_state.error("focus validation failed");
        return Err(e);
    }

    // ── Lookup phase (shared by both paths) ──
    let (lookup_outcome, did_clear_input) = resolve_direct_insert_lookup_or_clear_invalid_input(
        lookup_direct_insert_context(app_handle, rapid_ids),
        token_length,
        &simulate_backspace,
    );
    let lookup_context = match lookup_outcome {
        Ok(ctx) => ctx,
        Err(e) => {
            if did_clear_input {
                emit_direct_insert_cleared_event(app_handle);
            }
            let error_string = e.to_string();
            shortcut_state.error(&error_string);
            return Err(error_string);
        }
    };

    // ── Collect template variables ──
    let variables =
        match collect_direct_insert_template_variables(rapid_ids, &lookup_context.contents) {
            Ok(vars) => vars,
            Err(e) => {
                shortcut_state.error("template variable collection failed");
                return Err(e);
            }
        };

    if variables.is_empty() {
        // ── Fast path: no template variables → execute synchronously ──
        return execute_trigger_job_sync(
            app_handle,
            shortcut_state.inner(),
            rapid_ids,
            &lookup_context,
            token_length,
            &simulate_backspace,
            _session_guard,
        );
    }

    // ── Async path: template variables present → two-phase split ──
    // Phase 1: emit request, clean up token, store context, release session.
    // Clone variables so they can be stored in the pending job for mount-time
    // recovery (P1-5 fix: `check_pending_template_requests` returns them to
    // the frontend if the event was lost before the listener registered).
    let request_id = match request_direct_insert_template_values(
        app_handle,
        template_state.inner(),
        variables.clone(),
    ) {
        Ok(id) => id,
        Err(e) => {
            shortcut_state.error("template request emission failed");
            return Err(e);
        }
    };

    // Store Phase 2 context BEFORE cleaning up the trigger token.
    // If `insert` fails (e.g. store at capacity), the token remains in the
    // user's input field so they can see that something went wrong and retry.
    // Deleting the token first would silently lose the user's input on failure.
    let pending_job = PendingTemplateJob {
        rapid_ids: rapid_ids.to_vec(),
        target: target.clone(),
        lookup_context,
        request_id: request_id.clone(),
        variables,
    };
    if let Err(e) = pending_store.insert(pending_job) {
        shortcut_state.error(&e);
        return Err(e);
    }

    // Pending job stored successfully — now safe to clean up the trigger
    // token.  Don't leave *-123 in the user's input field during the entire
    // template-wait period.
    if let Err(clear_error) =
        restore_focus_and_backspace(shortcut_state.inner(), token_length, &simulate_backspace)
    {
        tracing::warn!(error = %clear_error, "Failed to clear trigger token before template wait");
        // Non-fatal: the token may remain, but Phase 2 can still proceed.
    }

    // Leak the capture guard so keyboard capture stays suspended across
    // the Phase 1 → Phase 2 gap. Phase 2 will create its own guard (whose
    // Drop resumes capture). If Phase 2 never runs, `resume_input_capture`
    // is called in the cancel/timeout paths.
    #[cfg(target_os = "macos")]
    _capture_guard.leak();

    // Release the session guard explicitly — Phase 2 will re-acquire.
    drop(_session_guard);

    // Phase 1 does not perform any clipboard operation — it only stores
    // context for Phase 2. Since `begin_clipboard_prepare()` was moved to
    // the sync path, the coordinator is still in `Idle` here. The
    // `reset_to_idle()` call is retained as a defensive no-op: if a future
    // code change introduces a phase transition earlier in this function,
    // this ensures the coordinator is always restored to `Idle` before
    // returning. Phase 2 will drive the state machine through its own
    // lifecycle.
    shortcut_state.reset_to_idle();

    // NOTE: Do NOT emit `direct_insert_cleared` here. That event triggers a
    // cancel sound in the frontend; Phase 1's backspace cleanup is a normal
    // flow step, not a cancellation. The `direct_insert_cleared` event is
    // only emitted when the user cancels (resolve_pi_direct_insert_template_values
    // with no values and no error). System errors (error field present) emit
    // `lookup_failed` instead, so the user sees a notification.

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
    rapid_ids: &[i64],
    lookup_context: &DirectInsertLookupContext,
    token_length: usize,
    simulate_backspace: &B,
    _session_guard: InsertSessionGuard<'_>,
) -> Result<(), String>
where
    R: Runtime,
    B: Fn(usize) -> Result<(), String>,
{
    let template_values = HashMap::new();

    // Enter the clipboard-prepare phase now — this is the point where
    // actual clipboard-related work begins (building insert parts, then
    // writing to clipboard). Moved here from `execute_trigger_job` so the
    // async (template) path never enters `PreparingClipboard` (P2-5 fix).
    shortcut_state.begin_clipboard_prepare();

    // Sync path has no template variables, so target_is_terminal is
    // irrelevant — sanitize_template_values is a no-op on an empty map.
    let sequence_parts = match build_direct_insert_parts_from_contents(
        rapid_ids,
        &lookup_context.contents,
        lookup_context.auto_append_space,
        &template_values,
        false,
    ) {
        Ok(parts) => parts,
        Err(e) => {
            shortcut_state.error(&e);
            return Err(e);
        }
    };

    let mut _clipboard_guard =
        crate::shortcut::ClipboardMonitoringPauseGuard::pause(app_handle, "[pi_trigger]");

    // Phase sequence: PreparingClipboard → PreparingFocus → Inserting → Restoring → Idle
    // Note: `execute_insert_sequence` handles clipboard write + wait + paste
    // internally, so we do NOT emit `WaitingClipboardReady` here — that phase
    // would be misleading because the clipboard hasn't been written yet at
    // this point. The `PreparingFocus` phase correctly reflects the
    // focus-restore + backspace operation that follows.
    shortcut_state.begin_focus_prepare();

    if let Err(e) = restore_focus_and_backspace(shortcut_state, token_length, simulate_backspace) {
        _clipboard_guard.restore_clipboard();
        shortcut_state.error(&e);
        return Err(e);
    }

    shortcut_state.begin_inserting();

    thread::sleep(Duration::from_millis(20));
    let paste_error = tauri::async_runtime::block_on(crate::shortcut::execute_insert_sequence(
        &sequence_parts,
        app_handle,
        shortcut_state,
        "[pi_trigger]",
        "insert part",
        false,
        lookup_context.auto_append_space,
    ));
    shortcut_state.begin_restoring();

    if let Some(error) = paste_error {
        if is_paste_simulation_error(&error) {
            // Paste simulation failed — content is already in the clipboard.
            // Treat as a degraded success: the user can paste manually.
            tracing::warn!(error = %error, "[pi_trigger] Paste simulation failed, content is in clipboard");
            shortcut_state.reset_to_idle();
            emit_insert_success_event(app_handle);
            return Ok(());
        }
        // Clipboard copy failed or all parts skipped — content is NOT in the
        // clipboard. Restore the user's original clipboard and report failure.
        _clipboard_guard.restore_clipboard();
        tracing::error!(error = %error, "[pi_trigger] Insert failed, no content in clipboard");
        shortcut_state.error(&error);
        return Err(error);
    }

    shortcut_state.reset_to_idle();
    emit_insert_success_event(app_handle);
    Ok(())
}

/// Validate that the current foreground window matches the focus target
/// captured at trigger time.
///
/// This replaces the previous approach of reading from `previous_window`
/// (a shared mutable state that can be overwritten by concurrent insert flows
/// during the Phase 1 → Phase 2 gap). Instead, it uses the per-job `target`
/// stored in `PendingTemplateJob`, which is immutable once captured.
///
/// The target key has the format `focus:<handle>` where `<handle>` is either:
/// - A window-level focus handle: `bundle:com.example#window:Title`
/// - An app-level window handle: `bundle:com.example` or `pid:12345`
///
/// When a window-level handle is available, it is compared against the current
/// foreground's `focus_handle`. If the current foreground lacks a `focus_handle`
/// (e.g. window title could not be resolved at re-validation time), the
/// comparison falls back to the app-level `window_handle` by stripping the
/// `#window:...` suffix from the expected handle.
///
/// Returns `true` if the focus matches or if the target format is unrecognised
/// (defensive: better to allow the insert than to block on a parsing edge case).
#[cfg_attr(not(any(test, target_os = "macos")), allow(dead_code))]
pub(crate) fn validate_phase2_focus_target(
    target: &InsertTargetIdentity,
    current: &ForegroundWindowInfo,
) -> bool {
    // Handle `focus:` prefix (from focus_handle — the strongest target).
    if let Some(expected) = target.key.strip_prefix("focus:") {
        let expected = expected.trim();
        if expected.is_empty() {
            return true;
        }

        // Window-level handle (e.g. "bundle:com.example#window:Title").
        if expected.contains("#window:") {
            // Prefer focus_handle comparison for window-level precision.
            if let Some(current_focus) = trim_non_empty(current.focus_handle.as_deref()) {
                return current_focus == expected;
            }
            // Fall back: strip "#window:..." and compare app-level part with
            // current's window_handle. This handles the case where the current
            // foreground couldn't resolve its own window title.
            let app_part = expected.split("#window:").next().unwrap_or("").trim();
            return trim_non_empty(current.window_handle.as_deref())
                .map(|current_window_handle| current_window_handle == app_part)
                .unwrap_or(false);
        }

        // App-level handle (e.g. "bundle:com.example" or "pid:12345").
        return trim_non_empty(current.window_handle.as_deref())
            .map(|current_window_handle| current_window_handle == expected)
            .unwrap_or(false);
    }

    // Handle `window:` prefix (from window_handle — strong target).
    if let Some(expected) = target.key.strip_prefix("window:") {
        let expected = expected.trim();
        if expected.is_empty() {
            return true;
        }
        return trim_non_empty(current.window_handle.as_deref())
            .map(|current_window_handle| current_window_handle == expected)
            .unwrap_or(false);
    }

    // Handle `process:` prefix (from process_name — weak target).
    // This is a coarse match: same process, but potentially different window.
    // Better than no validation at all.
    if let Some(expected) = target.key.strip_prefix("process:") {
        let expected = expected.trim();
        if expected.is_empty() {
            return true;
        }
        return trim_non_empty(current.process_name.as_deref())
            .map(|current_process| current_process == expected)
            .unwrap_or(false);
    }

    // Unknown target format — cannot validate, allow the insert.
    true
}

/// Phase 2 of the two-phase async template insert.
///
/// Called by `resolve_pi_direct_insert_template_values` on a background
/// thread after the frontend submits template values. Re-acquires the
/// session lock, re-validates focus, builds parts, and executes the paste.
#[cfg_attr(not(feature = "tauri-test"), allow(dead_code))]
pub fn execute_trigger_job_phase2<R: Runtime>(
    app_handle: &AppHandle<R>,
    pending_job: PendingTemplateJob,
    template_values: HashMap<String, String>,
) -> Result<(), String> {
    let shortcut_state = app_handle.state::<ShortcutGlobalState>();

    // Suspend keyboard capture at the very beginning of Phase 2 (macOS).
    //
    // Phase 1 `leak()`ed its InputCaptureSuspendGuard, so `capture_suspended`
    // is still `true`. This `new()` call is effectively a no-op for the
    // `capture_suspended` flag (it's already `true`), but it sets
    // `resume_needed = true` so that this guard's `Drop` will resume capture.
    //
    // Creating the guard here (before session acquisition and focus
    // validation) ensures that ALL error paths in Phase 2 will drop the
    // guard and resume capture — preventing a permanently-suspended state
    // if Phase 2 fails early (session conflict, focus drift, etc.).
    #[cfg(target_os = "macos")]
    let _capture_guard = crate::pi_trigger::unix_impl::InputCaptureSuspendGuard::new();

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
            shortcut_state.error(&e);
            return Err(e);
        }
    };

    // ── Re-validate focus ──
    // The user may have switched windows during template input. We cannot
    // re-run the original `validate_focus` closure (it was consumed in Phase 1),
    // but the InsertSessionGuard already checked the target identity.
    //
    // On macOS, re-validate using the per-job `target` stored in
    // `PendingTemplateJob`. This is preferable to reading from
    // `previous_window` (a shared mutable state that may have been overwritten
    // by a concurrent insert flow during the Phase 1 → Phase 2 gap).
    //
    // The target key may contain a window-level focus_handle
    // (`focus:bundle:com.example#window:Title`) when the window title was
    // resolved at trigger time, or an app-level window_handle
    // (`focus:bundle:com.example`) as a fallback. The validation function
    // handles both cases with appropriate fallback logic.
    #[cfg(target_os = "macos")]
    {
        if let Some(target) = &pending_job.target {
            let current_fg = crate::shortcut::get_foreground_window_info_internal();
            if !validate_phase2_focus_target(target, &current_fg) {
                tracing::warn!(target = %target.key, "Phase 2: focus drifted during template wait, aborting insert");
                shortcut_state
                    .error("Focus changed during template input. Re-enter the *- or =- trigger.");
                return Err("Focus changed during template input.".to_string());
            }
        }
    }

    // On Windows, re-validate focus by comparing the current foreground HWND
    // against the one captured at trigger time (stored in pending_job.target).
    // The target key is `focus:<hwnd>` (see derive_direct_insert_target).
    #[cfg(windows)]
    {
        if let Some(target) = &pending_job.target {
            if let Some(hwnd_str) = target.key.strip_prefix("focus:") {
                if let Ok(expected_hwnd) = hwnd_str.parse::<isize>() {
                    if !crate::pi_trigger::windows_impl::is_same_foreground_window(expected_hwnd) {
                        tracing::warn!(target = %target.key, "Phase 2: focus drifted during template wait, aborting insert");
                        shortcut_state.error(
                            "Focus changed during template input. Re-enter the *- or =- trigger.",
                        );
                        return Err("Focus changed during template input.".to_string());
                    }
                }
            }
        }
    }

    // ── Build parts ──
    // Enter the clipboard-prepare phase now — this is the point where actual
    // clipboard-related work begins (building insert parts, then writing to
    // clipboard). Mirrors the sync path (`execute_trigger_job_sync`) so Phase 2
    // observes the same complete state-machine sequence:
    // PreparingClipboard → PreparingFocus → Inserting → Restoring → Idle.
    shortcut_state.begin_clipboard_prepare();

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

    let sequence_parts = match build_direct_insert_parts_from_contents(
        &pending_job.rapid_ids,
        &pending_job.lookup_context.contents,
        pending_job.lookup_context.auto_append_space,
        &template_values,
        target_is_terminal,
    ) {
        Ok(parts) => parts,
        Err(e) => {
            shortcut_state.error(&e);
            return Err(e);
        }
    };

    // ── Execute paste (no backspace needed — token was cleaned in Phase 1) ──
    let mut _clipboard_guard =
        crate::shortcut::ClipboardMonitoringPauseGuard::pause(app_handle, "[pi_trigger]");

    // Phase sequence: PreparingFocus → Inserting → Restoring → Idle.
    // `execute_insert_sequence` handles clipboard write + wait + paste
    // internally, so we skip `WaitingClipboardReady` (same as sync path).
    shortcut_state.begin_focus_prepare();
    shortcut_state.begin_inserting();

    // Re-verify focus immediately before paste.  The user may have switched
    // windows during the time between the initial focus validation above and
    // the actual paste (building parts, pausing clipboard monitor, etc.).
    #[cfg(target_os = "macos")]
    {
        if let Some(target) = &pending_job.target {
            let current_fg = crate::shortcut::get_foreground_window_info_internal();
            if !validate_phase2_focus_target(target, &current_fg) {
                _clipboard_guard.restore_clipboard();
                tracing::warn!(
                    target = %target.key,
                    "Phase 2: focus drifted just before paste, aborting"
                );
                shortcut_state.error("Focus changed before paste. Re-enter the *- or =- trigger.");
                return Err("Focus changed before paste.".to_string());
            }
        }
    }

    thread::sleep(Duration::from_millis(20));
    let paste_error = tauri::async_runtime::block_on(crate::shortcut::execute_insert_sequence(
        &sequence_parts,
        app_handle,
        shortcut_state.inner(),
        "[pi_trigger]",
        "insert part",
        false,
        pending_job.lookup_context.auto_append_space,
    ));
    shortcut_state.begin_restoring();

    if let Some(error) = paste_error {
        if is_paste_simulation_error(&error) {
            // Paste simulation failed — content is already in the clipboard.
            // Treat as a degraded success: the user can paste manually.
            tracing::warn!(error = %error, "[pi_trigger] Phase 2 paste simulation failed, content is in clipboard");
            shortcut_state.reset_to_idle();
            emit_insert_success_event(app_handle);
            return Ok(());
        }
        // Clipboard copy failed or all parts skipped — content is NOT in the
        // clipboard. Restore the user's original clipboard and report failure.
        _clipboard_guard.restore_clipboard();
        tracing::error!(error = %error, "[pi_trigger] Phase 2 insert failed, no content in clipboard");
        shortcut_state.error(&error);
        return Err(error);
    }

    shortcut_state.reset_to_idle();
    emit_insert_success_event(app_handle);
    Ok(())
}

#[cfg_attr(not(test), allow(dead_code))]
pub(crate) fn derive_direct_insert_target(
    focus_token: Option<&str>,
    strength: InsertTargetStrength,
) -> Option<InsertTargetIdentity> {
    let focus_token = focus_token
        .map(str::trim)
        .filter(|value| !value.is_empty())?;
    Some(InsertTargetIdentity {
        key: format!("focus:{focus_token}"),
        strength,
    })
}

#[cfg(test)]
mod tests;
