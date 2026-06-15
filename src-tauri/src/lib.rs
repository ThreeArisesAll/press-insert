//! PressInsert – shared library crate
//!
//! This module re-exports the internal modules so that integration tests
//! (under `tests/`) can reference them as `press_insert_lib::shortcut`, etc.

/// Extension trait for [`Result`] that adds an ergonomic `.context()` method
/// for attaching descriptive error messages.
///
/// Replaces the common pattern:
/// ```ignore
/// .map_err(|e| format!("Failed to do X: {}", e))
/// ```
/// with:
/// ```ignore
/// .context("Failed to do X")
/// ```
///
/// For messages requiring dynamic values, combine with `format!`:
/// ```ignore
/// .context(format!("Failed to process '{}'", name))
/// ```
pub(crate) trait ErrorContext<T> {
    /// Wraps the error with a descriptive context message.
    fn context(self, message: impl std::fmt::Display) -> Result<T, String>;
}

impl<T, E: std::fmt::Display> ErrorContext<T> for Result<T, E> {
    fn context(self, message: impl std::fmt::Display) -> Result<T, String> {
        self.map_err(|e| format!("{}: {}", message, e))
    }
}

#[cfg(test)]
mod tests {
    use super::ErrorContext;

    #[test]
    fn context_ok_result_passthrough() {
        let result: Result<i32, &str> = Ok(42);
        let got = result.context("Should not change");
        assert_eq!(got, Ok(42));
    }

    #[test]
    fn context_err_adds_prefix() {
        let result: Result<i32, &str> = Err("something broke");
        let got = result.context("Failed to compute");
        assert_eq!(got, Err("Failed to compute: something broke".to_string()));
    }

    #[test]
    fn context_err_with_format_message() {
        let result: Result<i32, &str> = Err("file not found");
        let name = "config.json";
        let got = result.context(format!("Failed to load '{}'", name));
        assert_eq!(
            got,
            Err("Failed to load 'config.json': file not found".to_string())
        );
    }

    #[test]
    fn context_multiple_calls_chain() {
        let result: Result<i32, &str> = Err("inner error");
        let got = result.context("Intermediate step").context("Outer step");
        assert_eq!(
            got,
            Err("Outer step: Intermediate step: inner error".to_string())
        );
    }

    #[test]
    fn context_works_with_string_error_type() {
        let result: Result<i32, String> = Err("database error".to_string());
        let got = result.context("Failed to query");
        assert_eq!(got, Err("Failed to query: database error".to_string()));
    }

    #[test]
    fn context_works_with_integer_error_type() {
        let result: Result<i32, i32> = Err(404);
        let got = result.context("Status");
        assert_eq!(got, Err("Status: 404".to_string()));
    }
}

pub mod ai_config;
pub mod ai_engine;
pub mod autostart;
pub mod clipboard;
pub mod constants;
pub mod data_exchange;
pub mod database;
pub mod error;
pub mod events;
pub mod file_utils;
pub mod insert_coordinator;
pub mod insert_session;
pub mod insert_types;
pub mod license;
pub mod machine_id;
pub mod observability;
pub mod performance;
pub mod pi_trigger;
pub mod screenshot;
pub mod secure_storage;
pub mod services;
pub mod shortcut;
pub mod template;
pub mod trackpad_gesture;
pub mod tray;
pub mod window;

// ── PressInsert Modules ──
pub mod asr;
pub mod audio_mute;
pub mod cli;
pub mod coding_agent;
pub mod combo_hotkey;
pub mod commands;
pub mod coordinator;
pub mod coordinator_state;
pub mod correction;
pub mod global_hotkey_runtime;
pub mod hotkey;
pub mod insertion;
pub mod llm_gemini;
pub mod net;
pub mod permissions;
pub mod persistence;
pub mod polish;
pub mod qa_hotkey;
pub mod recorder;
pub mod selection;
pub mod shortcut_binding;
pub mod types;
pub mod unicode_keystroke;
pub mod windows_ime_ipc;
pub mod windows_ime_profile;
pub mod windows_ime_protocol;
pub mod windows_ime_session;

// ─────────────────────────────────────────────────────────────
// PressInsert window management functions (coordinator / commands)
// ─────────────────────────────────────────────────────────────
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Runtime};

const LOG_ROTATE_LIMIT_BYTES: u64 = 10 * 1024 * 1024;

/// Position QA floating window at bottom-center of screen on first show
static QA_WINDOW_POSITIONED: AtomicBool = AtomicBool::new(false);
pub static TRAY_MICROPHONE_WATCHER_STOPPING: AtomicBool = AtomicBool::new(false);

// ── Capsule Window Positioning ──

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct LogicalMonitorFrame {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

pub(crate) fn logical_monitor_frame(
    physical_x: i32,
    physical_y: i32,
    physical_width: u32,
    physical_height: u32,
    scale: f64,
) -> LogicalMonitorFrame {
    let scale = scale.max(0.1);
    LogicalMonitorFrame {
        x: physical_x as f64 / scale,
        y: physical_y as f64 / scale,
        width: physical_width as f64 / scale,
        height: physical_height as f64 / scale,
    }
}

pub(crate) fn bottom_center_position(
    frame: LogicalMonitorFrame,
    window_width: f64,
    window_height: f64,
    bottom_offset: f64,
) -> (f64, f64) {
    let x = frame.x + ((frame.width - window_width) / 2.0).max(0.0);
    let y = frame.y + (frame.height - bottom_offset - window_height).max(0.0);
    (x, y)
}

pub(crate) fn bottom_visual_position(
    frame: LogicalMonitorFrame,
    window_width: f64,
    visual_height: f64,
    bottom_padding: f64,
    bottom_inset: f64,
) -> (f64, f64) {
    let x = frame.x + ((frame.width - window_width) / 2.0).max(0.0);
    let y = frame.y + (frame.height - visual_height - bottom_padding - bottom_inset).max(0.0);
    (x, y)
}

fn capsule_visual_height(_translation_active: bool) -> f64 {
    #[cfg(target_os = "windows")]
    {
        52.0
    }
    #[cfg(not(target_os = "windows"))]
    {
        96.0
    }
}

fn capsule_height_for_qa() -> f64 {
    capsule_visual_height(false)
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct CapsuleWindowBounds {
    width: f64,
    height: f64,
    bottom_inset: f64,
}

fn capsule_window_bounds(translation_active: bool) -> CapsuleWindowBounds {
    #[cfg(target_os = "windows")]
    {
        const WINDOWS_CAPSULE_PILL_WIDTH: f64 = 196.0;
        const WINDOWS_CAPSULE_SIDE_INSET: f64 = 12.0;
        CapsuleWindowBounds {
            width: WINDOWS_CAPSULE_PILL_WIDTH + WINDOWS_CAPSULE_SIDE_INSET * 2.0,
            height: if translation_active { 118.0 } else { 84.0 },
            bottom_inset: 12.0,
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = translation_active;
        CapsuleWindowBounds {
            width: 220.0,
            height: 110.0,
            bottom_inset: 0.0,
        }
    }
}

pub fn position_capsule_bottom_center<R: tauri::Runtime>(
    window: &tauri::WebviewWindow<R>,
    translation_active: bool,
) -> tauri::Result<()> {
    let bounds = capsule_window_bounds(translation_active);
    let monitor = match window.current_monitor()? {
        Some(m) => m,
        None => return Ok(()),
    };
    window.set_size(LogicalSize::new(bounds.width, bounds.height))?;
    let scale = monitor.scale_factor();
    let size = monitor.size();
    let pos = monitor.position();
    let frame = logical_monitor_frame(pos.x, pos.y, size.width, size.height, scale);
    let (x, y) = bottom_visual_position(
        frame,
        bounds.width,
        capsule_visual_height(translation_active),
        80.0,
        bounds.bottom_inset,
    );
    window.set_position(LogicalPosition::new(x, y))?;
    Ok(())
}

// ── QA Window ──

const QA_WINDOW_WIDTH: f64 = 380.0;
const QA_WINDOW_HEIGHT: f64 = 440.0;
const QA_WINDOW_GAP_TO_CAPSULE: f64 = 8.0;
const DOCK_BOTTOM_PADDING_FOR_QA: f64 = 80.0;

pub fn position_qa_window<R: tauri::Runtime>(
    window: &tauri::WebviewWindow<R>,
) -> tauri::Result<()> {
    let monitor = match window.current_monitor()? {
        Some(m) => m,
        None => return Ok(()),
    };
    let scale = monitor.scale_factor();
    let size = monitor.size();
    let pos = monitor.position();
    let frame = logical_monitor_frame(pos.x, pos.y, size.width, size.height, scale);
    let capsule_height = capsule_height_for_qa();
    let (x, y) = bottom_center_position(
        frame,
        QA_WINDOW_WIDTH,
        QA_WINDOW_HEIGHT,
        DOCK_BOTTOM_PADDING_FOR_QA + capsule_height + QA_WINDOW_GAP_TO_CAPSULE,
    );
    window.set_size(tauri::LogicalSize::new(QA_WINDOW_WIDTH, QA_WINDOW_HEIGHT))?;
    window.set_position(LogicalPosition::new(x, y))?;
    Ok(())
}

pub(crate) fn show_qa_window<R: tauri::Runtime>(app: &AppHandle<R>, content_kind: &str) {
    let Some(window) = app.get_webview_window("qa") else {
        log::info!("[qa] show skipped: qa window does not exist (content_kind={content_kind})");
        return;
    };
    if !QA_WINDOW_POSITIONED.load(Ordering::Relaxed) {
        if let Err(e) = position_qa_window(&window) {
            log::warn!("[qa] position before first show failed: {e}");
        }
        QA_WINDOW_POSITIONED.store(true, Ordering::Relaxed);
    }
    #[cfg(target_os = "macos")]
    {
        let window_clone = window.clone();
        let _ = app.run_on_main_thread(move || {
            use objc2::msg_send;
            use objc2::runtime::AnyObject;
            match window_clone.ns_window() {
                Ok(handle) => {
                    let ns = handle as *mut AnyObject;
                    if ns.is_null() {
                        let _ = window_clone.show();
                    } else {
                        unsafe {
                            let _: () = msg_send![ns, orderFrontRegardless];
                        }
                    }
                }
                Err(e) => {
                    log::warn!("[qa] ns_window unavailable: {e}; falling back to window.show()");
                    let _ = window_clone.show();
                }
            }
        });
    }
    #[cfg(target_os = "windows")]
    {
        if window.show().is_err() {
            return;
        }
        let _ = window.set_focus();
    }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        let _ = window.show();
    }
    let _ = app.emit_to(
        "qa",
        "qa:state",
        serde_json::json!({ "kind": content_kind }),
    );
}

pub(crate) fn hide_qa_window<R: tauri::Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window("qa") {
        let _ = window.hide();
    }
}

#[allow(dead_code)]
#[cfg(target_os = "windows")]
pub(crate) fn refocus_qa_window<R: tauri::Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window("qa") {
        let _ = window.show();
        let _ = window.set_focus();
    }
}
#[allow(dead_code)]
#[cfg(not(target_os = "windows"))]
pub(crate) fn refocus_qa_window<R: tauri::Runtime>(_app: &AppHandle<R>) {}

// ── PressInsert Computer Use Window (macOS only) ──

#[cfg(target_os = "macos")]
const COMPUTER_USE_WINDOW_WIDTH: f64 = 400.0;
#[cfg(target_os = "macos")]
const COMPUTER_USE_WINDOW_MIN_HEIGHT: f64 = 120.0;
#[cfg(target_os = "macos")]
const COMPUTER_USE_WINDOW_MAX_HEIGHT: f64 = 520.0;

#[cfg(target_os = "macos")]
fn position_computer_use_window<R: tauri::Runtime>(
    window: &tauri::WebviewWindow<R>,
    height: f64,
) -> tauri::Result<()> {
    let monitor = match window.current_monitor()? {
        Some(m) => m,
        None => return Ok(()),
    };
    let scale = monitor.scale_factor();
    let size = monitor.size();
    let pos = monitor.position();
    let frame = logical_monitor_frame(pos.x, pos.y, size.width, size.height, scale);
    let height = height.clamp(
        COMPUTER_USE_WINDOW_MIN_HEIGHT,
        COMPUTER_USE_WINDOW_MAX_HEIGHT,
    );
    let capsule_height = capsule_height_for_qa();
    let (x, y) = bottom_center_position(
        frame,
        COMPUTER_USE_WINDOW_WIDTH,
        height,
        DOCK_BOTTOM_PADDING_FOR_QA + capsule_height + QA_WINDOW_GAP_TO_CAPSULE,
    );
    window.set_size(tauri::LogicalSize::new(COMPUTER_USE_WINDOW_WIDTH, height))?;
    window.set_position(LogicalPosition::new(x, y))?;
    Ok(())
}

#[cfg(target_os = "macos")]
pub(crate) fn show_computer_use_window<R: tauri::Runtime>(app: &AppHandle<R>) {
    let Some(window) = app.get_webview_window("computer-use") else {
        return;
    };
    if let Err(e) = position_computer_use_window(&window, COMPUTER_USE_WINDOW_MIN_HEIGHT) {
        log::warn!("[computer-use] position before show failed: {e}");
    }
    let window_clone = window.clone();
    let _ = app.run_on_main_thread(move || {
        use objc2::msg_send;
        use objc2::runtime::AnyObject;
        match window_clone.ns_window() {
            Ok(handle) => {
                let ns = handle as *mut AnyObject;
                if ns.is_null() {
                    let _ = window_clone.show();
                } else {
                    unsafe {
                        let _: () = msg_send![ns, orderFrontRegardless];
                    }
                }
            }
            Err(e) => {
                log::warn!("[computer-use] ns_window unavailable: {e}");
                let _ = window_clone.show();
            }
        }
    });
}
// PressInsert Computer Use is the Coding Agent approval floating window, relying on NSWindow
// level management (orderFrontRegardless / setLevel / setIgnoresMouseEvents).
// Only available on macOS. Non-macOS platforms have no equivalent window level API,
// so this is a no-op implementation.
#[cfg(not(target_os = "macos"))]
pub(crate) fn show_computer_use_window<R: tauri::Runtime>(_app: &AppHandle<R>) {}

#[cfg(target_os = "macos")]
pub(crate) fn hide_computer_use_window<R: tauri::Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window("computer-use") {
        let _ = window.hide();
    }
}
// See show_computer_use_window comment.
#[cfg(not(target_os = "macos"))]
pub(crate) fn hide_computer_use_window<R: tauri::Runtime>(_app: &AppHandle<R>) {}

#[cfg(target_os = "macos")]
pub(crate) fn show_computer_use_glow<R: tauri::Runtime>(app: &AppHandle<R>) {
    let Some(window) = app.get_webview_window("computer-use-glow") else {
        return;
    };
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| app.primary_monitor().ok().flatten());
    let bounds: Option<(f64, f64, f64, f64)> = monitor.map(|m| {
        let scale = m.scale_factor();
        let size = m.size();
        let pos = m.position();
        (
            pos.x as f64 / scale,
            pos.y as f64 / scale,
            size.width as f64 / scale,
            size.height as f64 / scale,
        )
    });
    if let Some((x, y, w, h)) = bounds {
        let _ = window.set_position(tauri::LogicalPosition::new(x, y));
        let _ = window.set_size(tauri::LogicalSize::new(w, h));
    }
    let _ = window.set_ignore_cursor_events(true);
    let window_clone = window.clone();
    let _ = app.run_on_main_thread(move || {
        use objc2::msg_send;
        use objc2::runtime::AnyObject;
        match window_clone.ns_window() {
            Ok(handle) => {
                let ns = handle as *mut AnyObject;
                if !ns.is_null() {
                    unsafe {
                        let _: () = msg_send![ns, setLevel: 25i64];
                        let _: () = msg_send![ns, setCollectionBehavior: 273u64];
                        let _: () = msg_send![ns, setIgnoresMouseEvents: true];
                        let _: () = msg_send![ns, orderFrontRegardless];
                    }
                } else {
                    let _ = window_clone.show();
                }
            }
            Err(_) => {
                let _ = window_clone.show();
            }
        }
        if let Some((x, y, w, h)) = bounds {
            let _ = window_clone.set_position(tauri::LogicalPosition::new(x, y));
            let _ = window_clone.set_size(tauri::LogicalSize::new(w, h));
        }
    });
}
// PressInsert Computer Use Glow is a full-screen frosted glass overlay, relying on NSWindow
// + vibrancy effects (setLevel / setIgnoresMouseEvents / setCollectionBehavior).
// Non-macOS platforms have no equivalent API, so this is a no-op implementation.
#[cfg(not(target_os = "macos"))]
pub(crate) fn show_computer_use_glow<R: tauri::Runtime>(_app: &AppHandle<R>) {}

#[cfg(target_os = "macos")]
pub(crate) fn hide_computer_use_glow<R: tauri::Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window("computer-use-glow") {
        let _ = window.hide();
    }
}
// See show_computer_use_glow comment.
#[cfg(not(target_os = "macos"))]
pub(crate) fn hide_computer_use_glow<R: tauri::Runtime>(_app: &AppHandle<R>) {}

#[cfg(target_os = "macos")]
pub(crate) fn resize_computer_use_window<R: tauri::Runtime>(app: &AppHandle<R>, height: f64) {
    let Some(window) = app.get_webview_window("computer-use") else {
        return;
    };
    let height = height.clamp(
        COMPUTER_USE_WINDOW_MIN_HEIGHT,
        COMPUTER_USE_WINDOW_MAX_HEIGHT,
    );
    let scale = window.scale_factor().unwrap_or(1.0);
    match (window.outer_position(), window.outer_size()) {
        (Ok(pos), Ok(size)) => {
            let x = pos.x as f64 / scale;
            let cur_top = pos.y as f64 / scale;
            let cur_h = size.height as f64 / scale;
            let bottom = cur_top + cur_h;
            let monitor_top = window
                .current_monitor()
                .ok()
                .flatten()
                .map(|m| {
                    let p = m.position();
                    let s = m.size();
                    logical_monitor_frame(p.x, p.y, s.width, s.height, m.scale_factor()).y
                })
                .unwrap_or(f64::NEG_INFINITY);
            let new_y = (bottom - height).max(monitor_top);
            let _ = window.set_size(tauri::LogicalSize::new(COMPUTER_USE_WINDOW_WIDTH, height));
            let _ = window.set_position(tauri::LogicalPosition::new(x, new_y));
        }
        _ => {
            if let Err(e) = position_computer_use_window(&window, height) {
                log::warn!("[computer-use] resize fallback failed: {e}");
            }
        }
    }
}
// PressInsert Computer Use window resizing relies on NSWindow coordinate system and monitor
// frame calculations, only implemented on macOS. Other platforms have no equivalent API.
#[cfg(not(target_os = "macos"))]
pub(crate) fn resize_computer_use_window<R: tauri::Runtime>(_app: &AppHandle<R>, _height: f64) {}

// ── Main Window ──

pub(crate) fn show_main_window<R: Runtime>(app: &AppHandle<R>) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

#[cfg(target_os = "macos")]
pub(crate) fn restore_main_window_key_if_active<R: Runtime>(app: &AppHandle<R>) {
    let main = app.get_webview_window("main");
    let _ = app.run_on_main_thread(move || {
        use objc2::msg_send;
        use objc2::runtime::{AnyClass, AnyObject, Bool};
        unsafe {
            let Some(cls) = AnyClass::get("NSApplication") else {
                return;
            };
            let ns_app: *mut AnyObject = msg_send![cls, sharedApplication];
            if ns_app.is_null() {
                return;
            }
            let is_active: Bool = msg_send![ns_app, isActive];
            if !is_active.as_bool() {
                return;
            }
            let Some(main) = main else {
                return;
            };
            match main.ns_window() {
                Ok(handle) => {
                    let main_win = handle as *mut AnyObject;
                    if !main_win.is_null() {
                        let _: () = msg_send![main_win, makeKeyWindow];
                    }
                }
                Err(e) => log::warn!("[main] ns_window unavailable: {e}"),
            }
        }
    });
}
#[cfg(not(target_os = "macos"))]
pub(crate) fn restore_main_window_key_if_active<R: Runtime>(_app: &AppHandle<R>) {}

// ── Microphone Permission ──

pub(crate) fn request_microphone_from_foreground<R: Runtime>(
    app: &AppHandle<R>,
) -> permissions::PermissionStatus {
    show_main_window(app);
    permissions::request_microphone()
}
// ── Logging ──

pub fn log_dir_path() -> std::path::PathBuf {
    #[cfg(target_os = "macos")]
    {
        if let Ok(home) = std::env::var("HOME") {
            return std::path::PathBuf::from(home)
                .join("Library")
                .join("Logs")
                .join("PressInsert");
        }
    }
    #[cfg(target_os = "windows")]
    {
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            return std::path::PathBuf::from(local)
                .join("PressInsert")
                .join("Logs");
        }
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if let Ok(home) = std::env::var("HOME") {
            return std::path::PathBuf::from(home)
                .join(".local")
                .join("share")
                .join("PressInsert")
                .join("logs");
        }
    }
    std::env::temp_dir().join("PressInsert")
}

// ── Log Initialization ──

fn rotate_log_if_too_large(path: &std::path::Path) -> std::io::Result<()> {
    let Ok(metadata) = std::fs::metadata(path) else {
        return Ok(());
    };
    if metadata.len() <= LOG_ROTATE_LIMIT_BYTES {
        return Ok(());
    }
    let archive = path.with_file_name("press-insert.log.1");
    match std::fs::remove_file(&archive) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(e),
    }
    std::fs::rename(path, archive)
}

pub fn init_file_logger() {
    use simplelog::{
        ColorChoice, CombinedLogger, ConfigBuilder, LevelFilter, TermLogger, TerminalMode,
        WriteLogger,
    };
    let log_dir = log_dir_path();
    let _ = std::fs::create_dir_all(&log_dir);
    let log_file = log_dir.join("press-insert.log");
    if let Err(e) = rotate_log_if_too_large(&log_file) {
        eprintln!("[logger] WARN log rotation failed: {e}");
    }
    let config = ConfigBuilder::new().set_time_format_rfc3339().build();
    let mut loggers: Vec<Box<dyn simplelog::SharedLogger>> = vec![TermLogger::new(
        LevelFilter::Info,
        config.clone(),
        TerminalMode::Mixed,
        ColorChoice::Auto,
    )];
    if let Ok(file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_file)
    {
        loggers.push(WriteLogger::new(LevelFilter::Info, config, file));
    }
    let _ = CombinedLogger::init(loggers);
}

// ── Main Window Hide ──

#[cfg(target_os = "macos")]
fn activate_window_mode<R: Runtime>(app: &AppHandle<R>) {
    let _ = app.set_activation_policy(tauri::ActivationPolicy::Regular);
    let _ = app.set_dock_visibility(true);
    let _ = app.show();
}
// `set_activation_policy` / `set_dock_visibility` are only available on macOS;
// Windows has no equivalent API, so this is a no-op implementation.
#[cfg(not(target_os = "macos"))]
fn activate_window_mode<R: Runtime>(_app: &AppHandle<R>) {}

#[cfg(target_os = "macos")]
fn activate_menu_bar_mode<R: Runtime>(app: &AppHandle<R>) {
    let _ = app.set_activation_policy(tauri::ActivationPolicy::Accessory);
    let _ = app.set_dock_visibility(false);
}
// See activate_window_mode comment.
#[cfg(not(target_os = "macos"))]
fn activate_menu_bar_mode<R: Runtime>(_app: &AppHandle<R>) {}

#[cfg(target_os = "macos")]
fn activate_app<R: Runtime>(app: &AppHandle<R>) {
    let _ = app.run_on_main_thread(|| {
        use objc2::msg_send;
        use objc2::runtime::{AnyClass, AnyObject, Bool};
        unsafe {
            let Some(cls) = AnyClass::get("NSApplication") else {
                return;
            };
            let ns_app: *mut AnyObject = msg_send![cls, sharedApplication];
            if !ns_app.is_null() {
                let _: () = msg_send![ns_app, activateIgnoringOtherApps: Bool::YES];
            }
        }
    });
}
// NSApplication.activateIgnoringOtherApps is a macOS-only API.
// Other platforms have no portable equivalent, so this is a no-op implementation.
#[cfg(not(target_os = "macos"))]
fn activate_app<R: Runtime>(_app: &AppHandle<R>) {}

pub fn hide_main_window<R: Runtime>(app: &AppHandle<R>) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.hide();
    }
    activate_menu_bar_mode(app);
}

pub fn show_main_window_full<R: Runtime>(app: &AppHandle<R>) {
    activate_window_mode(app);
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
    activate_app(app);
}

// ── macOS Permission Wait ──

#[cfg(target_os = "macos")]
pub fn wait_for_app_activation<R: Runtime>(app: &AppHandle<R>) {
    let (tx, rx) = std::sync::mpsc::channel();
    let _ = app.run_on_main_thread(move || {
        use objc2::msg_send;
        use objc2::runtime::{AnyClass, AnyObject, Bool};
        unsafe {
            let Some(cls) = AnyClass::get("NSApplication") else {
                let _ = tx.send(());
                return;
            };
            let ns_app: *mut AnyObject = msg_send![cls, sharedApplication];
            if !ns_app.is_null() {
                let _: () = msg_send![ns_app, activateIgnoringOtherApps: Bool::YES];
            }
        }
        let _ = tx.send(());
    });
    let _ = rx.recv_timeout(Duration::from_millis(800));
    std::thread::sleep(Duration::from_millis(150));
}
// NSApplication.activateIgnoringOtherApps is a macOS-only API;
// other platforms have no portable equivalent, so this is a no-op implementation.
#[cfg(not(target_os = "macos"))]
pub fn wait_for_app_activation<R: Runtime>(_app: &AppHandle<R>) {}

// ── QA Window Drag (macOS) ──

#[cfg(target_os = "macos")]
pub fn make_qa_window_draggable_macos<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>) {
    use objc2::msg_send;
    use objc2::runtime::{AnyObject, Bool};
    let Ok(handle) = window.ns_window() else {
        log::warn!("[qa] ns_window unavailable; drag fix skipped");
        return;
    };
    let ns_window = handle as *mut AnyObject;
    if ns_window.is_null() {
        log::warn!("[qa] ns_window null; drag fix skipped");
        return;
    }
    unsafe {
        let _: () = msg_send![ns_window, setMovableByWindowBackground: Bool::YES];
        let _: () = msg_send![ns_window, setMovable: Bool::YES];
    }
    log::info!("[qa] NSWindow movableByWindowBackground=YES");
}

// ── Windows Title Bar Color ──

#[cfg(target_os = "windows")]
pub fn apply_windows_caption_color<R: Runtime>(window: &tauri::WebviewWindow<R>) {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_CAPTION_COLOR};

    let handle = match window.window_handle().map(|h| h.as_raw()) {
        Ok(RawWindowHandle::Win32(handle)) => handle,
        Ok(other) => {
            log::warn!("[main] unexpected raw window handle: {other:?}");
            return;
        }
        Err(e) => {
            log::warn!("[main] read raw window handle failed: {e}");
            return;
        }
    };
    let hwnd = HWND(handle.hwnd.get() as *mut core::ffi::c_void);
    let glass_match: u32 = 0x00F7F5F5;
    unsafe {
        if let Err(e) = DwmSetWindowAttribute(
            hwnd,
            DWMWA_CAPTION_COLOR,
            &glass_match as *const _ as *const core::ffi::c_void,
            std::mem::size_of_val(&glass_match) as u32,
        ) {
            log::warn!("[main] set caption color failed: {e}");
        }
    }
}

// ── Tray Menu ──

use tauri::menu::{CheckMenuItemBuilder, MenuBuilder, MenuItemBuilder, SubmenuBuilder};

pub(crate) struct MicrophoneTrayMenu {
    pub(crate) submenu: tauri::menu::Submenu<tauri::Wry>,
    pub(crate) items: Vec<commands::TrayMicrophoneMenuItem>,
}

pub(crate) struct StyleTrayMenu {
    pub(crate) submenu: tauri::menu::Submenu<tauri::Wry>,
}

pub struct TrayMenu {
    pub menu: tauri::menu::Menu<tauri::Wry>,
    pub microphone_items: Vec<commands::TrayMicrophoneMenuItem>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct TrayPolishModeMenuEntry {
    id: String,
    label: &'static str,
    mode: types::PolishMode,
    checked: bool,
}

fn tray_style_menu_enabled() -> bool {
    cfg!(target_os = "windows")
}

fn tray_polish_mode_menu_entries(selected: types::PolishMode) -> Vec<TrayPolishModeMenuEntry> {
    use types::PolishMode;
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

fn parse_tray_polish_mode_id(id: &str) -> Option<types::PolishMode> {
    use types::PolishMode;
    match id {
        "style-raw" => Some(PolishMode::Raw),
        "style-light" => Some(PolishMode::Light),
        "style-structured" => Some(PolishMode::Structured),
        "style-formal" => Some(PolishMode::Formal),
        _ => None,
    }
}

pub fn build_tray_menu(
    app: &tauri::AppHandle,
    coordinator: &Arc<coordinator::Coordinator>,
) -> tauri::Result<TrayMenu> {
    let toggle = MenuItemBuilder::with_id("toggle", "显示主窗口").build(app)?;
    let microphone_menu = build_microphone_tray_menu(app, coordinator)?;
    let quit = MenuItemBuilder::with_id("quit", "退出 PressInsert").build(app)?;
    let mut builder = MenuBuilder::new(app);
    let style_menu = if tray_style_menu_enabled() {
        Some(build_style_tray_menu(app, coordinator)?)
    } else {
        None
    };
    if let Some(style_menu) = &style_menu {
        builder = builder.item(&style_menu.submenu);
    }
    let menu = builder
        .items(&[&toggle, &microphone_menu.submenu, &quit])
        .build()?;
    Ok(TrayMenu {
        menu,
        microphone_items: microphone_menu.items,
    })
}

fn build_style_tray_menu(
    app: &tauri::AppHandle,
    coordinator: &Arc<coordinator::Coordinator>,
) -> tauri::Result<StyleTrayMenu> {
    let prefs = coordinator.prefs().get();
    let selected = coordinator
        .style_packs()
        .get_or_default_active(&prefs.active_style_pack_id)
        .map(|pack| pack.base_mode)
        .unwrap_or(prefs.default_mode);
    let mut submenu = SubmenuBuilder::with_id(app, "style", "输出风格");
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
    app: &tauri::AppHandle,
    coordinator: &Arc<coordinator::Coordinator>,
) -> tauri::Result<MicrophoneTrayMenu> {
    let selected = coordinator.prefs().get().microphone_device_name;
    let mut items = Vec::new();
    let mut submenu = SubmenuBuilder::with_id(app, "microphone", "选择麦克风");
    let devices = match recorder::list_input_devices() {
        Ok(devices) => devices,
        Err(err) => {
            log::warn!("[tray] list microphone devices failed: {err}");
            Vec::new()
        }
    };
    let selected_available =
        selected.trim().is_empty() || devices.iter().any(|device| device.name == selected);

    let default_item = CheckMenuItemBuilder::with_id("mic-default", "系统默认麦克风")
        .checked(selected.trim().is_empty() || !selected_available)
        .build(app)?;
    submenu = submenu.item(&default_item);
    items.push(commands::TrayMicrophoneMenuItem {
        id: "mic-default".to_string(),
        device_name: String::new(),
        item: default_item,
    });

    if devices.is_empty() {
        let empty = MenuItemBuilder::with_id("mic-empty", "未发现麦克风")
            .enabled(false)
            .build(app)?;
        submenu = submenu.item(&empty);
    } else {
        for (index, device) in devices.into_iter().enumerate() {
            let id = format!("mic-device-{index}");
            let label = if device.is_default {
                format!("{}（系统默认）", device.name)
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

pub fn refresh_tray_microphone_menu(app: &AppHandle) -> tauri::Result<()> {
    let coordinator = app.state::<Arc<coordinator::Coordinator>>();
    let tray_menu = build_tray_menu(app, &coordinator)?;
    if let Some(tray) = app.tray_by_id("main-tray") {
        tray.set_menu(Some(tray_menu.menu))?;
    }
    let state = app.state::<commands::TrayMicrophoneMenuState>();
    *state.lock() = tray_menu.microphone_items;
    Ok(())
}

fn microphone_device_signature() -> Option<Vec<(String, bool)>> {
    match recorder::list_input_devices() {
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

pub fn start_tray_microphone_watcher(app: AppHandle) {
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
                    let _ = refresh_app.emit("microphone:devices-changed", serde_json::json!({}));
                });
            }
        })
    {
        log::warn!("[tray] start microphone watcher failed: {err}");
    }
}

pub fn handle_microphone_tray_menu_event(app: &AppHandle, id: &str) {
    let tray_items = app.state::<commands::TrayMicrophoneMenuState>();
    let items = tray_items.lock();
    let Some(selected) = items.iter().find(|item| item.id == id) else {
        return;
    };
    let coord = app.state::<Arc<coordinator::Coordinator>>();
    let mut prefs = coord.prefs().get();
    prefs.microphone_device_name = selected.device_name.clone();
    if let Err(err) = coord.prefs().set(prefs.clone()) {
        log::warn!("[tray] save microphone preference failed: {err}");
        return;
    }
    let _ = app.emit("prefs:changed", &prefs);
    commands::sync_tray_microphone_selection(&items, &selected.device_name);
}

pub fn handle_style_tray_menu_event(app: &AppHandle, id: &str) -> bool {
    let Some(mode) = parse_tray_polish_mode_id(id) else {
        return false;
    };
    let coord = app.state::<Arc<coordinator::Coordinator>>();
    if let Err(err) = commands::activate_builtin_style_mode(&coord, app, mode) {
        log::warn!("[tray] activate builtin style mode failed: {err}");
        return true;
    }
    if let Err(err) = refresh_tray_microphone_menu(app) {
        log::warn!("[tray] refresh style menu after polish mode change failed: {err}");
    }
    true
}

// ── CLI Intent Dispatch ──

pub fn dispatch_cli_intent<R: Runtime>(app: &AppHandle<R>, intent: cli::CliIntent) {
    let coordinator = app
        .try_state::<Arc<coordinator::Coordinator>>()
        .map(|s| Arc::clone(&*s));
    let Some(coordinator) = coordinator else {
        log::warn!("[cli] coordinator not yet managed; dropping intent={intent:?}");
        return;
    };
    match intent {
        cli::CliIntent::ToggleDictation => {
            let coord = Arc::clone(&coordinator);
            tauri::async_runtime::spawn(async move {
                let phase = coord.dictation_phase_for_cli();
                match phase {
                    coordinator_state::SessionPhase::Idle => {
                        log::info!("[cli] toggle-dictation: Idle → start_dictation");
                        if let Err(e) = coord.start_dictation().await {
                            log::warn!("[cli] start_dictation failed: {e}");
                        }
                    }
                    coordinator_state::SessionPhase::Listening => {
                        log::info!("[cli] toggle-dictation: Listening → stop_dictation");
                        if let Err(e) = coord.stop_dictation().await {
                            log::warn!("[cli] stop_dictation failed: {e}");
                        }
                    }
                    coordinator_state::SessionPhase::Starting => {
                        log::info!("[cli] toggle-dictation: Starting → stop_dictation (pending)");
                        if let Err(e) = coord.stop_dictation().await {
                            log::warn!("[cli] stop_dictation failed: {e}");
                        }
                    }
                    other => {
                        log::info!("[cli] toggle-dictation ignored (phase={other:?})");
                    }
                }
            });
        }
        cli::CliIntent::ToggleQa => {
            let coord = Arc::clone(&coordinator);
            tauri::async_runtime::spawn(async move {
                log::info!("[cli] toggle-qa: dispatching to qa hotkey handler");
                coord.cli_toggle_qa_panel().await;
            });
        }
        cli::CliIntent::CancelDictation => {
            log::info!("[cli] cancel-dictation: invoking cancel");
            coordinator.cancel_dictation();
        }
    }
}
