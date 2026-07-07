//! macOS foreground-window tracking (NSWorkspace/CGWindow/AppleScript).
#![cfg(target_os = "macos")]

use std::os::raw::c_void;

use crate::insert_session::ForegroundWindowInfo;
use crate::shortcut::types::FocusAnchorRect;

#[derive(Debug, Clone)]
struct MacOsForegroundSnapshot {
    bundle_identifier: Option<String>,
    localized_name: Option<String>,
    process_id: i32,
    focused_window_title: Option<String>,
    /// Stable per-window identifier (`kCGWindowNumber`) from CGWindowList.
    /// Used for identity comparison across Phase 1 → Phase 2 (P1-3 fix):
    /// unlike `focused_window_title`, this ID is stable for the window's
    /// lifetime and does not change on save / dirty marker / tab navigation.
    window_id: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum MacOsApplicationHandle {
    BundleIdentifier(String),
    ProcessId(i32),
}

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

#[allow(clashing_extern_declarations)]
extern "C" {
    fn CGWindowListCopyWindowInfo(option: u32, relativeToWindow: u32) -> *mut ();
    fn CFRelease(cf: *const c_void);
}

fn resolve_macos_handle_to_pid_and_window_id(handle: &str) -> Option<(i32, Option<u32>)> {
    // Handle format: "bundle:com.app#wid:42" or "pid:12345" (no window suffix).
    // The "#wid:<u32>" suffix carries the stable kCGWindowNumber (P1-3 fix).
    let window_id = handle
        .split("#wid:")
        .nth(1)
        .and_then(|s| s.trim().parse::<u32>().ok());
    let handle_base = handle.split('#').next().unwrap_or(handle);

    if let Some(pid_str) = handle_base.strip_prefix("pid:") {
        let pid = pid_str.trim().parse::<i32>().ok().filter(|&p| p > 0)?;
        return Some((pid, window_id));
    }

    if let Some(bundle_id) = handle_base.strip_prefix("bundle:") {
        let bundle_id = bundle_id.trim();
        if bundle_id.is_empty() {
            return None;
        }
        let pid = resolve_bundle_id_to_pid(bundle_id)?;
        return Some((pid, window_id));
    }

    None
}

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

#[allow(unused_imports)]
fn query_window_bounds_by_pid(pid: i32, window_id: Option<u32>) -> Option<FocusAnchorRect> {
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

            // When window_id is provided, match precisely by kCGWindowNumber
            // (stable per-window ID). This is more reliable than title matching
            // and correctly identifies the same window even after title changes
            // (P1-3 fix).
            if let Some(expected_id) = window_id {
                let number_key: id = NSString::alloc(nil).init_str("kCGWindowNumber");
                let number_val: id = msg_send![info, objectForKey: number_key];
                if number_val == nil {
                    continue;
                }
                let window_number: i32 = msg_send![number_val, intValue];
                if window_number as u32 != expected_id {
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

            best_match = Some(FocusAnchorRect {
                x,
                y,
                width,
                height,
            });
            // When window_id is specified, this is a precise match — break
            // immediately. When window_id is None, take the first normal-layer
            // window of the PID (frontmost, since the list is front-to-back).
            break;
        }

        CFRelease(window_list_raw as *const c_void);
        best_match
    }
}

/// Query the front window title of a specific process by PID, using the
/// CGWindowList API.
///
/// Unlike `macos_front_window_title()` (which spawns an osascript subprocess
/// and queries the *current* frontmost app), this function:
/// 1. Is faster — no subprocess fork/exec overhead.
/// 2. Queries by PID — always returns the title of the *specified* process,
///    not whatever happens to be frontmost at call time. This is critical
///    when the foreground may have already changed between trigger and
///    worker-thread processing.
/// 3. Uses the public CGWindowList API — no accessibility permissions required.
///
/// Returns the first on-screen (layer 0) window title for the given PID,
/// normalized via `normalize_window_title`.
pub(crate) fn macos_front_window_title_for_pid(pid: i32) -> Option<String> {
    use cocoa::base::{id, nil};
    use cocoa::foundation::NSString;
    use objc::{msg_send, sel, sel_impl};

    if pid <= 0 {
        return None;
    }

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
        let mut best_title: Option<String> = None;

        for i in 0..count {
            let info: id = msg_send![window_list, objectAtIndex: i];
            if info == nil {
                continue;
            }

            // Filter by owner PID.
            let owner_pid_key: id = NSString::alloc(nil).init_str("kCGWindowOwnerPID");
            let owner_pid: id = msg_send![info, objectForKey: owner_pid_key];
            if owner_pid == nil {
                continue;
            }
            let owner_pid_value: i32 = msg_send![owner_pid, intValue];
            if owner_pid_value != pid {
                continue;
            }

            // Only consider on-screen windows (layer 0).
            let layer_key: id = NSString::alloc(nil).init_str("kCGWindowLayer");
            let layer_val: id = msg_send![info, objectForKey: layer_key];
            if layer_val != nil {
                let layer: i32 = msg_send![layer_val, intValue];
                if layer != 0 {
                    continue;
                }
            }

            // Extract window name (title).
            let name_key: id = NSString::alloc(nil).init_str("kCGWindowName");
            let name_val: id = msg_send![info, objectForKey: name_key];
            if name_val == nil {
                continue;
            }

            let raw_title = nsstring_to_string(name_val);
            if let Some(title) = crate::insert_session::normalize_window_title(raw_title.as_deref())
            {
                best_title = Some(title);
                break;
            }
        }

        CFRelease(window_list_raw as *const c_void);
        best_title
    }
}

/// Capture the `kCGWindowNumber` of the frontmost on-screen normal-layer
/// window owned by `pid`.
///
/// `kCGWindowNumber` is a stable per-window integer ID (see
/// [CGWindowID](https://developer.apple.com/documentation/coregraphics/cgwindowid))
/// that does not change for the lifetime of the window. Unlike the window
/// title, it is unaffected by save / dirty marker / tab navigation / URL
/// changes, making it the correct identifier for cross-Phase identity
/// comparison (P1-3 fix).
///
/// The window list returned by `CGWindowListCopyWindowInfo(1, 0)` is sorted
/// front-to-back, so the first window matching the PID at layer 0 is the
/// frontmost window of that application. Unlike
/// [`macos_front_window_title_for_pid`], this function does NOT require the
/// window to have a title — windows without titles still have valid window
/// numbers and are valid targets.
pub(crate) fn capture_frontmost_window_id(pid: i32) -> Option<u32> {
    use cocoa::base::{id, nil};
    use cocoa::foundation::NSString;
    use objc::{msg_send, sel, sel_impl};

    if pid <= 0 {
        return None;
    }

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
        let mut result: Option<u32> = None;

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

            let number_key: id = NSString::alloc(nil).init_str("kCGWindowNumber");
            let number_val: id = msg_send![info, objectForKey: number_key];
            if number_val == nil {
                continue;
            }
            let window_number: i32 = msg_send![number_val, intValue];
            if window_number > 0 {
                result = Some(window_number as u32);
                break;
            }
        }

        CFRelease(window_list_raw as *const c_void);
        result
    }
}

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

pub(crate) fn get_focus_anchor_rect_from_handle(window_handle: &str) -> Option<FocusAnchorRect> {
    let (pid, window_id) = resolve_macos_handle_to_pid_and_window_id(window_handle)?;
    query_window_bounds_by_pid(pid, window_id)
}

pub(crate) fn get_monitor_work_area_from_handle(window_handle: &str) -> Option<FocusAnchorRect> {
    let anchor = get_focus_anchor_rect_from_handle(window_handle)?;
    get_macos_monitor_work_area_containing_point(anchor.x, anchor.y)
}

#[allow(dead_code)]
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

        let bundle_identifier =
            crate::insert_session::trim_non_empty(nsstring_to_string(bundle_identifier).as_deref());
        let localized_name =
            crate::insert_session::trim_non_empty(nsstring_to_string(localized_name).as_deref());

        // Resolve window title by PID via CGWindowList (same API as
        // process_trigger_job), NOT via osascript. The osascript version
        // (macos_front_window_title) spawns a subprocess (50-200ms latency)
        // and queries "frontmost application process" — which can be a
        // DIFFERENT app than process_id if the foreground changed during the
        // subprocess call, producing an inconsistent snapshot. CGWindowList
        // is a direct CoreGraphics call (<1ms), queries by PID (always
        // correct app), and requires no accessibility permissions.
        let focused_window_title = macos_front_window_title_for_pid(process_id);

        let snapshot = MacOsForegroundSnapshot {
            bundle_identifier,
            localized_name,
            process_id,
            focused_window_title,
            window_id: capture_frontmost_window_id(process_id),
        };

        let _: () = msg_send![pool, drain];
        Some(snapshot)
    }
}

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

pub fn restore_focus_to_target_window(
    window_handle: &str,
    _focus_handle: Option<&str>,
) -> Result<(), String> {
    if let Some(target) = parse_macos_application_handle(window_handle) {
        return activate_macos_application(&target).map_err(|e| {
            tracing::error!(handle = %window_handle, error = %e, "Native macOS activation failed");
            format!("Failed to restore focus: {}", e)
        });
    }
    Err(format!(
        "Cannot restore focus: window_handle '{}' is not a valid macOS application handle",
        window_handle
    ))
}

pub fn get_foreground_window_info_internal() -> ForegroundWindowInfo {
    if let Some(snapshot) = get_macos_foreground_snapshot() {
        let window_handle = crate::insert_session::build_macos_application_handle(
            snapshot.bundle_identifier.as_deref(),
            Some(snapshot.process_id),
        );
        let focus_handle = crate::insert_session::build_macos_focus_handle(
            window_handle.as_deref(),
            snapshot.window_id,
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
            window_id: snapshot.window_id,
        }
    } else {
        ForegroundWindowInfo {
            window_title: None,
            process_name: None,
            window_handle: None,
            focus_handle: None,
            window_id: None,
        }
    }
}

pub(crate) fn has_target_window_focus(state: &crate::insert_session::ShortcutGlobalState) -> bool {
    let target_window = match state.target_window.lock() {
        Ok(guard) => guard.clone(),
        Err(e) => {
            tracing::error!(error = %e, "Failed to lock target_window");
            return false;
        }
    };
    let Some(target_window) = target_window else {
        return false;
    };

    let current = get_foreground_window_info_internal();
    crate::insert_session::foreground_matches_target_window(&target_window, &current)
}

pub(crate) fn is_focus_confirmation_supported(
    state: &crate::insert_session::ShortcutGlobalState,
) -> bool {
    let previous_has_handle =
        crate::insert_session::target_window_has_strong_target(state).unwrap_or(false);
    if !previous_has_handle {
        return false;
    }

    crate::insert_session::derive_focus_target(&get_foreground_window_info_internal())
        .map(|target| target.is_strong())
        .unwrap_or(false)
}

pub(crate) fn is_foreground_terminal_app(terminal_bundle_ids: &[&str]) -> bool {
    let Some(snapshot) = get_macos_foreground_snapshot() else {
        return false;
    };
    let Some(ref bundle_id) = snapshot.bundle_identifier else {
        return false;
    };
    terminal_bundle_ids
        .iter()
        .any(|id| id.eq_ignore_ascii_case(bundle_id))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_macos_bundle_identifier_handle() {
        let handle = parse_macos_application_handle("bundle:com.apple.Safari");
        assert!(matches!(
            handle,
            Some(MacOsApplicationHandle::BundleIdentifier(id)) if id == "com.apple.Safari"
        ));
    }

    #[test]
    fn parse_macos_pid_handle() {
        let handle = parse_macos_application_handle("pid:42");
        assert!(matches!(
            handle,
            Some(MacOsApplicationHandle::ProcessId(42))
        ));
    }

    #[test]
    fn parse_macos_handle_rejects_zero_pid() {
        let handle = parse_macos_application_handle("pid:0");
        assert_eq!(handle, None, "pid:0 should be rejected");
    }

    #[test]
    fn parse_macos_handle_rejects_invalid_format() {
        assert_eq!(parse_macos_application_handle("invalid"), None);
        assert_eq!(parse_macos_application_handle(""), None);
    }

    #[test]
    fn parse_macos_handle_rejects_empty_bundle_id() {
        let handle = parse_macos_application_handle("bundle:   ");
        assert_eq!(handle, None, "empty bundle identifier should be rejected");
    }

    #[test]
    fn resolve_macos_handle_extracts_pid_and_window_id() {
        let (pid, window_id) =
            resolve_macos_handle_to_pid_and_window_id("pid:42#wid:12345").expect("should resolve");
        assert_eq!(pid, 42);
        assert_eq!(window_id, Some(12345));
    }

    #[test]
    fn resolve_macos_handle_pid_without_window_id() {
        let (pid, window_id) =
            resolve_macos_handle_to_pid_and_window_id("pid:42").expect("should resolve");
        assert_eq!(pid, 42);
        assert_eq!(window_id, None);
    }

    #[test]
    fn resolve_macos_handle_rejects_zero_pid() {
        assert_eq!(
            resolve_macos_handle_to_pid_and_window_id("pid:0"),
            None,
            "pid:0 should be rejected"
        );
    }

    #[test]
    fn resolve_macos_handle_rejects_empty_bundle_id() {
        assert_eq!(
            resolve_macos_handle_to_pid_and_window_id("bundle:"),
            None,
            "empty bundle identifier should be rejected"
        );
    }

    #[test]
    fn resolve_macos_handle_rejects_unknown_prefix() {
        assert_eq!(
            resolve_macos_handle_to_pid_and_window_id("unknown:42"),
            None,
            "unknown prefix should be rejected"
        );
    }
}
