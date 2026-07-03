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
    InsertSessionGuard, InsertSessionOwner, InsertTargetIdentity, InsertTargetStrength,
    ShortcutGlobalState,
};

use super::emit_direct_insert_cleared_event;
use super::emit_insert_success_event;
use super::template::{request_direct_insert_template_values, DirectInsertTemplateState};
use super::types::{
    parse_bool_setting, DirectInsertPart, AUTO_APPEND_COMBO_SPACE_DEFAULT,
    AUTO_APPEND_COMBO_SPACE_SETTING_KEY, DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE,
};

#[derive(Debug, Clone)]
pub(crate) struct DirectInsertLookupContext {
    pub(crate) contents: Vec<crate::database::Content>,
    pub(crate) auto_append_space: bool,
}

/// Context persisted between Phase 1 and Phase 2 of an async template insert.
///
/// Created by Phase 1 (worker thread) when the trigger expression contains
/// template variables. Consumed by Phase 2 (resolve callback thread) after
/// the frontend submits template values.
#[derive(Debug, Clone)]
pub(crate) struct PendingTemplateJob {
    pub(crate) rapid_ids: Vec<i64>,
    /// Snapshot of the focus target at trigger time, for Phase 2 re-validation.
    pub(crate) target: Option<InsertTargetIdentity>,
    /// Lookup results from Phase 1 (contents + auto_append_space setting).
    pub(crate) lookup_context: DirectInsertLookupContext,
    /// The template request ID assigned by `DirectInsertTemplateState`.
    pub(crate) request_id: String,
    /// Timestamp when Phase 1 stored this job, for timeout expiry.
    pub(crate) created_at: std::time::Instant,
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
) -> Result<(), String> {
    if pending_text_parts.is_empty() {
        return Ok(());
    }

    let combined_text = join_combo_text_parts(pending_text_parts, auto_append_space);
    pending_text_parts.clear();

    if combined_text.is_empty() {
        return Ok(());
    }

    let rendered = crate::template::render_text(&combined_text, template_values)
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
                    let _ = crate::shortcut::restore_focus_to_previous_window(
                        handle,
                        prev_window.focus_handle.as_deref(),
                    );
                    thread::sleep(Duration::from_millis(50));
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

    let _session_guard = InsertSessionGuard::new(
        shortcut_state.inner(),
        InsertSessionOwner::DirectInsert,
        target,
    )?;

    shortcut_state.begin_clipboard_prepare();

    if let Err(e) = validate_focus() {
        shortcut_state.error("focus validation failed");
        return Err(e);
    }
    let (lookup_outcome, did_clear_input) = resolve_direct_insert_lookup_or_clear_invalid_input(
        lookup_direct_insert_context(app_handle, rapid_ids),
        token_length,
        &simulate_backspace,
    );
    let lookup_context = match lookup_outcome {
        Ok(ctx) => ctx,
        Err(e) => {
            // The lookup function may have already removed the trigger token
            // for a silent-clear failure (Content ID not found). Notify the
            // frontend so it can play the cancel sound; the lookup_failed
            // event is suppressed for this case.
            if did_clear_input {
                emit_direct_insert_cleared_event(app_handle);
            }
            let error_string = e.to_string();
            shortcut_state.error(&error_string);
            return Err(error_string);
        }
    };
    let template_values = match request_direct_insert_template_values(
        app_handle,
        template_state.inner(),
        match collect_direct_insert_template_variables(rapid_ids, &lookup_context.contents) {
            Ok(vars) => vars,
            Err(e) => {
                shortcut_state.error("template values cancelled");
                return Err(e);
            }
        },
    ) {
        Ok(values) => values,
        Err(e) => {
            shortcut_state.error("template values cancelled");
            // The trigger token (*-/=-ID) is already in the user's input
            // field. Since the insert will not proceed (cancel/timeout),
            // remove it so the user is not left to clean up manually.
            match restore_focus_and_backspace(
                shortcut_state.inner(),
                token_length,
                &simulate_backspace,
            ) {
                Ok(()) if should_suppress_lookup_failed_event(&e) => {
                    // Backspace succeeded on a silent-clear failure
                    // (currently: user cancelled the template dialog). Notify
                    // the frontend so it can play the cancel sound; the
                    // lookup_failed event is suppressed for this case.
                    emit_direct_insert_cleared_event(app_handle);
                }
                Ok(()) => {}
                Err(clear_error) => {
                    tracing::warn!(error = %clear_error, "Failed to clear trigger token after template values failure");
                    return Err(format!("{e} Failed to clear trigger token: {clear_error}"));
                }
            }
            return Err(e);
        }
    };
    let sequence_parts = match build_direct_insert_parts_from_contents(
        rapid_ids,
        &lookup_context.contents,
        lookup_context.auto_append_space,
        &template_values,
    ) {
        Ok(parts) => parts,
        Err(e) => {
            shortcut_state.error(&e);
            return Err(e);
        }
    };

    let _clipboard_guard =
        crate::shortcut::ClipboardMonitoringPauseGuard::pause(app_handle, "[pi_trigger]");

    shortcut_state.begin_clipboard_wait();

    shortcut_state.begin_focus_prepare();

    if let Err(e) =
        restore_focus_and_backspace(shortcut_state.inner(), token_length, &simulate_backspace)
    {
        shortcut_state.error(&e);
        return Err(e);
    }

    shortcut_state.begin_inserting();

    thread::sleep(Duration::from_millis(20));
    let paste_error = tauri::async_runtime::block_on(crate::shortcut::execute_insert_sequence(
        &sequence_parts,
        app_handle,
        shortcut_state.inner(),
        "[pi_trigger]",
        "insert part",
        false,
        lookup_context.auto_append_space,
    ));
    shortcut_state.begin_restoring();

    if let Some(error) = paste_error {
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
