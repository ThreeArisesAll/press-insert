use serde::{Deserialize, Serialize};

pub use crate::insert_coordinator::ShortcutGlobalState;
use crate::ErrorContext;

pub(crate) const DIRECT_INSERT_CONFLICT_MESSAGE: &str =
    "Main window input flow is active. Finish or cancel it, then re-enter the *-, -- or =- trigger.";
pub(crate) const MAIN_WINDOW_INSERT_CONFLICT_MESSAGE: &str =
    "Direct Insert is active in another window. Re-trigger insertion after the current *-/--/=- flow finishes.";

/// Information about the foreground window.
///
/// `focus_handle` carries the stable OS-provided window identifier used for
/// identity comparison across Phase 1 → Phase 2. macOS encodes
/// `kCGWindowNumber`; Windows uses HWND handles.
///
/// `window_title` is mutable display text and must NOT be used for identity
/// comparison — it changes on save, dirty marker, tab switch, navigation, etc.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ForegroundWindowInfo {
    pub window_title: Option<String>,
    pub process_name: Option<String>,
    pub window_handle: Option<String>,
    pub focus_handle: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum InsertSessionOwner {
    MainWindow,
    DirectInsert,
    Dictation,
}

pub(crate) fn trim_non_empty(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToString::to_string)
}

pub fn normalize_window_title(value: Option<&str>) -> Option<String> {
    // ponytail: split_whitespace never yields empty segments, so no filter needed.
    let collapsed = value?.split_whitespace().collect::<Vec<_>>().join(" ");
    trim_non_empty(Some(collapsed.as_str()))
}

#[cfg(any(test, target_os = "macos"))]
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

#[cfg(any(test, target_os = "macos"))]
pub(crate) fn build_macos_focus_handle(
    application_handle: Option<&str>,
    window_id: Option<u32>,
) -> Option<String> {
    let application_handle = trim_non_empty(application_handle)?;
    let window_id = window_id?;
    Some(format!("{application_handle}#wid:{window_id}"))
}

pub(crate) fn lock_active_session(
    state: &ShortcutGlobalState,
) -> Result<std::sync::MutexGuard<'_, Option<InsertSessionOwner>>, String> {
    state
        .active_insert_session
        .lock()
        .context("Failed to lock insert session")
}

/// Atomically check session availability and begin a new session under a
/// single lock, eliminating the TOCTOU window that a separate check-then-set
/// pair would leave open.
///
/// This is the session-acquisition primitive used by
/// [`InsertSessionGuard::new`] to prevent two concurrent callers from
/// both passing the availability check and then overwriting each other's
/// session.
pub(crate) fn begin_insert_session_atomic(
    state: &ShortcutGlobalState,
    owner: InsertSessionOwner,
) -> Result<(), String> {
    let mut guard = lock_active_session(state)?;
    if let Some(active_owner) = guard.as_ref() {
        if *active_owner != owner || owner == InsertSessionOwner::Dictation {
            return Err(
                if *active_owner == InsertSessionOwner::Dictation
                    || owner == InsertSessionOwner::Dictation
                {
                    "Another insertion is active. Retry after it finishes.".to_string()
                } else {
                    match owner {
                        InsertSessionOwner::MainWindow => {
                            MAIN_WINDOW_INSERT_CONFLICT_MESSAGE.to_string()
                        }
                        InsertSessionOwner::DirectInsert => {
                            DIRECT_INSERT_CONFLICT_MESSAGE.to_string()
                        }
                        InsertSessionOwner::Dictation => unreachable!(),
                    }
                },
            );
        }
    }
    *guard = Some(owner);
    Ok(())
}

pub(crate) fn clear_insert_session(
    state: &ShortcutGlobalState,
    owner: InsertSessionOwner,
) -> Result<(), String> {
    let mut guard = lock_active_session(state)?;
    if guard.as_ref().copied() == Some(owner) {
        *guard = None;
    }
    Ok(())
}

pub(crate) fn end_main_window_input_flow(state: &ShortcutGlobalState) -> Result<(), String> {
    clear_insert_session(state, InsertSessionOwner::MainWindow)
}

pub struct InsertSessionGuard<'a> {
    state: &'a ShortcutGlobalState,
    owner: InsertSessionOwner,
}

impl<'a> InsertSessionGuard<'a> {
    pub fn new(state: &'a ShortcutGlobalState, owner: InsertSessionOwner) -> Result<Self, String> {
        // Atomically check session availability and begin the session under a
        // single lock.  This eliminates the TOCTOU race where two concurrent
        // callers could both pass the availability check and then both write,
        // overwriting each other's session.
        //
        // Symmetric session conflict resolution: neither owner force-ends the
        // other's active session.  Both directions return a conflict error so
        // the caller can surface it to the user.
        begin_insert_session_atomic(state, owner)?;
        Ok(Self { state, owner })
    }
}

impl Drop for InsertSessionGuard<'_> {
    fn drop(&mut self) {
        let _ = clear_insert_session(self.state, self.owner);
    }
}

#[cfg(any(test, target_os = "macos"))]
pub(crate) fn foreground_matches_target_application(
    target_application: &ForegroundWindowInfo,
    current_window: &ForegroundWindowInfo,
) -> bool {
    let expected_focus_handle = trim_non_empty(target_application.focus_handle.as_deref());
    let expected_window_handle = trim_non_empty(target_application.window_handle.as_deref());

    if let Some(expected_focus_handle) = expected_focus_handle {
        if let Some(current_focus_handle) = trim_non_empty(current_window.focus_handle.as_deref()) {
            if current_focus_handle == expected_focus_handle {
                return true;
            }
            // ponytail: window-level mismatch falls through to app-level
            // comparison. macOS restore_focus_to_target_application activates the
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

#[cfg(test)]
mod dictation_tests {
    use super::*;

    #[test]
    fn dictation_excludes_both_insert_flows_and_cannot_reenter() {
        let state = ShortcutGlobalState::new();
        let guard = InsertSessionGuard::new(&state, InsertSessionOwner::Dictation).unwrap();
        for owner in [
            InsertSessionOwner::MainWindow,
            InsertSessionOwner::DirectInsert,
            InsertSessionOwner::Dictation,
        ] {
            assert!(InsertSessionGuard::new(&state, owner).is_err());
        }
        drop(guard);
        for owner in [
            InsertSessionOwner::MainWindow,
            InsertSessionOwner::DirectInsert,
        ] {
            let other = InsertSessionGuard::new(&state, owner).unwrap();
            assert!(InsertSessionGuard::new(&state, InsertSessionOwner::Dictation).is_err());
            drop(other);
        }
        assert!(InsertSessionGuard::new(&state, InsertSessionOwner::Dictation).is_ok());
    }
}
