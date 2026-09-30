//! OS-level window & insertion pipeline: Windows IME session (store/take/restore), TSF-first insertion,
//! non-TSF fallback, plus focus target capture/restore, frontmost app capture, capsule window
//! no-activate show/hide.
//!
//! Mechanically extracted from `coordinator.rs` (behavior preserved, only visibility promoted).
//! Large amounts of unsafe + Win32/objc2 FFI; all cfg branches and SAFETY/issue comments
//! follow as-is.

#![allow(clippy::items_after_test_module)]

use super::*;

#[cfg(test)]
mod dictation_target_tests {
    use super::restore_dictation_target_with;
    use crate::insert_session::{foreground_matches_target_application, ForegroundWindowInfo};
    use std::cell::RefCell;

    fn target(handle: &str, focus: Option<&str>) -> ForegroundWindowInfo {
        ForegroundWindowInfo {
            window_title: None,
            process_name: None,
            window_handle: Some(handle.into()),
            focus_handle: focus.map(str::to_owned),
        }
    }

    #[tokio::test]
    async fn dictation_restores_captured_window_after_app_or_window_switch() {
        let captured = target("bundle:example.editor", Some("bundle:example.editor#wid:1"));
        for observed in [
            target(
                "bundle:example.browser",
                Some("bundle:example.browser#wid:2"),
            ),
            target("bundle:example.editor", Some("bundle:example.editor#wid:2")),
        ] {
            let foreground = RefCell::new(observed);
            assert!(
                restore_dictation_target_with(
                    Some(&captured),
                    |expected| foreground_matches_target_application(
                        expected,
                        &foreground.borrow()
                    ),
                    |expected| {
                        *foreground.borrow_mut() = expected.clone();
                        Ok(())
                    },
                    0,
                    10,
                )
                .await
            );
            assert_eq!(foreground.borrow().focus_handle, captured.focus_handle);
        }
    }

    #[tokio::test]
    async fn dictation_rejects_missing_weak_and_app_owned_targets_without_activation() {
        let weak = target("bundle:example.editor", None);
        let blank = target("bundle:example.editor", Some(" "));
        let mut own = target(&format!("pid:{}", std::process::id()), Some("own#wid:1"));
        own.process_name = Some(format!("PID: {}", std::process::id()));
        for captured in [None, Some(&weak), Some(&blank), Some(&own)] {
            assert!(
                !restore_dictation_target_with(
                    captured,
                    |_| panic!("Invalid target must never be accepted for paste"),
                    |_| panic!("Invalid target must never be activated"),
                    0,
                    10,
                )
                .await
            );
        }
    }

    #[tokio::test]
    async fn dictation_refuses_paste_when_activation_fails_or_wrong_window_remains() {
        let captured = target("bundle:example.editor", Some("bundle:example.editor#wid:1"));
        let other = target("bundle:example.editor", Some("bundle:example.editor#wid:2"));
        for restored in [Ok(()), Err("activation rejected".into())] {
            assert!(
                !restore_dictation_target_with(
                    Some(&captured),
                    |expected| foreground_matches_target_application(expected, &other),
                    |_| restored,
                    0,
                    10,
                )
                .await
            );
        }
    }

    #[tokio::test]
    async fn dictation_waits_for_asynchronous_activation_and_skips_restore_if_focused() {
        let captured = target("bundle:example.editor", Some("bundle:example.editor#wid:1"));
        let mut checks = 0;
        assert!(
            restore_dictation_target_with(
                Some(&captured),
                |_| {
                    checks += 1;
                    checks >= 3
                },
                |_| Ok(()),
                100,
                10,
            )
            .await
        );
        assert!(
            restore_dictation_target_with(
                Some(&captured),
                |_| true,
                |_| panic!("Already focused target needs no activation"),
                0,
                10,
            )
            .await
        );
    }
}

#[cfg(target_os = "windows")]
pub(super) fn store_prepared_windows_ime_session(
    slots: &mut Vec<PreparedWindowsImeSessionSlot>,
    session_id: SessionId,
    prepared: PreparedWindowsImeSession,
) {
    slots.retain(|slot| slot.session_id != session_id);
    slots.push(PreparedWindowsImeSessionSlot {
        session_id,
        prepared,
    });
}

#[cfg(target_os = "windows")]
pub(super) fn take_matching_prepared_windows_ime_session(
    slots: &mut Vec<PreparedWindowsImeSessionSlot>,
    session_id: SessionId,
) -> Option<PreparedWindowsImeSession> {
    let index = slots
        .iter()
        .position(|slot| slot.session_id == session_id)?;
    Some(slots.remove(index).prepared)
}

#[cfg(target_os = "windows")]
pub(crate) fn restore_prepared_windows_ime_session(inner: &Arc<Inner>, session_id: SessionId) {
    let state = inner.session.state.lock();
    let prepared = {
        let mut slot = inner.prepared_windows_ime_session.lock();
        // ponytail: slot is always consumed (take_matching removes it), but only restore
        // if this is still the current session — stale snapshots must not be restored.
        let prepared = take_matching_prepared_windows_ime_session(&mut slot, session_id);
        if state.session_id == session_id {
            prepared
        } else {
            None
        }
    };
    if let Some(prepared) = prepared {
        inner.windows_ime.restore_session(prepared);
    }
}

#[cfg(not(target_os = "windows"))]
pub(crate) fn restore_prepared_windows_ime_session(_inner: &Arc<Inner>, _session_id: SessionId) {}

#[cfg(target_os = "windows")]
pub(crate) async fn insert_with_windows_ime_first(
    inner: &Arc<Inner>,
    session_id: SessionId,
    polished: &str,
    allow_non_tsf_insertion_fallback: bool,
    ime_target: Option<ImeSubmitTarget>,
) -> InsertStatus {
    let prepared = {
        let mut slot = inner.prepared_windows_ime_session.lock();
        take_matching_prepared_windows_ime_session(&mut slot, session_id)
    };
    let Some(prepared) = prepared else {
        log::warn!("[windows-ime] no prepared TSF session for this dictation");
        if allow_non_tsf_insertion_fallback {
            return insert_via_non_tsf_fallback(polished);
        }
        log::warn!("[windows-ime] non-TSF insertion fallback is disabled; failing insert");
        return InsertStatus::Failed;
    };

    let request = crate::windows_ime_ipc::ImeSubmitRequest {
        session_id: Uuid::new_v4().to_string(),
        text: polished.to_string(),
        created_at: Utc::now().to_rfc3339(),
        target: ime_target,
    };

    let ime_status = match inner.windows_ime.submit_prepared(&prepared, request).await {
        Ok(status) => status,
        Err(error) => {
            log::warn!("[windows-ime] TSF submit failed: {error}");
            InsertStatus::Failed
        }
    };
    inner.windows_ime.restore_session(prepared);

    if ime_status == InsertStatus::Inserted {
        ime_status
    } else if allow_non_tsf_insertion_fallback {
        insert_via_non_tsf_fallback(polished)
    } else {
        log::warn!("[windows-ime] TSF did not insert; non-TSF insertion fallback is disabled");
        InsertStatus::Failed
    }
}

#[cfg(target_os = "windows")]
pub(crate) fn insert_via_non_tsf_fallback(polished: &str) -> InsertStatus {
    let status = finish_non_tsf_insertion_fallback(
        || crate::insertion::insert_via_unicode_keystrokes(polished),
        || crate::insertion::copy_fallback(polished),
    );

    match status {
        InsertStatus::Inserted => {
            log::warn!(
                "[windows-ime] TSF unavailable; inserted via paced Unicode SendInput fallback"
            );
        }
        InsertStatus::CopiedFallback => {
            log::warn!(
                "[windows-ime] TSF unavailable; Unicode SendInput failed, left text on clipboard"
            );
        }
        InsertStatus::PasteSent | InsertStatus::Failed => {
            log::warn!(
                "[windows-ime] TSF unavailable; Unicode SendInput fallback failed and copy fallback failed"
            );
        }
    }

    status
}

#[cfg(any(target_os = "windows", test))]
pub(crate) fn finish_non_tsf_insertion_fallback<U, C>(
    mut unicode_fallback: U,
    mut copy_only_fallback: C,
) -> InsertStatus
where
    U: FnMut() -> InsertStatus,
    C: FnMut() -> InsertStatus,
{
    match unicode_fallback() {
        InsertStatus::Inserted => InsertStatus::Inserted,
        InsertStatus::PasteSent | InsertStatus::CopiedFallback | InsertStatus::Failed => {
            match copy_only_fallback() {
                InsertStatus::CopiedFallback => InsertStatus::CopiedFallback,
                // TextInserter::copy_fallback is copy-only: success is CopiedFallback.
                // Treat any other status as failure so this helper never invents an insert.
                _ => InsertStatus::Failed,
            }
        }
    }
}

#[cfg(test)]
mod non_tsf_fallback_tests {
    use super::finish_non_tsf_insertion_fallback;
    use crate::types::InsertStatus;

    #[test]
    fn unicode_fallback_runs_before_copy_fallback() {
        let mut copy_called = false;
        let status = finish_non_tsf_insertion_fallback(
            || InsertStatus::Inserted,
            || {
                copy_called = true;
                InsertStatus::CopiedFallback
            },
        );

        assert_eq!(status, InsertStatus::Inserted);
        assert!(!copy_called);
    }

    #[test]
    fn copy_fallback_runs_after_unicode_failure() {
        let mut copy_called = false;
        let status = finish_non_tsf_insertion_fallback(
            || InsertStatus::Failed,
            || {
                copy_called = true;
                InsertStatus::CopiedFallback
            },
        );

        assert_eq!(status, InsertStatus::CopiedFallback);
        assert!(copy_called);
    }

    #[test]
    fn double_failure_does_not_pretend_text_was_copied() {
        let mut copy_called = false;
        let status = finish_non_tsf_insertion_fallback(
            || InsertStatus::Failed,
            || {
                copy_called = true;
                InsertStatus::Failed
            },
        );

        assert_eq!(status, InsertStatus::Failed);
        assert!(copy_called);
    }
}

/// Similar to capture_focus_target, but returns None when the foreground window belongs to this process
/// (i.e., user stopped at QA / capsule / main etc. our own windows), letting caller distinguish
/// "user didn't switch elsewhere" vs "user switched to another real external app". Used in issue #466
/// multi-round scenario to refresh qa_focus_target.
#[cfg(target_os = "windows")]
pub(crate) fn capture_external_focus_target() -> Option<usize> {
    use windows::Win32::System::Threading::GetCurrentProcessId;
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};

    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.0.is_null() {
            return None;
        }
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == GetCurrentProcessId() {
            return None;
        }
        Some(hwnd.0 as usize)
    }
}

#[cfg(target_os = "windows")]
pub(crate) fn capture_focus_target() -> Option<usize> {
    use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;

    let foreground = unsafe { GetForegroundWindow() };
    if foreground.0.is_null() {
        None
    } else {
        Some(foreground.0 as usize)
    }
}

#[cfg(not(target_os = "windows"))]
pub(crate) fn capture_focus_target() -> Option<usize> {
    None
}

/// Captures the frontmost app label when user starts dictation ("localizedName (bundle.id)"), used as
/// context premise for LLM polish/translate, letting model adjust style according to app. See issue #116.
///
/// macOS uses NSWorkspace.frontmostApplication (public API, no additional permissions needed);
/// Windows reuses foreground HWND to get window title; other platforms return None.
#[cfg(target_os = "macos")]
pub(crate) fn capture_frontmost_app() -> Option<String> {
    use objc2::msg_send;
    use objc2::runtime::{AnyClass, AnyObject};

    unsafe {
        let cls = AnyClass::get("NSWorkspace")?;
        let workspace: *mut AnyObject = msg_send![cls, sharedWorkspace];
        if workspace.is_null() {
            return None;
        }
        let app: *mut AnyObject = msg_send![workspace, frontmostApplication];
        if app.is_null() {
            return None;
        }
        let name_obj: *mut AnyObject = msg_send![app, localizedName];
        let bundle_obj: *mut AnyObject = msg_send![app, bundleIdentifier];
        let name = nsstring_to_string(name_obj);
        let bundle = nsstring_to_string(bundle_obj);
        match (name, bundle) {
            (Some(n), Some(b)) => Some(format!("{n} ({b})")),
            (Some(n), None) => Some(n),
            (None, Some(b)) => Some(b),
            (None, None) => None,
        }
    }
}

#[cfg(target_os = "macos")]
pub(crate) unsafe fn nsstring_to_string(
    ns_string: *mut objc2::runtime::AnyObject,
) -> Option<String> {
    use objc2::msg_send;
    if ns_string.is_null() {
        return None;
    }
    let utf8: *const std::os::raw::c_char = unsafe { msg_send![ns_string, UTF8String] };
    if utf8.is_null() {
        return None;
    }
    let cstr = unsafe { std::ffi::CStr::from_ptr(utf8) };
    let s = cstr.to_string_lossy().into_owned();
    if s.is_empty() {
        None
    } else {
        Some(s)
    }
}

#[cfg(target_os = "windows")]
pub(crate) fn capture_frontmost_app() -> Option<String> {
    use windows::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindowTextLengthW, GetWindowTextW,
    };

    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.0.is_null() {
            return None;
        }
        let len = GetWindowTextLengthW(hwnd);
        if len <= 0 {
            return None;
        }
        let mut buf = vec![0u16; (len + 1) as usize];
        let copied = GetWindowTextW(hwnd, &mut buf);
        if copied <= 0 {
            return None;
        }
        let title = String::from_utf16_lossy(&buf[..copied as usize]);
        if title.is_empty() {
            None
        } else {
            Some(title)
        }
    }
}

#[cfg(target_os = "windows")]
pub(crate) fn restore_focus_target_if_possible(target: Option<usize>) -> bool {
    use std::ffi::c_void;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, IsIconic, IsWindow, SetForegroundWindow, ShowWindow, SW_RESTORE,
    };

    let Some(raw_target) = target else {
        log::warn!("[coord] no original Windows insertion target captured");
        return false;
    };
    let hwnd = HWND(raw_target as *mut c_void);
    if hwnd.0.is_null() {
        return false;
    }
    if !unsafe { IsWindow(Some(hwnd)).as_bool() } {
        log::warn!("[coord] original Windows insertion target is no longer a valid window");
        return false;
    }

    let foreground = unsafe { GetForegroundWindow() };
    if foreground == hwnd {
        return true;
    }

    if unsafe { IsIconic(hwnd).as_bool() } {
        let _ = unsafe { ShowWindow(hwnd, SW_RESTORE) };
    }
    let _ = unsafe { SetForegroundWindow(hwnd) };
    std::thread::sleep(std::time::Duration::from_millis(60));

    let foreground = unsafe { GetForegroundWindow() };
    if foreground != hwnd {
        log::warn!("[coord] failed to restore original Windows insertion target before paste");
        return false;
    }
    true
}

#[cfg(target_os = "macos")]
pub(crate) async fn restore_dictation_target_if_possible(
    target: Option<&crate::insert_session::ForegroundWindowInfo>,
) -> bool {
    let thresholds = crate::shortcut::types::get_insert_flow_thresholds(false);
    restore_dictation_target_with(
        target,
        crate::shortcut::foreground::has_target_application_focus,
        |target| {
            crate::shortcut::foreground::ensure_focus_on_target_application(target, "dictation")
        },
        thresholds.focus_confirm_timeout_ms,
        thresholds.focus_poll_interval_ms,
    )
    .await
}

#[cfg(any(target_os = "macos", test))]
async fn restore_dictation_target_with(
    target: Option<&crate::insert_session::ForegroundWindowInfo>,
    mut has_focus: impl FnMut(&crate::insert_session::ForegroundWindowInfo) -> bool,
    restore: impl FnOnce(&crate::insert_session::ForegroundWindowInfo) -> Result<(), String>,
    timeout_ms: u64,
    poll_interval_ms: u64,
) -> bool {
    let Ok(target) = crate::shortcut::foreground::validate_insert_target(target) else {
        return false;
    };
    // App activation alone cannot distinguish two windows of the same app.
    if target
        .focus_handle
        .as_deref()
        .map(str::trim)
        .filter(|handle| !handle.is_empty())
        .is_none()
    {
        return false;
    }
    if has_focus(target) {
        return true;
    }
    if restore(target).is_err() {
        return false;
    }
    let deadline = Instant::now() + std::time::Duration::from_millis(timeout_ms);
    loop {
        if has_focus(target) {
            return true;
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return false;
        }
        tokio::time::sleep(
            remaining.min(std::time::Duration::from_millis(poll_interval_ms.max(10))),
        )
        .await;
    }
}

#[cfg(target_os = "windows")]
pub(crate) fn capture_ime_submit_target() -> Option<ImeSubmitTarget> {
    use windows::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetGUIThreadInfo, GetWindowThreadProcessId, GUITHREADINFO,
    };

    let foreground = unsafe { GetForegroundWindow() };
    if foreground.0.is_null() {
        return None;
    }

    let mut foreground_process_id = 0;
    let foreground_thread_id =
        unsafe { GetWindowThreadProcessId(foreground, Some(&mut foreground_process_id)) };
    if foreground_thread_id == 0 {
        return None;
    }

    let mut gui_info = GUITHREADINFO {
        cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
        ..Default::default()
    };
    let target_application =
        if unsafe { GetGUIThreadInfo(foreground_thread_id, &mut gui_info).is_ok() }
            && !gui_info.hwndFocus.0.is_null()
        {
            gui_info.hwndFocus
        } else {
            foreground
        };

    let mut process_id = 0;
    let thread_id = unsafe { GetWindowThreadProcessId(target_application, Some(&mut process_id)) };
    if process_id == 0 || thread_id == 0 {
        return None;
    }

    Some(ImeSubmitTarget {
        process_id,
        thread_id,
    })
}

// Known OS-level limitation of Windows topmost overlay (issue #457):
// `SetWindowPos(HWND_TOPMOST)` lets capsule overlay normally on regular desktop composition,
// maximized windows, borderless windowed fullscreen; but **ineffective on exclusive fullscreen
// DirectX / OpenGL apps** -- that path bypasses desktop compositor, standard topmost windows
// don't participate in composition -> user cannot see capsule. This is an OS-level limitation,
// user space cannot bypass (unless DirectX overlay is hooked, engineering effort and risk
// beyond surgical fix scope).
//
// User-side workaround: switch game to borderless windowed fullscreen (Minecraft Java defaults
// to this; F11 behavior inconsistent across versions, determined by "Fullscreen" option in settings).
//
// Related UIPI limitation: if game runs as administrator but PressInsert does not, `WH_KEYBOARD_LL`
// cannot receive game keystrokes -> hotkey completely fails to trigger. Unrelated to the
// SetWindowPos path here, but same-origin cannot be bypassed.
#[cfg(target_os = "windows")]
pub(crate) fn show_capsule_window_no_activate<R: tauri::Runtime>(
    _app: &AppHandle<R>,
    window: &tauri::WebviewWindow<R>,
) -> bool {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, ShowWindow, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
        SWP_SHOWWINDOW, SW_SHOWNOACTIVATE,
    };

    // #470: On first frame show, webview handle often hasn't been realized yet (window_handle() not yet available);
    // previously, immediately returning false when unavailable -> fell back to window.show() which grabs focus,
    // which was the main culprit for "capsule not showing / focus churn". Changed to brief bounded retry:
    // up to 5 times, 18ms each (total < 100ms); once Win32 handle is obtained, go through no-activate normal
    // path; only when all retries fail does caller fall back to show().
    // This function executes synchronously in run_on_main_thread closure (see capsule.rs); briefly blocking
    // main thread is an acceptable cost -- otherwise that frame would have gone through show() grabbing focus anyway.
    const HANDLE_RETRY_ATTEMPTS: u32 = 5;
    const HANDLE_RETRY_INTERVAL_MS: u64 = 18;
    let mut hwnd: Option<HWND> = None;
    for attempt in 0..HANDLE_RETRY_ATTEMPTS {
        match window.window_handle() {
            Ok(handle) => match handle.as_raw() {
                RawWindowHandle::Win32(raw) => {
                    hwnd = Some(HWND(raw.hwnd.get() as *mut _));
                    break;
                }
                _ => {
                    // Non-Win32 handle won't change across retries, give up directly.
                    log::warn!(
                        "[capsule] no_activate failed: non-Win32 RawWindowHandle — Win32 show skipped"
                    );
                    return false;
                }
            },
            Err(_) if attempt + 1 < HANDLE_RETRY_ATTEMPTS => {
                std::thread::sleep(std::time::Duration::from_millis(HANDLE_RETRY_INTERVAL_MS));
            }
            Err(e) => {
                // #470: All retries exhausted, still can't get handle; log and let caller fall back to show().
                log::warn!(
                    "[capsule] no_activate failed: window_handle() unavailable after {HANDLE_RETRY_ATTEMPTS} retries ({e}) — Win32 show skipped"
                );
                return false;
            }
        }
    }
    // Reaching here hwnd must be Some: the loop above either breaks in Win32 branch (hwnd already assigned)
    // or returns false early. This else is only defensive fallback for HANDLE_RETRY_ATTEMPTS == 0 (loop body
    // never runs), currently unreachable with constant set to 5, kept in case someone changes count to 0.
    let Some(hwnd) = hwnd else {
        return false;
    };

    let _ = unsafe { ShowWindow(hwnd, SW_SHOWNOACTIVATE) };
    let _ = unsafe {
        SetWindowPos(
            hwnd,
            Some(HWND_TOPMOST),
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
        )
    };
    true
}

#[cfg(target_os = "macos")]
pub(crate) fn show_capsule_window_no_activate<R: tauri::Runtime>(
    _app: &AppHandle<R>,
    window: &tauri::WebviewWindow<R>,
) -> bool {
    use objc2::msg_send;
    use objc2::runtime::AnyObject;

    let Ok(handle) = window.ns_window() else {
        return false;
    };
    let ns_window = handle as *mut AnyObject;
    if ns_window.is_null() {
        return false;
    }

    // emit_capsule has already marshaled window operations to Tauri main thread; cannot call
    // window.show()/set_focus()/NSApp.activate here, otherwise AeroSpace will switch workspace
    // back to the space where PressInsert main window is. First add capsule to all Spaces, then use
    // orderFrontRegardless for no-activate display.
    if let Err(e) = window.set_visible_on_all_workspaces(true) {
        log::warn!("[capsule] set visible on all macOS Spaces failed: {e}");
    }

    unsafe {
        const NS_WINDOW_COLLECTION_BEHAVIOR_CAN_JOIN_ALL_SPACES: usize = 1 << 0;
        const NS_WINDOW_COLLECTION_BEHAVIOR_FULL_SCREEN_AUXILIARY: usize = 1 << 8;
        let behavior: usize = msg_send![ns_window, collectionBehavior];
        let behavior = behavior
            | NS_WINDOW_COLLECTION_BEHAVIOR_CAN_JOIN_ALL_SPACES
            | NS_WINDOW_COLLECTION_BEHAVIOR_FULL_SCREEN_AUXILIARY;
        let _: () = msg_send![ns_window, setCollectionBehavior: behavior];
        let _: () = msg_send![ns_window, orderFrontRegardless];
    }
    true
}

#[cfg(target_os = "windows")]
pub(crate) fn hide_capsule_window_if_present() {
    use std::iter::once;
    use windows::core::PCWSTR;
    use windows::Win32::UI::WindowsAndMessaging::{
        FindWindowW, SetWindowPos, ShowWindow, HWND_NOTOPMOST, SWP_HIDEWINDOW, SWP_NOACTIVATE,
        SWP_NOMOVE, SWP_NOSIZE, SW_HIDE,
    };

    let title: Vec<u16> = "PressInsert Capsule"
        .encode_utf16()
        .chain(once(0))
        .collect();
    let hwnd = match unsafe { FindWindowW(PCWSTR::null(), PCWSTR(title.as_ptr())) } {
        Ok(hwnd) => hwnd,
        Err(_) => return,
    };
    if hwnd.0.is_null() {
        return;
    }

    let _ = unsafe { ShowWindow(hwnd, SW_HIDE) };
    let _ = unsafe {
        SetWindowPos(
            hwnd,
            Some(HWND_NOTOPMOST),
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_HIDEWINDOW,
        )
    };
}

#[cfg(not(target_os = "windows"))]
pub(crate) fn hide_capsule_window_if_present() {}
