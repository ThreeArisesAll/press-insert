use super::settings::edit_style_preferences;
use super::*;

pub(crate) async fn activate_style_pack_by_id(
    coord: Arc<Coordinator>,
    app: AppHandle,
    id: String,
) -> Result<StylePack, PressInsertError> {
    crate::voice_input::ensure_available()?;
    let (accepted, mut pack) = edit_style_preferences(coord, app, move |coord, active_id| {
        let pack = coord.style_packs().get(&id).map_err(|e| e.to_string())?;
        if !pack.enabled {
            coord
                .style_packs()
                .set_enabled(&id, true)
                .map_err(|e| e.to_string())?;
        }
        *active_id = id.clone();
        coord.style_packs().get(&id).map_err(|e| e.to_string())
    })
    .await?;
    pack.active = pack.id == accepted.prefs.active_style_pack_id;
    Ok(pack)
}

pub(crate) async fn activate_builtin_style_mode(
    coord: Arc<Coordinator>,
    app: AppHandle,
    mode: PolishMode,
) -> Result<(), PressInsertError> {
    crate::voice_input::ensure_available()?;
    activate_style_pack_by_id(coord, app, builtin_style_pack_id(mode).to_string()).await?;
    Ok(())
}

#[tauri::command]
pub async fn list_style_packs(
    coord: CoordinatorState<'_>,
) -> Result<Vec<StylePack>, PressInsertError> {
    crate::voice_input::ensure_available()?;
    let coord = coord.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _commit = coord.prefs().lock_updates();
        let prefs = coord.prefs().get();
        coord
            .style_packs()
            .list_with_active(&prefs.active_style_pack_id)
            .map_err(|error| PressInsertError::Internal(error.to_string()))
    })
    .await
    .map_err(|error| PressInsertError::Internal(error.to_string()))?
}

#[tauri::command]
pub async fn create_style_pack_from_template(
    coord: CoordinatorState<'_>,
    app: AppHandle,
    template: StylePack,
) -> Result<StylePack, PressInsertError> {
    crate::voice_input::ensure_available()?;
    let (accepted, mut created) =
        edit_style_preferences(coord.inner().clone(), app, move |coord, _| {
            coord
                .style_packs()
                .create_from_template(template)
                .map_err(|e| e.to_string())
        })
        .await?;
    created.active = created.id == accepted.prefs.active_style_pack_id;
    Ok(created)
}

#[tauri::command]
pub async fn save_style_pack(
    coord: CoordinatorState<'_>,
    app: AppHandle,
    style_pack: StylePack,
) -> Result<StylePack, PressInsertError> {
    crate::voice_input::ensure_available()?;
    let (accepted, mut saved) =
        edit_style_preferences(coord.inner().clone(), app, move |coord, _| {
            coord
                .style_packs()
                .upsert(style_pack)
                .map_err(|e| e.to_string())
        })
        .await?;
    saved.active = saved.id == accepted.prefs.active_style_pack_id;
    Ok(saved)
}

#[tauri::command]
pub fn preview_style_pack_runtime(
    coord: CoordinatorState<'_>,
    style_pack: StylePack,
) -> Result<StylePackRuntimeDiagnostics, PressInsertError> {
    crate::voice_input::ensure_available()?;
    Ok(coord.preview_style_pack_runtime(&style_pack))
}

#[tauri::command]
pub async fn set_active_style_pack(
    coord: CoordinatorState<'_>,
    app: AppHandle,
    id: String,
) -> Result<StylePack, PressInsertError> {
    crate::voice_input::ensure_available()?;
    activate_style_pack_by_id(coord.inner().clone(), app, id).await
}

#[tauri::command]
pub async fn set_style_pack_enabled(
    coord: CoordinatorState<'_>,
    app: AppHandle,
    id: String,
    enabled: bool,
) -> Result<Vec<StylePack>, PressInsertError> {
    crate::voice_input::ensure_available()?;
    let (accepted, mut packs) =
        edit_style_preferences(coord.inner().clone(), app, move |coord, active_id| {
            coord
                .style_packs()
                .set_enabled(&id, enabled)
                .map_err(|e| e.to_string())?;
            if !enabled && *active_id == id {
                *active_id = default_active_style_pack_id();
            }
            coord
                .style_packs()
                .list()
                .map_err(|error| error.to_string())
        })
        .await?;
    for pack in &mut packs {
        pack.active = pack.id == accepted.prefs.active_style_pack_id;
    }
    Ok(packs)
}

#[tauri::command]
pub async fn reset_builtin_style_pack(
    coord: CoordinatorState<'_>,
    app: AppHandle,
    id: String,
) -> Result<StylePack, PressInsertError> {
    crate::voice_input::ensure_available()?;
    let (accepted, mut saved) =
        edit_style_preferences(coord.inner().clone(), app, move |coord, _| {
            coord
                .style_packs()
                .reset_builtin(&id)
                .map_err(|e| e.to_string())
        })
        .await?;
    saved.active = saved.id == accepted.prefs.active_style_pack_id;
    Ok(saved)
}

#[tauri::command]
pub async fn delete_style_pack(
    coord: CoordinatorState<'_>,
    app: AppHandle,
    id: String,
) -> Result<(), PressInsertError> {
    crate::voice_input::ensure_available()?;
    edit_style_preferences(coord.inner().clone(), app, move |coord, active_id| {
        coord
            .style_packs()
            .remove_custom(&id)
            .map_err(|e| e.to_string())?;
        if *active_id == id {
            *active_id = default_active_style_pack_id();
        }
        Ok(())
    })
    .await?;
    Ok(())
}

#[tauri::command]
pub async fn import_style_pack_from_zip(
    coord: CoordinatorState<'_>,
    app: AppHandle,
    zip_path: String,
) -> Result<StylePack, PressInsertError> {
    crate::voice_input::ensure_available()?;
    let safe_path = crate::file_utils::validate_user_path(&zip_path, true)?;
    crate::file_utils::require_extension(&safe_path, &["zip"])?;
    let (accepted, mut imported) =
        edit_style_preferences(coord.inner().clone(), app, move |coord, _| {
            coord
                .style_packs()
                .import_from_zip(&safe_path)
                .map_err(|e| e.to_string())
        })
        .await?;
    imported.active = imported.id == accepted.prefs.active_style_pack_id;
    Ok(imported)
}

#[tauri::command]
pub async fn export_style_pack_to_zip(
    coord: CoordinatorState<'_>,
    id: String,
    target_path: String,
) -> Result<String, PressInsertError> {
    crate::voice_input::ensure_available()?;
    let safe_path = crate::file_utils::validate_user_path(&target_path, false)?;
    crate::file_utils::require_extension(&safe_path, &["zip"])?;
    let coord = coord.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _commit = coord.prefs().lock_updates();
        coord
            .style_packs()
            .export_to_zip(&id, &safe_path)
            .map_err(|e| PressInsertError::Internal(e.to_string()))?;
        Ok(safe_path.to_string_lossy().to_string())
    })
    .await
    .map_err(|error| PressInsertError::Internal(error.to_string()))?
}

#[tauri::command]
pub async fn set_default_polish_mode(
    coord: CoordinatorState<'_>,
    app: AppHandle,
    mode: PolishMode,
) -> Result<(), PressInsertError> {
    crate::voice_input::ensure_available()?;
    activate_builtin_style_mode(coord.inner().clone(), app, mode).await
}

#[tauri::command]
pub async fn set_style_enabled(
    coord: CoordinatorState<'_>,
    app: AppHandle,
    mode: PolishMode,
    enabled: bool,
) -> Result<(), PressInsertError> {
    crate::voice_input::ensure_available()?;
    set_style_pack_enabled(coord, app, builtin_style_pack_id(mode).to_string(), enabled).await?;
    Ok(())
}
