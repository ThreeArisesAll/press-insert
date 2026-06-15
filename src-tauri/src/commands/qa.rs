use super::*;

#[tauri::command]
pub fn get_qa_hotkey_label(coord: CoordinatorState<'_>) -> String {
    coord.qa_hotkey_label()
}

/// Set QA hotkey and hot-reload the monitor.
/// Fields passed as `None` are not supported here — when the frontend passes
/// `binding == null`, use the "disable" approach below (set prefs.qa_hotkey = None).
#[tauri::command]
pub fn set_qa_hotkey(
    coord: CoordinatorState<'_>,
    binding: Option<ShortcutBinding>,
) -> Result<(), String> {
    if let Some(binding) = binding.as_ref() {
        crate::shortcut_binding::validate_binding(binding).map_err(|e| e.to_string())?;
        if binding.modifiers.is_empty() && binding.primary.eq_ignore_ascii_case("shift") {
            return Err("Shift 单键目前只能用于翻译快捷键".into());
        }
    }
    let mut prefs = coord.prefs().get();
    if let Some(binding) = binding.as_ref() {
        reject_dictation_qa_hotkey_overlap(&prefs.dictation_hotkey, binding)?;
        reject_qa_translation_hotkey_overlap(binding, &prefs.translation_hotkey)?;
        if let Some(switch_style) = prefs.switch_style_hotkey.as_ref() {
            reject_qa_switch_style_hotkey_overlap(binding, switch_style)?;
        }
        if let Some(open_app) = prefs.open_app_hotkey.as_ref() {
            reject_qa_open_app_hotkey_overlap(binding, open_app)?;
        }
    }
    prefs.qa_hotkey = binding;
    coord.prefs().set(prefs).map_err(|e| e.to_string())?;
    coord.update_qa_hotkey_binding();
    Ok(())
}

/// User clicks ✕ or presses Esc to dismiss the QA popup.
#[tauri::command]
pub fn qa_window_dismiss(coord: CoordinatorState<'_>) {
    coord.qa_window_dismiss();
}

/// User clicks 📌 to toggle pin. When pinned=true, the popup will not auto-hide.
#[tauri::command]
pub fn qa_window_pin(coord: CoordinatorState<'_>, pinned: bool) {
    coord.qa_window_pin(pinned);
}

/// User clicks ✕ or presses Esc to dismiss the PressInsert Computer Use popup.
#[tauri::command]
pub fn computer_use_window_dismiss(coord: CoordinatorState<'_>) {
    coord.computer_use_window_dismiss();
}

/// Frontend measures height after content layout and passes it back; backend clamps and
/// repositions the popup with bottom-anchor.
#[tauri::command]
pub fn computer_use_window_resize(coord: CoordinatorState<'_>, height: f64) {
    coord.computer_use_window_resize(height);
}

/// Inline approval card Approve/Deny receipt. Token is associated with the pending intercept action.
#[tauri::command]
pub fn computer_use_approve(coord: CoordinatorState<'_>, token: String, approved: bool) {
    coord.computer_use_approve(&token, approved);
}
