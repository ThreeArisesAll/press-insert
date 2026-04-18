use serde::{Deserialize, Serialize};
use std::sync::Mutex;

pub(crate) const DIRECT_INSERT_CONFLICT_MESSAGE: &str =
    "Main window input flow is active. Finish or cancel it, then re-enter the *- trigger.";
pub(crate) const MAIN_WINDOW_INSERT_CONFLICT_MESSAGE: &str =
    "Direct Insert is active in another window. Re-trigger insertion after the current *- flow finishes.";

/// Information about the foreground window.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ForegroundWindowInfo {
    pub window_title: Option<String>,
    pub process_name: Option<String>,
    pub window_handle: Option<String>,
    pub focus_handle: Option<String>,
}

/// Global state for tracking the previous foreground window.
pub struct ShortcutGlobalState {
    pub previous_window: Mutex<Option<ForegroundWindowInfo>>,
    pub is_window_visible: Mutex<bool>,
    active_insert_session: Mutex<Option<InsertSession>>,
}

impl ShortcutGlobalState {
    pub fn new() -> Self {
        Self {
            previous_window: Mutex::new(None),
            is_window_visible: Mutex::new(false),
            active_insert_session: Mutex::new(None),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum InsertSessionOwner {
    MainWindow,
    DirectInsert,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct InsertSession {
    pub owner: InsertSessionOwner,
    pub target: Option<InsertTargetIdentity>,
    pub started_at_ms: u128,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum InsertTargetStrength {
    Strong,
    Weak,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct InsertTargetIdentity {
    pub key: String,
    pub strength: InsertTargetStrength,
}

impl InsertTargetIdentity {
    pub(crate) fn is_strong(&self) -> bool {
        matches!(self.strength, InsertTargetStrength::Strong)
    }
}

#[cfg_attr(not(any(test, target_os = "macos")), allow(dead_code))]
fn trim_non_empty(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToString::to_string)
}

#[cfg_attr(not(any(test, target_os = "macos")), allow(dead_code))]
fn normalize_window_title(value: Option<&str>) -> Option<String> {
    let collapsed = value?
        .split_whitespace()
        .filter(|segment| !segment.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    trim_non_empty(Some(collapsed.as_str()))
}

fn derive_insert_target_identity(
    value: Option<&str>,
    prefix: &str,
    strength: InsertTargetStrength,
) -> Option<InsertTargetIdentity> {
    let value = value.map(str::trim).filter(|value| !value.is_empty())?;
    Some(InsertTargetIdentity {
        key: format!("{prefix}:{value}"),
        strength,
    })
}

#[cfg_attr(not(any(test, target_os = "macos")), allow(dead_code))]
pub(crate) fn build_macos_application_handle(
    bundle_identifier: Option<&str>,
    process_id: Option<i32>,
) -> Option<String> {
    trim_non_empty(bundle_identifier)
        .map(|bundle_identifier| format!("bundle:{bundle_identifier}"))
        .or_else(|| {
            process_id
                .filter(|process_id| *process_id > 0)
                .map(|process_id| format!("pid:{process_id}"))
        })
}

#[cfg_attr(not(any(test, target_os = "macos")), allow(dead_code))]
pub(crate) fn build_macos_focus_handle(
    application_handle: Option<&str>,
    window_title: Option<&str>,
) -> Option<String> {
    let application_handle = trim_non_empty(application_handle)?;
    let window_title = normalize_window_title(window_title)?;
    Some(format!("{application_handle}#window:{window_title}"))
}

fn build_insert_session(
    owner: InsertSessionOwner,
    target: Option<InsertTargetIdentity>,
) -> InsertSession {
    let started_at_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0);
    InsertSession {
        owner,
        target,
        started_at_ms,
    }
}

pub(crate) fn derive_focus_target(window: &ForegroundWindowInfo) -> Option<InsertTargetIdentity> {
    derive_insert_target_identity(
        window.focus_handle.as_deref(),
        "focus",
        InsertTargetStrength::Strong,
    )
    .or_else(|| {
        derive_insert_target_identity(
            window.window_handle.as_deref(),
            "window",
            InsertTargetStrength::Strong,
        )
    })
    .or_else(|| {
        derive_insert_target_identity(
            window.process_name.as_deref(),
            "process",
            InsertTargetStrength::Weak,
        )
    })
}

pub(crate) fn active_insert_session(
    state: &ShortcutGlobalState,
) -> Result<Option<InsertSession>, String> {
    Ok(state
        .active_insert_session
        .lock()
        .map_err(|e| format!("Failed to lock insert session: {}", e))?
        .clone())
}

pub(crate) fn begin_insert_session(
    state: &ShortcutGlobalState,
    owner: InsertSessionOwner,
    target: Option<InsertTargetIdentity>,
) -> Result<(), String> {
    *state
        .active_insert_session
        .lock()
        .map_err(|e| format!("Failed to lock insert session: {}", e))? =
        Some(build_insert_session(owner, target));
    Ok(())
}

pub(crate) fn clear_insert_session(
    state: &ShortcutGlobalState,
    owner: InsertSessionOwner,
) -> Result<(), String> {
    let mut guard = state
        .active_insert_session
        .lock()
        .map_err(|e| format!("Failed to lock insert session: {}", e))?;
    if guard.as_ref().map(|session| session.owner) == Some(owner) {
        *guard = None;
    }
    Ok(())
}

pub(crate) fn set_main_window_visibility(
    state: &ShortcutGlobalState,
    visible: bool,
) -> Result<(), String> {
    *state
        .is_window_visible
        .lock()
        .map_err(|e| format!("Failed to lock is_window_visible: {}", e))? = visible;
    Ok(())
}

pub(crate) fn end_main_window_input_flow(state: &ShortcutGlobalState) -> Result<(), String> {
    set_main_window_visibility(state, false)?;
    clear_insert_session(state, InsertSessionOwner::MainWindow)
}

pub(crate) fn ensure_insert_session_available(
    state: &ShortcutGlobalState,
    owner: InsertSessionOwner,
) -> Result<(), String> {
    let active_session = active_insert_session(state)?;
    match active_session {
        Some(session) if session.owner != owner => Err(match owner {
            InsertSessionOwner::MainWindow => MAIN_WINDOW_INSERT_CONFLICT_MESSAGE.to_string(),
            InsertSessionOwner::DirectInsert => DIRECT_INSERT_CONFLICT_MESSAGE.to_string(),
        }),
        _ => Ok(()),
    }
}

pub(crate) struct InsertSessionGuard<'a> {
    state: &'a ShortcutGlobalState,
    owner: InsertSessionOwner,
}

fn prepare_insert_session(
    state: &ShortcutGlobalState,
    owner: InsertSessionOwner,
) -> Result<(), String> {
    if owner == InsertSessionOwner::DirectInsert {
        let active_session = active_insert_session(state)?;
        if matches!(
            active_session,
            Some(InsertSession {
                owner: InsertSessionOwner::MainWindow,
                ..
            })
        ) {
            end_main_window_input_flow(state)?;
        }
    }

    ensure_insert_session_available(state, owner)
}

impl<'a> InsertSessionGuard<'a> {
    pub(crate) fn new(
        state: &'a ShortcutGlobalState,
        owner: InsertSessionOwner,
        target: Option<InsertTargetIdentity>,
    ) -> Result<Self, String> {
        prepare_insert_session(state, owner)?;
        begin_insert_session(state, owner, target)?;
        Ok(Self { state, owner })
    }
}

impl Drop for InsertSessionGuard<'_> {
    fn drop(&mut self) {
        let _ = clear_insert_session(self.state, self.owner);
    }
}

#[cfg_attr(not(any(test, target_os = "macos")), allow(dead_code))]
pub(crate) fn foreground_matches_previous_window(
    previous_window: &ForegroundWindowInfo,
    current_window: &ForegroundWindowInfo,
) -> bool {
    let expected_focus_handle = trim_non_empty(previous_window.focus_handle.as_deref());
    let expected_window_handle = trim_non_empty(previous_window.window_handle.as_deref());

    if let Some(expected_focus_handle) = expected_focus_handle {
        if let Some(current_focus_handle) = trim_non_empty(current_window.focus_handle.as_deref()) {
            return current_focus_handle == expected_focus_handle;
        }
    }

    let Some(expected_window_handle) = expected_window_handle else {
        return false;
    };

    trim_non_empty(current_window.window_handle.as_deref())
        .map(|current_window_handle| current_window_handle == expected_window_handle)
        .unwrap_or(false)
}

pub(crate) fn previous_window_has_strong_target(
    state: &ShortcutGlobalState,
) -> Result<bool, String> {
    let guard = state
        .previous_window
        .lock()
        .map_err(|e| format!("Failed to lock previous window: {}", e))?;
    Ok(guard
        .as_ref()
        .and_then(derive_focus_target)
        .map(|target| target.is_strong())
        .unwrap_or(false))
}
