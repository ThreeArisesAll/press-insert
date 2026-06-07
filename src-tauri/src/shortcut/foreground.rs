//! Foreground-window tracking and focus restoration.
//!
//! Captures the identity (title, process, window/focus handles) of the
//! frontmost window *before* an insert so focus can be returned to it
//! afterwards. Platform backends:
//! * Windows — `GetForegroundWindow` / `GetWindowThreadProcessId` / HWND.
//! * macOS — `CGWindowList` / `NSWorkspace` / AXObserver for focus-change
//!   callbacks.
//! * Linux — X11 `_NET_ACTIVE_WINDOW` query.

use crate::insert_session::{ForegroundWindowInfo, ShortcutGlobalState};
use crate::shortcut::types::{FocusAnchorRect, APP_WINDOW_TITLE_SUBSTR};
use crate::ErrorContext;

#[cfg(windows)]
fn parse_window_handle_to_hwnd(
    window_handle: &str,
) -> Result<windows::Win32::Foundation::HWND, String> {
    let hwnd_value = usize::from_str_radix(window_handle.trim_start_matches("0x"), 16)
        .context("Failed to parse window handle")?;
    Ok(windows::Win32::Foundation::HWND(hwnd_value as *mut _))
}

#[cfg(windows)]
pub(crate) fn get_focus_anchor_rect_from_handle(window_handle: &str) -> Option<FocusAnchorRect> {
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
pub(crate) fn get_monitor_work_area_from_handle(window_handle: &str) -> Option<FocusAnchorRect> {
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

pub(crate) fn is_foreground_window_owned_by_app(foreground_info: &ForegroundWindowInfo) -> bool {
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

pub(crate) fn update_previous_window_from_observed(
    state: &ShortcutGlobalState,
    observed: ForegroundWindowInfo,
    log_prefix: &str,
) -> Result<ForegroundWindowInfo, String> {
    let mut previous_window_guard = state
        .previous_window
        .lock()
        .context("Failed to lock previous window")?;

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

        let mut title_buffer: [u16; 512] = [0; 512];
        let len = GetWindowTextW(hwnd, &mut title_buffer);
        let window_title = if len > 0 {
            let title_string = OsString::from_wide(&title_buffer[..len as usize]);
            Some(title_string.to_string_lossy().to_string())
        } else {
            None
        };

        let mut process_id: u32 = 0;
        let thread_id = GetWindowThreadProcessId(hwnd, Some(&mut process_id as *mut u32));
        let focus_handle = get_gui_thread_focus_handle(thread_id);

        ForegroundWindowInfo {
            window_title,
            process_name: Some(format!("PID: {}", process_id)),
            window_handle: Some(format!("{:p}", hwnd.0)),
            focus_handle,
        }
    }
}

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

    let target_hwnd = parse_window_handle_to_hwnd(window_handle)?;
    let target_focus_hwnd = focus_handle
        .and_then(|handle| parse_window_handle_to_hwnd(handle).ok())
        .filter(|handle| !handle.is_invalid());

    unsafe {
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

        attach_pair(caller_thread, foreground_thread);
        attach_pair(caller_thread, target_thread);

        if let Some(focus_hwnd) = target_focus_hwnd {
            let previous_focus = SetFocus(focus_hwnd);
            eprintln!(
                "[restore_focus] Pre-foreground SetFocus target={:?}, previous={:?}",
                focus_hwnd, previous_focus
            );
        }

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
#[allow(unused_imports)]
unsafe fn nsstring_to_string(value: cocoa::base::id) -> Option<String> {
    use cocoa::base::{id, nil};
    use objc::{sel, sel_impl};
    use std::ffi::CStr;

    if value == nil {
        return None;
    }

    let utf8: *const std::os::raw::c_char = objc::msg_send![value, UTF8String];
    if utf8.is_null() {
        return None;
    }

    Some(CStr::from_ptr(utf8).to_string_lossy().into_owned())
}

#[cfg(target_os = "macos")]
fn parse_macos_application_handle(window_handle: &str) -> Option<MacOsApplicationHandle> {
    let handle = window_handle.trim();
    if let Some(bundle_identifier) = handle.strip_prefix("bundle:") {
        return crate::insert_session::trim_non_empty(Some(bundle_identifier))
            .map(MacOsApplicationHandle::BundleIdentifier);
    }

    handle
        .strip_prefix("pid:")
        .and_then(|raw_pid| raw_pid.trim().parse::<i32>().ok())
        .filter(|process_id| *process_id > 0)
        .map(MacOsApplicationHandle::ProcessId)
}

#[cfg(target_os = "macos")]
extern "C" {
    fn CGWindowListCopyWindowInfo(option: u32, relativeToWindow: u32) -> *mut ();
    fn CFRelease(cf: *mut ());
}

#[cfg(target_os = "macos")]
fn resolve_macos_handle_to_pid_and_title(handle: &str) -> Option<(i32, Option<String>)> {
    let window_title = handle.split("#window:").nth(1).map(|s| s.to_string());
    let handle_base = handle.split("#window:").next().unwrap_or(handle);

    if let Some(pid_str) = handle_base.strip_prefix("pid:") {
        let pid = pid_str.trim().parse::<i32>().ok().filter(|&p| p > 0)?;
        return Some((pid, window_title));
    }

    if let Some(bundle_id) = handle_base.strip_prefix("bundle:") {
        let bundle_id = bundle_id.trim();
        if bundle_id.is_empty() {
            return None;
        }
        let pid = resolve_bundle_id_to_pid(bundle_id)?;
        return Some((pid, window_title));
    }

    None
}

#[cfg(target_os = "macos")]
fn resolve_bundle_id_to_pid(bundle_id: &str) -> Option<i32> {
    use cocoa::base::{id, nil};
    use cocoa::foundation::NSString;
    use objc::{class, msg_send, sel, sel_impl};

    unsafe {
        let ns_bundle_id = NSString::alloc(nil).init_str(bundle_id);
        let running_apps: id = msg_send![
            class!(NSRunningApplication),
            runningApplicationsWithBundleIdentifier: ns_bundle_id
        ];
        if running_apps == nil {
            return None;
        }
        let app: id = msg_send![running_apps, firstObject];
        if app == nil {
            return None;
        }
        let pid: i32 = msg_send![app, processIdentifier];
        if pid > 0 {
            Some(pid)
        } else {
            None
        }
    }
}

#[cfg(target_os = "macos")]
#[allow(unused_imports)]
fn query_window_bounds_by_pid(pid: i32, window_title: Option<&str>) -> Option<FocusAnchorRect> {
    use cocoa::base::{id, nil};
    use cocoa::foundation::NSString;
    use objc::{class, msg_send, sel, sel_impl};

    unsafe {
        let window_list_raw = CGWindowListCopyWindowInfo(1, 0);
        if window_list_raw.is_null() {
            return None;
        }
        let window_list: id = window_list_raw as id;
        if window_list == nil {
            return None;
        }

        let count: usize = msg_send![window_list, count];
        let mut best_match: Option<FocusAnchorRect> = None;

        for i in 0..count {
            let info: id = msg_send![window_list, objectAtIndex: i];
            if info == nil {
                continue;
            }

            let owner_pid_key: id = NSString::alloc(nil).init_str("kCGWindowOwnerPID");
            let owner_pid: id = msg_send![info, objectForKey: owner_pid_key];
            if owner_pid == nil {
                continue;
            }
            let owner_pid_value: i32 = msg_send![owner_pid, intValue];
            if owner_pid_value != pid {
                continue;
            }

            let layer_key: id = NSString::alloc(nil).init_str("kCGWindowLayer");
            let layer_val: id = msg_send![info, objectForKey: layer_key];
            if layer_val != nil {
                let layer: i32 = msg_send![layer_val, intValue];
                if layer != 0 {
                    continue;
                }
            }

            let bounds_key: id = NSString::alloc(nil).init_str("kCGWindowBounds");
            let bounds: id = msg_send![info, objectForKey: bounds_key];
            if bounds == nil {
                continue;
            }

            let x_key: id = NSString::alloc(nil).init_str("X");
            let y_key: id = NSString::alloc(nil).init_str("Y");
            let w_key: id = NSString::alloc(nil).init_str("Width");
            let h_key: id = NSString::alloc(nil).init_str("Height");

            let x_val: id = msg_send![bounds, objectForKey: x_key];
            let y_val: id = msg_send![bounds, objectForKey: y_key];
            let w_val: id = msg_send![bounds, objectForKey: w_key];
            let h_val: id = msg_send![bounds, objectForKey: h_key];

            if x_val == nil || y_val == nil || w_val == nil || h_val == nil {
                continue;
            }

            let x: i32 = msg_send![x_val, intValue];
            let y: i32 = msg_send![y_val, intValue];
            let width: i32 = msg_send![w_val, intValue];
            let height: i32 = msg_send![h_val, intValue];

            if width <= 0 || height <= 0 {
                continue;
            }

            if let Some(title) = &window_title {
                let name_key: id = NSString::alloc(nil).init_str("kCGWindowName");
                let name_val: id = msg_send![info, objectForKey: name_key];
                if name_val != nil {
                    let window_name = nsstring_to_string(name_val).unwrap_or_default();
                    if window_name.contains(title) || title.contains(&window_name) {
                        best_match = Some(FocusAnchorRect {
                            x,
                            y,
                            width,
                            height,
                        });
                        break;
                    }
                }
                if best_match.is_none() {
                    best_match = Some(FocusAnchorRect {
                        x,
                        y,
                        width,
                        height,
                    });
                }
            } else {
                best_match = Some(FocusAnchorRect {
                    x,
                    y,
                    width,
                    height,
                });
                break;
            }
        }

        CFRelease(window_list_raw);
        best_match
    }
}

#[cfg(target_os = "macos")]
fn get_macos_monitor_work_area_containing_point(x: i32, y: i32) -> Option<FocusAnchorRect> {
    use cocoa::base::{id, nil};
    use objc::{class, msg_send, sel, sel_impl};

    unsafe {
        let main_screen: id = msg_send![class!(NSScreen), mainScreen];
        if main_screen == nil {
            return None;
        }
        let main_frame: cocoa::foundation::NSRect = msg_send![main_screen, frame];
        let main_screen_height = main_frame.size.height as i32;

        let screens: id = msg_send![class!(NSScreen), screens];
        if screens == nil {
            return None;
        }

        let count: usize = msg_send![screens, count];

        for i in 0..count {
            let screen: id = msg_send![screens, objectAtIndex: i];
            if screen == nil {
                continue;
            }

            let frame: cocoa::foundation::NSRect = msg_send![screen, frame];
            let display_y = main_screen_height - (frame.origin.y as i32 + frame.size.height as i32);
            let display_frame = FocusAnchorRect {
                x: frame.origin.x as i32,
                y: display_y,
                width: frame.size.width as i32,
                height: frame.size.height as i32,
            };

            if x >= display_frame.x
                && x < display_frame.x + display_frame.width
                && y >= display_frame.y
                && y < display_frame.y + display_frame.height
            {
                let visible_frame: cocoa::foundation::NSRect = msg_send![screen, visibleFrame];
                let visible_display_y = main_screen_height
                    - (visible_frame.origin.y as i32 + visible_frame.size.height as i32);
                let width = visible_frame.size.width as i32;
                let height = visible_frame.size.height as i32;
                if width <= 0 || height <= 0 {
                    continue;
                }
                return Some(FocusAnchorRect {
                    x: visible_frame.origin.x as i32,
                    y: visible_display_y,
                    width,
                    height,
                });
            }
        }

        None
    }
}

#[cfg(target_os = "macos")]
pub(crate) fn get_focus_anchor_rect_from_handle(window_handle: &str) -> Option<FocusAnchorRect> {
    let (pid, window_title) = resolve_macos_handle_to_pid_and_title(window_handle)?;
    query_window_bounds_by_pid(pid, window_title.as_deref())
}

#[cfg(target_os = "macos")]
pub(crate) fn get_monitor_work_area_from_handle(window_handle: &str) -> Option<FocusAnchorRect> {
    let anchor = get_focus_anchor_rect_from_handle(window_handle)?;
    get_macos_monitor_work_area_containing_point(anchor.x, anchor.y)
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
    crate::insert_session::normalize_window_title(Some(raw_title.as_str()))
}

#[cfg(target_os = "macos")]
#[allow(dead_code)]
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
        .and_then(|raw_title| {
            crate::insert_session::normalize_window_title(Some(raw_title.as_str()))
        })
        .is_some()
}

#[cfg(target_os = "macos")]
fn get_macos_foreground_snapshot() -> Option<MacOsForegroundSnapshot> {
    use cocoa::base::{id, nil};
    use cocoa::foundation::NSAutoreleasePool;
    use objc::{class, msg_send, sel, sel_impl};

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
            bundle_identifier: crate::insert_session::trim_non_empty(
                nsstring_to_string(bundle_identifier).as_deref(),
            ),
            localized_name: crate::insert_session::trim_non_empty(
                nsstring_to_string(localized_name).as_deref(),
            ),
            process_id,
            focused_window_title: macos_front_window_title(),
        };

        let _: () = msg_send![pool, drain];
        Some(snapshot)
    }
}

#[cfg(target_os = "macos")]
fn activate_macos_application(target: &MacOsApplicationHandle) -> Result<(), String> {
    use cocoa::base::{id, nil, BOOL, YES};
    use cocoa::foundation::{NSAutoreleasePool, NSString};
    use objc::{class, msg_send, sel, sel_impl};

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

#[cfg(not(any(windows, target_os = "macos")))]
pub fn get_foreground_window_info_internal() -> ForegroundWindowInfo {
    ForegroundWindowInfo {
        window_title: Some("Unsupported platform".to_string()),
        process_name: None,
        window_handle: None,
        focus_handle: None,
    }
}

pub(crate) fn previous_window_snapshot(
    state: &ShortcutGlobalState,
) -> Result<Option<ForegroundWindowInfo>, String> {
    Ok(state
        .previous_window
        .lock()
        .context("Failed to lock previous_window")?
        .clone())
}

pub(crate) fn ensure_focus_on_previous_window(state: &ShortcutGlobalState, log_prefix: &str) {
    if let Ok(previous_window) = state
        .previous_window
        .lock()
        .context("Failed to lock previous_window")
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
pub(crate) fn has_previous_window_focus(state: &ShortcutGlobalState) -> bool {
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
pub(crate) fn has_previous_window_focus(state: &ShortcutGlobalState) -> bool {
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
pub(crate) fn has_previous_window_focus(_state: &ShortcutGlobalState) -> bool {
    false
}

#[cfg(windows)]
pub(crate) fn is_focus_confirmation_supported(state: &ShortcutGlobalState) -> bool {
    crate::insert_session::previous_window_has_strong_target(state).unwrap_or(false)
}

#[cfg(target_os = "macos")]
pub(crate) fn is_focus_confirmation_supported(state: &ShortcutGlobalState) -> bool {
    let previous_has_handle =
        crate::insert_session::previous_window_has_strong_target(state).unwrap_or(false);
    if !previous_has_handle {
        return false;
    }

    crate::insert_session::derive_focus_target(&get_foreground_window_info_internal())
        .map(|target| target.is_strong())
        .unwrap_or(false)
}

#[cfg(not(any(windows, target_os = "macos")))]
pub(crate) fn is_focus_confirmation_supported(_state: &ShortcutGlobalState) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::insert_session::ShortcutGlobalState;

    // -------------------------------------------------------------------
    // is_foreground_window_owned_by_app
    // -------------------------------------------------------------------

    #[test]
    fn app_window_detected_by_title_substring() {
        let info = ForegroundWindowInfo {
            window_title: Some("Press Insert — Dashboard".to_string()),
            process_name: None,
            window_handle: None,
            focus_handle: None,
        };
        assert!(
            is_foreground_window_owned_by_app(&info),
            "window title containing 'press insert' should be detected as app-owned"
        );
    }

    #[test]
    fn app_window_detected_by_case_insensitive_title() {
        let info = ForegroundWindowInfo {
            window_title: Some("PRESS INSERT".to_string()),
            process_name: None,
            window_handle: None,
            focus_handle: None,
        };
        assert!(
            is_foreground_window_owned_by_app(&info),
            "case-insensitive title match should detect app window"
        );
    }

    #[test]
    fn external_window_not_detected_as_app() {
        let info = ForegroundWindowInfo {
            window_title: Some("Visual Studio Code".to_string()),
            process_name: None,
            window_handle: None,
            focus_handle: None,
        };
        assert!(
            !is_foreground_window_owned_by_app(&info),
            "external window should not be detected as app-owned"
        );
    }

    #[cfg(windows)]
    #[test]
    fn app_window_detected_by_matching_pid() {
        let info = ForegroundWindowInfo {
            window_title: Some("Some Other Title".to_string()),
            process_name: Some(format!("PID: {}", std::process::id())),
            window_handle: None,
            focus_handle: None,
        };
        assert!(
            is_foreground_window_owned_by_app(&info),
            "matching PID should detect app window even without title match"
        );
    }

    #[cfg(windows)]
    #[test]
    fn different_pid_not_detected_as_app() {
        let info = ForegroundWindowInfo {
            window_title: Some("Some Other Title".to_string()),
            process_name: Some("PID: 99999999".to_string()),
            window_handle: None,
            focus_handle: None,
        };
        assert!(
            !is_foreground_window_owned_by_app(&info),
            "different PID without title match should not be detected as app"
        );
    }

    #[test]
    fn no_title_no_process_not_detected_as_app() {
        let info = ForegroundWindowInfo {
            window_title: None,
            process_name: None,
            window_handle: None,
            focus_handle: None,
        };
        assert!(
            !is_foreground_window_owned_by_app(&info),
            "window with no identifying info should not be detected as app"
        );
    }

    // -------------------------------------------------------------------
    // previous_window_snapshot
    // -------------------------------------------------------------------

    #[test]
    fn previous_window_snapshot_returns_none_when_empty() {
        let state = ShortcutGlobalState::new();
        let result = previous_window_snapshot(&state).expect("snapshot should succeed");
        assert!(
            result.is_none(),
            "empty state should return None for previous window"
        );
    }

    #[test]
    fn previous_window_snapshot_returns_stored_value() {
        let state = ShortcutGlobalState::new();
        let window = ForegroundWindowInfo {
            window_title: Some("TestApp".to_string()),
            process_name: Some("com.test.app".to_string()),
            window_handle: Some("bundle:com.test.app".to_string()),
            focus_handle: None,
        };
        *state
            .previous_window
            .lock()
            .expect("lock should succeed") = Some(window);

        let result = previous_window_snapshot(&state).expect("snapshot should succeed");
        let stored = result.expect("snapshot should return stored window");
        assert_eq!(stored.window_title, Some("TestApp".to_string()));
        assert_eq!(stored.process_name, Some("com.test.app".to_string()));
        assert_eq!(stored.window_handle, Some("bundle:com.test.app".to_string()));
        assert_eq!(stored.focus_handle, None);
    }

    // -------------------------------------------------------------------
    // update_previous_window_from_observed
    // -------------------------------------------------------------------

    #[test]
    fn update_stores_external_window_as_previous() {
        let state = ShortcutGlobalState::new();
        let external = ForegroundWindowInfo {
            window_title: Some("Safari".to_string()),
            process_name: Some("com.apple.Safari".to_string()),
            window_handle: Some("bundle:com.apple.Safari".to_string()),
            focus_handle: None,
        };

        let result = update_previous_window_from_observed(&state, external.clone(), "[test]")
            .expect("update should succeed");
        assert_eq!(result.window_title, external.window_title);

        let stored = previous_window_snapshot(&state).expect("snapshot should succeed");
        assert_eq!(
            stored.unwrap().window_title,
            external.window_title,
            "external window should be stored as previous"
        );
    }

    #[test]
    fn update_preserves_existing_when_observed_is_app_window() {
        let state = ShortcutGlobalState::new();
        let external = ForegroundWindowInfo {
            window_title: Some("Safari".to_string()),
            process_name: Some("com.apple.Safari".to_string()),
            window_handle: Some("bundle:com.apple.Safari".to_string()),
            focus_handle: None,
        };
        let app_window = ForegroundWindowInfo {
            window_title: Some("Press Insert".to_string()),
            process_name: None,
            window_handle: None,
            focus_handle: None,
        };

        update_previous_window_from_observed(&state, external.clone(), "[test]")
            .expect("first update should succeed");

        let result = update_previous_window_from_observed(&state, app_window, "[test]")
            .expect("second update should succeed");
        assert_eq!(
            result.window_title, external.window_title,
            "app window observation should preserve existing external window"
        );
    }

    #[test]
    fn update_overwrites_when_no_existing_and_observed_is_app_window() {
        let state = ShortcutGlobalState::new();
        let app_window = ForegroundWindowInfo {
            window_title: Some("Press Insert".to_string()),
            process_name: None,
            window_handle: None,
            focus_handle: None,
        };

        let result = update_previous_window_from_observed(&state, app_window.clone(), "[test]")
            .expect("update should succeed");
        assert_eq!(
            result.window_title, app_window.window_title,
            "app window should be stored when no previous window exists"
        );
    }

    // -------------------------------------------------------------------
    // macOS handle parsing
    // -------------------------------------------------------------------

    #[cfg(target_os = "macos")]
    #[test]
    fn parse_macos_bundle_identifier_handle() {
        let handle = parse_macos_application_handle("bundle:com.apple.Safari");
        assert!(matches!(
            handle,
            Some(MacOsApplicationHandle::BundleIdentifier(id)) if id == "com.apple.Safari"
        ));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn parse_macos_pid_handle() {
        let handle = parse_macos_application_handle("pid:42");
        assert!(matches!(
            handle,
            Some(MacOsApplicationHandle::ProcessId(42))
        ));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn parse_macos_handle_rejects_zero_pid() {
        let handle = parse_macos_application_handle("pid:0");
        assert_eq!(handle, None, "pid:0 should be rejected");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn parse_macos_handle_rejects_invalid_format() {
        assert_eq!(parse_macos_application_handle("invalid"), None);
        assert_eq!(parse_macos_application_handle(""), None);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn parse_macos_handle_rejects_empty_bundle_id() {
        let handle = parse_macos_application_handle("bundle:   ");
        assert_eq!(handle, None, "empty bundle identifier should be rejected");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn resolve_macos_handle_extracts_pid_and_window_title() {
        let (pid, title) = resolve_macos_handle_to_pid_and_title(
            "pid:42#window:My Document",
        )
        .expect("should resolve");
        assert_eq!(pid, 42);
        assert_eq!(title, Some("My Document".to_string()));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn resolve_macos_handle_pid_without_window() {
        let (pid, title) = resolve_macos_handle_to_pid_and_title("pid:42")
            .expect("should resolve");
        assert_eq!(pid, 42);
        assert_eq!(title, None);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn resolve_macos_handle_rejects_zero_pid() {
        assert_eq!(
            resolve_macos_handle_to_pid_and_title("pid:0"),
            None,
            "pid:0 should be rejected"
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn resolve_macos_handle_rejects_empty_bundle_id() {
        assert_eq!(
            resolve_macos_handle_to_pid_and_title("bundle:"),
            None,
            "empty bundle identifier should be rejected"
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn resolve_macos_handle_rejects_unknown_prefix() {
        assert_eq!(
            resolve_macos_handle_to_pid_and_title("unknown:42"),
            None,
            "unknown prefix should be rejected"
        );
    }
}
