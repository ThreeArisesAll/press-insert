//! Insert flow coordinator — session and window state for the insert pipeline.

use std::sync::Mutex;

use crate::insert_session::{clear_insert_session, ForegroundWindowInfo, InsertSessionOwner};

/// Global state for the insert pipeline — session, window, and previous-window
/// tracking. Registered as a Tauri managed state.
pub struct ShortcutGlobalState {
    /// Active insert session (if any).
    pub(crate) active_insert_session: Mutex<Option<InsertSessionOwner>>,
    /// Previously focused window (paste target).
    pub(crate) target_application: Mutex<Option<ForegroundWindowInfo>>,
}

impl Default for ShortcutGlobalState {
    fn default() -> Self {
        Self::new()
    }
}

impl ShortcutGlobalState {
    pub fn new() -> Self {
        Self {
            active_insert_session: Mutex::new(None),
            target_application: Mutex::new(None),
        }
    }

    /// Cancel Quick/Direct Insert — used by their panic recovery paths.
    /// Dictation keeps ownership until its guarded streaming consumer exits.
    pub fn cancel(&self) {
        let _ = clear_insert_session(self, InsertSessionOwner::DirectInsert);
        let _ = clear_insert_session(self, InsertSessionOwner::MainWindow);
    }

    // ── Target application ───────────────────────────────────────────────

    pub fn set_target_application(&self, window: Option<ForegroundWindowInfo>) {
        *self
            .target_application
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = window;
    }

    pub fn target_application_snapshot(&self) -> Option<ForegroundWindowInfo> {
        self.target_application
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }
}
