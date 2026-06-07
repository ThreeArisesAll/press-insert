use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub(crate) struct PersistedWindowGeometry {
    pub(crate) x: i32,
    pub(crate) y: i32,
    pub(crate) width: u32,
    pub(crate) height: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct MonitorBounds {
    pub(crate) x: i32,
    pub(crate) y: i32,
    pub(crate) width: u32,
    pub(crate) height: u32,
}

const WINDOW_GEOMETRY_SETTING_KEY: &str = "window_geometry";

pub(crate) fn parse_persisted_window_geometry(value: &str) -> Option<PersistedWindowGeometry> {
    serde_json::from_str::<PersistedWindowGeometry>(value).ok()
}

fn capture_window_geometry(window: &WebviewWindow) -> Result<PersistedWindowGeometry, String> {
    let position = window.outer_position().map_err(|e| e.to_string())?;
    let size = window.outer_size().map_err(|e| e.to_string())?;

    Ok(PersistedWindowGeometry {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
    })
}

pub(crate) fn get_monitor_bounds(window: &WebviewWindow) -> Result<Vec<MonitorBounds>, String> {
    window
        .available_monitors()
        .map_err(|e| e.to_string())?
        .into_iter()
        .map(|monitor| {
            let position = monitor.position();
            let size = monitor.size();
            Ok(MonitorBounds {
                x: position.x,
                y: position.y,
                width: size.width,
                height: size.height,
            })
        })
        .collect()
}

pub(crate) fn is_window_geometry_within_monitor(
    geometry: &PersistedWindowGeometry,
    monitor: &MonitorBounds,
) -> bool {
    if geometry.width == 0 || geometry.height == 0 || monitor.width == 0 || monitor.height == 0 {
        return false;
    }

    let right = geometry.x as i64 + geometry.width as i64;
    let bottom = geometry.y as i64 + geometry.height as i64;
    let monitor_right = monitor.x as i64 + monitor.width as i64;
    let monitor_bottom = monitor.y as i64 + monitor.height as i64;

    geometry.x as i64 >= monitor.x as i64
        && geometry.y as i64 >= monitor.y as i64
        && right <= monitor_right
        && bottom <= monitor_bottom
}

pub(crate) fn should_restore_window_geometry(
    geometry: &PersistedWindowGeometry,
    monitors: &[MonitorBounds],
) -> bool {
    monitors
        .iter()
        .any(|monitor| is_window_geometry_within_monitor(geometry, monitor))
}

pub(crate) fn restore_window_geometry(
    window: &WebviewWindow,
    geometry: &PersistedWindowGeometry,
) -> Result<(), String> {
    window
        .set_size(PhysicalSize::new(geometry.width, geometry.height))
        .map_err(|e| e.to_string())?;
    window
        .set_position(PhysicalPosition::new(geometry.x, geometry.y))
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub(crate) fn get_saved_window_geometry(
    app_handle: &AppHandle,
) -> Result<Option<PersistedWindowGeometry>, String> {
    crate::services::get_setting(app_handle, WINDOW_GEOMETRY_SETTING_KEY)
        .map(|value| value.as_deref().and_then(parse_persisted_window_geometry))
}

pub fn persist_main_window_geometry(app_handle: &AppHandle) -> Result<(), String> {
    let Some(window) = app_handle.get_webview_window("main") else {
        return Ok(());
    };

    let geometry = capture_window_geometry(&window)?;
    let serialized = serde_json::to_string(&geometry).map_err(|e| e.to_string())?;

    crate::services::set_setting(app_handle, WINDOW_GEOMETRY_SETTING_KEY, &serialized)?;

    Ok(())
}
