//! Windows foreground-window tracking (Win32 HWND).
#![cfg(windows)]

use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{mpsc, OnceLock};
use std::thread;
use std::time::Duration;

use crate::insert_session::ForegroundWindowInfo;
use crate::shortcut::types::FocusAnchorRect;
use tauri::{AppHandle, Manager};
use windows::Win32::Foundation::HWND;

fn parse_window_handle_to_hwnd(
    window_handle: &str,
) -> Result<windows::Win32::Foundation::HWND, String> {
    // Accept both hex ("0x...") and decimal. The canonical window_handle
    // (from format!("{:p}", hwnd.0)) is hex; rebuild_target_application_from_target
    // passes the decimal string from target.key (foreground_hwnd.to_string())
    // directly, avoiding a decimal→hex round-trip.
    let trimmed = window_handle.trim();
    let hwnd_value = if let Some(hex) = trimmed.strip_prefix("0x") {
        usize::from_str_radix(hex, 16)
    } else {
        trimmed.parse::<usize>()
    }
    .map_err(|e| format!("Failed to parse window handle: {}", e))?;
    Ok(windows::Win32::Foundation::HWND(hwnd_value as *mut _))
}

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

/// Capture full `ForegroundWindowInfo` for a specific HWND.
///
/// Used by `pi_trigger::windows_impl::process_trigger_job` to populate
/// `target_application` from the trigger-time `foreground_hwnd`, mirroring the
/// macOS implementation. This is critical: `restore_focus_and_backspace`'s
/// Windows branch reads `target_application` to restore focus before backspace;
/// without it, the focus restoration block is skipped and backspace can go to
/// the wrong window if focus drifts between `validate_focus` and
/// `restore_focus_and_backspace`.
pub(crate) fn get_window_info_for_hwnd(hwnd: HWND) -> ForegroundWindowInfo {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    use windows::Win32::UI::WindowsAndMessaging::{GetWindowTextW, GetWindowThreadProcessId};

    unsafe {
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

pub fn get_foreground_window_info_internal() -> ForegroundWindowInfo {
    use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
    unsafe { get_window_info_for_hwnd(GetForegroundWindow()) }
}

pub fn restore_focus_to_target_application(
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

        tracing::debug!(
            caller = caller_thread,
            foreground = foreground_thread,
            target = target_thread,
            "Thread IDs for focus restore"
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
            tracing::debug!(a = a, b = b, result = ?attach_result, "AttachThreadInput(true)");
            attached_pairs.push((a, b));
        };

        attach_pair(caller_thread, foreground_thread);
        attach_pair(caller_thread, target_thread);

        if let Some(focus_hwnd) = target_focus_hwnd {
            let previous_focus = SetFocus(Some(focus_hwnd));
            tracing::debug!(target = ?focus_hwnd, previous = ?previous_focus, "Pre-foreground SetFocus");
        }

        let _ = BringWindowToTop(target_hwnd);
        let _ = ShowWindow(target_hwnd, SW_SHOW);
        let result = SetForegroundWindow(target_hwnd);
        tracing::debug!(result = ?result, "SetForegroundWindow");

        if let Some(focus_hwnd) = target_focus_hwnd {
            let previous_focus = SetFocus(Some(focus_hwnd));
            tracing::debug!(target = ?focus_hwnd, previous = ?previous_focus, "Post-foreground SetFocus");
        }

        for (a, b) in attached_pairs.into_iter().rev() {
            let detach_result = AttachThreadInput(a, b, false);
            tracing::debug!(a = a, b = b, result = ?detach_result, "AttachThreadInput(false)");
        }

        if !result.as_bool() {
            tracing::warn!("SetForegroundWindow returned false");
        }

        let current_foreground = GetForegroundWindow();
        if current_foreground != target_hwnd {
            tracing::error!(
                handle = %window_handle,
                expected = ?target_hwnd,
                actual = ?current_foreground,
                "Focus verification failed after SetForegroundWindow"
            );
            return Err(format!(
                "Focus verification failed: target application is not foreground after restore (handle: {})",
                window_handle
            ));
        }

        tracing::info!(handle = %window_handle, "Restored focus to window");
        Ok(())
    }
}

pub(crate) fn has_target_application_focus(target_application: &ForegroundWindowInfo) -> bool {
    use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;

    if crate::shortcut::foreground::validate_insert_target(Some(target_application)).is_err() {
        return false;
    }

    let Some(previous_handle) = target_application
        .window_handle
        .as_deref()
        .and_then(|window_handle| parse_window_handle_to_hwnd(window_handle).ok())
    else {
        return false;
    };

    unsafe { GetForegroundWindow() == previous_handle }
}

static TARGET_TRACKER_APP: OnceLock<AppHandle> = OnceLock::new();
static TARGET_TRACKER_THREAD_ID: AtomicU32 = AtomicU32::new(0);
static TARGET_TRACKER_SHUTDOWN_REQUESTED: AtomicBool = AtomicBool::new(false);

unsafe extern "system" fn target_application_win_event_proc(
    _hook: windows::Win32::UI::Accessibility::HWINEVENTHOOK,
    event: u32,
    hwnd: HWND,
    _object_id: i32,
    _child_id: i32,
    _event_thread: u32,
    _event_time: u32,
) {
    use windows::Win32::UI::WindowsAndMessaging::EVENT_SYSTEM_FOREGROUND;

    if event != EVENT_SYSTEM_FOREGROUND || hwnd.is_invalid() {
        return;
    }

    let Some(app_handle) = TARGET_TRACKER_APP.get() else {
        return;
    };
    let Some(state) = app_handle.try_state::<crate::insert_session::ShortcutGlobalState>() else {
        tracing::error!("Target application tracker cannot access ShortcutGlobalState");
        return;
    };

    let observed = get_window_info_for_hwnd(hwnd);
    if let Err(error) = super::update_target_application_from_observed(
        state.inner(),
        observed,
        "[target_application_tracker]",
    ) {
        tracing::error!(
            error = %error,
            "Target application tracker failed to record foreground application"
        );
    }
}

fn run_target_application_tracker(startup_sender: mpsc::SyncSender<Result<(), String>>) {
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::Accessibility::{SetWinEventHook, UnhookWinEvent};
    use windows::Win32::UI::WindowsAndMessaging::{
        DispatchMessageW, GetMessageW, TranslateMessage, EVENT_SYSTEM_FOREGROUND, MSG,
        WINEVENT_OUTOFCONTEXT, WINEVENT_SKIPOWNPROCESS,
    };

    TARGET_TRACKER_THREAD_ID.store(unsafe { GetCurrentThreadId() }, Ordering::SeqCst);
    TARGET_TRACKER_SHUTDOWN_REQUESTED.store(false, Ordering::SeqCst);

    let hook = unsafe {
        SetWinEventHook(
            EVENT_SYSTEM_FOREGROUND,
            EVENT_SYSTEM_FOREGROUND,
            None,
            Some(target_application_win_event_proc),
            0,
            0,
            WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
        )
    };

    if hook.is_invalid() {
        TARGET_TRACKER_THREAD_ID.store(0, Ordering::SeqCst);
        let error = format!(
            "SetWinEventHook(EVENT_SYSTEM_FOREGROUND) failed: {}",
            windows::core::Error::from_win32()
        );
        let _ = startup_sender.send(Err(error));
        return;
    }

    let _ = startup_sender.send(Ok(()));
    tracing::info!("Target application foreground tracker started");

    let mut message = MSG::default();
    loop {
        let result = unsafe { GetMessageW(&mut message, None, 0, 0) };
        if result.0 == -1 {
            tracing::error!("Target application tracker message loop failed");
            break;
        }
        if result.0 == 0 {
            break;
        }
        unsafe {
            let _ = TranslateMessage(&message);
            DispatchMessageW(&message);
        }
    }

    unsafe {
        let _ = UnhookWinEvent(hook);
    }
    TARGET_TRACKER_THREAD_ID.store(0, Ordering::SeqCst);
    TARGET_TRACKER_SHUTDOWN_REQUESTED.store(false, Ordering::SeqCst);
    tracing::info!("Target application foreground tracker stopped");
}

pub(crate) fn start_target_application_tracker(app_handle: &AppHandle) -> Result<(), String> {
    if TARGET_TRACKER_APP.get().is_some() {
        return Ok(());
    }

    TARGET_TRACKER_APP
        .set(app_handle.clone())
        .map_err(|_| "Target application tracker was already initialized".to_string())?;

    let (startup_sender, startup_receiver) = mpsc::sync_channel(1);
    thread::Builder::new()
        .name("pi-target-application-tracker".to_string())
        .spawn(move || run_target_application_tracker(startup_sender))
        .map_err(|error| format!("Failed to spawn target application tracker: {error}"))?;

    startup_receiver
        .recv_timeout(Duration::from_secs(1))
        .map_err(|error| format!("Target application tracker startup timed out: {error}"))?
}

pub(crate) fn stop_target_application_tracker() {
    use windows::Win32::Foundation::{LPARAM, WPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{PostThreadMessageW, WM_QUIT};

    if TARGET_TRACKER_SHUTDOWN_REQUESTED.swap(true, Ordering::SeqCst) {
        return;
    }

    let thread_id = TARGET_TRACKER_THREAD_ID.load(Ordering::SeqCst);
    if thread_id == 0 {
        return;
    }

    if let Err(error) = unsafe { PostThreadMessageW(thread_id, WM_QUIT, WPARAM(0), LPARAM(0)) } {
        tracing::error!(
            thread_id,
            error = %error,
            "Failed to stop target application foreground tracker"
        );
    }
}

pub(crate) fn is_terminal_target(
    window_handle: &str,
    terminal_exe_names: &[&str],
) -> Result<bool, String> {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    use windows::Win32::System::ProcessStatus::GetModuleBaseNameW;
    use windows::Win32::System::Threading::{
        OpenProcess, PROCESS_QUERY_INFORMATION, PROCESS_VM_READ,
    };
    use windows::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId;

    unsafe {
        let hwnd = parse_window_handle_to_hwnd(window_handle)?;
        if hwnd.is_invalid() {
            return Err("Cannot classify an invalid Windows insertion target".to_string());
        }

        let mut process_id: u32 = 0;
        if GetWindowThreadProcessId(hwnd, Some(&mut process_id)) == 0 || process_id == 0 {
            return Err("Cannot find the insertion target's Windows process".to_string());
        }

        let mut exe_name_buf: [u16; 260] = [0; 260];
        let process_handle_result = OpenProcess(
            PROCESS_QUERY_INFORMATION | PROCESS_VM_READ,
            false,
            process_id,
        );

        let exe_name = match process_handle_result {
            Ok(handle) => {
                let len = GetModuleBaseNameW(handle, None, &mut exe_name_buf);
                let _ = windows::Win32::Foundation::CloseHandle(handle);
                if len > 0 {
                    OsString::from_wide(&exe_name_buf[..len as usize])
                        .to_string_lossy()
                        .to_string()
                } else {
                    return Err("Cannot read the insertion target's executable name".to_string());
                }
            }
            Err(error) => {
                return Err(format!(
                    "Cannot query the insertion target's Windows process: {error}"
                ));
            }
        };

        Ok(terminal_exe_names
            .iter()
            .any(|name| name.eq_ignore_ascii_case(&exe_name)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::insert_session::ForegroundWindowInfo;

    #[test]
    fn terminal_classification_rejects_invalid_destination() {
        for handle in ["not-a-window", "0x0"] {
            assert!(is_terminal_target(handle, &["WindowsTerminal.exe"]).is_err());
        }
    }

    #[test]
    fn app_window_detected_by_matching_pid() {
        let info = ForegroundWindowInfo {
            window_title: Some("Some Other Title".to_string()),
            process_name: Some(format!("PID: {}", std::process::id())),
            window_handle: None,
            focus_handle: None,
        };
        assert!(
            crate::shortcut::foreground::is_foreground_window_owned_by_app(&info),
            "matching PID should detect app window even without title match"
        );
    }

    #[test]
    fn parse_window_handle_accepts_hex_and_decimal() {
        // Same value: 0x1234 == 4660
        let hex = parse_window_handle_to_hwnd("0x1234").unwrap();
        let dec = parse_window_handle_to_hwnd("4660").unwrap();
        assert_eq!(hex.0 as usize, dec.0 as usize);
        assert_eq!(hex.0 as usize, 0x1234);
    }

    #[test]
    fn different_pid_not_detected_as_app() {
        let info = ForegroundWindowInfo {
            window_title: Some("Some Other Title".to_string()),
            process_name: Some("PID: 99999999".to_string()),
            window_handle: None,
            focus_handle: None,
        };
        assert!(
            !crate::shortcut::foreground::is_foreground_window_owned_by_app(&info),
            "different PID without title match should not be detected as app"
        );
    }
}
