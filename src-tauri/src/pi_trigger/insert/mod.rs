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
use super::emit_lookup_failed_event;
use super::template::{
    emit_template_values_request, DirectInsertTemplateState, PendingTemplateJobStore,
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
    /// Monotonic timestamp recording when the job was created.
    ///
    /// Used by [`PendingTemplateJobStore::insert`] to identify the oldest
    /// pending job for eviction when the store is at capacity (P2-6 fix).
    /// This prevents unbounded accumulation of unresolved jobs when the
    /// frontend is unresponsive.
    pub created_at: std::time::Instant,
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
pub enum DirectInsertLookupError {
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
    pub fn is_not_found(&self) -> bool {
        matches!(self, Self::NotFound { .. })
    }
}

impl std::fmt::Display for DirectInsertLookupError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NoContentIds => {
                write!(f, "No content IDs found in *- or -- trigger.")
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

/// Structured error for the entire direct-insert pipeline.
///
/// Replaces fragile string matching in [`should_suppress_lookup_failed_event`]
/// with a type-safe [`DirectInsertError::should_suppress_notification`]
/// predicate. Each error variant corresponds to a distinct failure mode whose
/// suppression behaviour is determined at construction time, not by inspecting
/// the formatted message text.
///
/// # Suppression semantics
///
/// | Variant | Suppressed? | Reason |
/// |---------|-------------|--------|
/// | `Lookup(NotFound)` | yes | Silent-clear (backspace) already handled it |
/// | `Lookup(_)` | no | Database errors need user attention |
/// | `TemplateCancelled` | yes | User-initiated cancel, not an error |
/// | `PasteSimulationFailed` | yes | Content is in clipboard; user can paste manually |
/// | `FocusDrift` | yes | Common user behaviour (Alt-Tab); logged as warning |
/// | `Other` | no | Unknown errors need user attention |
#[derive(Debug, Clone)]
pub enum DirectInsertError {
    /// Content-lookup phase failure (database, not-found, etc.).
    Lookup(DirectInsertLookupError),
    /// The user cancelled the template-values dialog.
    #[allow(dead_code)]
    TemplateCancelled,
    /// Paste keystroke simulation failed after clipboard write succeeded.
    ///
    /// The content is already in the clipboard, so the user can paste
    /// manually. The inner string preserves the original error message for
    /// diagnostics.
    PasteSimulationFailed(String),
    /// Focus drifted away from the target window during the insert pipeline.
    ///
    /// This is common user behaviour (Alt-Tab during the 20 ms paste window)
    /// and does not warrant a notification. The coordinator already logged a
    /// warning.
    FocusDrift,
    /// Any other error that does not fit the categories above.
    Other(String),
}

impl DirectInsertError {
    /// Returns `true` when this error should **not** be surfaced to the user
    /// via the `lookup_failed` notification event.
    ///
    /// This replaces the old `should_suppress_lookup_failed_event(&str)`
    /// string-matching predicate with a compile-time-safe variant check.
    pub(crate) fn should_suppress_notification(&self) -> bool {
        matches!(
            self,
            Self::Lookup(DirectInsertLookupError::NotFound { .. })
                | Self::TemplateCancelled
                | Self::PasteSimulationFailed(_)
                | Self::FocusDrift
        )
    }

    /// Classify a string error (from a closure or external module that returns
    /// `String`) into the appropriate [`DirectInsertError`] variant.
    ///
    /// This is a **test-only** bridge retained for coverage of the string-based
    /// error classification path. Production code constructs `DirectInsertError`
    /// variants directly at each call site, avoiding the fragility of string
    /// matching (A-3 fix). The only remaining production string-matching path
    /// is [`is_paste_simulation_error`], which classifies errors from
    /// `execute_insert_sequence` — an external module whose return type cannot
    /// be changed to `DirectInsertError` without a cross-module refactoring.
    ///
    /// The suppression decision is always made by
    /// [`should_suppress_notification`] on the resulting variant, not by string
    /// matching at the call site.
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) fn from_string(error: String) -> Self {
        if is_focus_drift_error(&error) {
            return Self::FocusDrift;
        }
        if is_paste_simulation_error(&error) {
            return Self::PasteSimulationFailed(error);
        }
        Self::Other(error)
    }
}

impl From<DirectInsertLookupError> for DirectInsertError {
    fn from(e: DirectInsertLookupError) -> Self {
        Self::Lookup(e)
    }
}

impl std::fmt::Display for DirectInsertError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Lookup(e) => write!(f, "{e}"),
            Self::TemplateCancelled => {
                write!(f, "{DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE}")
            }
            Self::PasteSimulationFailed(msg) => write!(f, "{msg}"),
            Self::FocusDrift => write!(f, "Focus changed before insertion finished."),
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
        // L1 fix: skip parts that are empty or pure whitespace. A pure-space
        // part combined with `auto_append_space` produced trailing/double
        // spaces in the output. Real content parts always have non-whitespace
        // characters, so this filter is safe.
        if part.trim().is_empty() {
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

/// Test-only wrapper that classifies a string error via
/// [`DirectInsertError::from_string`] and checks suppression via
/// [`DirectInsertError::should_suppress_notification`].
///
/// Production code constructs `DirectInsertError` variants directly at each
/// call site (A-3 fix). This function is retained solely for test coverage
/// of the `from_string` string-matching classifier.
#[cfg_attr(not(test), allow(dead_code))]
pub(crate) fn should_suppress_lookup_failed_event(error: &str) -> bool {
    DirectInsertError::from_string(error.to_string()).should_suppress_notification()
}

/// Identify focus-drift errors that should be silently suppressed rather
/// than surfaced to the user via `lookup_failed` notifications.
///
/// Focus drift happens when the user Alt-Tabs during the small window
/// between trigger detection and paste execution. Treating it as a
/// notification-worthy error creates noise on a normal user action.
///
/// This function is **test-only**: production code constructs
/// `DirectInsertError::FocusDrift` directly at call sites where focus drift
/// is the expected error type (A-3 fix). It is retained for the
/// `from_string` classifier's test coverage.
#[cfg_attr(not(test), allow(dead_code))]
fn is_focus_drift_error(error: &str) -> bool {
    error.starts_with("Focus changed") || error == super::types::FOCUS_CHANGED_ERROR_MESSAGE
}

/// Substrings that identify a paste-simulation failure.
///
/// Centralised so that message-text changes stay in one place: if a producer
/// in `shortcut/paste.rs` or `shortcut/insert_flow.rs` rewords its error, the
/// constant here must be updated in lockstep, and the dedicated test
/// (`is_paste_simulation_error_matches_centralised_patterns`) will fail.
const PASTE_SIMULATION_ERROR_PATTERNS: &[&str] = &[
    // `format_insert_sequence_part_error("paste", "insert part", n, inner)` in
    // shortcut/insert_flow.rs produces "Failed to paste insert part N: ...".
    "Failed to paste",
    // Windows SendInput under-delivery in shortcut/paste.rs.
    "Failed to send all input events",
    // macOS osascript non-zero exit in shortcut/paste.rs.
    "AppleScript failed",
];

/// Check whether a string error originated from a paste-simulation failure.
///
/// Paste failures are non-fatal: the content has already been written to the
/// clipboard, so the user can paste manually.  Callers use this predicate to
/// decide whether to emit `insert_success` (content is in clipboard) instead
/// of `lookup_failed` (which implies nothing was inserted).
pub(crate) fn is_paste_simulation_error(error: &str) -> bool {
    PASTE_SIMULATION_ERROR_PATTERNS
        .iter()
        .any(|pattern| error.contains(*pattern))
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
                            "{error} Failed to clear invalid *-/-- input: {clear_error}"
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

// Restore focus to the target window (macOS) and delete the *-/-- trigger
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
) -> Result<(), DirectInsertError>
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
    // Lifecycle (C-1 fix: `capture_suspend_count` is a reference count, not
    // a boolean):
    // - Sync path (no template variables): guard stays on the stack through
    //   `execute_trigger_job_sync`, drops after paste → count decrements to 0.
    // - Async path (template variables): guard is `leak()`ed before return →
    //   count stays at 1 (capture remains suspended). Phase 2 calls
    //   `resume_input_capture()` to consume the leaked count, then creates
    //   its own guard → count goes 0→1. Phase 2's guard drops after paste →
    //   count decrements to 0. If Phase 2 never runs (cancel/eviction),
    //   `resume_input_capture()` is called explicitly to decrement.
    // - Error paths: guard drops normally → count decrements.
    #[cfg(target_os = "macos")]
    let mut _capture_guard = crate::pi_trigger::unix_impl::InputCaptureSuspendGuard::new();

    let _session_guard = InsertSessionGuard::new(
        shortcut_state.inner(),
        InsertSessionOwner::DirectInsert,
        target.clone(),
    )
    .map_err(DirectInsertError::Other)?;

    // NOTE: `begin_clipboard_prepare()` is intentionally NOT called here.
    // The shared lookup/validation/variable-collection steps below do not
    // touch the clipboard. Calling `begin_clipboard_prepare()` here would
    // emit a transient, inaccurate `PreparingClipboard` phase in the async
    // path (template variables present), where no clipboard operation
    // occurs until Phase 2. Instead, `begin_clipboard_prepare()` is called
    // inside `execute_trigger_job_sync` — the only path that actually
    // prepares clipboard content. This keeps the coordinator phase
    // accurate in both paths (P2-5 fix).

    if let Err(_e) = validate_focus() {
        shortcut_state.error("focus validation failed");
        // validate_focus closures (macOS and Windows) only return
        // FOCUS_CHANGED_ERROR_MESSAGE on failure — a focus-drift error.
        // Construct the variant directly instead of going through
        // from_string string matching (A-3 fix).
        return Err(DirectInsertError::FocusDrift);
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
            return Err(DirectInsertError::Lookup(e));
        }
    };

    // ── Collect template variables ──
    let variables =
        match collect_direct_insert_template_variables(rapid_ids, &lookup_context.contents) {
            Ok(vars) => vars,
            Err(e) => {
                shortcut_state.error("template variable collection failed");
                return Err(DirectInsertError::Other(e));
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
            &target,
        );
    }

    // ── Async path: template variables present → two-phase split ──
    // Phase 1: clean up trigger token, store context, emit request, release
    // session.
    //
    // P1-1 fix: clean up the trigger token BEFORE storing the pending job or
    // emitting the template-values request. If focus restoration fails (user
    // Alt-Tabbed between typing *-123 and Phase 1 execution), abort the
    // entire flow — Phase 2 assumes the token was already cleaned (line 1161:
    // "no backspace needed — token was cleaned in Phase 1") and will not
    // clean it up. Aborting before the emit avoids a race where the frontend
    // opens a dialog for a job that will never exist. This matches the sync
    // path's behavior (line 759-762), which also treats backspace failure as
    // fatal.
    if let Err(clear_error) =
        restore_focus_and_backspace(shortcut_state.inner(), token_length, &simulate_backspace)
    {
        shortcut_state.error(&clear_error);
        // restore_focus_and_backspace returns focus-restoration failures
        // ("Focus restoration failed, trigger token may remain"), not
        // focus-drift or paste-simulation errors.
        return Err(DirectInsertError::Other(clear_error));
    }

    // C2 fix: insert into the pending store BEFORE emitting the event. If the
    // store rejects (capacity cap), the event is never emitted and the
    // frontend never opens a dialog for a request that doesn't exist on the
    // backend. If the emit itself fails after a successful insert, we roll
    // back the store so no orphan job lingers.
    let request_id = template_state.allocate_request_id();

    let pending_job = PendingTemplateJob {
        rapid_ids: rapid_ids.to_vec(),
        target: target.clone(),
        lookup_context,
        request_id: request_id.clone(),
        variables: variables.clone(),
        created_at: std::time::Instant::now(),
    };
    match pending_store.insert(pending_job) {
        Ok(Some(evicted)) => {
            // The store was at capacity and the oldest pending job was
            // evicted to make room (P2-6 fix). Emit `lookup_failed` so the
            // frontend can dismiss any stale dialog and notify the user.
            //
            // C-1 fix: The evicted job's Phase 1 leaked a capture guard
            // (incremented `capture_suspend_count`). Decrement it now so the
            // count accurately reflects only the current job's suspension.
            // With the old boolean flag, this was skipped because the current
            // Phase 1's guard "managed" the flag — but that meant the evicted
            // job's leaked guard was never cleaned up, and a subsequent
            // `resolve` for the evicted job would prematurely resume capture.
            tracing::warn!(
                evicted_request_id = %evicted.request_id,
                new_request_id = %request_id,
                "Evicted oldest pending template job to make room"
            );
            #[cfg(target_os = "macos")]
            crate::pi_trigger::resume_input_capture();
            emit_lookup_failed_event(
                app_handle,
                DirectInsertError::Other(format!(
                    "Template request {} was cancelled to make room for a new request.",
                    evicted.request_id
                )),
            );
        }
        Ok(None) => {}
        Err(e) => {
            shortcut_state.error(&e);
            return Err(DirectInsertError::Other(e));
        }
    }

    if let Err(e) = emit_template_values_request(app_handle, &request_id, variables) {
        // Roll back the store insert so the pending job doesn't linger.
        let _ = pending_store.remove(&request_id);
        shortcut_state.error("template request emission failed");
        return Err(DirectInsertError::Other(e));
    }

    // Leak the capture guard so keyboard capture stays suspended across
    // the Phase 1 → Phase 2 gap. The `capture_suspend_count` stays at 1;
    // Phase 2 will call `resume_input_capture()` to consume it, then create
    // its own guard. If Phase 2 never runs, `resume_input_capture` is called
    // in the cancel/eviction/not-found paths to decrement the count.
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
    target: &Option<InsertTargetIdentity>,
) -> Result<(), DirectInsertError>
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
            return Err(DirectInsertError::Other(e));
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
        // restore_focus_and_backspace returns focus-restoration failures,
        // not focus-drift or paste-simulation errors.
        return Err(DirectInsertError::Other(e));
    }

    shortcut_state.begin_inserting();

    // H1 fix: re-validate focus immediately before paste.
    //
    // `restore_focus_and_backspace` already verifies the focus target, but
    // there is a time window between its success and the actual paste
    // (thread::sleep + execute_insert_sequence setup). The user could
    // Alt-Tab during this window. Phase 2 already has this re-validation;
    // the sync path must match for parity (see audit report H1).
    #[cfg(target_os = "macos")]
    {
        if let Some(target) = target {
            let current_fg = crate::shortcut::get_foreground_window_info_internal();
            if !validate_phase2_focus_target(target, &current_fg) {
                _clipboard_guard.restore_clipboard();
                tracing::warn!(
                    target = %target.key,
                    "[pi_trigger] sync path: focus drifted before paste, aborting"
                );
                shortcut_state.error("Focus changed before paste. Re-enter the *- or -- trigger.");
                return Err(DirectInsertError::FocusDrift);
            }
        }
    }

    // M2 fix: fail-closed on Windows sync path — match Phase 2's defensive
    // parsing. If the target format is unexpected, abort rather than silently
    // proceeding without focus validation.
    #[cfg(windows)]
    {
        if let Some(target) = target {
            // Construct the error variant directly instead of going through
            // from_string string matching (A-3 fix).
            let validation_error: Option<DirectInsertError> =
                match target.key.strip_prefix("focus:") {
                    Some(hwnd_str) => match hwnd_str.parse::<isize>() {
                        Ok(expected_hwnd)
                            if !crate::pi_trigger::windows_impl::is_same_foreground_window(
                                expected_hwnd,
                            ) =>
                        {
                            Some(DirectInsertError::FocusDrift)
                        }
                        Ok(_) => None,
                        Err(_) => Some(DirectInsertError::Other(
                            "Invalid focus target format in sync path.".to_string(),
                        )),
                    },
                    None => Some(DirectInsertError::Other(
                        "Sync path target missing focus: prefix.".to_string(),
                    )),
                };
            if let Some(error) = validation_error {
                _clipboard_guard.restore_clipboard();
                tracing::warn!(
                    target = %target.key,
                    "[pi_trigger] sync path: aborting — {}", error
                );
                shortcut_state.error("Focus changed before paste. Re-enter the *- or -- trigger.");
                return Err(error);
            }
        }
    }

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
        return Err(DirectInsertError::Other(error));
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
/// - A window-level focus handle: `bundle:com.example#wid:<u32>` (macOS,
///   carries the stable `kCGWindowNumber`; P1-3 fix — replaces the previous
///   title-based `#window:Title` which broke on title changes)
/// - An app-level window handle: `bundle:com.example` or `pid:12345`
///
/// When a window-level handle (`#wid:<u32>`) is available, the expected
/// window ID is compared against `current.window_id`. If the current
/// foreground lacks `window_id` (e.g. CGWindowList failed to resolve it at
/// re-validation time), the comparison falls back to the app-level
/// `window_handle` by stripping the `#wid:...` suffix.
///
/// Returns `true` only if the focus positively matches. Empty handles or
/// unrecognised target formats return `false` (fail-closed: M1 fix). The
/// upstream `derive_direct_insert_target` already filters empty tokens, so
/// this is a defensive guard against future regressions.
#[cfg_attr(not(any(test, target_os = "macos")), allow(dead_code))]
pub(crate) fn validate_phase2_focus_target(
    target: &InsertTargetIdentity,
    current: &ForegroundWindowInfo,
) -> bool {
    // Handle `focus:` prefix (from focus_handle — the strongest target).
    if let Some(expected) = target.key.strip_prefix("focus:") {
        let expected = expected.trim();
        if expected.is_empty() {
            return false;
        }

        // Window-level handle (e.g. "bundle:com.example#wid:42").
        if let Some(wid_str) = expected.split("#wid:").nth(1) {
            let expected_wid = wid_str.trim().parse::<u32>().ok();
            let app_part = expected.split("#wid:").next().unwrap_or("").trim();

            // Prefer window_id comparison for window-level precision.
            if let Some(expected_wid) = expected_wid {
                if let Some(current_wid) = current.window_id {
                    return current_wid == expected_wid;
                }
            }
            // Fall back: compare app-level part with current's window_handle.
            // This handles the case where the current foreground couldn't
            // resolve its own window_id (CGWindowList returned None).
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
            return false;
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
            return false;
        }
        return trim_non_empty(current.process_name.as_deref())
            .map(|current_process| current_process == expected)
            .unwrap_or(false);
    }

    // Unknown target format — fail-closed (M1 fix): refuse to validate
    // rather than silently allowing the insert.
    false
}

/// Rebuild a [`ForegroundWindowInfo`] from a Phase 1 [`InsertTargetIdentity`].
///
/// C1 fix: Phase 2 must not rely on the shared `previous_window` state when
/// restoring focus before paste. Between Phase 1 and Phase 2, another insert
/// flow (combo insert, middle-click insert, main window insert) may have
/// overwritten `previous_window` with a completely different target. This
/// helper parses the per-job `target` (immutable since capture) so
/// `execute_insert_sequence`'s `ensure_focus_on_previous_window` restores
/// focus to the correct window.
///
/// Returns `None` if the target format is unrecognised, in which case the
/// caller should clear `previous_window` to `None` (making
/// `ensure_focus_on_previous_window` a no-op) rather than risk using a
/// stale value from another flow.
#[cfg_attr(not(any(test, feature = "tauri-test")), allow(dead_code))]
pub(crate) fn rebuild_previous_window_from_target(
    target: &InsertTargetIdentity,
) -> Option<ForegroundWindowInfo> {
    let handle = target.key.strip_prefix("focus:")?;
    let handle = handle.trim();
    if handle.is_empty() {
        return None;
    }

    #[cfg(target_os = "macos")]
    {
        // macOS handle formats (built by process_trigger_job via
        // build_macos_application_handle + build_macos_focus_handle):
        // - "bundle:com.app#wid:<u32>" (window-level focus_handle, P1-3 fix)
        // - "bundle:com.app" or "pid:12345" (app-level window_handle)
        return if let Some(wid_str) = handle.split("#wid:").nth(1) {
            let app_part = handle.split("#wid:").next().unwrap_or("").trim();
            let window_id = wid_str.trim().parse::<u32>().ok();
            Some(ForegroundWindowInfo {
                window_title: None,
                process_name: None,
                window_handle: if app_part.is_empty() {
                    None
                } else {
                    Some(app_part.to_string())
                },
                focus_handle: Some(handle.to_string()),
                window_id,
            })
        } else {
            Some(ForegroundWindowInfo {
                window_title: None,
                process_name: None,
                window_handle: Some(handle.to_string()),
                focus_handle: None,
                window_id: None,
            })
        };
    }

    #[cfg(windows)]
    {
        // target.key stores the decimal hwnd (foreground_hwnd.to_string()).
        // parse_window_handle_to_hwnd accepts both decimal and hex, so pass
        // the original string directly — no decimal→hex round-trip.
        return Some(ForegroundWindowInfo {
            window_title: None,
            process_name: None,
            window_handle: Some(handle.to_string()),
            focus_handle: None,
            window_id: None,
        });
    }

    #[cfg(not(any(target_os = "macos", windows)))]
    None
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
) -> Result<(), DirectInsertError> {
    let shortcut_state = app_handle.state::<ShortcutGlobalState>();

    // Suspend keyboard capture at the very beginning of Phase 2 (macOS).
    //
    // C-1/H-1 fix: Phase 1 `leak()`ed its guard, leaving
    // `capture_suspend_count` at 1. We first call `resume_input_capture()`
    // to consume that leaked count, then create our own guard (count 0→1).
    // Our guard's `Drop` will decrement the count back to 0 when Phase 2
    // completes (success or error), correctly resuming capture.
    //
    // The window between the two atomic operations (~nanoseconds) is
    // harmless: only non-Return keypresses can be processed, and no insert
    // can trigger without a Return key.
    //
    // Creating the guard here (before session acquisition and focus
    // validation) ensures that ALL error paths in Phase 2 will drop the
    // guard and resume capture — preventing a permanently-suspended state
    // if Phase 2 fails early (session conflict, focus drift, etc.).
    #[cfg(target_os = "macos")]
    let _capture_guard = {
        crate::pi_trigger::resume_input_capture();
        crate::pi_trigger::unix_impl::InputCaptureSuspendGuard::new()
    };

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
            return Err(DirectInsertError::Other(e));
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
    // (`focus:bundle:com.example#wid:<u32>`) when the window ID was resolved
    // at trigger time (P1-3 fix: stable kCGWindowNumber replaces the previous
    // title-based handle which broke on title changes), or an app-level
    // window_handle (`focus:bundle:com.example`) as a fallback. The validation
    // function handles both cases with appropriate fallback logic.
    #[cfg(target_os = "macos")]
    {
        if let Some(target) = &pending_job.target {
            let current_fg = crate::shortcut::get_foreground_window_info_internal();
            if !validate_phase2_focus_target(target, &current_fg) {
                tracing::warn!(target = %target.key, "Phase 2: focus drifted during template wait, aborting insert");
                shortcut_state
                    .error("Focus changed during template input. Re-enter the *- or -- trigger.");
                return Err(DirectInsertError::FocusDrift);
            }
        }
    }

    // On Windows, re-validate focus by comparing the current foreground HWND
    // against the one captured at trigger time (stored in pending_job.target).
    // The target key is `focus:<hwnd>` (see derive_direct_insert_target).
    //
    // M2 fix: fail-closed when the target format is unrecognised or the hwnd
    // cannot be parsed. Previously the nested `if let` silently passed through
    // on parse failure, which would let the paste proceed without any focus
    // validation.
    #[cfg(windows)]
    {
        if let Some(target) = &pending_job.target {
            // Construct the error variant directly instead of going through
            // from_string string matching (A-3 fix).
            let validation_error: Option<DirectInsertError> =
                match target.key.strip_prefix("focus:") {
                    Some(hwnd_str) => match hwnd_str.parse::<isize>() {
                        Ok(expected_hwnd)
                            if !crate::pi_trigger::windows_impl::is_same_foreground_window(
                                expected_hwnd,
                            ) =>
                        {
                            Some(DirectInsertError::FocusDrift)
                        }
                        Ok(_) => None,
                        Err(_) => Some(DirectInsertError::Other(
                            "Invalid focus target format in Phase 2.".to_string(),
                        )),
                    },
                    None => Some(DirectInsertError::Other(
                        "Phase 2 target missing focus: prefix.".to_string(),
                    )),
                };
            if let Some(error) = validation_error {
                tracing::warn!(target = %target.key, "Phase 2: aborting insert — {}", error);
                shortcut_state
                    .error("Focus changed during template input. Re-enter the *- or -- trigger.");
                return Err(error);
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
            return Err(DirectInsertError::Other(e));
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
                shortcut_state.error("Focus changed before paste. Re-enter the *- or -- trigger.");
                return Err(DirectInsertError::FocusDrift);
            }
        }
    }

    // C1 fix: rebuild previous_window from per-job target before paste.
    //
    // `execute_insert_sequence` calls `ensure_focus_on_previous_window`,
    // which reads `shortcut_state.previous_window`. Between Phase 1 and
    // Phase 2, another insert flow (combo insert, middle-click insert,
    // main window insert) may have overwritten `previous_window` with a
    // different target. Using that stale value would restore focus to the
    // wrong window. Rebuild from this job's immutable `target` instead.
    if let Ok(mut guard) = shortcut_state.previous_window.lock() {
        *guard = pending_job
            .target
            .as_ref()
            .and_then(rebuild_previous_window_from_target);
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
        return Err(DirectInsertError::Other(error));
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
