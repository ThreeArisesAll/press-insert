use serde::{Deserialize, Serialize};
use std::collections::HashMap;
#[cfg(target_os = "macos")]
use std::ffi::CStr;
use std::fs;
use std::path::Path;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

use crate::insert_session::{
    begin_insert_session, derive_focus_target, end_main_window_input_flow,
    ensure_insert_session_available, previous_window_has_strong_target, set_main_window_visibility,
    ForegroundWindowInfo, InsertSessionGuard, InsertSessionOwner, ShortcutGlobalState,
};
#[cfg(target_os = "macos")]
use cocoa::base::{id, nil, BOOL, YES};
#[cfg(target_os = "macos")]
use cocoa::foundation::{NSAutoreleasePool, NSString};
#[cfg(target_os = "macos")]
use objc::{class, msg_send, sel, sel_impl};

// ============================================================================
// Type Definitions
// ============================================================================

/// Rectangle for anchoring auxiliary dialogs near the previous input target.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FocusAnchorRect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

/// Anchor + monitor work area used for multi-display dialog positioning.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FocusAnchorContext {
    pub anchor: FocusAnchorRect,
    pub monitor_work_area: FocusAnchorRect,
}

/// Runtime diagnostics for how confidently the app can identify insertion targets.
#[cfg(test)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InsertCapabilityDiagnostics {
    pub platform: String,
    pub runtime_context: String,
    pub confirmation_scope: String,
    pub window_confirmation_available: bool,
    pub direct_insert_listener_ready: bool,
    pub direct_insert_listener_mode: String,
    pub paste_hotkey_mode: String,
    pub paste_hotkey_label: String,
    pub summary: String,
    pub details: Vec<String>,
}

/// Result type for copy and paste operations
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CopyPasteResult {
    pub success: bool,
    pub message: String,
    pub needs_manual_paste: bool,
}

// ============================================================================
// Constants
// ============================================================================

/// Substring used to detect if a window belongs to this app.
/// Must be lowercase since we do case-insensitive matching.
const APP_WINDOW_TITLE_SUBSTR: &str = "press insert";
const PASTE_HOTKEY_MODE_SETTING_KEY: &str = "pi_paste_hotkey_mode";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PasteHotkeyMode {
    Standard,
    CtrlShiftV,
}

impl PasteHotkeyMode {
    fn from_setting_value(value: Option<&str>) -> Self {
        match value.map(str::trim).filter(|value| !value.is_empty()) {
            Some(value) if value.eq_ignore_ascii_case("ctrl-shift-v") => Self::CtrlShiftV,
            _ => Self::Standard,
        }
    }

    #[cfg(test)]
    fn as_setting_value(self) -> &'static str {
        match self {
            Self::Standard => "ctrl-v",
            Self::CtrlShiftV => "ctrl-shift-v",
        }
    }

    fn setting_label(self) -> &'static str {
        match self {
            Self::Standard => "Ctrl+V",
            Self::CtrlShiftV => "Ctrl+Shift+V",
        }
    }

    #[cfg(windows)]
    fn effective_paste_label(self) -> &'static str {
        self.setting_label()
    }

    #[cfg(target_os = "macos")]
    fn effective_paste_label(self) -> &'static str {
        let _ = self;
        "Cmd+V"
    }

    #[cfg(not(any(windows, target_os = "macos")))]
    fn effective_paste_label(self) -> &'static str {
        let _ = self;
        "paste shortcut"
    }
}

fn load_paste_hotkey_mode_from_db(app_handle: &AppHandle) -> PasteHotkeyMode {
    let raw_value = crate::database::with_database(app_handle, |db| {
        db.get_setting(PASTE_HOTKEY_MODE_SETTING_KEY)
            .map_err(|error| error.to_string())
    })
    .ok()
    .flatten();

    PasteHotkeyMode::from_setting_value(raw_value.as_deref())
}

fn detect_insert_runtime_context() -> &'static str {
    #[cfg(windows)]
    {
        "windows"
    }

    #[cfg(target_os = "macos")]
    {
        "macos"
    }

    #[cfg(not(any(windows, target_os = "macos")))]
    {
        "unsupported"
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InsertPartInput {
    pub kind: String,
    pub text: Option<String>,
    pub image_path: Option<String>,
    pub video_path: Option<String>,
    pub audio_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum InsertPart {
    Text(String),
    ImagePath(String),
    VideoPath(String),
    AudioPath(String),
}

impl InsertPart {
    /// Returns true if this part represents a file (image, video, or audio).
    pub fn is_file(&self) -> bool {
        matches!(
            self,
            InsertPart::ImagePath(_) | InsertPart::VideoPath(_) | InsertPart::AudioPath(_)
        )
    }
}

#[cfg_attr(windows, allow(dead_code))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ClipboardWriteMode {
    Text,
    ImageData,
    FileList,
}

impl ClipboardWriteMode {
    fn uses_file_list_readiness(self) -> bool {
        matches!(self, Self::FileList)
    }
}

#[cfg(test)]
fn build_insert_capability_diagnostics(
    platform: &str,
    runtime_context: &str,
    confirmation_scope: &str,
    window_confirmation_available: bool,
    direct_insert_listener: crate::pi_trigger::DirectInsertListenerStatus,
    paste_hotkey_mode: PasteHotkeyMode,
) -> InsertCapabilityDiagnostics {
    let summary = match (platform, confirmation_scope) {
        ("windows", "window") => {
            "Windows currently uses native window handles for window-level focus confirmation."
        }
        ("macos", "window") => {
            "macOS currently confirms both the frontmost application and the focused window title."
        }
        ("macos", "application") => {
            "macOS currently confirms the frontmost application, but not a focused window title."
        }
        ("unsupported", "limited") => {
            "This platform is unsupported and is running in a limited insertion-confirmation mode."
        }
        _ => "This platform is currently using a limited insertion-confirmation path.",
    }
    .to_string();

    let mut details = Vec::new();
    match (platform, confirmation_scope) {
        ("macos", "window") => {
            details.push(
                "Accessibility-backed window title enrichment is available, so Direct Insert can distinguish the target window more precisely.".to_string(),
            );
        }
        ("macos", "application") => {
            details.push(
                "Grant macOS Accessibility if you want focused-window title confirmation instead of application-level confirmation.".to_string(),
            );
        }
        ("unsupported", "limited") => {
            details.push(
                "This platform is outside the supported Windows/macOS surface, so insertion confirmation is intentionally limited.".to_string(),
            );
        }
        _ => {}
    }

    if direct_insert_listener.ready {
        details.push(format!(
            "Direct Insert trigger listener is active in `{}` mode.",
            direct_insert_listener.mode
        ));
    } else {
        details.push(
            "Direct Insert trigger listener is not ready. If *- does not fire globally, review platform permissions and restart the app."
                .to_string(),
        );
    }

    if let Some(detail) = direct_insert_listener.detail {
        details.push(detail);
    }

    details.push(format!(
        "Paste shortcut is currently set to `{}`.",
        paste_hotkey_mode.setting_label()
    ));

    #[cfg(target_os = "macos")]
    if paste_hotkey_mode == PasteHotkeyMode::CtrlShiftV {
        details.push(
            "The Ctrl+Shift+V compatibility shortcut currently only changes Windows paste dispatch; macOS continues to use Cmd+V.".to_string(),
        );
    }

    InsertCapabilityDiagnostics {
        platform: platform.to_string(),
        runtime_context: runtime_context.to_string(),
        confirmation_scope: confirmation_scope.to_string(),
        window_confirmation_available,
        direct_insert_listener_ready: direct_insert_listener.ready,
        direct_insert_listener_mode: direct_insert_listener.mode,
        paste_hotkey_mode: paste_hotkey_mode.as_setting_value().to_string(),
        paste_hotkey_label: paste_hotkey_mode.effective_paste_label().to_string(),
        summary,
        details,
    }
}

fn is_foreground_window_owned_by_app(foreground_info: &ForegroundWindowInfo) -> bool {
    #[cfg(windows)]
    {
        if let Some(process_name) = &foreground_info.process_name {
            if let Some(pid_str) = process_name.strip_prefix("PID: ") {
                if let Ok(pid) = pid_str.trim().parse::<u32>() {
                    if pid == std::process::id() {
                        return true;
                    }
                }
            }
        }
    }

    if let Some(title) = &foreground_info.window_title {
        return title.to_ascii_lowercase().contains(APP_WINDOW_TITLE_SUBSTR);
    }

    false
}

fn update_previous_window_from_observed(
    state: &ShortcutGlobalState,
    observed: ForegroundWindowInfo,
    log_prefix: &str,
) -> Result<ForegroundWindowInfo, String> {
    let mut previous_window_guard = state
        .previous_window
        .lock()
        .map_err(|e| format!("Failed to lock previous window: {}", e))?;

    if is_foreground_window_owned_by_app(&observed) {
        if let Some(existing) = previous_window_guard.clone() {
            eprintln!(
                "{} Observed app window as foreground, preserving previous target: {:?}",
                log_prefix, existing.window_title
            );
            return Ok(existing);
        }
    }

    *previous_window_guard = Some(observed.clone());
    Ok(observed)
}

#[cfg(windows)]
fn parse_window_handle_to_hwnd(
    window_handle: &str,
) -> Result<windows::Win32::Foundation::HWND, String> {
    let hwnd_value = usize::from_str_radix(window_handle.trim_start_matches("0x"), 16)
        .map_err(|e| format!("Failed to parse window handle: {}", e))?;
    Ok(windows::Win32::Foundation::HWND(hwnd_value as *mut _))
}

#[cfg(windows)]
fn get_focus_anchor_rect_from_handle(window_handle: &str) -> Option<FocusAnchorRect> {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::UI::WindowsAndMessaging::GetWindowRect;

    let hwnd = parse_window_handle_to_hwnd(window_handle).ok()?;
    if hwnd.is_invalid() {
        return None;
    }

    let mut rect = RECT::default();
    unsafe {
        if GetWindowRect(hwnd, &mut rect).is_err() {
            return None;
        }
    }

    let width = rect.right - rect.left;
    let height = rect.bottom - rect.top;
    if width <= 0 || height <= 0 {
        return None;
    }

    Some(FocusAnchorRect {
        x: rect.left,
        y: rect.top,
        width,
        height,
    })
}

#[cfg(windows)]
fn get_monitor_work_area_from_handle(window_handle: &str) -> Option<FocusAnchorRect> {
    use windows::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };

    let hwnd = parse_window_handle_to_hwnd(window_handle).ok()?;
    if hwnd.is_invalid() {
        return None;
    }

    unsafe {
        let monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        if monitor.is_invalid() {
            return None;
        }

        let mut monitor_info = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };

        if !GetMonitorInfoW(monitor, &mut monitor_info as *mut MONITORINFO).as_bool() {
            return None;
        }

        let width = monitor_info.rcWork.right - monitor_info.rcWork.left;
        let height = monitor_info.rcWork.bottom - monitor_info.rcWork.top;
        if width <= 0 || height <= 0 {
            return None;
        }

        Some(FocusAnchorRect {
            x: monitor_info.rcWork.left,
            y: monitor_info.rcWork.top,
            width,
            height,
        })
    }
}

#[cfg(windows)]
fn get_gui_thread_focus_handle(thread_id: u32) -> Option<String> {
    use windows::Win32::UI::WindowsAndMessaging::{GetGUIThreadInfo, GUITHREADINFO};

    if thread_id == 0 {
        return None;
    }

    let mut gui_info = GUITHREADINFO {
        cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
        ..Default::default()
    };

    unsafe {
        if GetGUIThreadInfo(thread_id, &mut gui_info).is_err() {
            return None;
        }

        if gui_info.hwndFocus.is_invalid() {
            None
        } else {
            Some(format!("{:p}", gui_info.hwndFocus.0))
        }
    }
}

pub(crate) struct ClipboardMonitoringPauseGuard {
    resume_needed: bool,
    log_prefix: String,
}

impl ClipboardMonitoringPauseGuard {
    pub(crate) fn pause(log_prefix: &str) -> Self {
        let mut resume_needed = false;

        match crate::clipboard::get_clipboard_manager() {
            Ok(manager) => {
                if manager.is_running() {
                    match manager.stop() {
                        Ok(_) => {
                            resume_needed = true;
                            eprintln!(
                                "{} Clipboard monitoring paused for quick insert",
                                log_prefix
                            );
                        }
                        Err(error) => {
                            eprintln!(
                                "{} Failed to pause clipboard monitoring: {}",
                                log_prefix, error
                            );
                        }
                    }
                }
            }
            Err(error) => {
                eprintln!(
                    "{} Clipboard manager unavailable while pausing monitor: {}",
                    log_prefix, error
                );
            }
        }

        Self {
            resume_needed,
            log_prefix: log_prefix.to_string(),
        }
    }
}

impl Drop for ClipboardMonitoringPauseGuard {
    fn drop(&mut self) {
        if !self.resume_needed {
            return;
        }

        match crate::clipboard::get_clipboard_manager() {
            Ok(manager) => {
                if let Err(error) = manager.start() {
                    eprintln!(
                        "{} Failed to resume clipboard monitoring: {}",
                        self.log_prefix, error
                    );
                } else {
                    eprintln!("{} Clipboard monitoring resumed", self.log_prefix);
                }
            }
            Err(error) => {
                eprintln!(
                    "{} Clipboard manager unavailable while resuming monitor: {}",
                    self.log_prefix, error
                );
            }
        }
    }
}

// ============================================================================
// Platform-Specific Implementations
// ============================================================================

/// Get information about the current foreground window (Windows)
#[cfg(windows)]
pub fn get_foreground_window_info_internal() -> ForegroundWindowInfo {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId,
    };

    unsafe {
        let hwnd = GetForegroundWindow();

        if hwnd.is_invalid() {
            return ForegroundWindowInfo {
                window_title: None,
                process_name: None,
                window_handle: None,
                focus_handle: None,
            };
        }

        // Get window title
        let mut title_buffer: [u16; 512] = [0; 512];
        let len = GetWindowTextW(hwnd, &mut title_buffer);
        let window_title = if len > 0 {
            let title_string = OsString::from_wide(&title_buffer[..len as usize]);
            Some(title_string.to_string_lossy().to_string())
        } else {
            None
        };

        // Get process ID
        let mut process_id: u32 = 0;
        let thread_id = GetWindowThreadProcessId(hwnd, Some(&mut process_id as *mut u32));
        let focus_handle = get_gui_thread_focus_handle(thread_id);

        // Store the raw HWND value as isize for later restoration
        ForegroundWindowInfo {
            window_title,
            process_name: Some(format!("PID: {}", process_id)),
            window_handle: Some(format!("{:p}", hwnd.0)),
            focus_handle,
        }
    }
}

/// Restore focus to the previous window (Windows)
#[cfg(windows)]
pub fn restore_focus_to_previous_window(
    window_handle: &str,
    focus_handle: Option<&str>,
) -> Result<(), String> {
    use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
    use windows::Win32::UI::Input::KeyboardAndMouse::SetFocus;
    use windows::Win32::UI::WindowsAndMessaging::{
        BringWindowToTop, GetForegroundWindow, GetWindowThreadProcessId, SetForegroundWindow,
        ShowWindow, SW_SHOW,
    };

    // Parse the window handle from string (format: "0x...")
    let target_hwnd = parse_window_handle_to_hwnd(window_handle)?;
    let target_focus_hwnd = focus_handle
        .and_then(|handle| parse_window_handle_to_hwnd(handle).ok())
        .filter(|handle| !handle.is_invalid());

    unsafe {
        // Get current foreground window and thread
        let current_hwnd = GetForegroundWindow();
        let foreground_thread = GetWindowThreadProcessId(current_hwnd, None);
        let target_thread = GetWindowThreadProcessId(target_hwnd, None);
        let caller_thread = GetCurrentThreadId();

        eprintln!(
            "[restore_focus] Caller thread: {}, Foreground thread: {}, Target thread: {}",
            caller_thread, foreground_thread, target_thread
        );

        let mut attached_pairs: Vec<(u32, u32)> = Vec::with_capacity(2);
        let mut attach_pair = |a: u32, b: u32| {
            if a == b {
                return;
            }
            if attached_pairs.iter().any(|(x, y)| *x == a && *y == b) {
                return;
            }

            let attach_result = AttachThreadInput(a, b, true);
            eprintln!(
                "[restore_focus] AttachThreadInput({}, {}, true) result: {:?}",
                a, b, attach_result
            );
            attached_pairs.push((a, b));
        };

        // IMPORTANT: attach caller thread to foreground/target thread.
        // Attaching foreground<->target alone is insufficient for SetFocus from this process.
        attach_pair(caller_thread, foreground_thread);
        attach_pair(caller_thread, target_thread);

        if let Some(focus_hwnd) = target_focus_hwnd {
            let previous_focus = SetFocus(focus_hwnd);
            eprintln!(
                "[restore_focus] Pre-foreground SetFocus target={:?}, previous={:?}",
                focus_hwnd, previous_focus
            );
        }

        // Try multiple methods to ensure focus switch
        let _ = BringWindowToTop(target_hwnd);
        let _ = ShowWindow(target_hwnd, SW_SHOW);
        let result = SetForegroundWindow(target_hwnd);
        eprintln!("[restore_focus] SetForegroundWindow result: {:?}", result);

        if let Some(focus_hwnd) = target_focus_hwnd {
            let previous_focus = SetFocus(focus_hwnd);
            eprintln!(
                "[restore_focus] Post-foreground SetFocus target={:?}, previous={:?}",
                focus_hwnd, previous_focus
            );
        }

        for (a, b) in attached_pairs.into_iter().rev() {
            let detach_result = AttachThreadInput(a, b, false);
            eprintln!(
                "[restore_focus] AttachThreadInput({}, {}, false) result: {:?}",
                a, b, detach_result
            );
        }

        if !result.as_bool() {
            eprintln!(
                "[restore_focus] Warning: SetForegroundWindow returned false, but continuing anyway"
            );
        }

        eprintln!(
            "[restore_focus] Attempted to restore focus to window: {}",
            window_handle
        );
        Ok(())
    }
}

/// Restore focus to the previous window (unsupported platforms)
#[cfg(not(any(windows, target_os = "macos")))]
pub fn restore_focus_to_previous_window(
    _window_handle: &str,
    _focus_handle: Option<&str>,
) -> Result<(), String> {
    Err("This platform is unsupported by Press Insert.".to_string())
}

#[cfg(target_os = "macos")]
#[derive(Debug, Clone)]
struct MacOsForegroundSnapshot {
    bundle_identifier: Option<String>,
    localized_name: Option<String>,
    process_id: i32,
    focused_window_title: Option<String>,
}

#[cfg(target_os = "macos")]
#[derive(Debug, Clone, PartialEq, Eq)]
enum MacOsApplicationHandle {
    BundleIdentifier(String),
    ProcessId(i32),
}

#[cfg(target_os = "macos")]
unsafe fn nsstring_to_string(value: id) -> Option<String> {
    if value == nil {
        return None;
    }

    let utf8: *const std::os::raw::c_char = msg_send![value, UTF8String];
    if utf8.is_null() {
        return None;
    }

    Some(CStr::from_ptr(utf8).to_string_lossy().into_owned())
}

#[cfg(target_os = "macos")]
fn parse_macos_application_handle(window_handle: &str) -> Option<MacOsApplicationHandle> {
    let handle = window_handle.trim();
    if let Some(bundle_identifier) = handle.strip_prefix("bundle:") {
        return trim_non_empty(Some(bundle_identifier))
            .map(MacOsApplicationHandle::BundleIdentifier);
    }

    handle
        .strip_prefix("pid:")
        .and_then(|raw_pid| raw_pid.trim().parse::<i32>().ok())
        .filter(|process_id| *process_id > 0)
        .map(MacOsApplicationHandle::ProcessId)
}

#[cfg(target_os = "macos")]
fn macos_front_window_title() -> Option<String> {
    use std::process::Command;

    let script = r#"tell application "System Events"
set frontProcess to first application process whose frontmost is true
try
return name of front window of frontProcess
on error
return ""
end try
end tell"#;

    let output = Command::new("osascript")
        .arg("-e")
        .arg(script)
        .output()
        .ok()?;

    if !output.status.success() {
        return None;
    }

    let raw_title = String::from_utf8(output.stdout).ok()?;
    normalize_window_title(Some(raw_title.as_str()))
}

#[cfg(target_os = "macos")]
fn macos_accessibility_window_query_available() -> bool {
    use std::process::Command;

    let script = format!(
        r#"tell application "System Events"
try
set targetProcess to first application process whose unix id is {}
return name of front window of targetProcess
on error
return ""
end try
end tell"#,
        std::process::id()
    );

    let output = match Command::new("osascript").arg("-e").arg(script).output() {
        Ok(output) => output,
        Err(_) => return false,
    };

    if !output.status.success() {
        return false;
    }

    String::from_utf8(output.stdout)
        .ok()
        .and_then(|raw_title| normalize_window_title(Some(raw_title.as_str())))
        .is_some()
}

#[cfg(target_os = "macos")]
fn get_macos_foreground_snapshot() -> Option<MacOsForegroundSnapshot> {
    unsafe {
        let pool = NSAutoreleasePool::new(nil);
        let workspace: id = msg_send![class!(NSWorkspace), sharedWorkspace];
        if workspace == nil {
            let _: () = msg_send![pool, drain];
            return None;
        }

        let application: id = msg_send![workspace, frontmostApplication];
        if application == nil {
            let _: () = msg_send![pool, drain];
            return None;
        }

        let process_id: i32 = msg_send![application, processIdentifier];
        let bundle_identifier: id = msg_send![application, bundleIdentifier];
        let localized_name: id = msg_send![application, localizedName];

        let snapshot = MacOsForegroundSnapshot {
            bundle_identifier: trim_non_empty(nsstring_to_string(bundle_identifier).as_deref()),
            localized_name: trim_non_empty(nsstring_to_string(localized_name).as_deref()),
            process_id,
            focused_window_title: macos_front_window_title(),
        };

        let _: () = msg_send![pool, drain];
        Some(snapshot)
    }
}

#[cfg(target_os = "macos")]
fn activate_macos_application(target: &MacOsApplicationHandle) -> Result<(), String> {
    unsafe {
        let pool = NSAutoreleasePool::new(nil);
        let running_application_class = class!(NSRunningApplication);

        let application: id = match target {
            MacOsApplicationHandle::ProcessId(process_id) => {
                msg_send![running_application_class, runningApplicationWithProcessIdentifier: *process_id]
            }
            MacOsApplicationHandle::BundleIdentifier(bundle_identifier) => {
                let ns_bundle_identifier = NSString::alloc(nil).init_str(bundle_identifier);
                let applications: id = msg_send![
                    running_application_class,
                    runningApplicationsWithBundleIdentifier: ns_bundle_identifier
                ];
                if applications == nil {
                    nil
                } else {
                    msg_send![applications, firstObject]
                }
            }
        };

        if application == nil {
            let _: () = msg_send![pool, drain];
            return Err("Target macOS application is not running".to_string());
        }

        const NS_APPLICATION_ACTIVATE_ALL_WINDOWS: usize = 1 << 0;
        const NS_APPLICATION_ACTIVATE_IGNORING_OTHER_APPS: usize = 1 << 1;
        let activate_options =
            NS_APPLICATION_ACTIVATE_ALL_WINDOWS | NS_APPLICATION_ACTIVATE_IGNORING_OTHER_APPS;
        let activated: BOOL = msg_send![application, activateWithOptions: activate_options];

        let _: () = msg_send![pool, drain];

        if activated == YES {
            Ok(())
        } else {
            Err("macOS activation returned false".to_string())
        }
    }
}

/// Restore focus to the previous window (macOS)
#[cfg(target_os = "macos")]
pub fn restore_focus_to_previous_window(
    window_handle: &str,
    _focus_handle: Option<&str>,
) -> Result<(), String> {
    use std::process::Command;

    if let Some(target) = parse_macos_application_handle(window_handle) {
        if let Err(error) = activate_macos_application(&target) {
            eprintln!(
                "[restore_focus] Native macOS activation failed for {}: {}",
                window_handle, error
            );
        } else {
            eprintln!(
                "[restore_focus] Restored focus using native macOS activation for {}",
                window_handle
            );
            return Ok(());
        }
    }

    let result = Command::new("osascript")
        .arg("-e")
        .arg("tell application \"System Events\" to keystroke tab using command down")
        .output();

    match result {
        Ok(_) => Ok(()),
        Err(e) => Err(format!("Failed to restore focus: {}", e)),
    }
}

/// Get information about the current foreground window (macOS)
#[cfg(target_os = "macos")]
pub fn get_foreground_window_info_internal() -> ForegroundWindowInfo {
    if let Some(snapshot) = get_macos_foreground_snapshot() {
        let window_handle = crate::insert_session::build_macos_application_handle(
            snapshot.bundle_identifier.as_deref(),
            Some(snapshot.process_id),
        );
        let focus_handle = crate::insert_session::build_macos_focus_handle(
            window_handle.as_deref(),
            snapshot.focused_window_title.as_deref(),
        );

        ForegroundWindowInfo {
            window_title: snapshot
                .focused_window_title
                .clone()
                .or_else(|| snapshot.localized_name.clone())
                .or_else(|| snapshot.bundle_identifier.clone()),
            process_name: snapshot
                .bundle_identifier
                .clone()
                .or_else(|| snapshot.localized_name.clone())
                .or_else(|| Some(format!("PID: {}", snapshot.process_id))),
            window_handle,
            focus_handle,
        }
    } else {
        ForegroundWindowInfo {
            window_title: None,
            process_name: None,
            window_handle: None,
            focus_handle: None,
        }
    }
}

/// Get information about the current foreground window (unsupported platforms)
#[cfg(not(any(windows, target_os = "macos")))]
pub fn get_foreground_window_info_internal() -> ForegroundWindowInfo {
    ForegroundWindowInfo {
        window_title: Some("Unsupported platform".to_string()),
        process_name: None,
        window_handle: None,
        focus_handle: None,
    }
}

/// Copy text to clipboard
pub fn copy_to_clipboard_internal(text: &str) -> Result<(), String> {
    let mut clipboard =
        arboard::Clipboard::new().map_err(|e| format!("Failed to access clipboard: {}", e))?;

    clipboard
        .set_text(text)
        .map_err(|e| format!("Failed to set clipboard text: {}", e))?;

    Ok(())
}

#[cfg_attr(not(test), allow(dead_code))]
fn preferred_clipboard_write_mode(part: &InsertPart) -> ClipboardWriteMode {
    match part {
        InsertPart::Text(_) => ClipboardWriteMode::Text,
        InsertPart::ImagePath(_) => ClipboardWriteMode::ImageData,
        InsertPart::VideoPath(_) | InsertPart::AudioPath(_) => ClipboardWriteMode::FileList,
    }
}

fn copy_image_to_clipboard_with_mode(image_path: &str) -> Result<ClipboardWriteMode, String> {
    if image_path.trim().is_empty() {
        return Err("Image path is empty".to_string());
    }

    let path = Path::new(image_path);
    if !path.exists() {
        return Err(format!("Image file not found: {}", image_path));
    }

    use std::borrow::Cow;

    let image_result = (|| -> Result<(), String> {
        let image = image::ImageReader::open(path)
            .map_err(|e| format!("Failed to open image file: {}", e))?
            .decode()
            .map_err(|e| format!("Failed to decode image file: {}", e))?;

        let width = image.width();
        let height = image.height();
        if width == 0 || height == 0 {
            return Err("Image has invalid dimensions".to_string());
        }

        let rgba = image.to_rgba8();
        let mut clipboard =
            arboard::Clipboard::new().map_err(|e| format!("Failed to access clipboard: {}", e))?;
        clipboard
            .set_image(arboard::ImageData {
                width: width as usize,
                height: height as usize,
                bytes: Cow::Owned(rgba.into_raw()),
            })
            .map_err(|e| format!("Failed to set clipboard image: {}", e))?;
        Ok(())
    })();

    match image_result {
        Ok(()) => Ok(ClipboardWriteMode::ImageData),
        Err(error) => {
            eprintln!(
                "[copy_image_to_clipboard_internal] Falling back to file-list clipboard: {}",
                error
            );

            #[cfg(windows)]
            copy_image_path_to_file_list_clipboard_windows(image_path)?;

            #[cfg(not(windows))]
            copy_file_path_to_file_list_clipboard_cross_platform(image_path)?;

            Ok(ClipboardWriteMode::FileList)
        }
    }
}

#[allow(dead_code)]
pub fn copy_image_to_clipboard_internal(image_path: &str) -> Result<(), String> {
    copy_image_to_clipboard_with_mode(image_path).map(|_| ())
}

fn copy_media_file_to_clipboard_internal(
    media_type: &str,
    file_path: &str,
) -> Result<ClipboardWriteMode, String> {
    if file_path.trim().is_empty() {
        return Err(format!("{} path is empty", media_type));
    }

    let path = Path::new(file_path);
    if !path.exists() {
        return Err(format!("{} file not found: {}", media_type, file_path));
    }

    #[cfg(windows)]
    {
        copy_file_path_to_file_list_clipboard_windows(file_path)?;
        Ok(ClipboardWriteMode::FileList)
    }

    #[cfg(not(windows))]
    {
        copy_file_path_to_file_list_clipboard_cross_platform(file_path)?;
        Ok(ClipboardWriteMode::FileList)
    }
}

fn copy_insert_part_to_clipboard_with_mode(
    part: &InsertPart,
) -> Result<ClipboardWriteMode, String> {
    // Choose clipboard transport from the payload shape only. The receiving app
    // decides whether it can consume the pasted clipboard data.
    match part {
        InsertPart::Text(text) => {
            copy_to_clipboard_internal(text)?;
            Ok(ClipboardWriteMode::Text)
        }
        InsertPart::ImagePath(path) => copy_image_to_clipboard_with_mode(path),
        InsertPart::VideoPath(path) => copy_media_file_to_clipboard_internal("Video", path),
        InsertPart::AudioPath(path) => copy_media_file_to_clipboard_internal("Audio", path),
    }
}

pub fn copy_insert_part_to_clipboard(part: &InsertPart) -> Result<(), String> {
    copy_insert_part_to_clipboard_with_mode(part).map(|_| ())
}

fn is_media_path_unavailable_error(error: &str) -> bool {
    let error_lower = error.to_ascii_lowercase();
    error_lower.contains("path is empty")
        || error_lower.contains("no image path")
        || error_lower.contains("no video path")
        || error_lower.contains("no audio path")
        || error_lower.contains("file not found")
        || error_lower.contains("failed to resolve file path")
}

fn should_skip_media_prepare_error(content_type: &str, error: &str) -> bool {
    matches!(content_type, "image" | "video" | "audio") && is_media_path_unavailable_error(error)
}

fn should_skip_insert_part_copy_error(part: &InsertPart, error: &str) -> bool {
    part.is_file() && is_media_path_unavailable_error(error)
}

#[cfg(not(windows))]
fn copy_file_path_to_file_list_clipboard_cross_platform(file_path: &str) -> Result<(), String> {
    let canonical_path = canonicalize_clipboard_file_path(file_path)?;

    #[cfg(target_os = "macos")]
    {
        match copy_file_path_to_file_list_clipboard_macos_native(&canonical_path) {
            Ok(()) => return Ok(()),
            Err(error) => {
                eprintln!(
                    "[copy_file_path_to_file_list_clipboard_cross_platform] macOS native pasteboard fallback to arboard: {}",
                    error
                );
            }
        }
    }

    copy_file_path_to_file_list_clipboard_arboard(&canonical_path)
}

#[cfg(not(windows))]
fn canonicalize_clipboard_file_path(file_path: &str) -> Result<std::path::PathBuf, String> {
    if file_path.trim().is_empty() {
        return Err("File path is empty".to_string());
    }

    let source_path = Path::new(file_path);
    if !source_path.exists() {
        return Err(format!("File not found: {}", file_path));
    }

    fs::canonicalize(source_path).map_err(|e| format!("Failed to resolve file path: {}", e))
}

#[cfg(not(windows))]
fn copy_file_path_to_file_list_clipboard_arboard(
    canonical_path: &std::path::PathBuf,
) -> Result<(), String> {
    let file_list = [canonical_path];

    let mut clipboard =
        arboard::Clipboard::new().map_err(|e| format!("Failed to access clipboard: {}", e))?;
    clipboard
        .set()
        .file_list(&file_list)
        .map_err(|e| format!("Failed to set file-list clipboard data: {}", e))
}

#[cfg(target_os = "macos")]
fn copy_file_path_to_file_list_clipboard_macos_native(
    canonical_path: &std::path::PathBuf,
) -> Result<(), String> {
    use cocoa::base::{id, nil, BOOL, YES};
    use cocoa::foundation::NSString;
    use objc::{class, msg_send, sel, sel_impl};

    let path = canonical_path.to_string_lossy();

    unsafe {
        let pasteboard: id = msg_send![class!(NSPasteboard), generalPasteboard];
        if pasteboard == nil {
            return Err("Failed to access NSPasteboard".to_string());
        }

        let _: id = msg_send![pasteboard, clearContents];

        let ns_path: id = NSString::alloc(nil).init_str(&path);
        let url: id = msg_send![class!(NSURL), fileURLWithPath: ns_path];
        if url == nil {
            return Err("Failed to create NSURL from file path".to_string());
        }

        let urls: id = msg_send![class!(NSArray), arrayWithObject: url];
        if urls == nil {
            return Err("Failed to create NSArray for pasteboard write".to_string());
        }

        let success: BOOL = msg_send![pasteboard, writeObjects: urls];
        if success == YES {
            Ok(())
        } else {
            Err("NSPasteboard writeObjects returned false".to_string())
        }
    }
}

#[cfg(windows)]
fn copy_file_path_to_file_list_clipboard_windows(file_path: &str) -> Result<(), String> {
    use clipboard_win::{options, raw, Clipboard};

    if file_path.trim().is_empty() {
        return Err("File path is empty".to_string());
    }

    let source_path = Path::new(file_path);
    if !source_path.exists() {
        return Err(format!("File not found: {}", file_path));
    }

    let canonical_path =
        fs::canonicalize(source_path).map_err(|e| format!("Failed to resolve file path: {}", e))?;
    let canonical = canonical_path.to_string_lossy().to_string();
    let file_list = [canonical.as_str()];

    let _clipboard = Clipboard::new_attempts(10)
        .map_err(|e| format!("Failed to open Windows clipboard: {}", e))?;

    raw::set_file_list_with(&file_list, options::DoClear)
        .map_err(|e| format!("Failed to set CF_HDROP clipboard data: {}", e))?;

    Ok(())
}

#[cfg(windows)]
fn copy_image_path_to_file_list_clipboard_windows(image_path: &str) -> Result<(), String> {
    copy_file_path_to_file_list_clipboard_windows(image_path)
}

fn render_template_text(
    text: &str,
    template_values: &HashMap<String, String>,
) -> Result<String, String> {
    crate::template::render_text(text, template_values)
        .map_err(|error| format!("Template rendering failed: {}", error))
}

fn prepare_insert_part_from_content(
    content: &crate::database::Content,
    template_values: &HashMap<String, String>,
) -> Result<InsertPart, String> {
    // Resolve the payload from the stored content only. The target app is not
    // consulted to guess whether text/image/video/audio paste is "supported".
    match content.content_type.as_str() {
        "text" => {
            let text = content
                .text_value
                .as_deref()
                .ok_or_else(|| "Content has no text value".to_string())?;
            let rendered_text = render_template_text(text, template_values)?;
            Ok(InsertPart::Text(rendered_text))
        }
        "image" => content
            .image_path
            .clone()
            .map(InsertPart::ImagePath)
            .ok_or_else(|| "Content has no image path".to_string()),
        "video" => content
            .video_path
            .clone()
            .map(InsertPart::VideoPath)
            .ok_or_else(|| "Content has no video path".to_string()),
        "audio" => content
            .audio_path
            .clone()
            .map(InsertPart::AudioPath)
            .ok_or_else(|| "Content has no audio path".to_string()),
        _ => Err(format!(
            "Unsupported content type: {}",
            content.content_type
        )),
    }
}

// ============================================================================
// Insert Flow Thresholds
// ============================================================================

/// Timeout thresholds for the insert flow operation.
/// These values were determined through empirical testing to balance
/// speed and reliability across different content types and system conditions.
#[derive(Debug, Clone, Copy)]
pub struct InsertFlowThresholds {
    pub clipboard_ready_timeout_ms: u64,
    pub clipboard_poll_interval_ms: u64,
    pub focus_confirm_timeout_ms: u64,
    pub focus_poll_interval_ms: u64,
    pub focus_unconfirmable_wait_ms: u64,
    pub image_focus_stability_timeout_ms: u64,
    pub post_paste_restore_delay_ms: u64,
}

// Threshold values for image content
pub const IMAGE_CLIPBOARD_READY_TIMEOUT_MS: u64 = 420;
pub const IMAGE_CLIPBOARD_POLL_INTERVAL_MS: u64 = 40;
pub const IMAGE_FOCUS_CONFIRM_TIMEOUT_MS: u64 = 1250;
pub const IMAGE_FOCUS_POLL_INTERVAL_MS: u64 = 60;
pub const IMAGE_FOCUS_UNCONFIRMABLE_WAIT_MS: u64 = 320;
pub const IMAGE_FOCUS_STABILITY_TIMEOUT_MS: u64 = 260;
pub const IMAGE_POST_PASTE_RESTORE_DELAY_MS: u64 = 120;

// Threshold values for text content
pub const TEXT_CLIPBOARD_READY_TIMEOUT_MS: u64 = 120;
pub const TEXT_CLIPBOARD_POLL_INTERVAL_MS: u64 = 20;
pub const TEXT_FOCUS_CONFIRM_TIMEOUT_MS: u64 = 520;
pub const TEXT_FOCUS_POLL_INTERVAL_MS: u64 = 35;
pub const TEXT_FOCUS_UNCONFIRMABLE_WAIT_MS: u64 = 110;
pub const TEXT_FOCUS_STABILITY_TIMEOUT_MS: u64 = 0;
pub const TEXT_POST_PASTE_RESTORE_DELAY_MS: u64 = 60;

// Inter-part delays for combo insert sequences
pub const INTER_PART_FILE_DELAY_MS: u64 = 140;
pub const INTER_PART_TEXT_DELAY_MS: u64 = 80;

// Focus transition delays for combo insert
pub const COMBO_AOT_HIDE_WAIT_MS: u64 = 150;
pub const COMBO_FOCUS_STABILIZE_WAIT_MS: u64 = 100;
pub const COMBO_TRANSITION_WAIT_MS: u64 = 100;

pub fn get_insert_flow_thresholds(is_image_content: bool) -> InsertFlowThresholds {
    if is_image_content {
        InsertFlowThresholds {
            clipboard_ready_timeout_ms: IMAGE_CLIPBOARD_READY_TIMEOUT_MS,
            clipboard_poll_interval_ms: IMAGE_CLIPBOARD_POLL_INTERVAL_MS,
            focus_confirm_timeout_ms: IMAGE_FOCUS_CONFIRM_TIMEOUT_MS,
            focus_poll_interval_ms: IMAGE_FOCUS_POLL_INTERVAL_MS,
            focus_unconfirmable_wait_ms: IMAGE_FOCUS_UNCONFIRMABLE_WAIT_MS,
            image_focus_stability_timeout_ms: IMAGE_FOCUS_STABILITY_TIMEOUT_MS,
            post_paste_restore_delay_ms: IMAGE_POST_PASTE_RESTORE_DELAY_MS,
        }
    } else {
        InsertFlowThresholds {
            clipboard_ready_timeout_ms: TEXT_CLIPBOARD_READY_TIMEOUT_MS,
            clipboard_poll_interval_ms: TEXT_CLIPBOARD_POLL_INTERVAL_MS,
            focus_confirm_timeout_ms: TEXT_FOCUS_CONFIRM_TIMEOUT_MS,
            focus_poll_interval_ms: TEXT_FOCUS_POLL_INTERVAL_MS,
            focus_unconfirmable_wait_ms: TEXT_FOCUS_UNCONFIRMABLE_WAIT_MS,
            image_focus_stability_timeout_ms: TEXT_FOCUS_STABILITY_TIMEOUT_MS,
            post_paste_restore_delay_ms: TEXT_POST_PASTE_RESTORE_DELAY_MS,
        }
    }
}

fn is_text_clipboard_ready(expected_text: &str) -> bool {
    if expected_text.is_empty() {
        return false;
    }

    match arboard::Clipboard::new() {
        Ok(mut clipboard) => match clipboard.get_text() {
            Ok(current_text) => current_text == expected_text,
            Err(_) => false,
        },
        Err(_) => false,
    }
}

fn parse_combo_media_part(
    path: Option<String>,
    missing_message: &str,
    make_part: fn(String) -> InsertPart,
) -> Result<Option<InsertPart>, String> {
    let path = path.ok_or_else(|| missing_message.to_string())?;
    if path.trim().is_empty() {
        return Ok(None);
    }
    Ok(Some(make_part(path)))
}

fn prepare_insert_part_from_combo_input(
    part: InsertPartInput,
    template_values: &HashMap<String, String>,
) -> Result<Option<InsertPart>, String> {
    match part.kind.as_str() {
        "text" => {
            let text = part
                .text
                .ok_or_else(|| "Text combo part is missing text payload".to_string())?;
            let rendered_text = render_template_text(&text, template_values)?;
            if rendered_text.is_empty() {
                Ok(None)
            } else {
                Ok(Some(InsertPart::Text(rendered_text)))
            }
        }
        "image" => parse_combo_media_part(
            part.image_path,
            "Image combo part is missing imagePath payload",
            InsertPart::ImagePath,
        ),
        "video" => parse_combo_media_part(
            part.video_path,
            "Video combo part is missing videoPath payload",
            InsertPart::VideoPath,
        ),
        "audio" => parse_combo_media_part(
            part.audio_path,
            "Audio combo part is missing audioPath payload",
            InsertPart::AudioPath,
        ),
        _ => Err(format!("Unsupported combo part kind: {}", part.kind)),
    }
}

fn prepare_combo_insert_parts(
    text: Option<String>,
    parts: Option<Vec<InsertPartInput>>,
    template_values: &HashMap<String, String>,
) -> Result<Vec<InsertPart>, String> {
    let mut sequence_parts = Vec::new();

    if let Some(parts) = parts {
        for part in parts {
            if let Some(insert_part) = prepare_insert_part_from_combo_input(part, template_values)?
            {
                sequence_parts.push(insert_part);
            }
        }
    }

    if sequence_parts.is_empty() {
        let text = text.ok_or_else(|| "No combo content provided for insert".to_string())?;
        let rendered_text = render_template_text(&text, template_values)?;
        if rendered_text.trim().is_empty() {
            return Err("Assembled content is empty".to_string());
        }
        sequence_parts.push(InsertPart::Text(rendered_text));
    }

    Ok(sequence_parts)
}

#[cfg(windows)]
fn is_file_list_clipboard_ready() -> bool {
    use clipboard_win::{raw, Clipboard};

    if Clipboard::new_attempts(3).is_err() {
        return false;
    }

    raw::is_format_avail(clipboard_win::formats::CF_HDROP)
}

#[cfg(not(windows))]
fn is_file_list_clipboard_ready() -> bool {
    true
}

fn is_clipboard_ready_for_insert_part(
    part: &InsertPart,
    use_file_list_clipboard_for_file: bool,
) -> bool {
    match part {
        InsertPart::Text(text) => is_text_clipboard_ready(text),
        InsertPart::ImagePath(_) => {
            if use_file_list_clipboard_for_file {
                return is_file_list_clipboard_ready();
            }

            let image_ready = match arboard::Clipboard::new() {
                Ok(mut clipboard) => match clipboard.get_image() {
                    Ok(image) => image.width > 0 && image.height > 0 && !image.bytes.is_empty(),
                    Err(_) => false,
                },
                Err(_) => false,
            };
            if image_ready {
                return true;
            }
            is_file_list_clipboard_ready()
        }
        InsertPart::VideoPath(_) | InsertPart::AudioPath(_) => is_file_list_clipboard_ready(),
    }
}

#[cfg(test)]
fn is_clipboard_ready_for_content(
    content: &crate::database::Content,
    use_file_list_clipboard_for_file: bool,
) -> bool {
    let template_values = HashMap::new();
    let part = match prepare_insert_part_from_content(content, &template_values) {
        Ok(part) => part,
        Err(_) => return false,
    };
    is_clipboard_ready_for_insert_part(&part, use_file_list_clipboard_for_file)
}

async fn wait_for_insert_part_clipboard_ready(
    part: &InsertPart,
    use_file_list_clipboard_for_file: bool,
    thresholds: InsertFlowThresholds,
) -> bool {
    wait_for_condition_with_poll(
        thresholds.clipboard_ready_timeout_ms,
        thresholds.clipboard_poll_interval_ms,
        || is_clipboard_ready_for_insert_part(part, use_file_list_clipboard_for_file),
    )
    .await
}

async fn wait_for_condition_with_poll(
    timeout_ms: u64,
    poll_interval_ms: u64,
    mut condition: impl FnMut() -> bool,
) -> bool {
    if condition() {
        return true;
    }

    let started_at = std::time::Instant::now();
    let timeout = std::time::Duration::from_millis(timeout_ms);
    let poll = std::time::Duration::from_millis(poll_interval_ms.max(5));

    while started_at.elapsed() < timeout {
        tokio::time::sleep(poll).await;
        if condition() {
            return true;
        }
    }

    false
}

fn apply_pre_insert_window_transition(
    window: &tauri::WebviewWindow,
    behavior_mode: &crate::window::WindowBehaviorMode,
    state: &ShortcutGlobalState,
    log_prefix: &str,
) -> Result<(), String> {
    if let Err(e) = window.set_always_on_top(false) {
        eprintln!(
            "{} Failed to disable always-on-top before window transition: {}",
            log_prefix, e
        );
    }

    match behavior_mode {
        crate::window::WindowBehaviorMode::AlwaysOnTop => {
            eprintln!(
                "{} Always-on-top mode: temporarily hiding to switch focus",
                log_prefix
            );
            window
                .hide()
                .map_err(|e| format!("Failed to hide window: {}", e))?;
            eprintln!("{} Window hidden", log_prefix);
        }
        crate::window::WindowBehaviorMode::Normal => {
            window
                .minimize()
                .map_err(|e| format!("Failed to minimize window: {}", e))?;
            eprintln!("{} Window minimized to taskbar", log_prefix);
        }
        crate::window::WindowBehaviorMode::Minimize => {
            window
                .hide()
                .map_err(|e| format!("Failed to hide window: {}", e))?;
            eprintln!("{} Window hidden to tray", log_prefix);
        }
    }

    set_main_window_visibility(state, false)
}

struct InsertWindowSession {
    behavior_mode: crate::window::WindowBehaviorMode,
    window: tauri::WebviewWindow,
}

impl InsertWindowSession {
    fn begin(
        app_handle: &AppHandle,
        state: &ShortcutGlobalState,
        log_prefix: &str,
    ) -> Result<(Self, std::time::Instant), String> {
        let (behavior_mode, window) = resolve_insert_window_context(app_handle, log_prefix)?;
        let window_action_started_at = std::time::Instant::now();

        apply_pre_insert_window_transition(&window, &behavior_mode, state, log_prefix)?;
        log_stage_timing(log_prefix, "window_action", window_action_started_at);

        Ok((
            Self {
                behavior_mode,
                window,
            },
            window_action_started_at,
        ))
    }

    fn behavior_mode(&self) -> &crate::window::WindowBehaviorMode {
        &self.behavior_mode
    }

    async fn restore_if_needed(
        &self,
        app_handle: &AppHandle,
        state: &ShortcutGlobalState,
        post_paste_restore_delay_ms: u64,
        log_prefix: &str,
    ) {
        restore_post_insert_window_if_needed(
            app_handle,
            &self.window,
            &self.behavior_mode,
            state,
            post_paste_restore_delay_ms,
            log_prefix,
        )
        .await;
    }
}

#[derive(Clone, Copy)]
struct FocusPreparationOptions<'a> {
    unsupported_focus_log: Option<&'a str>,
    unconfirmed_focus_log: &'a str,
    stability_timeout_log: Option<&'a str>,
    focus_stage_name: Option<&'a str>,
}

struct PreparedMainWindowInsert {
    window_session: InsertWindowSession,
    focus_confirm_supported: bool,
    window_action_started_at: std::time::Instant,
    focus_restore_started_at: std::time::Instant,
}

fn previous_window_snapshot(
    state: &ShortcutGlobalState,
) -> Result<Option<ForegroundWindowInfo>, String> {
    Ok(state
        .previous_window
        .lock()
        .map_err(|e| format!("Failed to lock previous_window: {}", e))?
        .clone())
}

fn activate_main_window_input_flow<F>(
    state: &ShortcutGlobalState,
    target: Option<crate::insert_session::InsertTargetIdentity>,
    activate_window: F,
) -> Result<(), String>
where
    F: FnOnce() -> Result<(), String>,
{
    ensure_insert_session_available(state, InsertSessionOwner::MainWindow)?;
    begin_insert_session(state, InsertSessionOwner::MainWindow, target)?;

    if let Err(error) = activate_window() {
        let _ = end_main_window_input_flow(state);
        return Err(error);
    }

    if let Err(error) = set_main_window_visibility(state, true) {
        let _ = end_main_window_input_flow(state);
        return Err(error);
    }

    Ok(())
}

fn begin_main_window_insert_guard<'a>(
    state: &'a ShortcutGlobalState,
    previous_window: &Option<ForegroundWindowInfo>,
) -> Result<InsertSessionGuard<'a>, String> {
    InsertSessionGuard::new(
        state,
        InsertSessionOwner::MainWindow,
        previous_window.as_ref().and_then(derive_focus_target),
    )
}

async fn prepare_main_window_insert(
    app_handle: &AppHandle,
    state: &ShortcutGlobalState,
    flow_kind: InsertFlowKind,
    has_file_payload: bool,
    log_prefix: &str,
    focus_options: FocusPreparationOptions<'_>,
) -> Result<PreparedMainWindowInsert, String> {
    let (window_session, window_action_started_at) =
        InsertWindowSession::begin(app_handle, state, log_prefix)?;
    let focus_restore_plan =
        build_focus_restore_plan(flow_kind, window_session.behavior_mode(), has_file_payload);
    let focus_restore_started_at = std::time::Instant::now();
    let focus_confirm_supported = prepare_focus_for_insert(
        state,
        log_prefix,
        focus_restore_plan,
        get_insert_flow_thresholds(has_file_payload),
        has_file_payload,
        focus_options.unsupported_focus_log,
        focus_options.unconfirmed_focus_log,
        focus_options.stability_timeout_log,
        focus_options.focus_stage_name,
    )
    .await;

    Ok(PreparedMainWindowInsert {
        window_session,
        focus_confirm_supported,
        window_action_started_at,
        focus_restore_started_at,
    })
}

async fn restore_post_insert_window_if_needed(
    _app_handle: &AppHandle,
    window: &tauri::WebviewWindow,
    behavior_mode: &crate::window::WindowBehaviorMode,
    state: &ShortcutGlobalState,
    post_paste_restore_delay_ms: u64,
    log_prefix: &str,
) {
    if !matches!(
        behavior_mode,
        crate::window::WindowBehaviorMode::AlwaysOnTop
    ) {
        return;
    }

    let restore_wait_started_at = std::time::Instant::now();
    tokio::time::sleep(tokio::time::Duration::from_millis(
        post_paste_restore_delay_ms,
    ))
    .await;
    log_stage_timing(
        log_prefix,
        "post_paste_restore_wait",
        restore_wait_started_at,
    );

    // Note: In AlwaysOnTop mode, we do NOT restore focus to Press Insert after paste.
    // Focus should remain on the target application where content was inserted.
    // We use SetWindowPos with SWP_NOACTIVATE to show and bring to top without activating.
    eprintln!(
        "{} Showing window for AlwaysOnTop mode (focus stays on target app)",
        log_prefix
    );

    #[cfg(windows)]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{
            SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW,
        };

        if let Ok(hwnd) = window.hwnd() {
            unsafe {
                // Use SetWindowPos to show window without activating it
                // SWP_SHOWWINDOW makes it visible, SWP_NOACTIVATE prevents focus change
                // HWND_TOPMOST brings it to top-most position
                let _ = SetWindowPos(
                    HWND(hwnd.0 as *mut _),
                    HWND_TOPMOST,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW | SWP_NOACTIVATE,
                );
            }
        }
    }

    #[cfg(not(windows))]
    {
        let _ = window.show();
        if let Err(e) = window.set_always_on_top(true) {
            eprintln!(
                "{} Failed to set always-on-top during post-paste restore: {}",
                log_prefix, e
            );
        }
    }

    if let Ok(mut guard) = state
        .is_window_visible
        .lock()
        .map_err(|e| format!("Failed to lock is_window_visible: {}", e))
    {
        *guard = true;
    }

    eprintln!("{} Window kept visible with always-on-top", log_prefix);
}

fn build_insert_success_result() -> CopyPasteResult {
    CopyPasteResult {
        success: true,
        message: "Content inserted successfully".to_string(),
        needs_manual_paste: false,
    }
}

fn build_manual_paste_result(message: String) -> CopyPasteResult {
    CopyPasteResult {
        success: false,
        message,
        needs_manual_paste: true,
    }
}

fn resolve_insert_window_context(
    app_handle: &AppHandle,
    log_prefix: &str,
) -> Result<(crate::window::WindowBehaviorMode, tauri::WebviewWindow), String> {
    let window_state = app_handle.state::<crate::window::WindowState>();
    let behavior_mode = window_state
        .behavior_mode
        .lock()
        .map_err(|e| format!("Failed to lock window state: {}", e))?
        .clone();
    eprintln!("{} Behavior mode: {:?}", log_prefix, behavior_mode);

    let window = app_handle
        .get_webview_window("main")
        .ok_or("Main window not found")?;

    Ok((behavior_mode, window))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum InsertFlowKind {
    Single,
    Combo,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct FocusRestorePlan {
    transition_wait_ms: u64,
    restore_focus_after_transition: bool,
    post_restore_wait_ms: u64,
    restore_focus_for_file_payload: bool,
}

fn build_focus_restore_plan(
    flow_kind: InsertFlowKind,
    behavior_mode: &crate::window::WindowBehaviorMode,
    has_file_payload: bool,
) -> FocusRestorePlan {
    match flow_kind {
        InsertFlowKind::Single => FocusRestorePlan {
            transition_wait_ms: 0,
            restore_focus_after_transition: false,
            post_restore_wait_ms: 0,
            restore_focus_for_file_payload: has_file_payload,
        },
        InsertFlowKind::Combo
            if matches!(
                behavior_mode,
                crate::window::WindowBehaviorMode::AlwaysOnTop
            ) =>
        {
            FocusRestorePlan {
                transition_wait_ms: COMBO_AOT_HIDE_WAIT_MS,
                restore_focus_after_transition: true,
                post_restore_wait_ms: COMBO_FOCUS_STABILIZE_WAIT_MS,
                restore_focus_for_file_payload: has_file_payload,
            }
        }
        InsertFlowKind::Combo => FocusRestorePlan {
            transition_wait_ms: COMBO_TRANSITION_WAIT_MS,
            restore_focus_after_transition: false,
            post_restore_wait_ms: 0,
            restore_focus_for_file_payload: has_file_payload,
        },
    }
}

async fn wait_for_focus_stability(
    state: &ShortcutGlobalState,
    timeout_ms: u64,
    poll_interval_ms: u64,
) -> bool {
    if timeout_ms == 0 {
        return true;
    }

    let started_at = std::time::Instant::now();
    let timeout = std::time::Duration::from_millis(timeout_ms);
    let poll = std::time::Duration::from_millis(poll_interval_ms.max(10));
    let mut consecutive_hits = 0usize;

    while started_at.elapsed() < timeout {
        if has_previous_window_focus(state) {
            consecutive_hits += 1;
            if consecutive_hits >= 2 {
                return true;
            }
        } else {
            consecutive_hits = 0;
        }
        tokio::time::sleep(poll).await;
    }

    false
}

fn log_stage_timing(log_prefix: &str, stage_name: &str, started_at: std::time::Instant) {
    eprintln!(
        "{} Stage timing: {}_ms={}",
        log_prefix,
        stage_name,
        started_at.elapsed().as_millis()
    );
}

fn ensure_focus_on_previous_window(state: &ShortcutGlobalState, log_prefix: &str) {
    if let Ok(previous_window) = state
        .previous_window
        .lock()
        .map_err(|e| format!("Failed to lock previous_window: {}", e))
    {
        let previous_window = previous_window.clone();
        if let Some(prev_win) = previous_window {
            if let Some(handle) = &prev_win.window_handle {
                eprintln!(
                    "{} Ensuring focus on previous window: {}, focus: {:?}",
                    log_prefix, handle, prev_win.focus_handle
                );
                let _ = restore_focus_to_previous_window(handle, prev_win.focus_handle.as_deref());
            }
        }
    }
}

#[cfg(windows)]
fn has_previous_window_focus(state: &ShortcutGlobalState) -> bool {
    use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;

    let previous_window = match state.previous_window.lock() {
        Ok(guard) => guard.clone(),
        Err(e) => {
            eprintln!("Failed to lock previous_window: {}", e);
            return false;
        }
    };
    let Some(previous_handle) = previous_window
        .and_then(|window| window.window_handle)
        .and_then(|window_handle| parse_window_handle_to_hwnd(&window_handle).ok())
    else {
        return false;
    };

    unsafe { GetForegroundWindow() == previous_handle }
}

#[cfg(target_os = "macos")]
fn has_previous_window_focus(state: &ShortcutGlobalState) -> bool {
    let previous_window = match state.previous_window.lock() {
        Ok(guard) => guard.clone(),
        Err(e) => {
            eprintln!("Failed to lock previous_window: {}", e);
            return false;
        }
    };
    let Some(previous_window) = previous_window else {
        return false;
    };

    let current = get_foreground_window_info_internal();
    crate::insert_session::foreground_matches_previous_window(&previous_window, &current)
}

#[cfg(not(any(windows, target_os = "macos")))]
fn has_previous_window_focus(_state: &ShortcutGlobalState) -> bool {
    false
}

#[cfg(windows)]
fn simulate_alt_tab_internal() -> Result<(), String> {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VIRTUAL_KEY,
    };

    const VK_ALT: u16 = 0x12;
    const VK_TAB: VIRTUAL_KEY = VIRTUAL_KEY(0x09);

    unsafe {
        let mut inputs: Vec<INPUT> = Vec::with_capacity(4);

        // Press Alt
        let alt_down = KEYBDINPUT {
            wVk: VIRTUAL_KEY(VK_ALT),
            ..Default::default()
        };
        let mut alt_down_input = INPUT {
            r#type: INPUT_KEYBOARD,
            ..Default::default()
        };
        alt_down_input.Anonymous.ki = alt_down;
        inputs.push(alt_down_input);

        // Press Tab
        let tab_down = KEYBDINPUT {
            wVk: VK_TAB,
            ..Default::default()
        };
        let mut tab_down_input = INPUT {
            r#type: INPUT_KEYBOARD,
            ..Default::default()
        };
        tab_down_input.Anonymous.ki = tab_down;
        inputs.push(tab_down_input);

        // Release Tab
        let tab_up = KEYBDINPUT {
            wVk: VK_TAB,
            dwFlags: KEYEVENTF_KEYUP,
            ..Default::default()
        };
        let mut tab_up_input = INPUT {
            r#type: INPUT_KEYBOARD,
            ..Default::default()
        };
        tab_up_input.Anonymous.ki = tab_up;
        inputs.push(tab_up_input);

        // Release Alt
        let alt_up = KEYBDINPUT {
            wVk: VIRTUAL_KEY(VK_ALT),
            dwFlags: KEYEVENTF_KEYUP,
            ..Default::default()
        };
        let mut alt_up_input = INPUT {
            r#type: INPUT_KEYBOARD,
            ..Default::default()
        };
        alt_up_input.Anonymous.ki = alt_up;
        inputs.push(alt_up_input);

        let sent = SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
        if sent as usize == inputs.len() {
            Ok(())
        } else {
            Err("Failed to send Alt+Tab input events".to_string())
        }
    }
}

#[cfg(not(windows))]
fn simulate_alt_tab_internal() -> Result<(), String> {
    Ok(())
}

#[cfg(windows)]
fn is_focus_confirmation_supported(state: &ShortcutGlobalState) -> bool {
    previous_window_has_strong_target(state).unwrap_or(false)
}

#[cfg(target_os = "macos")]
fn is_focus_confirmation_supported(state: &ShortcutGlobalState) -> bool {
    let previous_has_handle = previous_window_has_strong_target(state).unwrap_or(false);
    if !previous_has_handle {
        return false;
    }

    derive_focus_target(&get_foreground_window_info_internal())
        .map(|target| target.is_strong())
        .unwrap_or(false)
}

#[cfg(not(any(windows, target_os = "macos")))]
fn is_focus_confirmation_supported(_state: &ShortcutGlobalState) -> bool {
    false
}

async fn ensure_focus_on_previous_window_with_retry(
    state: &ShortcutGlobalState,
    log_prefix: &str,
    focus_timeout_ms: u64,
    poll_interval_ms: u64,
    allow_alt_tab_fallback: bool,
) -> bool {
    if focus_timeout_ms == 0 {
        return has_previous_window_focus(state);
    }

    let started_at = std::time::Instant::now();
    let timeout = std::time::Duration::from_millis(focus_timeout_ms);
    let poll = std::time::Duration::from_millis(poll_interval_ms.max(10));
    let mut attempt = 0usize;
    let mut alt_tab_attempted = false;

    while started_at.elapsed() < timeout {
        if has_previous_window_focus(state) {
            if attempt > 1 {
                eprintln!(
                    "{} Previous window focus confirmed after {} attempts",
                    log_prefix, attempt
                );
            }
            return true;
        }

        attempt += 1;

        // First retry pass: allow the OS to naturally restore focus back to the previous control.
        // Forcing top-level focus too early can steal focus from child edit controls.
        if attempt > 2 {
            ensure_focus_on_previous_window(state, log_prefix);
        }

        let elapsed_ms = started_at.elapsed().as_millis() as u64;
        if allow_alt_tab_fallback && !alt_tab_attempted && elapsed_ms >= (focus_timeout_ms / 2) {
            eprintln!(
                "{} Previous window focus still missing, trying Alt+Tab fallback",
                log_prefix
            );
            if let Err(error) = simulate_alt_tab_internal() {
                eprintln!("{} Alt+Tab fallback failed: {}", log_prefix, error);
            }
            alt_tab_attempted = true;
        }

        let remaining = timeout.saturating_sub(started_at.elapsed());
        if remaining.is_zero() {
            break;
        }
        tokio::time::sleep(std::cmp::min(poll, remaining)).await;
    }

    if !has_previous_window_focus(state) {
        eprintln!(
            "{} Warning: previous window focus not confirmed before paste",
            log_prefix
        );
        return false;
    }

    true
}

async fn ensure_focus_ready_for_insert(
    state: &ShortcutGlobalState,
    log_prefix: &str,
    thresholds: InsertFlowThresholds,
    allow_alt_tab_fallback: bool,
    unsupported_focus_log: Option<&str>,
    unconfirmed_focus_log: &str,
) -> (bool, bool) {
    let focus_confirm_supported = is_focus_confirmation_supported(state);
    let focus_ready = if focus_confirm_supported {
        ensure_focus_on_previous_window_with_retry(
            state,
            log_prefix,
            thresholds.focus_confirm_timeout_ms,
            thresholds.focus_poll_interval_ms,
            allow_alt_tab_fallback,
        )
        .await
    } else {
        if let Some(message) = unsupported_focus_log {
            eprintln!("{}", message);
        }
        tokio::time::sleep(tokio::time::Duration::from_millis(
            thresholds.focus_unconfirmable_wait_ms,
        ))
        .await;
        true
    };

    if !focus_ready {
        eprintln!("{}", unconfirmed_focus_log);
    }

    (focus_confirm_supported, focus_ready)
}

async fn prepare_focus_for_insert(
    state: &ShortcutGlobalState,
    log_prefix: &str,
    plan: FocusRestorePlan,
    thresholds: InsertFlowThresholds,
    allow_alt_tab_fallback: bool,
    unsupported_focus_log: Option<&str>,
    unconfirmed_focus_log: &str,
    stability_timeout_log: Option<&str>,
    focus_stage_name: Option<&str>,
) -> bool {
    let focus_stage_started_at = focus_stage_name.map(|_| std::time::Instant::now());

    if plan.transition_wait_ms > 0 {
        tokio::time::sleep(tokio::time::Duration::from_millis(plan.transition_wait_ms)).await;
    }

    if plan.restore_focus_after_transition {
        ensure_focus_on_previous_window(state, log_prefix);
    }

    if plan.post_restore_wait_ms > 0 {
        tokio::time::sleep(tokio::time::Duration::from_millis(
            plan.post_restore_wait_ms,
        ))
        .await;
    }

    if plan.restore_focus_for_file_payload {
        // File payloads are more sensitive to the exact target control, so
        // keep the explicit pre-paste focus nudge shared across both flows.
        ensure_focus_on_previous_window(state, log_prefix);
    }

    let (focus_confirm_supported, _focus_ready) = ensure_focus_ready_for_insert(
        state,
        log_prefix,
        thresholds,
        allow_alt_tab_fallback,
        unsupported_focus_log,
        unconfirmed_focus_log,
    )
    .await;

    if let Some(stability_timeout_log) = stability_timeout_log {
        maybe_wait_for_focus_stability_for_part(
            state,
            focus_confirm_supported,
            plan.restore_focus_for_file_payload,
            thresholds,
            stability_timeout_log,
            focus_stage_name.map(|_| log_prefix),
        )
        .await;
    }

    if let (Some(stage_name), Some(started_at)) = (focus_stage_name, focus_stage_started_at) {
        log_stage_timing(log_prefix, stage_name, started_at);
    }

    focus_confirm_supported
}

async fn maybe_wait_for_focus_stability_for_part(
    state: &ShortcutGlobalState,
    focus_confirm_supported: bool,
    is_file_part: bool,
    thresholds: InsertFlowThresholds,
    timeout_log: &str,
    stage_log_prefix: Option<&str>,
) {
    if !(is_file_part && focus_confirm_supported) {
        return;
    }

    let started_at = std::time::Instant::now();
    let stable = wait_for_focus_stability(
        state,
        thresholds.image_focus_stability_timeout_ms,
        thresholds.focus_poll_interval_ms,
    )
    .await;
    if !stable {
        eprintln!("{}", timeout_log);
    }

    if let Some(log_prefix) = stage_log_prefix {
        log_stage_timing(log_prefix, "focus_stability_wait", started_at);
    }
}

pub(crate) async fn execute_insert_sequence(
    sequence_parts: &[InsertPart],
    app_handle: &AppHandle,
    state: &ShortcutGlobalState,
    log_prefix: &str,
    error_part_label: &str,
    focus_confirm_supported: bool,
    auto_append_space: bool,
) -> Option<String> {
    let mut pasted_parts = 0usize;
    let mut skipped_parts = 0usize;
    let mut pending_text_parts: Vec<String> = Vec::new();
    let mut pending_text_start_index: Option<usize> = None;

    for (index, part) in sequence_parts.iter().enumerate() {
        let part_index = index + 1;

        if let InsertPart::Text(text) = part {
            if pending_text_start_index.is_none() {
                pending_text_start_index = Some(part_index);
            }
            pending_text_parts.push(text.clone());
            continue;
        }

        if let Some(error) = detect_skippable_media_payload_error(part) {
            if should_skip_insert_part_copy_error(part, &error) {
                skipped_parts += 1;
                eprintln!(
                    "{} Skipping {} {} due to unavailable media payload: {}",
                    log_prefix, error_part_label, part_index, error
                );
                continue;
            }
        }

        if !pending_text_parts.is_empty() {
            let flush_index = pending_text_start_index.unwrap_or(part_index);
            let pending_text_part = InsertPart::Text(crate::pi_trigger::join_combo_text_parts(
                &pending_text_parts,
                auto_append_space,
            ));
            if let Err(error) = paste_sequence_part(
                &pending_text_part,
                app_handle,
                state,
                log_prefix,
                error_part_label,
                flush_index,
                focus_confirm_supported,
            )
            .await
            {
                return Some(error);
            }
            pasted_parts += 1;
            pending_text_parts.clear();
            pending_text_start_index = None;

            tokio::time::sleep(tokio::time::Duration::from_millis(INTER_PART_TEXT_DELAY_MS)).await;
        }

        if let Err(error) = paste_sequence_part(
            part,
            app_handle,
            state,
            log_prefix,
            error_part_label,
            part_index,
            focus_confirm_supported,
        )
        .await
        {
            return Some(error);
        }
        pasted_parts += 1;

        if part_index < sequence_parts.len() {
            let inter_part_delay_ms = if part.is_file() {
                INTER_PART_FILE_DELAY_MS
            } else {
                INTER_PART_TEXT_DELAY_MS
            };
            tokio::time::sleep(tokio::time::Duration::from_millis(inter_part_delay_ms)).await;
        }
    }

    if !pending_text_parts.is_empty() {
        let flush_index = pending_text_start_index.unwrap_or(sequence_parts.len());
        let pending_text_part = InsertPart::Text(crate::pi_trigger::join_combo_text_parts(
            &pending_text_parts,
            auto_append_space,
        ));
        if let Err(error) = paste_sequence_part(
            &pending_text_part,
            app_handle,
            state,
            log_prefix,
            error_part_label,
            flush_index,
            focus_confirm_supported,
        )
        .await
        {
            return Some(error);
        }
        pasted_parts += 1;
    }

    if pasted_parts == 0 && skipped_parts > 0 {
        eprintln!(
            "{} All {} parts were skipped due to unavailable media payloads",
            log_prefix, skipped_parts
        );
    } else if skipped_parts > 0 {
        eprintln!(
            "{} Completed sequence with {} pasted and {} skipped part(s)",
            log_prefix, pasted_parts, skipped_parts
        );
    }

    None
}

fn format_insert_sequence_part_error(
    action: &str,
    part_label: &str,
    part_index: usize,
    error: &str,
) -> String {
    format!(
        "Failed to {} {} {}: {}",
        action, part_label, part_index, error
    )
}

fn detect_skippable_media_payload_error(part: &InsertPart) -> Option<String> {
    match part {
        InsertPart::ImagePath(path) => {
            if path.trim().is_empty() {
                return Some("Image path is empty".to_string());
            }

            let path_ref = Path::new(path);
            if !path_ref.exists() {
                return Some(format!("Image file not found: {}", path));
            }

            #[cfg(not(windows))]
            {
                if let Err(error) = fs::canonicalize(path_ref) {
                    return Some(format!("Failed to resolve file path: {}", error));
                }
            }

            None
        }
        InsertPart::VideoPath(path) => detect_skippable_file_media_error("Video", path),
        InsertPart::AudioPath(path) => detect_skippable_file_media_error("Audio", path),
        InsertPart::Text(_) => None,
    }
}

fn detect_skippable_file_media_error(media_type: &str, path: &str) -> Option<String> {
    if path.trim().is_empty() {
        return Some(format!("{} path is empty", media_type));
    }

    let path_ref = Path::new(path);
    if !path_ref.exists() {
        return Some(format!("{} file not found: {}", media_type, path));
    }

    #[cfg(not(windows))]
    {
        if let Err(error) = fs::canonicalize(path_ref) {
            return Some(format!("Failed to resolve file path: {}", error));
        }
    }

    None
}

async fn paste_sequence_part(
    part: &InsertPart,
    app_handle: &AppHandle,
    state: &ShortcutGlobalState,
    log_prefix: &str,
    error_part_label: &str,
    part_index: usize,
    focus_confirm_supported: bool,
) -> Result<(), String> {
    let part_is_file = part.is_file();
    let part_thresholds = get_insert_flow_thresholds(part_is_file);

    let clipboard_mode = match copy_insert_part_to_clipboard_with_mode(part) {
        Ok(mode) => mode,
        Err(error) => {
            return Err(format_insert_sequence_part_error(
                "copy",
                error_part_label,
                part_index,
                &error.to_string(),
            ));
        }
    };

    let clipboard_strategy = match clipboard_mode {
        ClipboardWriteMode::Text => "text clipboard",
        ClipboardWriteMode::ImageData => "image clipboard",
        ClipboardWriteMode::FileList => "file-list clipboard",
    };
    eprintln!(
        "{} Clipboard payload strategy for part {}: {}",
        log_prefix, part_index, clipboard_strategy
    );

    let clipboard_ready = wait_for_insert_part_clipboard_ready(
        part,
        clipboard_mode.uses_file_list_readiness(),
        part_thresholds,
    )
    .await;
    if !clipboard_ready {
        eprintln!(
            "{} Clipboard readiness not fully confirmed for part {}",
            log_prefix, part_index
        );
    }

    maybe_wait_for_focus_stability_for_part(
        state,
        focus_confirm_supported,
        part_is_file,
        part_thresholds,
        &format!(
            "{} Focus stability wait timed out for file part {}",
            log_prefix, part_index
        ),
        None,
    )
    .await;

    if let Err(error) = simulate_paste_for_app(app_handle) {
        return Err(format_insert_sequence_part_error(
            "paste",
            error_part_label,
            part_index,
            &error.to_string(),
        ));
    }

    Ok(())
}

pub fn simulate_paste_for_app(app_handle: &AppHandle) -> Result<(), String> {
    simulate_paste_internal(load_paste_hotkey_mode_from_db(app_handle))
}

/// Simulate paste operation (Windows - configurable Ctrl+V family)
#[cfg(windows)]
pub fn simulate_paste_internal(mode: PasteHotkeyMode) -> Result<(), String> {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VIRTUAL_KEY,
    };

    // VK_CONTROL is 0x11, VK_SHIFT is 0x10, VK_V is 0x56
    const VK_CONTROL_VAL: u16 = 0x11;
    const VK_SHIFT_VAL: u16 = 0x10;
    const VK_V: VIRTUAL_KEY = VIRTUAL_KEY(0x56);

    unsafe {
        let mut inputs: Vec<INPUT> = Vec::with_capacity(if mode == PasteHotkeyMode::CtrlShiftV {
            6
        } else {
            4
        });

        // Press Ctrl
        let kb_input = KEYBDINPUT {
            wVk: VIRTUAL_KEY(VK_CONTROL_VAL),
            ..Default::default()
        };
        let mut input = INPUT {
            r#type: INPUT_KEYBOARD,
            ..Default::default()
        };
        input.Anonymous.ki = kb_input;
        inputs.push(input);

        if mode == PasteHotkeyMode::CtrlShiftV {
            let kb_input = KEYBDINPUT {
                wVk: VIRTUAL_KEY(VK_SHIFT_VAL),
                ..Default::default()
            };
            let mut input = INPUT {
                r#type: INPUT_KEYBOARD,
                ..Default::default()
            };
            input.Anonymous.ki = kb_input;
            inputs.push(input);
        }

        // Press V
        let kb_input = KEYBDINPUT {
            wVk: VK_V,
            ..Default::default()
        };
        let mut input = INPUT {
            r#type: INPUT_KEYBOARD,
            ..Default::default()
        };
        input.Anonymous.ki = kb_input;
        inputs.push(input);

        // Release V
        let kb_input = KEYBDINPUT {
            wVk: VK_V,
            dwFlags: KEYEVENTF_KEYUP,
            ..Default::default()
        };
        let mut input = INPUT {
            r#type: INPUT_KEYBOARD,
            ..Default::default()
        };
        input.Anonymous.ki = kb_input;
        inputs.push(input);

        if mode == PasteHotkeyMode::CtrlShiftV {
            let kb_input = KEYBDINPUT {
                wVk: VIRTUAL_KEY(VK_SHIFT_VAL),
                dwFlags: KEYEVENTF_KEYUP,
                ..Default::default()
            };
            let mut input = INPUT {
                r#type: INPUT_KEYBOARD,
                ..Default::default()
            };
            input.Anonymous.ki = kb_input;
            inputs.push(input);
        }

        // Release Ctrl
        let kb_input = KEYBDINPUT {
            wVk: VIRTUAL_KEY(VK_CONTROL_VAL),
            dwFlags: KEYEVENTF_KEYUP,
            ..Default::default()
        };
        let mut input = INPUT {
            r#type: INPUT_KEYBOARD,
            ..Default::default()
        };
        input.Anonymous.ki = kb_input;
        inputs.push(input);

        let result = SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);

        if result as usize == inputs.len() {
            Ok(())
        } else {
            Err("Failed to send all input events".to_string())
        }
    }
}

/// Simulate paste operation (macOS - Cmd+V)
#[cfg(target_os = "macos")]
pub fn simulate_paste_internal(_mode: PasteHotkeyMode) -> Result<(), String> {
    // Use applescript to simulate Cmd+V on macOS
    use std::process::Command;

    let result = Command::new("osascript")
        .arg("-e")
        .arg("tell application \"System Events\" to keystroke \"v\" using command down")
        .output();

    match result {
        Ok(output) if output.status.success() => Ok(()),
        Ok(_) => Err("AppleScript failed".to_string()),
        Err(e) => Err(format!("Failed to execute AppleScript: {}", e)),
    }
}

/// Simulate paste operation (unsupported platforms)
#[cfg(not(any(windows, target_os = "macos")))]
pub fn simulate_paste_internal(_mode: PasteHotkeyMode) -> Result<(), String> {
    Err("This platform is unsupported by Press Insert.".to_string())
}

// ============================================================================
// Tauri Commands
// ============================================================================

/// Register the global Insert key shortcut
#[tauri::command]
pub async fn register_insert_shortcut(app_handle: AppHandle) -> Result<bool, String> {
    let shortcut_manager = app_handle.global_shortcut();

    if shortcut_manager.is_registered(Shortcut::new(
        None,
        tauri_plugin_global_shortcut::Code::Insert,
    )) {
        eprintln!("[Shortcut] Insert key shortcut already registered, skipping");
        return Ok(true);
    }

    shortcut_manager
        .on_shortcut(
            Shortcut::new(None, tauri_plugin_global_shortcut::Code::Insert),
            move |app, _shortcut, event| {
                if event.state == ShortcutState::Pressed {
                    // Emit event and let frontend invoke `show_insert_window` once.
                    // Avoid duplicate show flow (backend + frontend) which can race.
                    if let Err(e) = app.emit("insert_key_pressed", ()) {
                        eprintln!("Failed to emit insert_key_pressed event: {}", e);
                    }
                }
            },
        )
        .map_err(|e| format!("Failed to register Insert shortcut: {}", e))?;

    eprintln!("[Shortcut] Insert key shortcut registered successfully");
    Ok(true)
}

/// Unregister the global Insert key shortcut
#[tauri::command]
pub async fn unregister_insert_shortcut(app_handle: AppHandle) -> Result<bool, String> {
    let shortcut = Shortcut::new(None, tauri_plugin_global_shortcut::Code::Insert);

    app_handle
        .global_shortcut()
        .unregister(shortcut)
        .map_err(|e| format!("Failed to unregister Insert shortcut: {}", e))?;

    Ok(true)
}

/// Show the insert window and store previous foreground window info
#[tauri::command]
pub async fn show_insert_window(
    app_handle: AppHandle,
    state: State<'_, ShortcutGlobalState>,
) -> Result<ForegroundWindowInfo, String> {
    eprintln!("[show_insert_window] *** Starting show operation ***");
    // Store current foreground window info
    let observed_foreground = get_foreground_window_info_internal();
    let foreground_info =
        update_previous_window_from_observed(&state, observed_foreground, "[show_insert_window]")?;
    eprintln!(
        "[show_insert_window] Previous window: {:?}",
        foreground_info.window_title
    );

    // Get the main window
    let window = app_handle
        .get_webview_window("main")
        .ok_or("Main window not found")?;

    // Determine whether the insert window should stay on top.
    // Only AlwaysOnTop mode requires persistent top-most behavior.
    // For Normal/Minimize modes, the focus activation from
    // restore_main_window_for_interaction is sufficient to bring the
    // window in front of the target app.
    let should_always_on_top = {
        let window_state = app_handle.state::<crate::window::WindowState>();
        let behavior_mode = window_state
            .behavior_mode
            .lock()
            .map_err(|e| format!("Failed to lock window state: {}", e))?;
        let is_always_on_top = matches!(
            *behavior_mode,
            crate::window::WindowBehaviorMode::AlwaysOnTop
        );
        eprintln!(
            "[show_insert_window] Current behavior mode: {:?} (always_on_top: {})",
            *behavior_mode, is_always_on_top
        );
        is_always_on_top
    };

    // Restore and focus through unified activation flow to avoid platform-specific
    // restore/focus races (notably taskbar flashing on Windows).
    activate_main_window_input_flow(
        &state,
        derive_focus_target(&foreground_info),
        || -> Result<(), String> {
            crate::window::restore_main_window_for_interaction(
                &app_handle,
                "[show_insert_window]",
            )?;

            if should_always_on_top {
                window
                    .set_always_on_top(true)
                    .map_err(|e| format!("Failed to set always on top: {}", e))?;
            }

            Ok(())
        },
    )?;

    eprintln!("[show_insert_window] *** Window shown successfully ***");

    Ok(foreground_info)
}

/// Hide the insert window
///
/// This function considers the window behavior mode:
/// - For always-on-top mode: NOT called by copy_and_paste_content (window stays visible)
/// - For minimize mode: hide to tray (completely hide window)
/// - For normal mode: minimize to taskbar (keep in taskbar)
#[tauri::command]
pub async fn hide_insert_window(
    app_handle: AppHandle,
    state: State<'_, ShortcutGlobalState>,
) -> Result<bool, String> {
    // Get the main window
    let window = app_handle
        .get_webview_window("main")
        .ok_or("Main window not found")?;

    // Get current window behavior mode to properly handle hiding
    let window_state = app_handle.state::<crate::window::WindowState>();
    let behavior_mode = window_state
        .behavior_mode
        .lock()
        .map_err(|e| format!("Failed to lock window state: {}", e))?
        .clone();

    eprintln!(
        "[hide_insert_window] Hiding window with behavior mode: {:?}",
        behavior_mode
    );

    // For normal and minimize modes, disable always-on-top temporarily
    // so the OS can properly hide/minimize the window and switch focus
    if !matches!(
        behavior_mode,
        crate::window::WindowBehaviorMode::AlwaysOnTop
    ) {
        if let Err(e) = window.set_always_on_top(false) {
            eprintln!(
                "[hide_insert_window] Failed to disable always-on-top: {}",
                e
            );
        }
    }

    // Handle window based on behavior mode
    match behavior_mode {
        crate::window::WindowBehaviorMode::Normal => {
            // Minimize to taskbar (keeps window in taskbar)
            eprintln!("[hide_insert_window] Minimizing window to taskbar...");
            window
                .minimize()
                .map_err(|e| format!("Failed to minimize window: {}", e))?;
            eprintln!("[hide_insert_window] Window minimized to taskbar!");
        }
        crate::window::WindowBehaviorMode::Minimize => {
            // Hide to tray (completely hide window)
            eprintln!("[hide_insert_window] Hiding window to tray...");
            window
                .hide()
                .map_err(|e| format!("Failed to hide window: {}", e))?;
            eprintln!("[hide_insert_window] Window hidden to tray!");
        }
        crate::window::WindowBehaviorMode::AlwaysOnTop => {
            // Should not reach here - always-on-top mode skips hiding entirely
            eprintln!("[hide_insert_window] WARNING: Called in always-on-top mode, skipping");
        }
    }

    end_main_window_input_flow(&state)?;

    Ok(true)
}

/// Get information about the current foreground window
#[tauri::command]
pub async fn get_foreground_window_info_cmd() -> Result<ForegroundWindowInfo, String> {
    Ok(get_foreground_window_info_internal())
}

/// Get the previous input/focus rectangle for positioning detached template dialogs.
#[tauri::command]
pub async fn get_previous_focus_anchor_rect(
    state: State<'_, ShortcutGlobalState>,
) -> Result<Option<FocusAnchorRect>, String> {
    let previous_window = previous_window_snapshot(&state)?;

    #[cfg(windows)]
    {
        if let Some(window) = previous_window {
            if let Some(focus_handle) = window.focus_handle.as_deref() {
                if let Some(rect) = get_focus_anchor_rect_from_handle(focus_handle) {
                    return Ok(Some(rect));
                }
            }

            if let Some(window_handle) = window.window_handle.as_deref() {
                if let Some(rect) = get_focus_anchor_rect_from_handle(window_handle) {
                    return Ok(Some(rect));
                }
            }
        }
        Ok(None)
    }

    #[cfg(not(windows))]
    {
        let _ = previous_window;
        Ok(None)
    }
}

/// Get previous input/focus rectangle + monitor work area for multi-display positioning.
#[tauri::command]
pub async fn get_previous_focus_anchor_context(
    state: State<'_, ShortcutGlobalState>,
) -> Result<Option<FocusAnchorContext>, String> {
    let previous_window = previous_window_snapshot(&state)?;

    #[cfg(windows)]
    {
        let Some(window) = previous_window else {
            return Ok(None);
        };

        let focus_handle = window.focus_handle.clone();
        let window_handle = window.window_handle.clone();

        let primary_handle = focus_handle
            .as_deref()
            .filter(|value| !value.trim().is_empty())
            .or(window_handle
                .as_deref()
                .filter(|value| !value.trim().is_empty()));

        let fallback_handle = window_handle
            .as_deref()
            .filter(|value| !value.trim().is_empty());

        let Some(primary_handle_value) = primary_handle else {
            return Ok(None);
        };

        let anchor = get_focus_anchor_rect_from_handle(primary_handle_value)
            .or_else(|| fallback_handle.and_then(get_focus_anchor_rect_from_handle));

        let monitor_work_area = get_monitor_work_area_from_handle(primary_handle_value)
            .or_else(|| fallback_handle.and_then(get_monitor_work_area_from_handle));

        match (anchor, monitor_work_area) {
            (Some(anchor), Some(monitor_work_area)) => Ok(Some(FocusAnchorContext {
                anchor,
                monitor_work_area,
            })),
            _ => Ok(None),
        }
    }

    #[cfg(not(windows))]
    {
        let _ = previous_window;
        Ok(None)
    }
}

/// Copy content to clipboard and paste it
///
/// Window behavior based on current mode:
/// - Normal mode: Hide window (minimizes to taskbar)
/// - Minimize mode: Hide window (minimizes to tray)
/// - Always-on-top mode: Do NOT hide window (stays visible)
#[tauri::command]
pub async fn copy_and_paste_content(
    app_handle: AppHandle,
    content_id: i64,
    state: State<'_, ShortcutGlobalState>,
    template_values: Option<HashMap<String, String>>,
) -> Result<CopyPasteResult, String> {
    eprintln!("[copy_and_paste_content] *** Starting copy and paste operation ***");
    eprintln!("[copy_and_paste_content] content_id: {}", content_id);
    ensure_insert_session_available(&state, InsertSessionOwner::MainWindow)?;
    eprintln!(
        "[copy_and_paste_content] Runtime context: {}",
        detect_insert_runtime_context()
    );
    let op_started_at = std::time::Instant::now();
    let mut timing = crate::performance::InsertTimingCollector::new(
        crate::performance::InsertFlowKind::Single,
        false, // updated below once content type is known
    );
    // Align the collector's start time with op_started_at so total_ms is accurate
    timing.op_started_at = op_started_at;
    let _clipboard_monitor_guard = ClipboardMonitoringPauseGuard::pause("[copy_and_paste_content]");

    let previous_window_snapshot = previous_window_snapshot(&state)?;
    if let Some(previous_window) = previous_window_snapshot.as_ref() {
        eprintln!(
            "[copy_and_paste_content] Previous target window snapshot: title={:?}, handle={:?}, focus={:?}",
            previous_window.window_title, previous_window.window_handle, previous_window.focus_handle
        );
    } else {
        eprintln!("[copy_and_paste_content] Previous target window snapshot is empty");
    }
    let _session_guard = begin_main_window_insert_guard(&state, &previous_window_snapshot)?;

    // Get content from database
    let content = crate::database::with_database(&app_handle, |db| {
        db.get_content(content_id)
            .map_err(|e| format!("Failed to get content: {}", e))
    })?;

    let template_values = template_values.unwrap_or_default();
    eprintln!(
        "[copy_and_paste_content] Content type: {}",
        content.content_type
    );

    let insert_part = match prepare_insert_part_from_content(&content, &template_values) {
        Ok(part) => part,
        Err(error) => {
            if should_skip_media_prepare_error(content.content_type.as_str(), &error) {
                eprintln!(
                    "[copy_and_paste_content] Skipping content {} (type={}) due to unavailable media payload: {}",
                    content_id, content.content_type, error
                );
                return Ok(build_insert_success_result());
            }
            return Err(error);
        }
    };
    let is_file_content = insert_part.is_file();
    let thresholds = get_insert_flow_thresholds(is_file_content);
    timing.is_file_content = is_file_content;

    // Copy to clipboard FIRST
    let clipboard_write_started_at = std::time::Instant::now();
    let clipboard_mode = match copy_insert_part_to_clipboard_with_mode(&insert_part) {
        Ok(mode) => mode,
        Err(error) => {
            if should_skip_insert_part_copy_error(&insert_part, &error) {
                eprintln!(
                    "[copy_and_paste_content] Skipping content {} (type={}) due to unavailable media payload: {}",
                    content_id, content.content_type, error
                );
                return Ok(build_insert_success_result());
            }
            return Err(format!("Failed to copy to clipboard: {}", error));
        }
    };
    let clipboard_strategy = match clipboard_mode {
        ClipboardWriteMode::Text => "text clipboard",
        ClipboardWriteMode::ImageData => "image clipboard",
        ClipboardWriteMode::FileList => "file-list clipboard",
    };
    eprintln!(
        "[copy_and_paste_content] Clipboard payload strategy: {} ({})",
        clipboard_strategy, content.content_type
    );
    eprintln!("[copy_and_paste_content] Content copied to clipboard");
    log_stage_timing(
        "[copy_and_paste_content]",
        "clipboard_write",
        clipboard_write_started_at,
    );
    timing.record_clipboard_write(clipboard_write_started_at);

    let clipboard_ready_started_at = std::time::Instant::now();
    let clipboard_ready = wait_for_insert_part_clipboard_ready(
        &insert_part,
        clipboard_mode.uses_file_list_readiness(),
        thresholds,
    )
    .await;
    if !clipboard_ready {
        eprintln!(
            "[copy_and_paste_content] Clipboard readiness not fully confirmed within timeout, continuing with fallback path"
        );
    }
    log_stage_timing(
        "[copy_and_paste_content]",
        "clipboard_ready_wait",
        clipboard_ready_started_at,
    );
    timing.record_clipboard_ready_wait(clipboard_ready_started_at);

    let prepared_insert = prepare_main_window_insert(
        &app_handle,
        &state,
        InsertFlowKind::Single,
        is_file_content,
        "[copy_and_paste_content]",
        FocusPreparationOptions {
            unsupported_focus_log: Some(
                "[copy_and_paste_content] Focus confirmation unsupported for current platform/session, using fallback wait",
            ),
            unconfirmed_focus_log:
                "[copy_and_paste_content] Focus not confirmed before paste, proceeding as best effort",
            stability_timeout_log: Some(
                "[copy_and_paste_content] Focus stability window timed out for image payload, continuing",
            ),
            focus_stage_name: Some("focus_restore"),
        },
    )
    .await?;
    timing.record_window_action(prepared_insert.window_action_started_at);
    timing.record_focus_restore(prepared_insert.focus_restore_started_at);

    // Now simulate paste - it will go to the focused window (previous window)
    eprintln!("[copy_and_paste_content] Simulating paste...");
    let paste_stage_started_at = std::time::Instant::now();

    // For AlwaysOnTop mode, verify focus switched before pasting
    #[cfg(windows)]
    if matches!(
        prepared_insert.window_session.behavior_mode(),
        crate::window::WindowBehaviorMode::AlwaysOnTop
    ) {
        use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
        unsafe {
            let current_foreground = GetForegroundWindow();
            eprintln!(
                "[copy_and_paste_content] Current foreground window before paste: {:?}",
                current_foreground
            );
        }
    }

    let paste_hotkey_mode = load_paste_hotkey_mode_from_db(&app_handle);
    let paste_hotkey_label = paste_hotkey_mode.effective_paste_label();
    let payload_label = match clipboard_mode {
        ClipboardWriteMode::Text => "text clipboard",
        ClipboardWriteMode::ImageData => "image clipboard",
        ClipboardWriteMode::FileList => "file-list clipboard",
    };
    eprintln!(
        "[copy_and_paste_content] Paste strategy: {} ({})",
        paste_hotkey_label, payload_label
    );
    let paste_result = simulate_paste_internal(paste_hotkey_mode);

    eprintln!("[copy_and_paste_content] Paste completed");
    log_stage_timing(
        "[copy_and_paste_content]",
        "paste_dispatch",
        paste_stage_started_at,
    );
    timing.record_paste_dispatch(paste_stage_started_at);

    let post_paste_restore_started_at = std::time::Instant::now();
    prepared_insert
        .window_session
        .restore_if_needed(
            &app_handle,
            &state,
            thresholds.post_paste_restore_delay_ms,
            "[copy_and_paste_content]",
        )
        .await;
    timing.record_post_paste_restore_wait(post_paste_restore_started_at);

    // NOTE: We do NOT show the window again
    // In AlwaysOnTop mode: window stays visible and always-on-top (restored)
    // In Normal mode: window stays hidden (minimized to taskbar)
    // In Minimize mode: window stays hidden (in tray)
    // User can bring it back by pressing Insert key or clicking tray icon

    let timing_outcome = match &paste_result {
        Ok(_) => crate::performance::InsertOutcome::Success,
        Err(_) => crate::performance::InsertOutcome::ManualPaste,
    };
    let timing_event = timing.build(timing_outcome);
    crate::performance::emit_insert_timing(&app_handle, timing_event);

    match paste_result {
        Ok(_) => {
            log_stage_timing("[copy_and_paste_content]", "total", op_started_at);
            Ok(build_insert_success_result())
        }
        Err(e) => {
            // Return fallback message with error details
            log_stage_timing("[copy_and_paste_content]", "total", op_started_at);
            Ok(build_manual_paste_result(format!(
                    "\u{5df2}\u{590d}\u{5236}\u{5230}\u{526a}\u{8d34}\u{677f}\u{ff0c}\u{8bf7}\u{624b}\u{52a8}\u{4f7f}\u{7528} {} \u{7c98}\u{8d34}\u{3002} ({})",
                    paste_hotkey_label,
                    e
                )))
        }
    }
}

/// Write text to clipboard for combo insert
#[tauri::command]
pub async fn combo_write_clipboard(text: String) -> Result<(), String> {
    copy_to_clipboard_internal(&text)
}

/// Simulate paste key press for combo insert
#[tauri::command]
pub async fn combo_simulate_paste(app_handle: AppHandle) -> Result<(), String> {
    simulate_paste_for_app(&app_handle)
}

/// Return to previous window (the one active before combo insert mode)
#[tauri::command]
pub async fn combo_return_to_previous_window(
    state: State<'_, ShortcutGlobalState>,
) -> Result<ForegroundWindowInfo, String> {
    if let Some(window_info) = previous_window_snapshot(&state)? {
        // Try to restore focus to the previous window
        // Note: Direct window focus restoration is platform-specific and may not always work
        // For now, we return the info and let the frontend handle the logic

        #[cfg(windows)]
        {
            // On Windows, we could use SetForegroundWindow with the stored handle
            // but this requires additional Windows API handling
            // For now, we'll rely on the paste simulation which works on focused window
        }

        Ok(window_info)
    } else {
        Err("No previous window information available".to_string())
    }
}

/// Complete combo insert operation: write clipboard, switch window, paste
#[tauri::command]
pub async fn combo_perform_insert(
    text: Option<String>,
    parts: Option<Vec<InsertPartInput>>,
    app_handle: AppHandle,
    state: State<'_, ShortcutGlobalState>,
    template_values: Option<HashMap<String, String>>,
) -> Result<CopyPasteResult, String> {
    ensure_insert_session_available(&state, InsertSessionOwner::MainWindow)?;
    let template_values = template_values.unwrap_or_default();
    eprintln!(
        "[combo_perform_insert] Runtime context: {}",
        detect_insert_runtime_context()
    );

    let op_started_at = std::time::Instant::now();
    let sequence_parts = prepare_combo_insert_parts(text, parts, &template_values)?;

    let has_file_part = sequence_parts.iter().any(|part| part.is_file());
    let thresholds = get_insert_flow_thresholds(has_file_part);
    let mut timing = crate::performance::InsertTimingCollector::new(
        crate::performance::InsertFlowKind::Combo,
        has_file_part,
    );
    timing.op_started_at = op_started_at;

    let previous_window_snapshot = previous_window_snapshot(&state)?;
    let _session_guard = begin_main_window_insert_guard(&state, &previous_window_snapshot)?;

    let prepared_insert = prepare_main_window_insert(
        &app_handle,
        &state,
        InsertFlowKind::Combo,
        has_file_part,
        "[combo_perform_insert]",
        FocusPreparationOptions {
            unsupported_focus_log: None,
            unconfirmed_focus_log:
                "[combo_perform_insert] Focus not confirmed before sequence paste, proceeding best-effort",
            stability_timeout_log: None,
            focus_stage_name: None,
        },
    )
    .await?;
    timing.record_window_action(prepared_insert.window_action_started_at);
    timing.record_focus_restore(prepared_insert.focus_restore_started_at);

    let paste_dispatch_started_at = std::time::Instant::now();
    let paste_error = execute_insert_sequence(
        &sequence_parts,
        &app_handle,
        &state,
        "[combo_perform_insert]",
        "combo part",
        prepared_insert.focus_confirm_supported,
        crate::pi_trigger::load_auto_append_combo_space_from_db(&app_handle),
    )
    .await;
    timing.record_paste_dispatch(paste_dispatch_started_at);

    let post_paste_restore_started_at = std::time::Instant::now();
    prepared_insert
        .window_session
        .restore_if_needed(
            &app_handle,
            &state,
            thresholds.post_paste_restore_delay_ms,
            "[combo_perform_insert]",
        )
        .await;
    timing.record_post_paste_restore_wait(post_paste_restore_started_at);

    let timing_outcome = match &paste_error {
        None => crate::performance::InsertOutcome::Success,
        Some(_) => crate::performance::InsertOutcome::ManualPaste,
    };
    let timing_event = timing.build(timing_outcome);
    crate::performance::emit_insert_timing(&app_handle, timing_event);

    match paste_error {
        None => Ok(build_insert_success_result()),
        Some(error) => {
            let paste_hotkey_mode = load_paste_hotkey_mode_from_db(&app_handle);
            let paste_hotkey_label = paste_hotkey_mode.effective_paste_label();
            Ok(build_manual_paste_result(format!(
                "Content copied to clipboard - please paste manually ({}). {}",
                paste_hotkey_label, error
            )))
        }
    }
}

/// Initialize the shortcut state
pub fn init_shortcut_state() -> ShortcutGlobalState {
    ShortcutGlobalState::new()
}

#[cfg(test)]
mod tests {
    use super::{
        activate_main_window_input_flow, build_focus_restore_plan,
        build_insert_capability_diagnostics, copy_file_path_to_file_list_clipboard_windows,
        copy_image_to_clipboard_internal, detect_skippable_media_payload_error,
        format_insert_sequence_part_error, get_insert_flow_thresholds,
        is_clipboard_ready_for_content, is_media_path_unavailable_error,
        preferred_clipboard_write_mode, prepare_combo_insert_parts,
        prepare_insert_part_from_combo_input, prepare_insert_part_from_content,
        should_skip_insert_part_copy_error, should_skip_media_prepare_error,
        update_previous_window_from_observed, ClipboardWriteMode, FocusRestorePlan, InsertFlowKind,
        InsertPart, InsertPartInput, PasteHotkeyMode,
    };
    #[cfg(not(windows))]
    use super::{has_previous_window_focus, is_focus_confirmation_supported};
    use crate::database::{Content, ContentType};
    use crate::insert_session::{
        active_insert_session, begin_insert_session, build_macos_application_handle,
        build_macos_focus_handle, clear_insert_session, derive_focus_target,
        end_main_window_input_flow, ensure_insert_session_available,
        foreground_matches_previous_window, previous_window_has_strong_target,
        set_main_window_visibility, ForegroundWindowInfo, InsertSessionGuard, InsertSessionOwner,
        InsertTargetIdentity, InsertTargetStrength, ShortcutGlobalState,
    };
    use crate::pi_trigger::DirectInsertListenerStatus;
    use crate::window::WindowBehaviorMode;
    use std::collections::HashMap;
    use std::sync::{Mutex, OnceLock};
    use std::time::Duration;

    fn clipboard_test_lock() -> std::sync::MutexGuard<'static, ()> {
        static CLIPBOARD_TEST_MUTEX: OnceLock<Mutex<()>> = OnceLock::new();
        CLIPBOARD_TEST_MUTEX
            .get_or_init(|| Mutex::new(()))
            .lock()
            .expect("clipboard test mutex poisoned")
    }

    fn retry_clipboard_result<T>(
        attempts: usize,
        delay_ms: u64,
        mut op: impl FnMut() -> Result<T, String>,
    ) -> Result<T, String> {
        let mut last_error = String::new();
        for attempt in 0..attempts {
            match op() {
                Ok(value) => return Ok(value),
                Err(error) => {
                    last_error = error;
                    if attempt + 1 < attempts {
                        std::thread::sleep(Duration::from_millis(delay_ms));
                    }
                }
            }
        }

        Err(last_error)
    }

    fn make_content(
        content_type: ContentType,
        text_value: Option<&str>,
        image_path: Option<&str>,
        video_path: Option<&str>,
        audio_path: Option<&str>,
    ) -> Content {
        Content {
            id: 1,
            rapid_id: 1,
            library_id: 1,
            content_type,
            text_value: text_value.map(|v| v.to_string()),
            image_path: image_path.map(|v| v.to_string()),
            video_path: video_path.map(|v| v.to_string()),
            audio_path: audio_path.map(|v| v.to_string()),
            note_text: None,
            tags: vec![],
            is_starred: false,
            position: 0,
            created_at: 0,
            updated_at: 0,
        }
    }

    fn make_template_values(entries: &[(&str, &str)]) -> HashMap<String, String> {
        entries
            .iter()
            .map(|(key, value)| ((*key).to_string(), (*value).to_string()))
            .collect()
    }

    fn collapse_sequence_parts_after_skipped_media(
        sequence_parts: &[InsertPart],
        skipped_part_indices: &[usize],
        auto_append_space: bool,
    ) -> Vec<InsertPart> {
        let mut collapsed_parts = Vec::new();
        let mut pending_text_parts: Vec<String> = Vec::new();

        for (index, part) in sequence_parts.iter().enumerate() {
            if let InsertPart::Text(text) = part {
                pending_text_parts.push(text.clone());
                continue;
            }

            if skipped_part_indices.contains(&(index + 1)) {
                continue;
            }

            if !pending_text_parts.is_empty() {
                collapsed_parts.push(InsertPart::Text(crate::pi_trigger::join_combo_text_parts(
                    &pending_text_parts,
                    auto_append_space,
                )));
                pending_text_parts.clear();
            }

            collapsed_parts.push(part.clone());
        }

        if !pending_text_parts.is_empty() {
            collapsed_parts.push(InsertPart::Text(crate::pi_trigger::join_combo_text_parts(
                &pending_text_parts,
                auto_append_space,
            )));
        }

        collapsed_parts
    }

    #[test]
    fn prepare_text_insert_part_from_content() {
        let content = make_content(ContentType::Text, Some("hello"), None, None, None);
        let template_values = HashMap::new();

        let insert_part = prepare_insert_part_from_content(&content, &template_values)
            .expect("text insert part should resolve");

        assert_eq!(insert_part, InsertPart::Text("hello".to_string()));
    }

    #[test]
    fn prepare_text_insert_part_from_content_renders_template_variables() {
        let content = make_content(ContentType::Text, Some("hello {{name}}"), None, None, None);
        let template_values = make_template_values(&[("name", "world")]);

        let insert_part = prepare_insert_part_from_content(&content, &template_values)
            .expect("text insert part should render template values");

        assert_eq!(insert_part, InsertPart::Text("hello world".to_string()));
    }

    #[test]
    fn skipped_media_precheck_matches_unavailable_payload_contract() {
        assert_eq!(
            detect_skippable_media_payload_error(&InsertPart::ImagePath("   ".to_string())),
            Some("Image path is empty".to_string())
        );
        assert_eq!(
            detect_skippable_media_payload_error(&InsertPart::VideoPath(
                "C:/tmp/missing.mp4".to_string()
            )),
            Some("Video file not found: C:/tmp/missing.mp4".to_string())
        );
        assert_eq!(
            detect_skippable_media_payload_error(&InsertPart::AudioPath("".to_string())),
            Some("Audio path is empty".to_string())
        );
    }

    #[test]
    fn skipped_media_items_collapse_text_groups_with_auto_space() {
        let collapsed = collapse_sequence_parts_after_skipped_media(
            &[
                InsertPart::Text("Alpha".to_string()),
                InsertPart::ImagePath("C:/tmp/missing.png".to_string()),
                InsertPart::Text("Beta".to_string()),
                InsertPart::VideoPath("C:/tmp/missing.mp4".to_string()),
                InsertPart::Text("Gamma".to_string()),
            ],
            &[2, 4],
            true,
        );

        assert_eq!(
            collapsed,
            vec![InsertPart::Text("Alpha Beta Gamma".to_string())]
        );
    }

    #[test]
    fn skipped_media_items_respect_disabled_auto_space() {
        let collapsed = collapse_sequence_parts_after_skipped_media(
            &[
                InsertPart::Text("Alpha".to_string()),
                InsertPart::ImagePath("C:/tmp/missing.png".to_string()),
                InsertPart::Text("Beta".to_string()),
            ],
            &[2],
            false,
        );

        assert_eq!(collapsed, vec![InsertPart::Text("AlphaBeta".to_string())]);
    }

    #[test]
    fn inserted_media_still_breaks_text_groups_when_other_media_is_skipped() {
        let collapsed = collapse_sequence_parts_after_skipped_media(
            &[
                InsertPart::Text("Alpha".to_string()),
                InsertPart::ImagePath("C:/tmp/kept.png".to_string()),
                InsertPart::AudioPath("C:/tmp/missing.mp3".to_string()),
                InsertPart::Text("Beta".to_string()),
            ],
            &[3],
            true,
        );

        assert_eq!(
            collapsed,
            vec![
                InsertPart::Text("Alpha".to_string()),
                InsertPart::ImagePath("C:/tmp/kept.png".to_string()),
                InsertPart::Text("Beta".to_string()),
            ]
        );
    }

    #[test]
    fn prepare_text_insert_part_from_content_keeps_empty_rendered_text() {
        let content = make_content(ContentType::Text, Some(""), None, None, None);
        let template_values = HashMap::new();

        let insert_part = prepare_insert_part_from_content(&content, &template_values)
            .expect("empty text is still a valid single insert payload");

        assert_eq!(insert_part, InsertPart::Text(String::new()));
    }

    #[test]
    fn prepare_image_insert_part_from_content() {
        let content = make_content(
            ContentType::Image,
            None,
            Some("C:\\tmp\\image.png"),
            None,
            None,
        );
        let template_values = HashMap::new();

        let insert_part = prepare_insert_part_from_content(&content, &template_values)
            .expect("image insert part should resolve");

        assert_eq!(
            insert_part,
            InsertPart::ImagePath("C:\\tmp\\image.png".to_string())
        );
    }

    #[test]
    fn prepare_video_insert_part_from_content() {
        let content = make_content(
            ContentType::Video,
            None,
            None,
            Some("C:\\tmp\\clip.mp4"),
            None,
        );
        let template_values = HashMap::new();

        let insert_part = prepare_insert_part_from_content(&content, &template_values)
            .expect("video insert part should resolve");

        assert_eq!(
            insert_part,
            InsertPart::VideoPath("C:\\tmp\\clip.mp4".to_string())
        );
    }

    #[test]
    fn reject_text_insert_part_without_text_value() {
        let content = make_content(ContentType::Text, None, None, None, None);
        let template_values = HashMap::new();
        let error = prepare_insert_part_from_content(&content, &template_values)
            .expect_err("missing text should fail");
        assert!(error.contains("no text value"));
    }

    #[test]
    fn reject_image_insert_part_without_path() {
        let content = make_content(ContentType::Image, None, None, None, None);
        let template_values = HashMap::new();
        let error = prepare_insert_part_from_content(&content, &template_values)
            .expect_err("missing image path should fail");
        assert!(error.contains("no image path"));
    }

    #[test]
    fn reject_video_insert_part_without_path() {
        let content = make_content(ContentType::Video, None, None, None, None);
        let template_values = HashMap::new();
        let error = prepare_insert_part_from_content(&content, &template_values)
            .expect_err("missing video path should fail");
        assert!(error.contains("no video path"));
    }

    #[test]
    fn prepare_audio_insert_part_from_content() {
        let content = make_content(
            ContentType::Audio,
            None,
            None,
            None,
            Some("C:\\tmp\\clip.mp3"),
        );
        let template_values = HashMap::new();

        let insert_part = prepare_insert_part_from_content(&content, &template_values)
            .expect("audio insert part should resolve");

        assert_eq!(
            insert_part,
            InsertPart::AudioPath("C:\\tmp\\clip.mp3".to_string())
        );
    }

    #[test]
    fn reject_audio_insert_part_without_path() {
        let content = make_content(ContentType::Audio, None, None, None, None);
        let template_values = HashMap::new();
        let error = prepare_insert_part_from_content(&content, &template_values)
            .expect_err("missing audio path should fail");
        assert!(error.contains("no audio path"));
    }

    #[test]
    fn insert_part_resolution_stays_target_app_agnostic_for_all_supported_types() {
        let template_values = make_template_values(&[("name", "world")]);
        let cases = vec![
            (
                make_content(ContentType::Text, Some("hello {{name}}"), None, None, None),
                InsertPart::Text("hello world".to_string()),
            ),
            (
                make_content(
                    ContentType::Image,
                    None,
                    Some("C:\\tmp\\image.png"),
                    None,
                    None,
                ),
                InsertPart::ImagePath("C:\\tmp\\image.png".to_string()),
            ),
            (
                make_content(
                    ContentType::Video,
                    None,
                    None,
                    Some("C:\\tmp\\clip.mp4"),
                    None,
                ),
                InsertPart::VideoPath("C:\\tmp\\clip.mp4".to_string()),
            ),
            (
                make_content(
                    ContentType::Audio,
                    None,
                    None,
                    None,
                    Some("C:\\tmp\\clip.mp3"),
                ),
                InsertPart::AudioPath("C:\\tmp\\clip.mp3".to_string()),
            ),
        ];

        for (content, expected) in cases {
            let part = prepare_insert_part_from_content(&content, &template_values)
                .expect("supported content type should resolve without target-app gating");
            assert_eq!(part, expected);
        }
    }

    #[test]
    fn prepare_combo_text_part_renders_template_variables() {
        let part = InsertPartInput {
            kind: "text".to_string(),
            text: Some("hello {{name}}".to_string()),
            image_path: None,
            video_path: None,
            audio_path: None,
        };
        let template_values = make_template_values(&[("name", "world")]);

        let insert_part = prepare_insert_part_from_combo_input(part, &template_values)
            .expect("combo text part should render")
            .expect("rendered combo text should not be filtered out");

        assert_eq!(insert_part, InsertPart::Text("hello world".to_string()));
    }

    #[test]
    fn prepare_combo_text_part_filters_empty_rendered_text() {
        let part = InsertPartInput {
            kind: "text".to_string(),
            text: Some(String::new()),
            image_path: None,
            video_path: None,
            audio_path: None,
        };
        let template_values = HashMap::new();

        let insert_part = prepare_insert_part_from_combo_input(part, &template_values)
            .expect("empty combo text should be filtered");

        assert_eq!(insert_part, None);
    }

    #[test]
    fn prepare_combo_media_part_filters_blank_path() {
        let part = InsertPartInput {
            kind: "image".to_string(),
            text: None,
            image_path: Some("   ".to_string()),
            video_path: None,
            audio_path: None,
        };
        let template_values = HashMap::new();

        let insert_part = prepare_insert_part_from_combo_input(part, &template_values)
            .expect("blank media path should be filtered");

        assert_eq!(insert_part, None);
    }

    #[test]
    fn reject_combo_text_part_without_payload() {
        let part = InsertPartInput {
            kind: "text".to_string(),
            text: None,
            image_path: None,
            video_path: None,
            audio_path: None,
        };
        let template_values = HashMap::new();

        let error = prepare_insert_part_from_combo_input(part, &template_values)
            .expect_err("missing combo text payload should fail");

        assert!(error.contains("Text combo part is missing text payload"));
    }

    #[test]
    fn reject_combo_part_with_unsupported_kind() {
        let part = InsertPartInput {
            kind: "pdf".to_string(),
            text: None,
            image_path: None,
            video_path: None,
            audio_path: None,
        };
        let template_values = HashMap::new();

        let error = prepare_insert_part_from_combo_input(part, &template_values)
            .expect_err("unsupported combo kind should fail");

        assert!(error.contains("Unsupported combo part kind"));
    }

    #[test]
    fn prepare_combo_insert_parts_falls_back_to_text_input() {
        let template_values = make_template_values(&[("name", "world")]);

        let sequence_parts =
            prepare_combo_insert_parts(Some("hello {{name}}".to_string()), None, &template_values)
                .expect("combo fallback text should resolve");

        assert_eq!(
            sequence_parts,
            vec![InsertPart::Text("hello world".to_string())]
        );
    }

    #[test]
    fn reject_combo_insert_parts_when_fallback_text_is_blank_after_trim() {
        let template_values = HashMap::new();
        let error = prepare_combo_insert_parts(Some("   ".to_string()), None, &template_values)
            .expect_err("blank fallback text should fail");

        assert!(error.contains("Assembled content is empty"));
    }

    #[test]
    fn format_insert_sequence_part_error_preserves_caller_specific_wording() {
        assert_eq!(
            format_insert_sequence_part_error("copy", "combo part", 2, "clipboard denied"),
            "Failed to copy combo part 2: clipboard denied"
        );
        assert_eq!(
            format_insert_sequence_part_error("paste", "insert part", 1, "hotkey blocked"),
            "Failed to paste insert part 1: hotkey blocked"
        );
    }

    #[test]
    fn media_payload_errors_match_skip_detection_rules() {
        assert!(is_media_path_unavailable_error("Video path is empty"));
        assert!(is_media_path_unavailable_error(
            "Video file not found: C:/tmp/clip.mp4"
        ));
        assert!(is_media_path_unavailable_error(
            "Failed to resolve file path: access denied"
        ));
        assert!(!is_media_path_unavailable_error(
            "Failed to access clipboard: permission denied"
        ));
    }

    #[test]
    fn sequence_copy_rules_skip_media_errors_and_keep_supported_parts() {
        let parts = vec![
            InsertPart::Text("Alpha".to_string()),
            InsertPart::VideoPath("C:/tmp/missing.mp4".to_string()),
            InsertPart::ImagePath("C:/tmp/image.png".to_string()),
            InsertPart::AudioPath("C:/tmp/missing.mp3".to_string()),
        ];

        let mut copied_part_indices: Vec<usize> = Vec::new();
        let mut skipped_part_indices: Vec<usize> = Vec::new();

        for (index, part) in parts.iter().enumerate() {
            let copy_outcome: Result<ClipboardWriteMode, String> = match index {
                0 => Ok(ClipboardWriteMode::Text),
                1 => Err("Video file not found: C:/tmp/missing.mp4".to_string()),
                2 => Ok(ClipboardWriteMode::FileList),
                3 => Err("Audio path is empty".to_string()),
                _ => unreachable!(),
            };

            match copy_outcome {
                Ok(_) => copied_part_indices.push(index + 1),
                Err(error) => {
                    if should_skip_insert_part_copy_error(part, &error) {
                        skipped_part_indices.push(index + 1);
                        continue;
                    }
                    panic!("copy error should have been skippable for media part: {error}");
                }
            }
        }

        assert_eq!(copied_part_indices, vec![1, 3]);
        assert_eq!(skipped_part_indices, vec![2, 4]);
    }

    #[test]
    fn text_copy_failure_stays_non_skippable() {
        let text_part = InsertPart::Text("Alpha".to_string());
        let copy_error = "Failed to access clipboard: denied";

        assert!(!should_skip_insert_part_copy_error(&text_part, copy_error));
        assert_eq!(
            format_insert_sequence_part_error("copy", "insert part", 1, copy_error),
            "Failed to copy insert part 1: Failed to access clipboard: denied"
        );
    }

    #[test]
    fn media_prepare_failures_are_skippable_for_single_insert() {
        assert!(should_skip_media_prepare_error(
            "video",
            "Content has no video path"
        ));
        assert!(should_skip_media_prepare_error(
            "audio",
            "Content has no audio path"
        ));
        assert!(should_skip_media_prepare_error(
            "image",
            "Content has no image path"
        ));
        assert!(!should_skip_media_prepare_error(
            "text",
            "Content has no text value"
        ));
    }

    #[test]
    fn prepare_combo_insert_parts_matches_single_insert_text_normalization() {
        let content = make_content(ContentType::Text, Some("hello {{name}}"), None, None, None);
        let template_values = make_template_values(&[("name", "world")]);

        let single_part = prepare_insert_part_from_content(&content, &template_values)
            .expect("single insert text should resolve");
        let combo_parts =
            prepare_combo_insert_parts(Some("hello {{name}}".to_string()), None, &template_values)
                .expect("combo insert text should resolve");

        assert_eq!(combo_parts, vec![single_part]);
    }

    #[test]
    fn insert_flow_thresholds_set_unconfirmable_focus_wait() {
        let text_thresholds = get_insert_flow_thresholds(false);
        let image_thresholds = get_insert_flow_thresholds(true);

        assert!(
            text_thresholds.focus_unconfirmable_wait_ms > 0,
            "text fallback wait should be configured"
        );
        assert!(
            image_thresholds.focus_unconfirmable_wait_ms
                > text_thresholds.focus_unconfirmable_wait_ms,
            "image fallback wait should be longer than text"
        );
    }

    #[test]
    fn build_focus_restore_plan_single_text_has_no_extra_waits() {
        assert_eq!(
            build_focus_restore_plan(InsertFlowKind::Single, &WindowBehaviorMode::Normal, false),
            FocusRestorePlan {
                transition_wait_ms: 0,
                restore_focus_after_transition: false,
                post_restore_wait_ms: 0,
                restore_focus_for_file_payload: false,
            }
        );
    }

    #[test]
    fn build_focus_restore_plan_single_file_requests_file_focus_nudge() {
        assert_eq!(
            build_focus_restore_plan(
                InsertFlowKind::Single,
                &WindowBehaviorMode::AlwaysOnTop,
                true,
            ),
            FocusRestorePlan {
                transition_wait_ms: 0,
                restore_focus_after_transition: false,
                post_restore_wait_ms: 0,
                restore_focus_for_file_payload: true,
            }
        );
    }

    #[test]
    fn build_focus_restore_plan_combo_always_on_top_waits_and_restores_once() {
        assert_eq!(
            build_focus_restore_plan(
                InsertFlowKind::Combo,
                &WindowBehaviorMode::AlwaysOnTop,
                false,
            ),
            FocusRestorePlan {
                transition_wait_ms: super::COMBO_AOT_HIDE_WAIT_MS,
                restore_focus_after_transition: true,
                post_restore_wait_ms: super::COMBO_FOCUS_STABILIZE_WAIT_MS,
                restore_focus_for_file_payload: false,
            }
        );
    }

    #[test]
    fn build_focus_restore_plan_combo_non_aot_waits_without_immediate_restore() {
        assert_eq!(
            build_focus_restore_plan(InsertFlowKind::Combo, &WindowBehaviorMode::Minimize, false,),
            FocusRestorePlan {
                transition_wait_ms: super::COMBO_TRANSITION_WAIT_MS,
                restore_focus_after_transition: false,
                post_restore_wait_ms: 0,
                restore_focus_for_file_payload: false,
            }
        );
    }

    #[test]
    fn build_focus_restore_plan_combo_file_keeps_file_focus_nudge() {
        assert_eq!(
            build_focus_restore_plan(InsertFlowKind::Combo, &WindowBehaviorMode::Normal, true),
            FocusRestorePlan {
                transition_wait_ms: super::COMBO_TRANSITION_WAIT_MS,
                restore_focus_after_transition: false,
                post_restore_wait_ms: 0,
                restore_focus_for_file_payload: true,
            }
        );
    }

    #[test]
    fn text_part_prefers_text_clipboard_strategy() {
        assert_eq!(
            preferred_clipboard_write_mode(&InsertPart::Text("hello".to_string())),
            ClipboardWriteMode::Text
        );
    }

    #[test]
    fn image_part_prefers_image_clipboard_strategy() {
        assert_eq!(
            preferred_clipboard_write_mode(&InsertPart::ImagePath("/tmp/image.png".to_string())),
            ClipboardWriteMode::ImageData
        );
    }

    #[test]
    fn media_file_parts_prefer_file_list_strategy() {
        assert_eq!(
            preferred_clipboard_write_mode(&InsertPart::VideoPath("clip.mp4".to_string())),
            ClipboardWriteMode::FileList
        );
        assert_eq!(
            preferred_clipboard_write_mode(&InsertPart::AudioPath("clip.mp3".to_string())),
            ClipboardWriteMode::FileList
        );
    }

    #[test]
    fn image_clipboard_readiness_rejects_text_only_clipboard() {
        let _clipboard_guard = clipboard_test_lock();
        let content = make_content(
            ContentType::Image,
            None,
            Some("C:\\tmp\\placeholder.png"),
            None,
            None,
        );
        let mut clipboard = match arboard::Clipboard::new() {
            Ok(clipboard) => clipboard,
            Err(_) => return,
        };
        let set_result = retry_clipboard_result(12, 25, || {
            clipboard
                .set_text("press-insert-clipboard-readiness-test")
                .map_err(|e| e.to_string())
        });
        if set_result.is_err() {
            return;
        }

        for _ in 0..12 {
            if !is_clipboard_ready_for_content(&content, false) {
                return;
            }
            std::thread::sleep(Duration::from_millis(25));
        }

        panic!("image payload should not be considered ready when clipboard only has text");
    }

    #[test]
    fn keep_existing_previous_window_when_observed_foreground_is_app_window() {
        let state = ShortcutGlobalState::new();
        let external_window = ForegroundWindowInfo {
            window_title: Some("WeChat".to_string()),
            process_name: Some("PID: 999999".to_string()),
            window_handle: Some("0x123".to_string()),
            focus_handle: Some("0xabc".to_string()),
        };
        let app_window = ForegroundWindowInfo {
            window_title: Some("Press Insert".to_string()),
            process_name: Some(format!("PID: {}", std::process::id())),
            window_handle: Some("0x456".to_string()),
            focus_handle: Some("0xdef".to_string()),
        };

        let first = update_previous_window_from_observed(&state, external_window.clone(), "[test]")
            .expect("update_previous_window_from_observed should succeed");
        assert_eq!(first.window_handle, external_window.window_handle);

        let second = update_previous_window_from_observed(&state, app_window, "[test]")
            .expect("update_previous_window_from_observed should succeed");
        assert_eq!(second.window_handle, external_window.window_handle);
    }

    #[test]
    fn derive_focus_target_prefers_focus_handle() {
        let window = ForegroundWindowInfo {
            window_title: Some("Editor".to_string()),
            process_name: Some("PID: 42".to_string()),
            window_handle: Some("0x111".to_string()),
            focus_handle: Some("0x222".to_string()),
        };

        assert_eq!(
            derive_focus_target(&window),
            Some(InsertTargetIdentity {
                key: "focus:0x222".to_string(),
                strength: InsertTargetStrength::Strong,
            })
        );
    }

    #[test]
    fn derive_focus_target_falls_back_to_strong_window_handle() {
        let window = ForegroundWindowInfo {
            window_title: Some("Editor".to_string()),
            process_name: Some("PID: 42".to_string()),
            window_handle: Some("0x111".to_string()),
            focus_handle: Some("   ".to_string()),
        };

        assert_eq!(
            derive_focus_target(&window),
            Some(InsertTargetIdentity {
                key: "window:0x111".to_string(),
                strength: InsertTargetStrength::Strong,
            })
        );
    }

    #[test]
    fn derive_focus_target_marks_process_only_identity_as_weak() {
        let window = ForegroundWindowInfo {
            window_title: Some("macOS Application".to_string()),
            process_name: Some("12345".to_string()),
            window_handle: None,
            focus_handle: None,
        };

        let target = derive_focus_target(&window).expect("process-only identity should exist");
        assert_eq!(target.key, "process:12345");
        assert_eq!(target.strength, InsertTargetStrength::Weak);
        assert!(!target.is_strong());
    }

    #[test]
    fn derive_focus_target_rejects_blank_values() {
        let window = ForegroundWindowInfo {
            window_title: Some("Unsupported Session".to_string()),
            process_name: Some("   ".to_string()),
            window_handle: Some("   ".to_string()),
            focus_handle: Some("   ".to_string()),
        };

        assert_eq!(derive_focus_target(&window), None);
    }

    #[test]
    fn previous_window_requires_strong_target_for_focus_confirmation() {
        let state = ShortcutGlobalState::new();
        *state.previous_window.lock().expect("lock should succeed") = Some(ForegroundWindowInfo {
            window_title: Some("macOS Application".to_string()),
            process_name: Some("12345".to_string()),
            window_handle: None,
            focus_handle: None,
        });

        assert!(
            !previous_window_has_strong_target(&state).unwrap_or(false),
            "process-only targets must not be treated as focus-confirmable"
        );
    }

    #[test]
    fn macos_application_handle_prefers_bundle_identifier() {
        assert_eq!(
            build_macos_application_handle(Some("com.apple.TextEdit"), Some(42)),
            Some("bundle:com.apple.TextEdit".to_string())
        );
    }

    #[test]
    fn macos_application_handle_falls_back_to_pid() {
        assert_eq!(
            build_macos_application_handle(Some("   "), Some(42)),
            Some("pid:42".to_string())
        );
        assert_eq!(build_macos_application_handle(None, Some(0)), None);
    }

    #[test]
    fn macos_focus_handle_requires_app_handle_and_window_title() {
        assert_eq!(
            build_macos_focus_handle(Some("bundle:com.apple.TextEdit"), Some("  Notes  ")),
            Some("bundle:com.apple.TextEdit#window:Notes".to_string())
        );
        assert_eq!(
            build_macos_focus_handle(Some("bundle:com.apple.TextEdit"), Some("   ")),
            None
        );
    }

    #[test]
    fn insert_capability_diagnostics_report_macos_application_scope_when_window_confirmation_missing(
    ) {
        let diagnostics = build_insert_capability_diagnostics(
            "macos",
            "macos",
            "application",
            false,
            DirectInsertListenerStatus {
                ready: false,
                mode: "unavailable".to_string(),
                detail: Some("Passive listener failed to start.".to_string()),
            },
            PasteHotkeyMode::Standard,
        );

        assert_eq!(diagnostics.confirmation_scope, "application");
        assert!(!diagnostics.window_confirmation_available);
        assert!(!diagnostics.direct_insert_listener_ready);
        assert!(diagnostics
            .summary
            .contains("frontmost application, but not a focused window title"));
    }

    #[test]
    fn insert_capability_diagnostics_report_macos_window_scope_when_available() {
        let diagnostics = build_insert_capability_diagnostics(
            "macos",
            "macos",
            "window",
            true,
            DirectInsertListenerStatus {
                ready: true,
                mode: "grab".to_string(),
                detail: Some("Global keyboard grab is active.".to_string()),
            },
            PasteHotkeyMode::Standard,
        );

        assert_eq!(diagnostics.confirmation_scope, "window");
        assert!(diagnostics.window_confirmation_available);
        assert!(diagnostics.direct_insert_listener_ready);
        assert!(diagnostics
            .details
            .iter()
            .any(|detail| detail.contains("window title enrichment is available")));
    }

    #[test]
    fn insert_capability_diagnostics_report_unsupported_platform_as_limited() {
        let diagnostics = build_insert_capability_diagnostics(
            "unsupported",
            "unsupported",
            "limited",
            false,
            DirectInsertListenerStatus {
                ready: true,
                mode: "listen".to_string(),
                detail: Some("Passive listener is active.".to_string()),
            },
            PasteHotkeyMode::Standard,
        );

        assert_eq!(diagnostics.confirmation_scope, "limited");
        assert!(diagnostics.summary.contains("unsupported"));
        assert!(diagnostics
            .summary
            .contains("limited insertion-confirmation mode"));
    }

    #[test]
    fn foreground_matching_prefers_focus_handle_when_available() {
        let previous_window = ForegroundWindowInfo {
            window_title: Some("Draft".to_string()),
            process_name: Some("com.apple.TextEdit".to_string()),
            window_handle: Some("bundle:com.apple.TextEdit".to_string()),
            focus_handle: Some("bundle:com.apple.TextEdit#window:Draft".to_string()),
        };
        let current_window = ForegroundWindowInfo {
            window_title: Some("Draft".to_string()),
            process_name: Some("com.apple.TextEdit".to_string()),
            window_handle: Some("bundle:com.apple.TextEdit".to_string()),
            focus_handle: Some("bundle:com.apple.TextEdit#window:Draft".to_string()),
        };

        assert!(foreground_matches_previous_window(
            &previous_window,
            &current_window
        ));
    }

    #[test]
    fn foreground_matching_falls_back_to_window_handle() {
        let previous_window = ForegroundWindowInfo {
            window_title: Some("TextEdit".to_string()),
            process_name: Some("com.apple.TextEdit".to_string()),
            window_handle: Some("bundle:com.apple.TextEdit".to_string()),
            focus_handle: Some("   ".to_string()),
        };
        let current_window = ForegroundWindowInfo {
            window_title: Some("Another Draft".to_string()),
            process_name: Some("com.apple.TextEdit".to_string()),
            window_handle: Some("bundle:com.apple.TextEdit".to_string()),
            focus_handle: None,
        };

        assert!(foreground_matches_previous_window(
            &previous_window,
            &current_window
        ));
    }

    #[test]
    fn direct_insert_session_blocks_main_window_owner() {
        let state = ShortcutGlobalState::new();
        begin_insert_session(
            &state,
            InsertSessionOwner::DirectInsert,
            Some(InsertTargetIdentity {
                key: "window:0x123".to_string(),
                strength: InsertTargetStrength::Strong,
            }),
        )
        .expect("begin_insert_session should succeed");

        let error = ensure_insert_session_available(&state, InsertSessionOwner::MainWindow)
            .expect_err("main window flow should be blocked by direct insert");
        assert!(error.contains("Direct Insert is active"));
    }

    #[test]
    fn direct_insert_guard_takes_over_main_window_input_flow_and_replaces_target() {
        let state = ShortcutGlobalState::new();
        begin_insert_session(
            &state,
            InsertSessionOwner::MainWindow,
            Some(InsertTargetIdentity {
                key: "window:0xmain".to_string(),
                strength: InsertTargetStrength::Strong,
            }),
        )
        .expect("begin_insert_session should succeed");
        set_main_window_visibility(&state, true).expect("visibility update should succeed");

        let guard = InsertSessionGuard::new(
            &state,
            InsertSessionOwner::DirectInsert,
            Some(InsertTargetIdentity {
                key: "window:0xdirect".to_string(),
                strength: InsertTargetStrength::Strong,
            }),
        )
        .expect("direct insert should take over main window input flow");

        let active_session = active_insert_session(&state)
            .expect("active_insert_session should succeed")
            .expect("session should exist");
        assert_eq!(active_session.owner, InsertSessionOwner::DirectInsert);
        assert_eq!(
            active_session.target,
            Some(InsertTargetIdentity {
                key: "window:0xdirect".to_string(),
                strength: InsertTargetStrength::Strong,
            })
        );
        assert!(!*state
            .is_window_visible
            .lock()
            .expect("visibility lock should succeed"));

        drop(guard);

        assert!(active_insert_session(&state)
            .expect("active_insert_session should succeed")
            .is_none());
    }

    #[test]
    fn activate_main_window_input_flow_is_blocked_by_direct_insert_session() {
        let state = ShortcutGlobalState::new();
        begin_insert_session(
            &state,
            InsertSessionOwner::DirectInsert,
            Some(InsertTargetIdentity {
                key: "window:0xdirect".to_string(),
                strength: InsertTargetStrength::Strong,
            }),
        )
        .expect("begin_insert_session should succeed");

        let error = activate_main_window_input_flow(
            &state,
            Some(InsertTargetIdentity {
                key: "window:0xmain".to_string(),
                strength: InsertTargetStrength::Strong,
            }),
            || Ok(()),
        )
        .expect_err("main window flow should be blocked while direct insert is active");

        assert!(error.contains("Direct Insert is active"));
        assert_eq!(
            active_insert_session(&state)
                .expect("active_insert_session should succeed")
                .expect("direct insert session should remain active")
                .target,
            Some(InsertTargetIdentity {
                key: "window:0xdirect".to_string(),
                strength: InsertTargetStrength::Strong,
            })
        );
        assert!(!*state
            .is_window_visible
            .lock()
            .expect("visibility lock should succeed"));
    }

    #[test]
    fn late_main_window_cleanup_does_not_clear_direct_insert_takeover_session() {
        let state = ShortcutGlobalState::new();
        begin_insert_session(
            &state,
            InsertSessionOwner::MainWindow,
            Some(InsertTargetIdentity {
                key: "window:0xmain".to_string(),
                strength: InsertTargetStrength::Strong,
            }),
        )
        .expect("begin_insert_session should succeed");
        set_main_window_visibility(&state, true).expect("visibility update should succeed");

        let guard = InsertSessionGuard::new(
            &state,
            InsertSessionOwner::DirectInsert,
            Some(InsertTargetIdentity {
                key: "window:0xdirect".to_string(),
                strength: InsertTargetStrength::Strong,
            }),
        )
        .expect("direct insert should take over main window input flow");

        end_main_window_input_flow(&state)
            .expect("late main window cleanup should still complete safely");

        let active_session = active_insert_session(&state)
            .expect("active_insert_session should succeed")
            .expect("direct insert session should remain active");
        assert_eq!(active_session.owner, InsertSessionOwner::DirectInsert);
        assert_eq!(
            active_session.target,
            Some(InsertTargetIdentity {
                key: "window:0xdirect".to_string(),
                strength: InsertTargetStrength::Strong,
            })
        );
        assert!(!*state
            .is_window_visible
            .lock()
            .expect("visibility lock should succeed"));

        drop(guard);

        assert!(active_insert_session(&state)
            .expect("active_insert_session should succeed")
            .is_none());
    }

    #[test]
    fn insert_session_preserves_weak_target_metadata() {
        let state = ShortcutGlobalState::new();
        begin_insert_session(
            &state,
            InsertSessionOwner::DirectInsert,
            Some(InsertTargetIdentity {
                key: "process:12345".to_string(),
                strength: InsertTargetStrength::Weak,
            }),
        )
        .expect("begin_insert_session should succeed");

        let session = active_insert_session(&state)
            .expect("active_insert_session should succeed")
            .expect("session should exist");
        let target = session.target.expect("target metadata should be stored");
        assert_eq!(target.key, "process:12345");
        assert_eq!(target.strength, InsertTargetStrength::Weak);
        assert!(!target.is_strong());
    }

    #[test]
    fn clear_insert_session_only_removes_matching_owner() {
        let state = ShortcutGlobalState::new();
        begin_insert_session(
            &state,
            InsertSessionOwner::DirectInsert,
            Some(InsertTargetIdentity {
                key: "window:0x123".to_string(),
                strength: InsertTargetStrength::Strong,
            }),
        )
        .expect("begin_insert_session should succeed");

        clear_insert_session(&state, InsertSessionOwner::MainWindow)
            .expect("clear_insert_session should succeed");
        assert_eq!(
            active_insert_session(&state)
                .expect("active_insert_session should succeed")
                .map(|session| session.owner),
            Some(InsertSessionOwner::DirectInsert)
        );

        clear_insert_session(&state, InsertSessionOwner::DirectInsert)
            .expect("clear_insert_session should succeed");
        assert!(active_insert_session(&state)
            .expect("active_insert_session should succeed")
            .is_none());
    }

    #[test]
    fn end_main_window_input_flow_clears_session_and_visibility() {
        let state = ShortcutGlobalState::new();
        begin_insert_session(
            &state,
            InsertSessionOwner::MainWindow,
            Some(InsertTargetIdentity {
                key: "window:0x123".to_string(),
                strength: InsertTargetStrength::Strong,
            }),
        )
        .expect("begin_insert_session should succeed");
        set_main_window_visibility(&state, true).expect("visibility update should succeed");

        end_main_window_input_flow(&state).expect("main window flow cleanup should succeed");

        assert!(active_insert_session(&state)
            .expect("active_insert_session should succeed")
            .is_none());
        assert!(!*state
            .is_window_visible
            .lock()
            .expect("visibility lock should succeed"));
    }

    #[test]
    fn activate_main_window_input_flow_rolls_back_when_window_activation_fails() {
        let state = ShortcutGlobalState::new();

        let error = activate_main_window_input_flow(
            &state,
            Some(InsertTargetIdentity {
                key: "window:0x123".to_string(),
                strength: InsertTargetStrength::Strong,
            }),
            || Err("boom".to_string()),
        )
        .expect_err("window activation failure should bubble up");

        assert_eq!(error, "boom");
        assert!(active_insert_session(&state)
            .expect("active_insert_session should succeed")
            .is_none());
        assert!(!*state
            .is_window_visible
            .lock()
            .expect("visibility lock should succeed"));
    }

    #[cfg(not(windows))]
    #[test]
    fn non_windows_focus_checks_require_previous_window_handle() {
        let state = ShortcutGlobalState::new();
        assert!(
            !has_previous_window_focus(&state),
            "non-windows focus check must not pass without a previous target handle"
        );
        assert!(
            !is_focus_confirmation_supported(&state),
            "focus confirmation should not be supported without a previous target handle"
        );
    }

    #[cfg(not(windows))]
    #[test]
    fn non_windows_focus_checks_reject_blank_previous_window_handle() {
        let state = ShortcutGlobalState::new();
        *state.previous_window.lock().expect("lock should succeed") = Some(ForegroundWindowInfo {
            window_title: Some("test".to_string()),
            process_name: Some("PID: 1".to_string()),
            window_handle: Some("   ".to_string()),
            focus_handle: None,
        });

        assert!(
            !has_previous_window_focus(&state),
            "blank handle must never be treated as focused"
        );
        assert!(
            !is_focus_confirmation_supported(&state),
            "blank handle must never enable focus confirmation"
        );
    }

    #[cfg(windows)]
    #[test]
    fn image_clipboard_roundtrip_for_file_list() {
        let _clipboard_guard = clipboard_test_lock();
        use std::fs;
        use tempfile::tempdir;

        let dir = tempdir().expect("temp dir");
        let image_path = dir.path().join("roundtrip.png");
        fs::write(&image_path, b"not-a-real-image-but-valid-file").expect("write test file");

        let path_str = image_path.to_string_lossy().to_string();
        retry_clipboard_result(12, 30, || copy_image_to_clipboard_internal(&path_str))
            .expect("copy image to clipboard");

        let mut files = Vec::<String>::new();
        let count = retry_clipboard_result(12, 30, || {
            let _open_guard = clipboard_win::Clipboard::new_attempts(10)
                .map_err(|error| format!("open clipboard: {}", error))?;

            if !clipboard_win::raw::is_format_avail(clipboard_win::formats::CF_HDROP) {
                return Err("CF_HDROP is not available yet".to_string());
            }

            let mut current_files = Vec::<String>::new();
            let current_count = clipboard_win::raw::get_file_list(&mut current_files)
                .map_err(|error| format!("read file list: {:?}", error))?;
            files = current_files;
            Ok(current_count)
        })
        .expect("read file list");
        assert!(count >= 1);
        assert!(files[0].to_ascii_lowercase().contains("roundtrip.png"));
    }

    #[cfg(windows)]
    #[test]
    fn file_list_write_clears_stale_unicode_text_format() {
        let _clipboard_guard = clipboard_test_lock();
        use std::fs;
        use tempfile::tempdir;

        let dir = tempdir().expect("temp dir");
        let media_path = dir.path().join("roundtrip.mp4");
        fs::write(&media_path, b"not-a-real-video-but-valid-file").expect("write test file");
        let path_str = media_path.to_string_lossy().to_string();

        retry_clipboard_result(12, 30, || {
            let _open_guard = clipboard_win::Clipboard::new_attempts(10)
                .map_err(|error| format!("open clipboard: {}", error))?;
            clipboard_win::set_clipboard_string("stale-text")
                .map_err(|error| format!("seed stale unicode text: {}", error))
        })
        .expect("seed stale unicode text");

        retry_clipboard_result(12, 30, || {
            copy_file_path_to_file_list_clipboard_windows(&path_str)
        })
        .expect("copy file list to clipboard");

        retry_clipboard_result(12, 30, || {
            let _open_guard = clipboard_win::Clipboard::new_attempts(10)
                .map_err(|error| format!("open clipboard: {}", error))?;

            if !clipboard_win::raw::is_format_avail(clipboard_win::formats::CF_HDROP) {
                return Err("CF_HDROP is not available yet".to_string());
            }

            if clipboard_win::raw::is_format_avail(clipboard_win::formats::CF_UNICODETEXT) {
                return Err("CF_UNICODETEXT should be cleared when writing CF_HDROP".to_string());
            }

            Ok(())
        })
        .expect("verify file-list write clears stale unicode text format");
    }
}
