//! System tray icon and menu management
//!
//! This module handles the creation and management of the single system tray
//! icon, including the context menu (show window / microphone / output style
//! on Windows / quit), the dynamic tooltip that reflects the window behavior
//! mode, and the microphone device watcher.
//!
//! NOTE: Only one tray icon is created here. Building a second
//! `TrayIconBuilder::with_id(TRAY_ID)` elsewhere produces a *second* native
//! icon (Tauri dedups nothing), which is exactly the dual-icon bug this module
//! was consolidated to fix.

use std::sync::Arc;

use crate::coordinator::Coordinator;
use crate::window::{get_stored_window_behavior, WindowBehaviorMode};
use crate::{
    build_tray_menu, commands, handle_microphone_tray_menu_event, handle_style_tray_menu_event,
    refresh_tray_microphone_menu, show_main_window_full, start_tray_microphone_watcher,
    ErrorContext,
};
use tauri::image::Image;
use tauri::tray::{MouseButton, TrayIconBuilder, TrayIconEvent};
use tauri::{App, AppHandle, Manager};

// ============================================================================
// Constants
// ============================================================================

/// Tray icon ID
const TRAY_ID: &str = "main-tray";

/// Application display name used in tray tooltip
const APP_DISPLAY_NAME: &str = "PressInsert";

// ============================================================================
// Tooltip Helpers
// ============================================================================

/// Build the tray tooltip string for a given window behavior mode.
///
/// Format: `"PressInsert · <Mode Label>"`
/// Uses only ASCII-safe bullet separator (`·` is U+00B7, universally rendered
/// on both Windows and macOS system tray without any encoding issues).
fn build_tooltip(mode: &WindowBehaviorMode) -> String {
    let mode_label = match mode {
        WindowBehaviorMode::Normal => "Normal",
        WindowBehaviorMode::Minimize => "Minimize to Tray",
        WindowBehaviorMode::AlwaysOnTop => "Always on Top",
    };
    format!("{} \u{00B7} {}", APP_DISPLAY_NAME, mode_label)
}

/// Update the tray icon tooltip to reflect the current window behavior mode.
///
/// Looks up the tray by its well-known ID. Silently skips if the tray
/// is not found (e.g., during early startup or tests).
pub fn update_tray_tooltip(app_handle: &AppHandle, mode: &WindowBehaviorMode) {
    if let Some(tray) = app_handle.tray_by_id(TRAY_ID) {
        let tooltip = build_tooltip(mode);
        if let Err(e) = tray.set_tooltip(Some(tooltip.as_str())) {
            tracing::error!(error = %e, "Failed to update tray tooltip");
        }
    }
}

// ============================================================================
// Tray Icon Initialization
// ============================================================================

/// Initialize the single system tray.
///
/// Consolidates the legacy mode-switching menu with the PressInsert
/// microphone/style menu into one tray icon. Must be called from within the
/// `tauri::Builder::setup` closure where we have access to the full `App`
/// context and the coordinator.
pub fn init(app: &App, coordinator: &Arc<Coordinator>) -> Result<(), String> {
    // Reflect the current window behavior mode in the initial tooltip.
    let current_mode =
        get_stored_window_behavior(app.handle()).unwrap_or(WindowBehaviorMode::Normal);

    // Build the PressInsert tray menu (show window / microphone / style(Win) / quit).
    let tray_menu =
        build_tray_menu(app.handle(), coordinator).context("Failed to build tray menu")?;
    let menu = tray_menu.menu;
    {
        let state = app.state::<commands::TrayMicrophoneMenuState>();
        *state.lock() = tray_menu.microphone_items;
    }

    // Prefer the app's default window icon; fall back to the bundled 32x32 png.
    let icon = match app.default_window_icon().cloned() {
        Some(icon) => icon,
        None => {
            let icon_bytes = include_bytes!("../icons/32x32.png");
            Image::from_bytes(icon_bytes).context("Failed to create tray icon from bytes")?
        }
    };

    let _tray = TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .icon_as_template(false)
        .tooltip(build_tooltip(&current_mode))
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "toggle" => show_main_window_full(app),
            "quit" => handle_quit(app),
            id => {
                if handle_style_tray_menu_event(app, id) {
                    return;
                }
                handle_microphone_tray_menu_event(app, id);
            }
        })
        .on_tray_icon_event(move |tray, event| match event {
            TrayIconEvent::Enter { .. } => {
                if let Err(err) = refresh_tray_microphone_menu(tray.app_handle()) {
                    log::warn!("[tray] refresh microphone menu on hover failed: {err}");
                }
            }
            TrayIconEvent::Click {
                button: MouseButton::Left,
                ..
            } => show_main_window_full(tray.app_handle()),
            _ => {}
        })
        .build(app)
        .context("Failed to create tray icon")?;

    start_tray_microphone_watcher(app.handle().clone());

    Ok(())
}

/// Quit the application, marking the window state as quitting first so the
/// close handler lets the window close instead of hiding to tray.
fn handle_quit(app: &AppHandle) {
    crate::window::set_quitting(app);
    #[cfg(target_os = "macos")]
    {
        // Defer NSApp.terminate() to the next run-loop iteration to avoid
        // reentrancy with the Tauri menu-event callback. Using Cocoa's
        // normal termination path prevents the "unexpectedly quit" dialog
        // that std::process::exit(0) would trigger.
        use cocoa::base::nil;
        use objc::{class, msg_send, sel, sel_impl};
        unsafe {
            let ns_app: *mut objc::runtime::Object =
                msg_send![class!(NSApplication), sharedApplication];
            let _: () = msg_send![ns_app, performSelector: sel!(terminate:) withObject: nil afterDelay: 0.0];
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        app.exit(0);
    }
}

#[cfg(test)]
mod tests {
    use crate::window::WindowBehaviorMode;

    #[test]
    fn tooltip_normal_mode() {
        let tooltip = super::build_tooltip(&WindowBehaviorMode::Normal);
        assert!(tooltip.contains("PressInsert"));
        assert!(tooltip.contains("Normal"));
        assert!(tooltip.contains('\u{00B7}'));
    }

    #[test]
    fn tooltip_minimize_mode() {
        let tooltip = super::build_tooltip(&WindowBehaviorMode::Minimize);
        assert!(tooltip.contains("PressInsert"));
        assert!(tooltip.contains("Minimize to Tray"));
        assert!(tooltip.contains('\u{00B7}'));
    }

    #[test]
    fn tooltip_always_on_top_mode() {
        let tooltip = super::build_tooltip(&WindowBehaviorMode::AlwaysOnTop);
        assert!(tooltip.contains("PressInsert"));
        assert!(tooltip.contains("Always on Top"));
        assert!(tooltip.contains('\u{00B7}'));
    }

    #[test]
    fn tooltip_format_with_middle_dot_separator() {
        let tooltip = super::build_tooltip(&WindowBehaviorMode::Normal);
        assert_eq!(tooltip, "PressInsert · Normal");
    }
}
