use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tokio::sync::{Mutex as AsyncMutex, MutexGuard as AsyncMutexGuard};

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

/// The most recent valid external target and its current insertion claim are
/// kept under one lock so a rejected trigger cannot replace another flow's
/// target between its availability check and target update.
#[derive(Default)]
struct InsertSessionState {
    active: Option<ActiveInsertSession>,
    target_application: Option<ForegroundWindowInfo>,
    next_lease_id: u64,
}

struct ActiveInsertSession {
    lease_id: u64,
    owner: InsertSessionOwner,
    main_window_open: bool,
    activating: bool,
    executing: bool,
}

/// Shared insertion state registered with Tauri.
pub struct ShortcutGlobalState {
    state: Mutex<InsertSessionState>,
    main_window_transition: AsyncMutex<()>,
}

impl Default for ShortcutGlobalState {
    fn default() -> Self {
        Self::new()
    }
}

impl ShortcutGlobalState {
    pub fn new() -> Self {
        Self {
            state: Mutex::new(InsertSessionState::default()),
            main_window_transition: AsyncMutex::new(()),
        }
    }

    /// Serialize native main-window transitions with their session updates.
    /// Keep this separate from `state` so window APIs never run under the
    /// insertion state lock.
    pub(crate) async fn lock_main_window_transition(&self) -> AsyncMutexGuard<'_, ()> {
        self.main_window_transition.lock().await
    }

    /// Explicit target capture used by native window-show paths and desktop
    /// test setup. Active Direct Insert and dictation keep their own target.
    pub fn set_target_application(&self, window: Option<ForegroundWindowInfo>) {
        let mut state = self.state.lock().unwrap_or_else(|error| error.into_inner());
        if !matches!(
            state.active.as_ref().map(|active| active.owner),
            Some(InsertSessionOwner::DirectInsert | InsertSessionOwner::Dictation)
        ) {
            state.target_application = window;
        }
    }

    pub fn target_application_snapshot(&self) -> Option<ForegroundWindowInfo> {
        self.state
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .target_application
            .clone()
    }

    /// Apply one foreground observation using the same lock as session claims.
    /// Invalid or app-owned observations never replace a valid target.
    pub(crate) fn update_target_application(
        &self,
        observed: ForegroundWindowInfo,
        is_valid_external: bool,
    ) -> ForegroundWindowInfo {
        let mut state = self.state.lock().unwrap_or_else(|error| error.into_inner());
        let insertion_blocks_tracking = matches!(
            state.active.as_ref().map(|active| active.owner),
            Some(InsertSessionOwner::DirectInsert | InsertSessionOwner::Dictation)
        );
        if is_valid_external && !insertion_blocks_tracking {
            state.target_application = Some(observed.clone());
            observed
        } else {
            state.target_application.clone().unwrap_or(observed)
        }
    }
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

fn conflict_message(active: InsertSessionOwner, requested: InsertSessionOwner) -> String {
    if active == requested
        || active == InsertSessionOwner::Dictation
        || requested == InsertSessionOwner::Dictation
    {
        "Another insertion is active. Retry after it finishes.".to_string()
    } else {
        match requested {
            InsertSessionOwner::MainWindow => MAIN_WINDOW_INSERT_CONFLICT_MESSAGE.to_string(),
            InsertSessionOwner::DirectInsert => DIRECT_INSERT_CONFLICT_MESSAGE.to_string(),
            InsertSessionOwner::Dictation => unreachable!(),
        }
    }
}

fn next_lease_id(state: &mut InsertSessionState) -> u64 {
    state.next_lease_id += 1;
    state.next_lease_id
}

/// Records whether a window activation actually created a new reservation.
/// A failed repeated activation must never roll back a prior live flow.
#[derive(Clone, Copy)]
pub(crate) struct MainWindowFlowStart {
    lease_id: u64,
    newly_created: bool,
}

pub(crate) fn begin_main_window_input_flow(
    state: &ShortcutGlobalState,
) -> Result<MainWindowFlowStart, String> {
    let mut state = state
        .state
        .lock()
        .map_err(|_| "Failed to lock insert session")?;
    if let Some(active) = state.active.as_ref() {
        if active.owner == InsertSessionOwner::MainWindow
            && active.main_window_open
            && !active.activating
            && !active.executing
        {
            return Ok(MainWindowFlowStart {
                lease_id: active.lease_id,
                newly_created: false,
            });
        }
        return Err(conflict_message(
            active.owner,
            InsertSessionOwner::MainWindow,
        ));
    }

    let lease_id = next_lease_id(&mut state);
    state.active = Some(ActiveInsertSession {
        lease_id,
        owner: InsertSessionOwner::MainWindow,
        main_window_open: true,
        activating: true,
        executing: false,
    });
    Ok(MainWindowFlowStart {
        lease_id,
        newly_created: true,
    })
}

/// Publish a newly opened input flow only after the native window activation
/// succeeds. Other activations cannot reuse a reservation still being opened.
pub(crate) fn commit_main_window_input_flow(
    state: &ShortcutGlobalState,
    start: MainWindowFlowStart,
) -> Result<(), String> {
    if !start.newly_created {
        return Ok(());
    }
    let mut state = state
        .state
        .lock()
        .map_err(|_| "Failed to lock insert session")?;
    if let Some(active) = state.active.as_mut() {
        if active.lease_id == start.lease_id {
            active.activating = false;
        }
    }
    Ok(())
}

pub(crate) fn rollback_main_window_input_flow(
    state: &ShortcutGlobalState,
    start: MainWindowFlowStart,
) -> Result<(), String> {
    if !start.newly_created {
        return Ok(());
    }
    let mut state = state
        .state
        .lock()
        .map_err(|_| "Failed to lock insert session")?;
    if matches!(state.active.as_ref(), Some(active) if active.lease_id == start.lease_id && active.activating && !active.executing)
    {
        state.active = None;
    }
    Ok(())
}

/// Release the window's reservation. If a paste is underway its guard keeps
/// the claim until paste and cleanup finish.
pub(crate) fn end_main_window_input_flow(state: &ShortcutGlobalState) -> Result<(), String> {
    let mut state = state
        .state
        .lock()
        .map_err(|_| "Failed to lock insert session")?;
    if let Some(active) = state.active.as_mut() {
        if active.owner == InsertSessionOwner::MainWindow {
            active.main_window_open = false;
            if !active.executing {
                state.active = None;
            }
        }
    }
    Ok(())
}

pub struct InsertSessionGuard<'a> {
    state: &'a ShortcutGlobalState,
    lease_id: u64,
}

impl<'a> InsertSessionGuard<'a> {
    pub fn new(state: &'a ShortcutGlobalState, owner: InsertSessionOwner) -> Result<Self, String> {
        Self::new_with_target(state, owner).map(|(guard, _)| guard)
    }

    /// Claim insertion and freeze the latest external target in one operation.
    pub(crate) fn new_with_target(
        state: &'a ShortcutGlobalState,
        owner: InsertSessionOwner,
    ) -> Result<(Self, Option<ForegroundWindowInfo>), String> {
        let mut locked = state
            .state
            .lock()
            .map_err(|_| "Failed to lock insert session")?;
        let lease_id = if let Some(active) = locked.active.as_mut() {
            if owner == InsertSessionOwner::MainWindow
                && active.owner == InsertSessionOwner::MainWindow
                && active.main_window_open
                && !active.activating
                && !active.executing
            {
                active.executing = true;
                active.lease_id
            } else {
                return Err(conflict_message(active.owner, owner));
            }
        } else {
            let lease_id = next_lease_id(&mut locked);
            locked.active = Some(ActiveInsertSession {
                lease_id,
                owner,
                main_window_open: false,
                activating: false,
                executing: true,
            });
            lease_id
        };
        let target = locked.target_application.clone();
        Ok((Self { state, lease_id }, target))
    }
}

impl Drop for InsertSessionGuard<'_> {
    fn drop(&mut self) {
        let mut state = self
            .state
            .state
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if let Some(active) = state.active.as_mut() {
            if active.lease_id == self.lease_id {
                active.executing = false;
                if !active.main_window_open {
                    state.active = None;
                }
            }
        }
    }
}

#[cfg(any(test, target_os = "macos", target_os = "windows"))]
pub(crate) fn foreground_matches_target_application(
    target_application: &ForegroundWindowInfo,
    current_window: &ForegroundWindowInfo,
) -> bool {
    let expected_focus_handle = trim_non_empty(target_application.focus_handle.as_deref());
    let expected_window_handle = trim_non_empty(target_application.window_handle.as_deref());

    if let Some(expected_focus_handle) = expected_focus_handle {
        // A captured window identity must still match before any native input.
        // App activation alone cannot confirm which document is frontmost.
        return trim_non_empty(current_window.focus_handle.as_deref())
            .map(|current_focus_handle| current_focus_handle == expected_focus_handle)
            .unwrap_or(false);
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

    fn target(handle: &str) -> ForegroundWindowInfo {
        ForegroundWindowInfo {
            window_title: None,
            process_name: None,
            window_handle: Some(handle.to_string()),
            focus_handle: None,
        }
    }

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

    #[test]
    fn direct_insert_cannot_reenter_and_denied_observation_preserves_target() {
        let state = ShortcutGlobalState::new();
        state.set_target_application(Some(target("app-a")));

        let guard = InsertSessionGuard::new(&state, InsertSessionOwner::DirectInsert).unwrap();
        assert!(InsertSessionGuard::new(&state, InsertSessionOwner::DirectInsert).is_err());
        let observed = state.update_target_application(target("app-b"), true);
        assert_eq!(observed.window_handle.as_deref(), Some("app-a"));
        state.set_target_application(Some(target("app-c")));
        assert_eq!(
            state
                .target_application_snapshot()
                .unwrap()
                .window_handle
                .as_deref(),
            Some("app-a")
        );

        drop(guard);
        assert!(InsertSessionGuard::new(&state, InsertSessionOwner::DirectInsert).is_ok());
    }

    #[test]
    fn main_window_tracks_target_then_freezes_it_when_execution_starts() {
        let state = ShortcutGlobalState::new();
        let start = begin_main_window_input_flow(&state).unwrap();
        commit_main_window_input_flow(&state, start).unwrap();
        state.update_target_application(target("app-a"), true);
        state.update_target_application(target("app-b"), true);

        let (guard, frozen_target) =
            InsertSessionGuard::new_with_target(&state, InsertSessionOwner::MainWindow).unwrap();
        assert_eq!(
            frozen_target.unwrap().window_handle.as_deref(),
            Some("app-b")
        );
        assert!(InsertSessionGuard::new(&state, InsertSessionOwner::MainWindow).is_err());
        assert!(InsertSessionGuard::new(&state, InsertSessionOwner::DirectInsert).is_err());

        // A later observation changes the next target, not this execution's
        // immutable snapshot.
        state.update_target_application(target("app-c"), true);
        end_main_window_input_flow(&state).unwrap();
        assert!(InsertSessionGuard::new(&state, InsertSessionOwner::DirectInsert).is_err());
        drop(guard);
        assert!(InsertSessionGuard::new(&state, InsertSessionOwner::DirectInsert).is_ok());
    }

    #[test]
    fn early_main_window_insert_error_keeps_open_window_reservation() {
        let state = ShortcutGlobalState::new();
        let start = begin_main_window_input_flow(&state).unwrap();
        commit_main_window_input_flow(&state, start).unwrap();

        let guard = InsertSessionGuard::new(&state, InsertSessionOwner::MainWindow).unwrap();
        drop(guard);
        assert!(InsertSessionGuard::new(&state, InsertSessionOwner::DirectInsert).is_err());

        let retry = InsertSessionGuard::new(&state, InsertSessionOwner::MainWindow).unwrap();
        end_main_window_input_flow(&state).unwrap();
        drop(retry);
        assert!(InsertSessionGuard::new(&state, InsertSessionOwner::DirectInsert).is_ok());
    }

    #[test]
    fn failed_repeated_activation_and_late_rollback_do_not_release_current_flow() {
        let state = ShortcutGlobalState::new();
        let first = begin_main_window_input_flow(&state).unwrap();
        commit_main_window_input_flow(&state, first).unwrap();
        let repeated = begin_main_window_input_flow(&state).unwrap();
        rollback_main_window_input_flow(&state, repeated).unwrap();
        assert!(InsertSessionGuard::new(&state, InsertSessionOwner::DirectInsert).is_err());

        end_main_window_input_flow(&state).unwrap();
        let next = begin_main_window_input_flow(&state).unwrap();
        commit_main_window_input_flow(&state, next).unwrap();
        rollback_main_window_input_flow(&state, first).unwrap();
        assert!(InsertSessionGuard::new(&state, InsertSessionOwner::DirectInsert).is_err());
    }

    #[test]
    fn closing_main_window_during_execution_keeps_claim_until_guard_drops() {
        let state = ShortcutGlobalState::new();
        let start = begin_main_window_input_flow(&state).unwrap();
        commit_main_window_input_flow(&state, start).unwrap();
        let guard = InsertSessionGuard::new(&state, InsertSessionOwner::MainWindow).unwrap();
        end_main_window_input_flow(&state).unwrap();
        assert!(InsertSessionGuard::new(&state, InsertSessionOwner::Dictation).is_err());
        drop(guard);
        assert!(InsertSessionGuard::new(&state, InsertSessionOwner::Dictation).is_ok());
    }

    #[test]
    fn concurrent_activation_cannot_reuse_uncommitted_reservation() {
        use std::sync::{Arc, Barrier};

        let state = Arc::new(ShortcutGlobalState::new());
        let started = Arc::new(Barrier::new(2));
        let finish = Arc::new(Barrier::new(2));
        let worker = {
            let state = Arc::clone(&state);
            let started = Arc::clone(&started);
            let finish = Arc::clone(&finish);
            std::thread::spawn(move || {
                let start = begin_main_window_input_flow(&state).unwrap();
                started.wait();
                finish.wait();
                rollback_main_window_input_flow(&state, start).unwrap();
            })
        };

        started.wait();
        assert!(begin_main_window_input_flow(&state).is_err());
        finish.wait();
        worker.join().unwrap();

        let retry = begin_main_window_input_flow(&state).unwrap();
        commit_main_window_input_flow(&state, retry).unwrap();
        assert!(begin_main_window_input_flow(&state).is_ok());
    }
}

#[cfg(test)]
mod regression_tests {
    use super::*;
    #[test]
    fn regression_same_app_different_window_must_not_match() {
        let target = ForegroundWindowInfo {
            window_title: Some("Document A".into()),
            process_name: None,
            window_handle: Some("bundle:com.apple.TextEdit".into()),
            focus_handle: Some("bundle:com.apple.TextEdit#wid:42".into()),
        };
        let mut current = target.clone();
        current.window_title = Some("Document B".into());
        current.focus_handle = Some("bundle:com.apple.TextEdit#wid:99".into());
        assert!(
            !foreground_matches_target_application(&target, &current),
            "different native window IDs must prevent paste/backspace to Document B"
        );
        current.focus_handle = None;
        assert!(!foreground_matches_target_application(&target, &current));
        current.focus_handle = Some("   ".into());
        assert!(!foreground_matches_target_application(&target, &current));
        current.focus_handle = target.focus_handle.clone();
        assert!(foreground_matches_target_application(&target, &current));
    }
}
