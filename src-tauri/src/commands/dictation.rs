use super::*;

#[tauri::command]
pub async fn stop_dictation(coord: CoordinatorState<'_>) -> Result<(), PressInsertError> {
    Ok(coord.stop_dictation().await?)
}

#[tauri::command]
pub fn cancel_dictation(coord: CoordinatorState<'_>) {
    coord.cancel_dictation();
}

#[cfg(debug_assertions)]
#[tauri::command]
pub async fn inject_hotkey_click_for_dev(
    coord: CoordinatorState<'_>,
) -> Result<(), PressInsertError> {
    Ok(coord.inject_hotkey_click_for_dev().await?)
}
