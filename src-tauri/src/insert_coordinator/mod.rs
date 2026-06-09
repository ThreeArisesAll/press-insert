//! Insert flow coordinator — explicit state machine for the end-to-end
//! insert pipeline.
//!
//! Inspired by OpenLess's `coordinator/` pattern, this module consolidates
//! the insert session state, phase tracking, and flow orchestration into
//! a single Coordinator struct.
//!
//! ## State transitions
//!
//! ```text
//! Idle → PreparingClipboard → WaitingClipboardReady → PreparingFocus
//!      → Inserting → Restoring → Idle
//!
//! Any phase → Cancelled → Idle
//! Any phase → Error → Idle
//! ```
//!
//! ## Architecture
//!
//! `InsertCoordinator` holds all mutable state previously scattered across
//! `ShortcutGlobalState`'s individual Mutex fields. It provides:
//! - Explicit [`InsertPhase`] tracking with Tauri event emission
//! - Unified session management (replaces `insert_session.rs` functions)
//! - Phase-aware error recovery
//!
//! `ShortcutGlobalState` is now a thin newtype wrapper around `InsertCoordinator`,
//! providing backward compatibility with Tauri's `State<>` injection.

#[cfg(test)]
mod tests;

use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::Emitter;

use crate::insert_session::{
    build_insert_session, clear_insert_session, derive_focus_target, ensure_insert_session_available,
    InsertSession, InsertSessionOwner, InsertTargetIdentity, ForegroundWindowInfo,
};
use crate::ErrorContext;

/// Insert flow phase — explicit state machine for tracking where in the
/// insert pipeline we currently are.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum InsertPhase {
    /// No insert in progress.
    Idle,
    /// Writing content to the system clipboard.
    PreparingClipboard,
    /// Polling until clipboard content is confirmed ready.
    WaitingClipboardReady,
    /// Hiding main window and restoring focus to target app.
    PreparingFocus,
    /// Simulating paste keystroke(s).
    Inserting,
    /// Restoring window state and clipboard monitoring.
    Restoring,
    /// Insert was cancelled by user or system.
    Cancelled,
    /// An error occurred during insert.
    Error,
}

/// Payload emitted with `insert_coordinator:phase_changed` events.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct InsertPhaseEvent {
    pub(crate) phase: InsertPhase,
    pub(crate) owner: Option<InsertSessionOwner>,
    pub(crate) elapsed_ms: u64,
    pub(crate) detail: Option<String>,
}

/// Insert flow coordinator — the central state holder for the entire
/// insert pipeline.
///
/// Holds all mutable state that was previously in `ShortcutGlobalState`'s
/// individual Mutex fields. Provides phase tracking, session management,
/// and event emission.
pub struct InsertCoordinator {
    /// Current pipeline phase.
    phase: Mutex<InsertPhase>,
    /// Active insert session (if any).
    pub(crate) active_insert_session: Mutex<Option<InsertSession>>,
    /// Previously focused window (paste target).
    pub(crate) previous_window: Mutex<Option<ForegroundWindowInfo>>,
    /// Whether the main window is currently visible.
    pub(crate) is_window_visible: Mutex<bool>,
    /// Timestamp when the current phase began (epoch millis).
    phase_started_at: Mutex<u64>,
    /// AppHandle for emitting Tauri events (set once during app init).
    app_handle: Mutex<Option<tauri::AppHandle>>,
}

impl Default for InsertCoordinator {
    fn default() -> Self {
        Self::new()
    }
}

impl InsertCoordinator {
    pub fn new() -> Self {
        Self {
            phase: Mutex::new(InsertPhase::Idle),
            active_insert_session: Mutex::new(None),
            previous_window: Mutex::new(None),
            is_window_visible: Mutex::new(false),
            phase_started_at: Mutex::new(0),
            app_handle: Mutex::new(None),
        }
    }

    // ── Phase management ──────────────────────────────────────────────

    /// Set the AppHandle for event emission. Call once during app initialization.
    pub fn set_app_handle(&self, handle: tauri::AppHandle) {
        *self.app_handle.lock().unwrap_or_else(|e| e.into_inner()) = Some(handle);
    }

    /// Get the current insert phase.
    pub fn current_phase(&self) -> InsertPhase {
        *self.phase.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Transition to a new phase, recording the timestamp and emitting
    /// a Tauri event if an AppHandle is available.
    fn set_phase(&self, new_phase: InsertPhase, detail: Option<String>) {
        let mut phase = self.phase.lock().unwrap_or_else(|e| e.into_inner());
        let old_phase = *phase;
        if old_phase == new_phase {
            return;
        }
        *phase = new_phase;

        let now_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        let old_started = *self.phase_started_at.lock().unwrap_or_else(|e| e.into_inner());
        let elapsed = now_ms.saturating_sub(old_started);
        *self.phase_started_at.lock().unwrap_or_else(|e| e.into_inner()) = now_ms;

        let owner = self.active_insert_session.lock().unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .map(|s| s.owner);

        tracing::debug!(
            from = ?old_phase,
            to = ?new_phase,
            elapsed_ms = elapsed,
            owner = ?owner,
            detail = ?detail,
            "Insert phase transition"
        );

        // Emit phase change event to frontend listeners
        if let Some(handle) = self.app_handle.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
            let event = InsertPhaseEvent {
                phase: new_phase,
                owner,
                elapsed_ms: elapsed,
                detail,
            };
            if let Err(e) = handle.emit("insert_coordinator:phase_changed", &event) {
                tracing::warn!(error = %e, "Failed to emit phase change event");
            }
        }
    }

    /// Transition to Idle, resetting all phase state.
    pub fn reset_to_idle(&self) {
        self.set_phase(InsertPhase::Idle, None);
    }

    /// Transition to Cancelled, then immediately to Idle.
    pub fn cancel(&self) {
        self.set_phase(InsertPhase::Cancelled, None);
        self.set_phase(InsertPhase::Idle, None);
    }

    /// Transition to Error with a detail message, then to Idle.
    pub fn error(&self, detail: &str) {
        self.set_phase(InsertPhase::Error, Some(detail.to_string()));
        self.set_phase(InsertPhase::Idle, None);
    }

    // ── Phase transition helpers (called by insert flow stages) ───────

    pub fn begin_clipboard_prepare(&self) {
        self.set_phase(InsertPhase::PreparingClipboard, None);
    }

    pub fn begin_clipboard_wait(&self) {
        self.set_phase(InsertPhase::WaitingClipboardReady, None);
    }

    pub fn begin_focus_prepare(&self) {
        self.set_phase(InsertPhase::PreparingFocus, None);
    }

    pub fn begin_inserting(&self) {
        self.set_phase(InsertPhase::Inserting, None);
    }

    pub fn begin_restoring(&self) {
        self.set_phase(InsertPhase::Restoring, None);
    }

    // ── Session management (delegates to insert_session functions) ────
    // These methods are part of the planned migration API (see refactor plan Steps 4+).
    // They will be used as callers transition from standalone functions to coordinator methods.

    /// Ensure no conflicting insert session is active.
    #[allow(dead_code)]
    pub(crate) fn ensure_session_available(&self, owner: InsertSessionOwner) -> Result<(), String> {
        ensure_insert_session_available(self, owner)
    }

    /// Begin a new insert session.
    #[allow(dead_code)]
    pub(crate) fn begin_session(
        &self,
        owner: InsertSessionOwner,
        target: Option<InsertTargetIdentity>,
    ) -> Result<(), String> {
        let mut guard = self.lock_active_session()?;
        *guard = Some(build_insert_session(owner, target));
        Ok(())
    }

    /// Clear the insert session for the given owner.
    pub(crate) fn clear_session(&self, owner: InsertSessionOwner) -> Result<(), String> {
        clear_insert_session(self, owner)
    }

    /// Get the current active session (if any).
    #[allow(dead_code)]
    pub(crate) fn active_session(&self) -> Result<Option<InsertSession>, String> {
        let guard = self.lock_active_session()?;
        Ok(guard.clone())
    }

    #[allow(dead_code)]
    fn lock_active_session(
        &self,
    ) -> Result<std::sync::MutexGuard<'_, Option<InsertSession>>, String> {
        self.active_insert_session
            .lock()
            .context("Failed to lock insert session")
    }

    // ── Window visibility ─────────────────────────────────────────────

    pub fn set_window_visible(&self, visible: bool) -> Result<(), String> {
        *self
            .is_window_visible
            .lock()
            .context("Failed to lock is_window_visible")? = visible;
        Ok(())
    }

    pub fn is_window_visible(&self) -> bool {
        *self.is_window_visible.lock().unwrap_or_else(|e| e.into_inner())
    }

    // ── Previous window ───────────────────────────────────────────────

    pub fn set_previous_window(&self, window: Option<ForegroundWindowInfo>) {
        *self.previous_window.lock().unwrap_or_else(|e| e.into_inner()) = window;
    }

    pub fn previous_window_snapshot(&self) -> Option<ForegroundWindowInfo> {
        self.previous_window.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    // ── Combined operations (convenience wrappers) ────────────────────

    /// End the main window input flow: mark window invisible + clear session.
    pub fn end_main_window_input_flow(&self) -> Result<(), String> {
        self.set_window_visible(false)?;
        self.clear_session(InsertSessionOwner::MainWindow)
    }

    /// Prepare a Direct Insert session, force-ending any active Main Window session.
    #[allow(dead_code)]
    pub(crate) fn prepare_direct_insert_session(
        &self,
        target: Option<InsertTargetIdentity>,
    ) -> Result<(), String> {
        // Direct Insert can force-end an active Main Window session.
        {
            let active = self.active_session()?;
            if matches!(
                active,
                Some(InsertSession {
                    owner: InsertSessionOwner::MainWindow,
                    ..
                })
            ) {
                self.end_main_window_input_flow()?;
            }
        }
        self.ensure_session_available(InsertSessionOwner::DirectInsert)?;
        self.begin_session(InsertSessionOwner::DirectInsert, target)
    }

    /// Check if the previous window has a strong target identity.
    pub fn previous_window_has_strong_target(&self) -> bool {
        let guard = self.previous_window.lock().unwrap_or_else(|e| e.into_inner());
        guard
            .as_ref()
            .and_then(derive_focus_target)
            .map(|t| t.is_strong())
            .unwrap_or(false)
    }
}

/// `ShortcutGlobalState` is a thin newtype wrapper around `InsertCoordinator`.
///
/// This preserves backward compatibility with Tauri's `State<'_, ShortcutGlobalState>`
/// injection while all actual state lives in the Coordinator.
///
/// The `Deref` impl allows existing code that accesses `previous_window` and
/// `is_window_visible` fields to continue working without changes.
pub struct ShortcutGlobalState {
    pub(crate) coordinator: InsertCoordinator,
}

impl std::ops::Deref for ShortcutGlobalState {
    type Target = InsertCoordinator;

    fn deref(&self) -> &Self::Target {
        &self.coordinator
    }
}

impl Default for ShortcutGlobalState {
    fn default() -> Self {
        Self::new()
    }
}

impl ShortcutGlobalState {
    pub fn new() -> Self {
        Self {
            coordinator: InsertCoordinator::new(),
        }
    }
}
