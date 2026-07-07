use serde::{Deserialize, Serialize};

pub use crate::insert_coordinator::ShortcutGlobalState;
use crate::ErrorContext;

pub(crate) const DIRECT_INSERT_CONFLICT_MESSAGE: &str =
    "Main window input flow is active. Finish or cancel it, then re-enter the *-, -- or =- trigger.";
pub(crate) const MAIN_WINDOW_INSERT_CONFLICT_MESSAGE: &str =
    "Direct Insert is active in another window. Re-trigger insertion after the current *-/--/=- flow finishes.";

/// Information about the foreground window.
///
/// `window_id` is a stable OS-provided window identifier used for identity
/// comparison across Phase 1 → Phase 2 (P1-3 fix):
/// - macOS: `kCGWindowNumber` (per-window integer, stable for window lifetime)
/// - Windows: `None` (Windows uses HWND in `window_handle` for the same purpose)
///
/// `window_title` is mutable display text and must NOT be used for identity
/// comparison — it changes on save, dirty marker, tab switch, navigation, etc.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ForegroundWindowInfo {
    pub window_title: Option<String>,
    pub process_name: Option<String>,
    pub window_handle: Option<String>,
    pub focus_handle: Option<String>,
    pub window_id: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum InsertSessionOwner {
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
pub enum InsertTargetStrength {
    Strong,
    Weak,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InsertTargetIdentity {
    pub key: String,
    pub strength: InsertTargetStrength,
}

impl InsertTargetIdentity {
    pub(crate) fn is_strong(&self) -> bool {
        matches!(self.strength, InsertTargetStrength::Strong)
    }
}

#[cfg_attr(not(any(test, target_os = "macos")), allow(dead_code))]
pub(crate) fn trim_non_empty(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToString::to_string)
}

#[cfg_attr(not(any(test, target_os = "macos")), allow(dead_code))]
pub fn normalize_window_title(value: Option<&str>) -> Option<String> {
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
    window_id: Option<u32>,
) -> Option<String> {
    let application_handle = trim_non_empty(application_handle)?;
    let window_id = window_id?;
    Some(format!("{application_handle}#wid:{window_id}"))
}

pub(crate) fn build_insert_session(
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

pub(crate) fn lock_active_session(
    state: &ShortcutGlobalState,
) -> Result<std::sync::MutexGuard<'_, Option<InsertSession>>, String> {
    state
        .active_insert_session
        .lock()
        .context("Failed to lock insert session")
}

pub(crate) fn active_insert_session(
    state: &ShortcutGlobalState,
) -> Result<Option<InsertSession>, String> {
    Ok(lock_active_session(state)?.clone())
}

pub(crate) fn begin_insert_session(
    state: &ShortcutGlobalState,
    owner: InsertSessionOwner,
    target: Option<InsertTargetIdentity>,
) -> Result<(), String> {
    *lock_active_session(state)? = Some(build_insert_session(owner, target));
    Ok(())
}

/// Atomically check session availability and begin a new session under a
/// single lock, eliminating the TOCTOU window between
/// [`ensure_insert_session_available`] and [`begin_insert_session`].
///
/// This is the session-acquisition primitive used by
/// [`InsertSessionGuard::new`] to prevent two concurrent callers from
/// both passing the availability check and then overwriting each other's
/// session.
pub(crate) fn begin_insert_session_atomic(
    state: &ShortcutGlobalState,
    owner: InsertSessionOwner,
    target: Option<InsertTargetIdentity>,
) -> Result<(), String> {
    let mut guard = lock_active_session(state)?;
    if let Some(session) = guard.as_ref() {
        if session.owner != owner {
            return Err(match owner {
                InsertSessionOwner::MainWindow => MAIN_WINDOW_INSERT_CONFLICT_MESSAGE.to_string(),
                InsertSessionOwner::DirectInsert => DIRECT_INSERT_CONFLICT_MESSAGE.to_string(),
            });
        }
    }
    *guard = Some(build_insert_session(owner, target));
    Ok(())
}

pub(crate) fn clear_insert_session(
    state: &ShortcutGlobalState,
    owner: InsertSessionOwner,
) -> Result<(), String> {
    let mut guard = lock_active_session(state)?;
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
        .context("Failed to lock is_window_visible")? = visible;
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

pub struct InsertSessionGuard<'a> {
    state: &'a ShortcutGlobalState,
    owner: InsertSessionOwner,
}

impl<'a> InsertSessionGuard<'a> {
    pub fn new(
        state: &'a ShortcutGlobalState,
        owner: InsertSessionOwner,
        target: Option<InsertTargetIdentity>,
    ) -> Result<Self, String> {
        // Atomically check session availability and begin the session under a
        // single lock.  This eliminates the TOCTOU race where two concurrent
        // callers could both pass `ensure_insert_session_available` and then
        // both call `begin_insert_session`, overwriting each other's session.
        //
        // Symmetric session conflict resolution: neither owner force-ends the
        // other's active session.  Both directions return a conflict error so
        // the caller can surface it to the user.
        begin_insert_session_atomic(state, owner, target)?;
        Ok(Self { state, owner })
    }
}

impl Drop for InsertSessionGuard<'_> {
    fn drop(&mut self) {
        let _ = clear_insert_session(self.state, self.owner);
    }
}

#[cfg_attr(not(any(test, target_os = "macos")), allow(dead_code))]
pub(crate) fn foreground_matches_target_window(
    target_window: &ForegroundWindowInfo,
    current_window: &ForegroundWindowInfo,
) -> bool {
    let expected_focus_handle = trim_non_empty(target_window.focus_handle.as_deref());
    let expected_window_handle = trim_non_empty(target_window.window_handle.as_deref());

    if let Some(expected_focus_handle) = expected_focus_handle {
        if let Some(current_focus_handle) = trim_non_empty(current_window.focus_handle.as_deref()) {
            if current_focus_handle == expected_focus_handle {
                return true;
            }
            // ponytail: window-level mismatch falls through to app-level
            // comparison. macOS restore_focus_to_target_window activates the
            // application (NSRunningApplication activateWithOptions), not a
            // specific window, and the paste (osascript Cmd+V) targets the
            // frontmost app — so app-level identity is the correct validation
            // granularity. A hard false here makes restore_focus_and_backspace
            // skip backspace (trigger prefix left behind) whenever the target
            // app's frontmost window differs from trigger time.
        }
    }

    let Some(expected_window_handle) = expected_window_handle else {
        return false;
    };

    trim_non_empty(current_window.window_handle.as_deref())
        .map(|current_window_handle| current_window_handle == expected_window_handle)
        .unwrap_or(false)
}

pub(crate) fn target_window_has_strong_target(state: &ShortcutGlobalState) -> Result<bool, String> {
    let guard = state
        .target_window
        .lock()
        .context("Failed to lock target window")?;
    Ok(guard
        .as_ref()
        .and_then(derive_focus_target)
        .map(|target| target.is_strong())
        .unwrap_or(false))
}
