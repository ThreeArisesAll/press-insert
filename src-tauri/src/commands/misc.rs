use super::*;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkCheckResult {
    pub online: bool,
    pub latency_ms: Option<u64>,
}

#[tauri::command]
pub async fn check_network() -> NetworkCheckResult {
    let url = "https://www.apple.com/library/test/success.html";
    let start = std::time::Instant::now();
    match net::http()
        .get(url)
        .timeout(std::time::Duration::from_secs(8))
        .send()
        .await
    {
        Ok(_) => NetworkCheckResult {
            online: true,
            latency_ms: Some(start.elapsed().as_millis() as u64),
        },
        Err(_) => NetworkCheckResult {
            online: false,
            latency_ms: None,
        },
    }
}

#[tauri::command]
pub fn get_hotkey_status(coord: CoordinatorState<'_>) -> HotkeyStatus {
    coord.hotkey_status()
}

#[tauri::command]
pub fn get_hotkey_capability(coord: CoordinatorState<'_>) -> HotkeyCapability {
    coord.hotkey_capability()
}

#[tauri::command]
pub fn set_shortcut_recording_active(coord: CoordinatorState<'_>, active: bool) {
    if crate::voice_input::ensure_available().is_err() {
        return;
    }
    coord.set_shortcut_recording_active(active);
}

#[tauri::command]
pub fn get_windows_ime_status() -> WindowsImeStatus {
    crate::windows_ime_profile::get_windows_ime_status()
}

#[tauri::command]
pub fn list_microphone_devices() -> Result<Vec<crate::recorder::MicrophoneDevice>, PressInsertError>
{
    crate::voice_input::ensure_available()?;
    crate::recorder::list_input_devices().map_err(|e| PressInsertError::Internal(e.to_string()))
}

#[tauri::command]
pub async fn start_microphone_level_monitor(
    coord: CoordinatorState<'_>,
    device_name: String,
) -> Result<(), PressInsertError> {
    crate::voice_input::ensure_available()?;
    coord
        .start_microphone_level_monitor(device_name)
        .await
        .map_err(PressInsertError::Internal)
}

#[tauri::command]
pub async fn stop_microphone_level_monitor(
    coord: CoordinatorState<'_>,
) -> Result<(), PressInsertError> {
    crate::voice_input::ensure_available()?;
    coord
        .stop_microphone_level_monitor()
        .await
        .map_err(PressInsertError::Internal)
}

/// Single source of truth for video extension sets — frontend fetches this
/// at startup via `initVideoExtensions` so both sides never drift.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoExtensionConfig {
    pub canonical: Vec<&'static str>,
    pub playable: Vec<&'static str>,
}

#[tauri::command]
pub fn get_video_extension_config() -> VideoExtensionConfig {
    VideoExtensionConfig {
        canonical: crate::file_utils::CANONICAL_VIDEO_EXTENSIONS.to_vec(),
        playable: crate::file_utils::platform_supported_video_extensions().to_vec(),
    }
}
