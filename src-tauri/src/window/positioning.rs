//! Capsule and QA window positioning algorithms.
//!
//! Provides logical-to-physical monitor frame conversion and bottom-center
//! placement helpers shared by the capsule and QA floating windows.

use tauri::{LogicalPosition, LogicalSize};

/// Logical (DPI-independent) monitor frame used for window placement math.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct LogicalMonitorFrame {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

/// Convert a physical monitor rect + DPI scale to logical coordinates.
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

/// Bottom-center (x, y) for a window of the given size, offset from the
/// bottom of the monitor frame by `bottom_offset`.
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

/// Bottom-center (x, y) using *visual* height and padding instead of the
/// window's full height — used by the capsule whose transparent margins
/// make the logical height differ from the visible pill height.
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

/// Physical monitor rect + DPI scale for the foreground window's monitor.
///
/// Used by `capsule_layout_snapshot` on Windows to position the capsule on the
/// same monitor as the app being typed in, rather than the app's own monitor.
#[cfg(target_os = "windows")]
pub(crate) struct ForegroundMonitorInfo {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
    pub scale: f64,
}

#[cfg(target_os = "windows")]
pub(crate) fn foreground_window_monitor() -> Option<ForegroundMonitorInfo> {
    use windows::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    use windows::Win32::UI::HiDpi::GetDpiForWindow;
    use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;

    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.0.is_null() {
            return None;
        }
        let monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        if monitor.is_invalid() {
            return None;
        }
        let mut mi = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if !GetMonitorInfoW(monitor, &mut mi as *mut MONITORINFO).as_bool() {
            return None;
        }
        let dpi = GetDpiForWindow(hwnd);
        let scale = (dpi as f64 / 96.0).max(0.1);
        Some(ForegroundMonitorInfo {
            left: mi.rcMonitor.left,
            top: mi.rcMonitor.top,
            right: mi.rcMonitor.right,
            bottom: mi.rcMonitor.bottom,
            scale,
        })
    }
}

// ── Capsule-specific helpers ──

/// Visible height of the capsule pill (excluding transparent margins).
pub(crate) fn capsule_visual_height() -> f64 {
    #[cfg(target_os = "windows")]
    {
        52.0
    }
    #[cfg(not(target_os = "windows"))]
    {
        96.0
    }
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

/// Position the capsule floating window at bottom-center of its monitor.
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
        capsule_visual_height(),
        80.0,
        bounds.bottom_inset,
    );
    window.set_position(LogicalPosition::new(x, y))?;
    Ok(())
}
