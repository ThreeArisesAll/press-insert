use super::*;

#[tauri::command]
pub async fn stop_dictation(coord: CoordinatorState<'_>) -> Result<(), PressInsertError> {
    crate::voice_input::ensure_available()?;
    Ok(coord.stop_dictation().await?)
}

#[tauri::command]
pub fn cancel_dictation(coord: CoordinatorState<'_>) {
    if crate::voice_input::ensure_available().is_err() {
        return;
    }
    coord.cancel_dictation();
}

#[cfg(debug_assertions)]
#[tauri::command]
pub async fn inject_hotkey_click_for_dev(
    coord: CoordinatorState<'_>,
) -> Result<(), PressInsertError> {
    crate::voice_input::ensure_available()?;
    Ok(coord.inject_hotkey_click_for_dev().await?)
}
