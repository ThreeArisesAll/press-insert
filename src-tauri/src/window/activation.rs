//! Main window activation, deactivation, and platform-specific window
//! appearance (Dock mode switching, Windows caption color).

#[cfg(target_os = "macos")]
use std::time::Duration;
use tauri::{AppHandle, Manager, Runtime};

// ── macOS Activation Policy ──

#[cfg(target_os = "macos")]
const NS_ACTIVATION_POLICY_REGULAR: isize = 0;
#[cfg(target_os = "macos")]
const NS_ACTIVATION_POLICY_ACCESSORY: isize = 1;

#[cfg(target_os = "macos")]
fn activate_window_mode<R: Runtime>(app: &AppHandle<R>) {
    // Keep the policy switch and icon restore in the same main-thread task.
    // Returning from Accessory mode rebuilds the Dock item, which otherwise
    // falls back to the generic executable icon during `tauri dev`.
    let _ = app.run_on_main_thread(|| unsafe {
        if let Some(ns_app) = shared_ns_app() {
            activate_regular_ns_app(ns_app);
        }
    });
    let _ = app.show();
}
// AppKit activation policies are only available on macOS; Windows has no
// equivalent API, so this is a no-op implementation.
#[cfg(not(target_os = "macos"))]
fn activate_window_mode<R: Runtime>(_app: &AppHandle<R>) {}

#[cfg(target_os = "macos")]
fn activate_menu_bar_mode<R: Runtime>(app: &AppHandle<R>) {
    let _ = app.run_on_main_thread(|| unsafe {
        if let Some(ns_app) = shared_ns_app() {
            set_ns_app_activation_policy(ns_app, NS_ACTIVATION_POLICY_ACCESSORY);
        }
    });
}
// See activate_window_mode comment.
#[cfg(not(target_os = "macos"))]
fn activate_menu_bar_mode<R: Runtime>(_app: &AppHandle<R>) {}

#[cfg(target_os = "macos")]
unsafe fn shared_ns_app() -> Option<*mut objc2::runtime::AnyObject> {
    use objc2::msg_send;
    use objc2::runtime::{AnyClass, AnyObject};

    let cls = AnyClass::get("NSApplication")?;
    let app: *mut AnyObject = msg_send![cls, sharedApplication];
    (!app.is_null()).then_some(app)
}

#[cfg(target_os = "macos")]
unsafe fn set_ns_app_activation_policy(ns_app: *mut objc2::runtime::AnyObject, policy: isize) {
    use objc2::msg_send;
    use objc2::runtime::Bool;

    let _: Bool = msg_send![ns_app, setActivationPolicy: policy];
}

#[cfg(target_os = "macos")]
unsafe fn activate_regular_ns_app(ns_app: *mut objc2::runtime::AnyObject) {
    use objc2::msg_send;
    use objc2::runtime::AnyObject;

    let icon: *mut AnyObject = msg_send![ns_app, applicationIconImage];
    if !icon.is_null() {
        let _: *mut AnyObject = msg_send![icon, retain];
    }
    set_ns_app_activation_policy(ns_app, NS_ACTIVATION_POLICY_REGULAR);
    if !icon.is_null() {
        let _: () = msg_send![ns_app, setApplicationIconImage: icon];
        let _: () = msg_send![icon, release];
    }
}

#[cfg(target_os = "macos")]
unsafe fn activate_ns_app() {
    use objc2::msg_send;
    use objc2::runtime::Bool;

    if let Some(ns_app) = shared_ns_app() {
        let _: () = msg_send![ns_app, activateIgnoringOtherApps: Bool::YES];
    }
}

#[cfg(target_os = "macos")]
fn activate_app<R: Runtime>(app: &AppHandle<R>) {
    let _ = app.run_on_main_thread(|| unsafe { activate_ns_app() });
}
// NSApplication.activateIgnoringOtherApps is a macOS-only API.
// Other platforms have no portable equivalent, so this is a no-op implementation.
#[cfg(not(target_os = "macos"))]
fn activate_app<R: Runtime>(_app: &AppHandle<R>) {}

// ── Main Window Hide / Show ──

pub fn hide_main_window<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("main") {
        w.hide().map_err(|error| error.to_string())?;
        if w.is_visible().map_err(|error| error.to_string())? {
            return Err("Main window remained visible after hide".to_string());
        }
    }
    if let Some(state) = app.try_state::<crate::insert_session::ShortcutGlobalState>() {
        crate::insert_session::end_main_window_input_flow(state.inner())?;
    }
    activate_menu_bar_mode(app);
    Ok(())
}

pub fn show_main_window_full<R: Runtime>(app: &AppHandle<R>) {
    capture_target_application_before_window_show(app);
    activate_window_mode(app);
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
    activate_app(app);
}

/// Capture the current foreground window into `target_application` before the
/// PressInsert window is brought to the foreground.
///
/// Without this, any window-show path that bypasses `show_insert_window`
/// (tray-icon click, tray "toggle" menu, single-instance reopen) would leave
/// `target_application` unset. Subsequent Quick Insert or multi-token insert
/// would have no paste target to restore focus to, causing content to be
/// pasted into an arbitrary window — or into the PressInsert window itself
/// after it is hidden by `prepare_main_window_insert`.
#[cfg(any(windows, target_os = "macos"))]
fn capture_target_application_before_window_show<R: Runtime>(app: &AppHandle<R>) {
    use tauri::Manager;
    if let Some(state) = app.try_state::<crate::insert_session::ShortcutGlobalState>() {
        crate::shortcut::capture_target_application(state.inner(), "[show_main_window_full]");
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
fn capture_target_application_before_window_show<R: Runtime>(_app: &AppHandle<R>) {}

// ── macOS Permission Wait ──

#[cfg(target_os = "macos")]
pub fn wait_for_app_activation<R: Runtime>(app: &AppHandle<R>) {
    let (tx, rx) = std::sync::mpsc::channel();
    let _ = app.run_on_main_thread(move || {
        unsafe { activate_ns_app() };
        let _ = tx.send(());
    });
    let _ = rx.recv_timeout(Duration::from_millis(800));
    std::thread::sleep(Duration::from_millis(150));
}
// NSApplication.activateIgnoringOtherApps is a macOS-only API;
// other platforms have no portable equivalent, so this is a no-op implementation.
#[cfg(not(target_os = "macos"))]
pub fn wait_for_app_activation<R: Runtime>(_app: &AppHandle<R>) {}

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
