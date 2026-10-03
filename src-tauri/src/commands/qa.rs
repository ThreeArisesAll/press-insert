use super::*;

#[tauri::command]
pub fn get_qa_hotkey_label(coord: CoordinatorState<'_>) -> String {
    coord.qa_hotkey_label()
}

/// User clicks ✕ or presses Esc to dismiss the QA popup.
/// Keep QA event publication on runtime workers like hotkey and recording
/// callbacks; inline main-thread emission can overtake their queued events.
#[tauri::command]
pub async fn qa_window_dismiss(coord: CoordinatorState<'_>) -> Result<(), PressInsertError> {
    coord.qa_window_dismiss();
    Ok(())
}

/// User clicks 📌 to toggle pin. When pinned=true, the popup will not auto-hide.
#[tauri::command]
pub fn qa_window_pin(coord: CoordinatorState<'_>, pinned: bool) {
    coord.qa_window_pin(pinned);
}
