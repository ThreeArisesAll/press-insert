use super::*;

#[tauri::command]
pub async fn start_dictation(coord: CoordinatorState<'_>) -> Result<(), PressInsertError> {
    Ok(coord.start_dictation().await?)
}

#[tauri::command]
pub async fn stop_dictation(coord: CoordinatorState<'_>) -> Result<(), PressInsertError> {
    Ok(coord.stop_dictation().await?)
}

#[tauri::command]
pub fn cancel_dictation(coord: CoordinatorState<'_>) {
    coord.cancel_dictation();
}

#[tauri::command]
pub async fn handle_window_hotkey_event(
    coord: CoordinatorState<'_>,
    event_type: String,
    key: String,
    code: String,
    repeat: bool,
) -> Result<(), PressInsertError> {
    Ok(coord
        .handle_window_hotkey_event(event_type, key, code, repeat)
        .await?)
}

#[cfg(debug_assertions)]
#[tauri::command]
pub async fn inject_hotkey_click_for_dev(
    coord: CoordinatorState<'_>,
) -> Result<(), PressInsertError> {
    Ok(coord.inject_hotkey_click_for_dev().await?)
}

#[tauri::command]
pub async fn repolish(
    coord: CoordinatorState<'_>,
    raw_text: String,
    mode: PolishMode,
) -> Result<String, PressInsertError> {
    Ok(coord.repolish(raw_text, mode).await?)
}
