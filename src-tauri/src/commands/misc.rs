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
    coord.set_shortcut_recording_active(active);
}

#[tauri::command]
pub fn get_windows_ime_status() -> WindowsImeStatus {
    crate::windows_ime_profile::get_windows_ime_status()
}

#[tauri::command]
pub fn list_microphone_devices() -> Result<Vec<crate::recorder::MicrophoneDevice>, String> {
    crate::recorder::list_input_devices().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn start_microphone_level_monitor(
    app: AppHandle,
    device_name: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<MicrophoneMonitorState>();
        if let Some(existing) = state.lock().take() {
            existing.stop();
        }

        let selected = device_name.trim().to_string();
        let microphone_device_name = if selected.is_empty() {
            None
        } else {
            Some(selected)
        };
        let consumer: Arc<dyn AudioConsumer> = Arc::new(LevelProbeConsumer);
        let level_app = app.clone();
        let level_handler: Arc<dyn Fn(f32) + Send + Sync> = Arc::new(move |level| {
            let _ = level_app.emit(crate::events::MICROPHONE_LEVEL, serde_json::json!({ "level": level }));
        });
        let (recorder, _runtime_errors, _archive_active) =
            Recorder::start(microphone_device_name, consumer, level_handler, None)
                .map_err(|e| e.to_string())?;
        *state.lock() = Some(recorder);
        Ok(())
    })
    .await
    .map_err(|e| format!("start microphone monitor task failed: {e}"))?
}

#[tauri::command]
pub async fn stop_microphone_level_monitor(app: AppHandle) {
    let _ = tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<MicrophoneMonitorState>();
        let recorder = state.lock().take();
        if let Some(recorder) = recorder {
            recorder.stop();
        }
    })
    .await;
}

/// Copy the current session's press-insert.log to a user-selected location
/// (frontend uses plugin-dialog to get target_path).
/// Path comes from lib::log_dir_path() — mac: ~/Library/Logs/PressInsert/press_insert.log,
/// windows: %LOCALAPPDATA%\PressInsert\Logs\press_insert.log.
#[tauri::command]
pub fn export_error_log(target_path: String) -> Result<(), String> {
    let safe_path = crate::file_utils::validate_user_path(&target_path, false)?;
    crate::file_utils::require_extension(&safe_path, &["log", "txt"])?;
    let src = crate::log_dir_path().join("press_insert.log");
    if !src.exists() {
        return Err(format!("Log file does not exist: {}", src.display()));
    }
    std::fs::copy(&src, &safe_path)
        .map(|_| ())
        .map_err(|e| format!("Failed to copy log: {}", e))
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

// ─────────────────────────── unused but exported (silences dead_code) ───────────────────────────

#[allow(dead_code)]
fn _ensure_snapshot_used(_: CredentialsSnapshot) {}
