use super::*;

#[tauri::command]
pub fn list_history(
    coord: CoordinatorState<'_>,
) -> Result<Vec<DictationSession>, PressInsertError> {
    crate::voice_input::ensure_available()?;
    coord
        .history()
        .list()
        .map_err(|e| PressInsertError::Internal(e.to_string()))
}

#[tauri::command]
pub fn delete_history_entry(
    coord: CoordinatorState<'_>,
    id: String,
) -> Result<(), PressInsertError> {
    crate::voice_input::ensure_available()?;
    coord
        .history()
        .delete(&id)
        .map_err(|e| PressInsertError::Internal(e.to_string()))
}

#[tauri::command]
pub fn clear_history(coord: CoordinatorState<'_>) -> Result<(), PressInsertError> {
    crate::voice_input::ensure_available()?;
    coord
        .history()
        .clear()
        .map_err(|e| PressInsertError::Internal(e.to_string()))
}

/// Read raw microphone wav bytes for a session (`<data_dir>/recordings/<session_id>.wav`).
/// session_id is UUID-v4 validated (whitelist) to prevent path traversal at the IPC boundary.
#[tauri::command]
pub async fn read_audio_recording(session_id: String) -> Result<Vec<u8>, PressInsertError> {
    crate::voice_input::ensure_available()?;
    if !is_valid_session_id(&session_id) {
        return Err(PressInsertError::Validation {
            message: "invalid session id".into(),
        });
    }
    let path = crate::persistence::recording_path_for_session(&session_id)
        .map_err(|e| PressInsertError::Internal(e.to_string()))?;
    // ponytail: no exists() pre-check — EAFP. tokio::fs::read returns NotFound, mapped to the
    // same "recording not found" error. Eliminates the TOCTOU race entirely.
    tokio::fs::read(&path).await.map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            PressInsertError::NotFound {
                resource: "recording".into(),
                id: session_id,
            }
        } else {
            PressInsertError::Io(e)
        }
    })
}
