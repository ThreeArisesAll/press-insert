//! Press Insert – shared library crate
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
        let got = result
            .context("Intermediate step")
            .context("Outer step");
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
pub mod error;
pub mod events;
pub mod database;
pub mod services;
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
pub mod shortcut;
pub mod template;
pub mod trackpad_gesture;
pub mod tray;
pub mod window;

// ── OpenLess 模块 ──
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
#[cfg(target_os = "linux")]
pub mod linux_fcitx;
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
// OpenLess 窗口管理函数（coordinator / commands 依赖）
// ─────────────────────────────────────────────────────────────
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Runtime};

const LOG_ROTATE_LIMIT_BYTES: u64 = 10 * 1024 * 1024;
#[cfg(target_os = "macos")]
const OPENLESS_BUNDLE_ID: &str = "com.openless.app";

/// 第一次 show 时把 QA 浮窗摆到屏幕底部居中
static QA_WINDOW_POSITIONED: AtomicBool = AtomicBool::new(false);
static TRAY_MICROPHONE_WATCHER_STOPPING: AtomicBool = AtomicBool::new(false);

// ── 胶囊窗口定位 ──

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct LogicalMonitorFrame {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

pub(crate) fn logical_monitor_frame(
    physical_x: i32, physical_y: i32, physical_width: u32, physical_height: u32, scale: f64,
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
    frame: LogicalMonitorFrame, window_width: f64, window_height: f64, bottom_offset: f64,
) -> (f64, f64) {
    let x = frame.x + ((frame.width - window_width) / 2.0).max(0.0);
    let y = frame.y + (frame.height - bottom_offset - window_height).max(0.0);
    (x, y)
}

pub(crate) fn bottom_visual_position(
    frame: LogicalMonitorFrame, window_width: f64, visual_height: f64, bottom_padding: f64, bottom_inset: f64,
) -> (f64, f64) {
    let x = frame.x + ((frame.width - window_width) / 2.0).max(0.0);
    let y = frame.y + (frame.height - visual_height - bottom_padding - bottom_inset).max(0.0);
    (x, y)
}

fn capsule_visual_height(_translation_active: bool) -> f64 {
    #[cfg(target_os = "windows")] { 52.0 }
    #[cfg(not(target_os = "windows"))] { 96.0 }
}

fn capsule_height_for_qa() -> f64 { capsule_visual_height(false) }

#[derive(Clone, Copy, Debug, PartialEq)]
struct CapsuleWindowBounds { width: f64, height: f64, bottom_inset: f64 }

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
        CapsuleWindowBounds { width: 220.0, height: 110.0, bottom_inset: 0.0 }
    }
}

pub(crate) fn position_capsule_bottom_center<R: tauri::Runtime>(
    window: &tauri::WebviewWindow<R>, translation_active: bool,
) -> tauri::Result<()> {
    let bounds = capsule_window_bounds(translation_active);
    let monitor = match window.current_monitor()? {
        Some(m) => m, None => return Ok(()),
    };
    window.set_size(LogicalSize::new(bounds.width, bounds.height))?;
    let scale = monitor.scale_factor();
    let size = monitor.size();
    let pos = monitor.position();
    let frame = logical_monitor_frame(pos.x, pos.y, size.width, size.height, scale);
    let (x, y) = bottom_visual_position(frame, bounds.width, capsule_visual_height(translation_active), 80.0, bounds.bottom_inset);
    window.set_position(LogicalPosition::new(x, y))?;
    Ok(())
}

// ── QA 窗口 ──

const QA_WINDOW_WIDTH: f64 = 380.0;
const QA_WINDOW_HEIGHT: f64 = 440.0;
const QA_WINDOW_GAP_TO_CAPSULE: f64 = 8.0;
const DOCK_BOTTOM_PADDING_FOR_QA: f64 = 80.0;

fn position_qa_window<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>) -> tauri::Result<()> {
    let monitor = match window.current_monitor()? {
        Some(m) => m, None => return Ok(()),
    };
    let scale = monitor.scale_factor();
    let size = monitor.size();
    let pos = monitor.position();
    let frame = logical_monitor_frame(pos.x, pos.y, size.width, size.height, scale);
    let capsule_height = capsule_height_for_qa();
    let (x, y) = bottom_center_position(frame, QA_WINDOW_WIDTH, QA_WINDOW_HEIGHT, DOCK_BOTTOM_PADDING_FOR_QA + capsule_height + QA_WINDOW_GAP_TO_CAPSULE);
    window.set_size(tauri::LogicalSize::new(QA_WINDOW_WIDTH, QA_WINDOW_HEIGHT))?;
    window.set_position(LogicalPosition::new(x, y))?;
    Ok(())
}

pub(crate) fn show_qa_window<R: tauri::Runtime>(app: &AppHandle<R>, content_kind: &str) {
    let Some(window) = app.get_webview_window("qa") else {
        log::info!("[qa] show 跳过：qa 窗口不存在 (content_kind={content_kind})");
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
                        unsafe { let _: () = msg_send![ns, orderFrontRegardless]; }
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
        if window.show().is_err() { return; }
        let _ = window.set_focus();
    }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    { let _ = window.show(); }
    let _ = app.emit_to("qa", "qa:state", serde_json::json!({ "kind": content_kind }));
}

pub(crate) fn hide_qa_window<R: tauri::Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window("qa") {
        let _ = window.hide();
    }
}

#[cfg(target_os = "windows")]
pub(crate) fn refocus_qa_window<R: tauri::Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window("qa") {
        let _ = window.show();
        let _ = window.set_focus();
    }
}
#[cfg(not(target_os = "windows"))]
pub(crate) fn refocus_qa_window<R: tauri::Runtime>(_app: &AppHandle<R>) {}

// ── Less Computer 窗口 (macOS only) ──

#[cfg(target_os = "macos")]
const LESS_COMPUTER_WINDOW_WIDTH: f64 = 400.0;
#[cfg(target_os = "macos")]
const LESS_COMPUTER_WINDOW_MIN_HEIGHT: f64 = 120.0;
#[cfg(target_os = "macos")]
const LESS_COMPUTER_WINDOW_MAX_HEIGHT: f64 = 520.0;

#[cfg(target_os = "macos")]
fn position_less_computer_window<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>, height: f64) -> tauri::Result<()> {
    let monitor = match window.current_monitor()? {
        Some(m) => m, None => return Ok(()),
    };
    let scale = monitor.scale_factor();
    let size = monitor.size();
    let pos = monitor.position();
    let frame = logical_monitor_frame(pos.x, pos.y, size.width, size.height, scale);
    let height = height.clamp(LESS_COMPUTER_WINDOW_MIN_HEIGHT, LESS_COMPUTER_WINDOW_MAX_HEIGHT);
    let capsule_height = capsule_height_for_qa();
    let (x, y) = bottom_center_position(frame, LESS_COMPUTER_WINDOW_WIDTH, height, DOCK_BOTTOM_PADDING_FOR_QA + capsule_height + QA_WINDOW_GAP_TO_CAPSULE);
    window.set_size(tauri::LogicalSize::new(LESS_COMPUTER_WINDOW_WIDTH, height))?;
    window.set_position(LogicalPosition::new(x, y))?;
    Ok(())
}

#[cfg(target_os = "macos")]
pub(crate) fn show_less_computer_window<R: tauri::Runtime>(app: &AppHandle<R>) {
    let Some(window) = app.get_webview_window("less-computer") else { return; };
    if let Err(e) = position_less_computer_window(&window, LESS_COMPUTER_WINDOW_MIN_HEIGHT) {
        log::warn!("[less-computer] position before show failed: {e}");
    }
    let window_clone = window.clone();
    let _ = app.run_on_main_thread(move || {
        use objc2::msg_send;
        use objc2::runtime::AnyObject;
        match window_clone.ns_window() {
            Ok(handle) => {
                let ns = handle as *mut AnyObject;
                if ns.is_null() { let _ = window_clone.show(); }
                else { unsafe { let _: () = msg_send![ns, orderFrontRegardless]; } }
            }
            Err(e) => { log::warn!("[less-computer] ns_window unavailable: {e}"); let _ = window_clone.show(); }
        }
    });
}
#[cfg(not(target_os = "macos"))]
pub(crate) fn show_less_computer_window<R: tauri::Runtime>(_app: &AppHandle<R>) {}

#[cfg(target_os = "macos")]
pub(crate) fn hide_less_computer_window<R: tauri::Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window("less-computer") { let _ = window.hide(); }
}
#[cfg(not(target_os = "macos"))]
pub(crate) fn hide_less_computer_window<R: tauri::Runtime>(_app: &AppHandle<R>) {}

#[cfg(target_os = "macos")]
pub(crate) fn show_less_computer_glow<R: tauri::Runtime>(app: &AppHandle<R>) {
    let Some(window) = app.get_webview_window("less-computer-glow") else { return; };
    let monitor = window.current_monitor().ok().flatten().or_else(|| app.primary_monitor().ok().flatten());
    let bounds: Option<(f64, f64, f64, f64)> = monitor.map(|m| {
        let scale = m.scale_factor();
        let size = m.size();
        let pos = m.position();
        (pos.x as f64 / scale, pos.y as f64 / scale, size.width as f64 / scale, size.height as f64 / scale)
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
                } else { let _ = window_clone.show(); }
            }
            Err(_) => { let _ = window_clone.show(); }
        }
        if let Some((x, y, w, h)) = bounds {
            let _ = window_clone.set_position(tauri::LogicalPosition::new(x, y));
            let _ = window_clone.set_size(tauri::LogicalSize::new(w, h));
        }
    });
}
#[cfg(not(target_os = "macos"))]
pub(crate) fn show_less_computer_glow<R: tauri::Runtime>(_app: &AppHandle<R>) {}

#[cfg(target_os = "macos")]
pub(crate) fn hide_less_computer_glow<R: tauri::Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window("less-computer-glow") { let _ = window.hide(); }
}
#[cfg(not(target_os = "macos"))]
pub(crate) fn hide_less_computer_glow<R: tauri::Runtime>(_app: &AppHandle<R>) {}

#[cfg(target_os = "macos")]
pub(crate) fn resize_less_computer_window<R: tauri::Runtime>(app: &AppHandle<R>, height: f64) {
    let Some(window) = app.get_webview_window("less-computer") else { return; };
    let height = height.clamp(LESS_COMPUTER_WINDOW_MIN_HEIGHT, LESS_COMPUTER_WINDOW_MAX_HEIGHT);
    let scale = window.scale_factor().unwrap_or(1.0);
    match (window.outer_position(), window.outer_size()) {
        (Ok(pos), Ok(size)) => {
            let x = pos.x as f64 / scale;
            let cur_top = pos.y as f64 / scale;
            let cur_h = size.height as f64 / scale;
            let bottom = cur_top + cur_h;
            let monitor_top = window.current_monitor().ok().flatten()
                .map(|m| {
                    let p = m.position(); let s = m.size();
                    logical_monitor_frame(p.x, p.y, s.width, s.height, m.scale_factor()).y
                })
                .unwrap_or(f64::NEG_INFINITY);
            let new_y = (bottom - height).max(monitor_top);
            let _ = window.set_size(tauri::LogicalSize::new(LESS_COMPUTER_WINDOW_WIDTH, height));
            let _ = window.set_position(tauri::LogicalPosition::new(x, new_y));
        }
        _ => {
            if let Err(e) = position_less_computer_window(&window, height) {
                log::warn!("[less-computer] resize fallback failed: {e}");
            }
        }
    }
}
#[cfg(not(target_os = "macos"))]
pub(crate) fn resize_less_computer_window<R: tauri::Runtime>(_app: &AppHandle<R>, _height: f64) {}

// ── 主窗口 ──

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
            let Some(cls) = AnyClass::get("NSApplication") else { return; };
            let ns_app: *mut AnyObject = msg_send![cls, sharedApplication];
            if ns_app.is_null() { return; }
            let is_active: Bool = msg_send![ns_app, isActive];
            if !is_active.as_bool() { return; }
            let Some(main) = main else { return; };
            match main.ns_window() {
                Ok(handle) => {
                    let main_win = handle as *mut AnyObject;
                    if !main_win.is_null() { let _: () = msg_send![main_win, makeKeyWindow]; }
                }
                Err(e) => log::warn!("[main] ns_window unavailable: {e}"),
            }
        }
    });
}
#[cfg(not(target_os = "macos"))]
pub(crate) fn restore_main_window_key_if_active<R: Runtime>(_app: &AppHandle<R>) {}

// ── 麦克风权限 ──

pub(crate) fn request_microphone_from_foreground<R: Runtime>(app: &AppHandle<R>) -> permissions::PermissionStatus {
    show_main_window(app);
    permissions::request_microphone()
}

// ── 日志 ──

pub fn log_dir_path() -> std::path::PathBuf {
    #[cfg(target_os = "macos")]
    {
        if let Ok(home) = std::env::var("HOME") {
            return std::path::PathBuf::from(home).join("Library").join("Logs").join("OpenLess");
        }
    }
    #[cfg(target_os = "windows")]
    {
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            return std::path::PathBuf::from(local).join("OpenLess").join("Logs");
        }
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if let Ok(home) = std::env::var("HOME") {
            return std::path::PathBuf::from(home).join(".local").join("share").join("OpenLess").join("logs");
        }
    }
    std::env::temp_dir().join("OpenLess")
}

// ── 托盘麦克风菜单（stub — 返回空） ──

pub(crate) fn refresh_tray_microphone_menu(_app: &AppHandle) -> tauri::Result<()> {
    Ok(()) // Stub: 托盘麦克风菜单暂不在 press-insert 中实现
}
