use super::*;

#[tauri::command]
pub fn list_vocab(coord: CoordinatorState<'_>) -> Result<Vec<DictionaryEntry>, PressInsertError> {
    crate::voice_input::ensure_available()?;
    coord
        .vocab()
        .list()
        .map_err(|e| PressInsertError::Internal(e.to_string()))
}

#[tauri::command]
pub fn add_vocab(
    coord: CoordinatorState<'_>,
    phrase: String,
    note: Option<String>,
) -> Result<DictionaryEntry, PressInsertError> {
    crate::voice_input::ensure_available()?;
    coord
        .vocab()
        .add(phrase, note)
        .map_err(|e| PressInsertError::Internal(e.to_string()))
}

#[tauri::command]
pub fn remove_vocab(coord: CoordinatorState<'_>, id: String) -> Result<(), PressInsertError> {
    crate::voice_input::ensure_available()?;
    coord
        .vocab()
        .remove(&id)
        .map_err(|e| PressInsertError::Internal(e.to_string()))
}

#[tauri::command]
pub fn set_vocab_enabled(
    coord: CoordinatorState<'_>,
    id: String,
    enabled: bool,
) -> Result<(), PressInsertError> {
    crate::voice_input::ensure_available()?;
    coord
        .vocab()
        .set_enabled(&id, enabled)
        .map_err(|e| PressInsertError::Internal(e.to_string()))
}

#[tauri::command]
pub fn list_correction_rules(
    coord: CoordinatorState<'_>,
) -> Result<Vec<CorrectionRule>, PressInsertError> {
    crate::voice_input::ensure_available()?;
    coord
        .correction_rules()
        .list()
        .map_err(|e| PressInsertError::Internal(e.to_string()))
}

#[tauri::command]
pub fn add_correction_rule(
    coord: CoordinatorState<'_>,
    pattern: String,
    replacement: String,
) -> Result<CorrectionRule, PressInsertError> {
    crate::voice_input::ensure_available()?;
    coord
        .correction_rules()
        .add(pattern, replacement)
        .map_err(|e| PressInsertError::Internal(e.to_string()))
}

#[tauri::command]
pub fn remove_correction_rule(
    coord: CoordinatorState<'_>,
    id: String,
) -> Result<(), PressInsertError> {
    crate::voice_input::ensure_available()?;
    coord
        .correction_rules()
        .remove(&id)
        .map_err(|e| PressInsertError::Internal(e.to_string()))
}

#[tauri::command]
pub fn set_correction_rule_enabled(
    coord: CoordinatorState<'_>,
    id: String,
    enabled: bool,
) -> Result<(), PressInsertError> {
    crate::voice_input::ensure_available()?;
    coord
        .correction_rules()
        .set_enabled(&id, enabled)
        .map_err(|e| PressInsertError::Internal(e.to_string()))
}

#[tauri::command]
pub fn list_vocab_presets() -> Result<VocabPresetStore, PressInsertError> {
    crate::voice_input::ensure_available()?;
    crate::persistence::list_vocab_presets().map_err(|e| PressInsertError::Internal(e.to_string()))
}

#[tauri::command]
pub fn save_vocab_presets(store: VocabPresetStore) -> Result<(), PressInsertError> {
    crate::voice_input::ensure_available()?;
    crate::persistence::save_vocab_presets(&store)
        .map_err(|e| PressInsertError::Internal(e.to_string()))
}
