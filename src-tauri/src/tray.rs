//! System tray icon and menu management
//!
//! This module handles the creation and management of the system tray icon,
//! including the context menu with options to show the window, change modes,
//! and quit the application.

use crate::window::{
    get_stored_window_behavior, restore_main_window_for_interaction, set_window_behavior_mode,
    WindowBehaviorMode,
};
use tauri::image::Image;
use tauri::menu::{MenuBuilder, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{App, AppHandle};

// ============================================================================
// Constants
// ============================================================================

/// Menu item IDs
const MENU_ITEM_SHOW: &str = "show_window";
const MENU_ITEM_MODE_NORMAL: &str = "mode_normal";
const MENU_ITEM_MODE_MINIMIZE: &str = "mode_minimize";
const MENU_ITEM_MODE_ALWAYS_ON_TOP: &str = "mode_always_on_top";
const MENU_ITEM_QUIT: &str = "quit";

/// Tray icon ID
const TRAY_ID: &str = "main-tray";

/// Application display name used in tray tooltip
const APP_DISPLAY_NAME: &str = "Press Insert";

// ============================================================================
// Tooltip Helpers
// ============================================================================

/// Build the tray tooltip string for a given window behavior mode.
///
/// Format: `"Press Insert · <Mode Label>"`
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
            eprintln!("[Tray] Failed to update tooltip: {}", e);
        }
    }
}

// ============================================================================
// Tray Icon Initialization
// ============================================================================

/// Initialize the system tray
///
/// This function must be called from within the tauri::Builder::setup closure
/// where we have access to the full App context (not just AppHandle).
pub fn init(app: &App) -> Result<(), String> {
    // Get current mode so we can set the initial tooltip
    let current_mode =
        get_stored_window_behavior(app.handle()).unwrap_or(WindowBehaviorMode::Normal);

    // Create menu items
    let show_item = MenuItem::with_id(app, MENU_ITEM_SHOW, "Show Window", true, None::<&str>)
        .map_err(|e| format!("Failed to create show menu item: {}", e))?;

    let mode_normal_item =
        MenuItem::with_id(app, MENU_ITEM_MODE_NORMAL, "Normal", true, None::<&str>)
            .map_err(|e| format!("Failed to create normal mode item: {}", e))?;

    #[cfg(not(target_os = "macos"))]
    let mode_minimize_item = MenuItem::with_id(
        app,
        MENU_ITEM_MODE_MINIMIZE,
        "Minimize to Tray",
        true,
        None::<&str>,
    )
    .map_err(|e| format!("Failed to create minimize mode item: {}", e))?;

    let mode_always_on_top_item = MenuItem::with_id(
        app,
        MENU_ITEM_MODE_ALWAYS_ON_TOP,
        "Always on Top",
        true,
        None::<&str>,
    )
    .map_err(|e| format!("Failed to create always on top mode item: {}", e))?;

    let quit_item = MenuItem::with_id(app, MENU_ITEM_QUIT, "Quit", true, None::<&str>)
        .map_err(|e| format!("Failed to create quit menu item: {}", e))?;

    // macOS: minimize-to-tray has no meaningful effect, so hide it from the menu
    #[cfg(target_os = "macos")]
    let menu = MenuBuilder::new(app)
        .item(&show_item)
        .separator()
        .item(&mode_normal_item)
        .item(&mode_always_on_top_item)
        .separator()
        .item(&quit_item)
        .build()
        .map_err(|e| format!("Failed to build menu: {}", e))?;

    #[cfg(not(target_os = "macos"))]
    let menu = MenuBuilder::new(app)
        .item(&show_item)
        .separator()
        .item(&mode_normal_item)
        .item(&mode_minimize_item)
        .item(&mode_always_on_top_item)
        .separator()
        .item(&quit_item)
        .build()
        .map_err(|e| format!("Failed to build menu: {}", e))?;

    // Load the tray icon using include_bytes! for compile-time embedding
    let icon_bytes = include_bytes!("../icons/32x32.png");
    let icon = Image::from_bytes(icon_bytes)
        .map_err(|e| format!("Failed to create icon from bytes: {}", e))?;

    // Get app_handle for menu event handler
    let app_handle = app.handle().clone();

    // Create the tray icon with handlers for both menu events and icon clicks
    let _tray = TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .tooltip(build_tooltip(&current_mode))
        .menu(&menu)
        .on_menu_event(move |app, event| handle_menu_event(app, event, app_handle.clone()))
        .on_tray_icon_event(handle_tray_icon_event)
        .build(app)
        .map_err(|e| format!("Failed to create tray icon: {}", e))?;

    Ok(())
}

/// Handle tray icon click events
fn handle_tray_icon_event(tray: &tauri::tray::TrayIcon, event: TrayIconEvent) {
    match event {
        TrayIconEvent::Click {
            button: MouseButton::Left,
            button_state: MouseButtonState::Up,
            ..
        } => {
            // Left-click released - show and focus the main window
            let app = tray.app_handle();
            if let Err(error) = restore_main_window_for_interaction(app, "[tray:left-click]") {
                eprintln!(
                    "[Tray] Failed to restore main window from tray click: {}",
                    error
                );
            }
        }
        _ => {
            // Ignore non-left-button release events.
        }
    }
}

/// Handle menu item click events
fn handle_menu_event(app: &AppHandle, event: tauri::menu::MenuEvent, _app_handle: AppHandle) {
    match event.id().as_ref() {
        MENU_ITEM_SHOW => {
            if let Err(error) = restore_main_window_for_interaction(app, "[tray:show-menu]") {
                eprintln!("[Tray] Failed to restore main window from menu: {}", error);
            }
        }
        MENU_ITEM_MODE_NORMAL => {
            if let Err(e) = set_window_behavior_mode(app, WindowBehaviorMode::Normal) {
                eprintln!("[Tray] Failed to switch window behavior to normal: {}", e);
            }
        }
        MENU_ITEM_MODE_MINIMIZE => {
            if let Err(e) = set_window_behavior_mode(app, WindowBehaviorMode::Minimize) {
                eprintln!("[Tray] Failed to switch window behavior to minimize: {}", e);
            }
        }
        MENU_ITEM_MODE_ALWAYS_ON_TOP => {
            if let Err(e) = set_window_behavior_mode(app, WindowBehaviorMode::AlwaysOnTop) {
                eprintln!(
                    "[Tray] Failed to switch window behavior to always-on-top: {}",
                    e
                );
            }
        }
        MENU_ITEM_QUIT => {
            crate::window::set_quitting();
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
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use crate::window::WindowBehaviorMode;

    #[test]
    fn tooltip_normal_mode() {
        let tooltip = super::build_tooltip(&WindowBehaviorMode::Normal);
        assert!(tooltip.contains("Press Insert"));
        assert!(tooltip.contains("Normal"));
        assert!(tooltip.contains('\u{00B7}'));
    }

    #[test]
    fn tooltip_minimize_mode() {
        let tooltip = super::build_tooltip(&WindowBehaviorMode::Minimize);
        assert!(tooltip.contains("Press Insert"));
        assert!(tooltip.contains("Minimize to Tray"));
        assert!(tooltip.contains('\u{00B7}'));
    }

    #[test]
    fn tooltip_always_on_top_mode() {
        let tooltip = super::build_tooltip(&WindowBehaviorMode::AlwaysOnTop);
        assert!(tooltip.contains("Press Insert"));
        assert!(tooltip.contains("Always on Top"));
        assert!(tooltip.contains('\u{00B7}'));
    }

    #[test]
    fn tooltip_format_with_middle_dot_separator() {
        let tooltip = super::build_tooltip(&WindowBehaviorMode::Normal);
        assert_eq!(tooltip, "Press Insert · Normal");
    }
}
