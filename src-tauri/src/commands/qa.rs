use super::*;

#[tauri::command]
pub fn get_qa_hotkey_label(coord: CoordinatorState<'_>) -> String {
    coord.qa_hotkey_label()
}

/// Set QA hotkey and hot-reload the monitor.
#[tauri::command]
pub fn set_qa_hotkey(
    coord: CoordinatorState<'_>,
    binding: ShortcutBinding,
) -> Result<(), PressInsertError> {
    crate::shortcut_binding::validate_binding(&binding)
        .map_err(|e| PressInsertError::Internal(e.to_string()))?;
    reject_bare_shift_dictation_shortcut(&binding)?;
    let mut prefs = coord.prefs().get();
    prefs.qa_hotkey = binding;
    reject_hotkey_collisions(&prefs)?;
    coord
        .prefs()
        .set(prefs)
        .map_err(|e| PressInsertError::Internal(e.to_string()))?;
    coord.update_qa_hotkey_binding();
    Ok(())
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
