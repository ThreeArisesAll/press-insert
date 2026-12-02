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

use std::future::Future;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use tauri::image::Image;
use tauri::menu::{CheckMenuItemBuilder, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::tray::{MouseButton, TrayIconBuilder, TrayIconEvent};
use tauri::{App, AppHandle, Emitter, Manager};
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};

use crate::commands;
use crate::coordinator::Coordinator;
use crate::window::{get_stored_window_behavior, show_main_window_full, WindowBehaviorMode};
use crate::ErrorContext;

// ============================================================================
// Constants
// ============================================================================

/// Tray icon ID
const TRAY_ID: &str = "main-tray";

/// Application display name used in tray tooltip
const APP_DISPLAY_NAME: &str = "PressInsert";

/// Set to `true` during app exit so the microphone watcher thread can stop
/// promptly instead of waiting for the next 1.5 s poll cycle.
pub static TRAY_MICROPHONE_WATCHER_STOPPING: AtomicBool = AtomicBool::new(false);

// ============================================================================
// Tray Menu Types
// ============================================================================

struct MicrophoneTrayMenu {
    submenu: tauri::menu::Submenu<tauri::Wry>,
    items: Vec<commands::TrayMicrophoneMenuItem>,
}

struct StyleTrayMenu {
    submenu: tauri::menu::Submenu<tauri::Wry>,
}

/// Built tray menu ready to be attached to a `TrayIcon`.
struct TrayMenu {
    menu: tauri::menu::Menu<tauri::Wry>,
    microphone_items: Vec<commands::TrayMicrophoneMenuItem>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct TrayPolishModeMenuEntry {
    id: String,
    label: &'static str,
    mode: crate::types::PolishMode,
    checked: bool,
}

fn tray_polish_mode_menu_entries(
    selected: crate::types::PolishMode,
) -> Vec<TrayPolishModeMenuEntry> {
    use crate::types::PolishMode;
    [
        (PolishMode::Raw, "style-raw"),
        (PolishMode::Light, "style-light"),
        (PolishMode::Structured, "style-structured"),
        (PolishMode::Formal, "style-formal"),
    ]
    .into_iter()
    .map(|(mode, id)| TrayPolishModeMenuEntry {
        id: id.to_string(),
        label: mode.display_name(),
        mode,
        checked: mode == selected,
    })
    .collect()
}

fn parse_tray_polish_mode_id(id: &str) -> Option<crate::types::PolishMode> {
    use crate::types::PolishMode;
    match id {
        "style-raw" => Some(PolishMode::Raw),
        "style-light" => Some(PolishMode::Light),
        "style-structured" => Some(PolishMode::Structured),
        "style-formal" => Some(PolishMode::Formal),
        _ => None,
    }
}

// ============================================================================
// Tray Menu Building
// ============================================================================

fn build_tray_menu(app: &AppHandle, coordinator: &Arc<Coordinator>) -> tauri::Result<TrayMenu> {
    let toggle = MenuItemBuilder::with_id("toggle", "Show Main Window").build(app)?;
    let quit = MenuItemBuilder::with_id("quit", "Quit PressInsert").build(app)?;
    let mut builder = MenuBuilder::new(app);
    let mut microphone_items = Vec::new();
    if crate::voice_input::is_available() && cfg!(target_os = "windows") {
        let style_menu = build_style_tray_menu(app, coordinator)?;
        builder = builder.item(&style_menu.submenu);
    }
    builder = builder.item(&toggle);
    if crate::voice_input::is_available() {
        let microphone_menu = build_microphone_tray_menu(app, coordinator)?;
        builder = builder.item(&microphone_menu.submenu);
        microphone_items = microphone_menu.items;
    } else {
        let unavailable = MenuItemBuilder::with_id(
            "voice-unavailable",
            crate::voice_input::UNAVAILABLE_MESSAGE,
        )
        .enabled(false)
        .build(app)?;
        builder = builder.item(&unavailable);
    }
    let menu = builder.item(&quit).build()?;
    Ok(TrayMenu {
        menu,
        microphone_items,
    })
}

fn build_style_tray_menu(
    app: &AppHandle,
    coordinator: &Arc<Coordinator>,
) -> tauri::Result<StyleTrayMenu> {
    let selected = coordinator.prefs().get().default_mode;
    let mut submenu = SubmenuBuilder::with_id(app, "style", "Output Style");
    for entry in tray_polish_mode_menu_entries(selected) {
        let item = CheckMenuItemBuilder::with_id(&entry.id, entry.label)
            .checked(entry.checked)
            .build(app)?;
        submenu = submenu.item(&item);
    }
    Ok(StyleTrayMenu {
        submenu: submenu.build()?,
    })
}

fn build_microphone_tray_menu(
    app: &AppHandle,
    coordinator: &Arc<Coordinator>,
) -> tauri::Result<MicrophoneTrayMenu> {
    let selected = coordinator.prefs().get().microphone_device_name;
    let mut items = Vec::new();
    let mut submenu = SubmenuBuilder::with_id(app, "microphone", "Select Microphone");
    let devices = match crate::recorder::list_input_devices() {
        Ok(devices) => devices,
        Err(err) => {
            log::warn!("[tray] list microphone devices failed: {err}");
            Vec::new()
        }
    };
    let selected_available =
        selected.trim().is_empty() || devices.iter().any(|device| device.name == selected);

    let default_item = CheckMenuItemBuilder::with_id("mic-default", "System Default Microphone")
        .checked(selected.trim().is_empty() || !selected_available)
        .build(app)?;
    submenu = submenu.item(&default_item);
    items.push(commands::TrayMicrophoneMenuItem {
        id: "mic-default".to_string(),
        device_name: String::new(),
        item: default_item,
    });

    if devices.is_empty() {
        let empty = MenuItemBuilder::with_id("mic-empty", "No Microphone Found")
            .enabled(false)
            .build(app)?;
        submenu = submenu.item(&empty);
    } else {
        for (index, device) in devices.into_iter().enumerate() {
            let id = format!("mic-device-{index}");
            let label = if device.is_default {
                format!("{} (System Default)", device.name)
            } else {
                device.name.clone()
            };
            let item = CheckMenuItemBuilder::with_id(&id, label)
                .checked(selected == device.name)
                .build(app)?;
            submenu = submenu.item(&item);
            items.push(commands::TrayMicrophoneMenuItem {
                id,
                device_name: device.name,
                item,
            });
        }
    }

    Ok(MicrophoneTrayMenu {
        submenu: submenu.build()?,
        items,
    })
}

/// Rebuild the tray menu and update the microphone selection state.
///
/// Called on tray hover, after device changes, and after style/microphone
/// preference changes from the settings UI.
pub fn refresh_tray_microphone_menu(app: &AppHandle) -> tauri::Result<()> {
    let coordinator = app.state::<Arc<Coordinator>>();
    let tray_menu = build_tray_menu(app, &coordinator)?;
    if let Some(tray) = app.tray_by_id("main-tray") {
        tray.set_menu(Some(tray_menu.menu))?;
    }
    let state = app.state::<commands::TrayMicrophoneMenuState>();
    *state.lock() = tray_menu.microphone_items;
    Ok(())
}

// ============================================================================
// Microphone Device Watcher
// ============================================================================

fn microphone_device_signature() -> Option<Vec<(String, bool)>> {
    match crate::recorder::list_input_devices() {
        Ok(devices) => Some(
            devices
                .into_iter()
                .map(|device| (device.name, device.is_default))
                .collect(),
        ),
        Err(err) => {
            log::warn!("[tray] watch microphone devices failed: {err}");
            None
        }
    }
}

/// Spawn a background thread that polls for microphone device changes and
/// refreshes the tray menu when the device list changes.
fn start_tray_microphone_watcher(app: AppHandle) {
    TRAY_MICROPHONE_WATCHER_STOPPING.store(false, Ordering::Relaxed);
    if let Err(err) = std::thread::Builder::new()
        .name("press-insert-tray-mic-watch".into())
        .spawn(move || {
            let mut last_signature = microphone_device_signature();
            while !TRAY_MICROPHONE_WATCHER_STOPPING.load(Ordering::Relaxed) {
                std::thread::sleep(Duration::from_millis(1500));
                if TRAY_MICROPHONE_WATCHER_STOPPING.load(Ordering::Relaxed) {
                    break;
                }
                let signature = microphone_device_signature();
                if signature == last_signature {
                    continue;
                }
                last_signature = signature;
                let refresh_app = app.clone();
                let _ = app.run_on_main_thread(move || {
                    if let Err(err) = refresh_tray_microphone_menu(&refresh_app) {
                        log::warn!(
                            "[tray] refresh microphone menu after device change failed: {err}"
                        );
                    }
                    let _ = refresh_app.emit(
                        crate::events::MICROPHONE_DEVICES_CHANGED,
                        serde_json::json!({}),
                    );
                });
            }
        })
    {
        log::warn!("[tray] start microphone watcher failed: {err}");
    }
}

// ============================================================================
// Tray Menu Event Handlers
// ============================================================================

enum TrayPreferenceEdit {
    Microphone(String),
    Style(crate::types::PolishMode),
}

/// One worker preserves native menu-event order without blocking the main
/// thread, which is also needed to apply translation shortcut registrations.
async fn run_tray_preference_edits<F, Fut>(
    mut edits: UnboundedReceiver<TrayPreferenceEdit>,
    mut apply: F,
) where
    F: FnMut(TrayPreferenceEdit) -> Fut,
    Fut: Future<Output = Result<(), crate::error::PressInsertError>>,
{
    while let Some(edit) = edits.recv().await {
        if let Err(error) = apply(edit).await {
            log::warn!("[tray] update preferences failed: {error}");
        }
    }
}

fn handle_microphone_tray_menu_event(
    app: &AppHandle,
    id: &str,
    edits: &UnboundedSender<TrayPreferenceEdit>,
) {
    let tray_items = app.state::<commands::TrayMicrophoneMenuState>();
    let items = tray_items.lock();
    let Some(selected) = items.iter().find(|item| item.id == id) else {
        return;
    };
    let device_name = selected.device_name.clone();
    drop(items);
    if edits
        .send(TrayPreferenceEdit::Microphone(device_name))
        .is_err()
    {
        log::warn!("[tray] preferences worker unavailable");
    }
}

fn handle_style_tray_menu_event(id: &str, edits: &UnboundedSender<TrayPreferenceEdit>) -> bool {
    let Some(mode) = parse_tray_polish_mode_id(id) else {
        return false;
    };
    if edits.send(TrayPreferenceEdit::Style(mode)).is_err() {
        log::warn!("[tray] preferences worker unavailable");
    }
    true
}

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

    let (edits, receiver) = unbounded_channel();
    let edit_coord = coordinator.clone();
    let edit_app = app.handle().clone();
    tauri::async_runtime::spawn(run_tray_preference_edits(receiver, move |edit| {
        let coord = edit_coord.clone();
        let app = edit_app.clone();
        async move {
            match edit {
                TrayPreferenceEdit::Microphone(device_name) => {
                    commands::settings::edit_preferences(coord, app, move |_, prefs| {
                        prefs.microphone_device_name = device_name;
                        Ok(())
                    })
                    .await
                    .map(|_| ())
                }
                TrayPreferenceEdit::Style(mode) => {
                    commands::activate_builtin_style_mode(coord, app, mode).await
                }
            }
        }
    }));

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
                if !crate::voice_input::is_available() {
                    return;
                }
                if handle_style_tray_menu_event(id, &edits) {
                    return;
                }
                handle_microphone_tray_menu_event(app, id, &edits);
            }
        })
        .on_tray_icon_event(move |tray, event| match event {
            TrayIconEvent::Enter { .. } => {
                if !crate::voice_input::is_available() {
                    return;
                }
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

    if crate::voice_input::is_available() {
        start_tray_microphone_watcher(app.handle().clone());
    }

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
    use super::{run_tray_preference_edits, TrayPreferenceEdit};
    use crate::types::{PolishMode, UserPreferences};
    use crate::window::WindowBehaviorMode;
    use std::sync::{Arc, Mutex};
    use tokio::sync::{mpsc::unbounded_channel, oneshot};

    #[tokio::test]
    async fn tray_edits_keep_last_menu_choices_when_first_commit_is_delayed() {
        let (sender, receiver) = unbounded_channel();
        let prefs = Arc::new(Mutex::new(UserPreferences::default()));
        let accepted = prefs.clone();
        let (started, entered) = oneshot::channel();
        let (release, wait) = oneshot::channel();
        let mut started = Some(started);
        let mut wait = Some(wait);
        let worker = tokio::spawn(run_tray_preference_edits(receiver, move |edit| {
            let prefs = accepted.clone();
            let started = started.take();
            let wait = wait.take();
            async move {
                if let Some(started) = started {
                    let _ = started.send(());
                }
                if let Some(wait) = wait {
                    wait.await.unwrap();
                }
                let mut prefs = prefs.lock().unwrap();
                match edit {
                    TrayPreferenceEdit::Microphone(name) => prefs.microphone_device_name = name,
                    TrayPreferenceEdit::Style(mode) => prefs.default_mode = mode,
                }
                Ok(())
            }
        }));
        sender
            .send(TrayPreferenceEdit::Microphone("first".into()))
            .unwrap();
        sender
            .send(TrayPreferenceEdit::Microphone("last".into()))
            .unwrap();
        sender
            .send(TrayPreferenceEdit::Style(PolishMode::Formal))
            .unwrap();
        sender
            .send(TrayPreferenceEdit::Style(PolishMode::Raw))
            .unwrap();
        drop(sender);
        entered.await.unwrap();
        assert_eq!(*prefs.lock().unwrap(), UserPreferences::default());
        release.send(()).unwrap();
        worker.await.unwrap();
        let prefs = prefs.lock().unwrap();
        assert_eq!(prefs.microphone_device_name, "last");
        assert_eq!(prefs.default_mode, PolishMode::Raw);
    }

    #[tokio::test]
    async fn failed_tray_edit_does_not_drop_the_next_choice() {
        let (sender, receiver) = unbounded_channel();
        sender
            .send(TrayPreferenceEdit::Microphone("rejected".into()))
            .unwrap();
        sender
            .send(TrayPreferenceEdit::Microphone("accepted".into()))
            .unwrap();
        drop(sender);
        let mut selected = String::new();
        run_tray_preference_edits(receiver, |edit| {
            let TrayPreferenceEdit::Microphone(name) = edit else {
                unreachable!()
            };
            let result = if name == "rejected" {
                Err(crate::error::PressInsertError::Internal(
                    "save failed".into(),
                ))
            } else {
                selected = name;
                Ok(())
            };
            std::future::ready(result)
        })
        .await;
        assert_eq!(selected, "accepted");
    }

    #[test]
    fn tooltip_all_modes() {
        assert_eq!(
            super::build_tooltip(&WindowBehaviorMode::Normal),
            "PressInsert · Normal"
        );
        assert_eq!(
            super::build_tooltip(&WindowBehaviorMode::Minimize),
            "PressInsert · Minimize to Tray"
        );
        assert_eq!(
            super::build_tooltip(&WindowBehaviorMode::AlwaysOnTop),
            "PressInsert · Always on Top"
        );
    }
}
