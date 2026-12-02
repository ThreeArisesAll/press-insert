use super::*;

#[tauri::command]
pub fn validate_shortcut_binding(binding: ShortcutBinding) -> Result<(), PressInsertError> {
    crate::voice_input::ensure_available()?;
    crate::shortcut_binding::validate_binding(&binding)
        .map_err(|e| PressInsertError::Internal(e.to_string()))
}

pub(crate) fn reject_bare_shift_dictation_shortcut(
    binding: &ShortcutBinding,
) -> Result<(), String> {
    if crate::shortcut_binding::is_bare_shift(binding) {
        return Err(
            "Shift single key can currently only be used for the translation hotkey".into(),
        );
    }
    Ok(())
}

pub(crate) fn reject_dictation_qa_hotkey_overlap(
    dictation: &ShortcutBinding,
    qa: &ShortcutBinding,
) -> Result<(), String> {
    reject_hotkey_overlap(
        dictation,
        qa,
        "QA hotkey cannot be the same as the dictation hotkey",
    )
}

fn reject_hotkey_overlap(
    left: &ShortcutBinding,
    right: &ShortcutBinding,
    message: &'static str,
) -> Result<(), String> {
    if shortcut_bindings_overlap(left, right) {
        return Err(message.into());
    }
    Ok(())
}

pub(crate) fn reject_hotkey_collisions(prefs: &UserPreferences) -> Result<(), String> {
    reject_dictation_qa_hotkey_overlap(&prefs.dictation_hotkey, &prefs.qa_hotkey)?;
    reject_qa_translation_hotkey_overlap(&prefs.qa_hotkey, &prefs.translation_hotkey)?;
    reject_dictation_translation_hotkey_overlap(
        &prefs.dictation_hotkey,
        &prefs.translation_hotkey,
    )?;
    Ok(())
}

pub(crate) fn reject_dictation_translation_hotkey_overlap(
    dictation: &ShortcutBinding,
    translation: &ShortcutBinding,
) -> Result<(), String> {
    reject_hotkey_overlap(
        dictation,
        translation,
        "Translation hotkey cannot be the same as the dictation hotkey",
    )
}

pub(crate) fn reject_qa_translation_hotkey_overlap(
    qa: &ShortcutBinding,
    translation: &ShortcutBinding,
) -> Result<(), String> {
    reject_hotkey_overlap(
        qa,
        translation,
        "Translation hotkey cannot be the same as the QA hotkey",
    )
}

fn shortcut_bindings_overlap(left: &ShortcutBinding, right: &ShortcutBinding) -> bool {
    use crate::shortcut_binding::ResolvedShortcut;

    let (Ok(left), Ok(right)) = (
        crate::shortcut_binding::resolve_binding(left),
        crate::shortcut_binding::resolve_binding(right),
    ) else {
        return false;
    };
    !matches!(left, ResolvedShortcut::Disabled) && left == right
}
