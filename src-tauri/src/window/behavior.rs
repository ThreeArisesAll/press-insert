use serde::{Deserialize, Serialize};
use std::sync::atomic::AtomicBool;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::ErrorContext;

// ============================================================================
// Data Models
// ============================================================================

/// Window behavior mode
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "kebab-case")]
pub enum WindowBehaviorMode {
    /// Standard window behavior while visible
    #[default]
    Normal,
    /// Minimize button sends window to tray
    Minimize,
    /// Always stay on top of other windows
    AlwaysOnTop,
}

impl WindowBehaviorMode {
    /// Convert mode to its kebab-case string representation
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Normal => "normal",
            Self::Minimize => "minimize",
            Self::AlwaysOnTop => "always-on-top",
        }
    }

    /// Parse kebab-case string to mode
    pub fn from_str(s: &str) -> Option<Self> {
        match s {
            "normal" => Some(Self::Normal),
            "minimize" => Some(Self::Minimize),
            "always-on-top" => Some(Self::AlwaysOnTop),
            _ => None,
        }
    }
}

/// Input for setting window behavior
#[derive(Debug, Deserialize)]
pub struct SetWindowBehaviorInput {
    pub mode: WindowBehaviorMode,
}

/// Current window state stored in app state
#[derive(Debug, Default)]
pub struct WindowState {
    pub behavior_mode: Mutex<WindowBehaviorMode>,
    pub(crate) is_quitting: AtomicBool,
}

pub(crate) const WINDOW_BEHAVIOR_SETTING_KEY: &str = "window_behavior";

/// Signal that the app is quitting. When this is set, CloseRequested will allow
/// the window to close normally instead of hiding to tray — required for
/// NSApp.terminate() to complete without hanging on macOS.
pub fn set_quitting(app_handle: &AppHandle) {
    let state: State<WindowState> = app_handle.state();
    use std::sync::atomic::Ordering;
    state.is_quitting.store(true, Ordering::SeqCst);
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct StartupWindowPresentation {
    pub(crate) always_on_top: bool,
    pub(crate) visible: bool,
}

pub(crate) fn get_startup_window_presentation(
    mode: &WindowBehaviorMode,
    launch_in_background: bool,
) -> StartupWindowPresentation {
    StartupWindowPresentation {
        always_on_top: matches!(mode, WindowBehaviorMode::AlwaysOnTop),
        visible: !launch_in_background,
    }
}

pub(crate) fn parse_persisted_window_behavior(value: &str) -> Option<WindowBehaviorMode> {
    WindowBehaviorMode::from_str(value)
        .or_else(|| serde_json::from_str::<WindowBehaviorMode>(value).ok())
}

// ============================================================================
// Window Management Functions
// ============================================================================

/// Apply window behavior based on the current mode
pub(crate) fn apply_window_behavior(
    app_handle: &AppHandle,
    mode: &WindowBehaviorMode,
) -> Result<(), String> {
    if let Some(window) = app_handle.get_webview_window("main") {
        let is_always_on_top = matches!(mode, WindowBehaviorMode::AlwaysOnTop);
        window
            .set_always_on_top(is_always_on_top)
            .map_err(|e| e.to_string())?;
        // Always-on-top elevates the NSWindow level to floating; without
        // canJoinAllSpaces the window stays on its original Space only,
        // making the app unreachable from other desktops.
        if let Err(e) = window.set_visible_on_all_workspaces(is_always_on_top) {
            tracing::error!(error = %e, "Failed to set visible on all workspaces");
        }
        if !matches!(mode, WindowBehaviorMode::Minimize) {
            window.show().map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// Get the window behavior mode from state
pub fn get_stored_window_behavior(app_handle: &AppHandle) -> Result<WindowBehaviorMode, String> {
    let state: State<WindowState> = app_handle.state();
    let mode = state
        .behavior_mode
        .lock()
        .context("Failed to lock window state")?;
    Ok(mode.clone())
}

/// Set and store window behavior mode
pub fn set_window_behavior_mode(
    app_handle: &AppHandle,
    mode: WindowBehaviorMode,
) -> Result<(), String> {
    let state: State<WindowState> = app_handle.state();
    {
        let mut current_mode = state
            .behavior_mode
            .lock()
            .context("Failed to lock window state")?;
        *current_mode = mode.clone();
    }

    apply_window_behavior(app_handle, &mode)?;

    crate::services::set_setting(app_handle, WINDOW_BEHAVIOR_SETTING_KEY, mode.as_str())?;

    crate::tray::update_tray_tooltip(app_handle, &mode);

    app_handle
        .emit(crate::events::WINDOW_BEHAVIOR_CHANGED, mode.as_str())
        .map_err(|e| e.to_string())?;

    Ok(())
}
