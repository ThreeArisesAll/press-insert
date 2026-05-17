use tauri::AppHandle;

#[cfg(any(target_os = "macos", windows))]
use tauri_plugin_autostart::ManagerExt;

/// Check whether autostart-on-login is currently enabled.
///
/// Supported on macOS and Windows. Always returns `Ok(false)` on other platforms.
#[tauri::command]
pub async fn is_autostart_enabled(app_handle: AppHandle) -> Result<bool, String> {
    #[cfg(any(target_os = "macos", windows))]
    {
        app_handle
            .autolaunch()
            .is_enabled()
            .map_err(|error| error.to_string())
    }

    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = app_handle;
        Ok(false)
    }
}

/// Enable or disable autostart-on-login, returning the resulting state.
///
/// Supported on macOS and Windows. Returns an error on other platforms.
#[tauri::command]
pub async fn set_autostart_enabled(app_handle: AppHandle, enabled: bool) -> Result<bool, String> {
    #[cfg(any(target_os = "macos", windows))]
    {
        let autolaunch = app_handle.autolaunch();
        let result = if enabled {
            autolaunch.enable()
        } else {
            autolaunch.disable()
        };
        result.map_err(|error| error.to_string())?;
        Ok(enabled)
    }

    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = app_handle;
        let _ = enabled;
        Err("Autostart is not supported on this platform".to_string())
    }
}
