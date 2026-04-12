use tauri::AppHandle;

#[cfg(any(target_os = "macos", windows))]
use tauri_plugin_autostart::ManagerExt;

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

#[tauri::command]
pub async fn set_autostart_enabled(app_handle: AppHandle, enabled: bool) -> Result<bool, String> {
    #[cfg(any(target_os = "macos", windows))]
    {
        let autolaunch = app_handle.autolaunch();
        if enabled {
            autolaunch.enable().map_err(|error| error.to_string())?;
        } else {
            autolaunch.disable().map_err(|error| error.to_string())?;
        }
        autolaunch.is_enabled().map_err(|error| error.to_string())
    }

    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = app_handle;
        let _ = enabled;
        Err("Autostart is not supported on this platform".to_string())
    }
}
