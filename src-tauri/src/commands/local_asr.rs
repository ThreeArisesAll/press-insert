//! Local ASR commands — storage configuration and model management.
//!
//! Remaining local ASR providers: Foundry Local Whisper, sherpa-onnx (Windows).

use super::*;

use crate::asr::local::FoundryLocalRuntime;
use crate::asr::local::sherpa_download::SherpaDownloadManager;
use crate::asr::local::SherpaOnnxRuntime;

fn non_empty_string(value: String) -> Option<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() { None } else { Some(trimmed.to_string()) }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAsrStorageSettings {
    pub is_default: bool,
    pub models_base_dir: Option<String>,
    pub models_root_dir: String,
}

fn same_path_for_command(left: &std::path::PathBuf, right: &std::path::PathBuf) -> bool {
    match (left.canonicalize(), right.canonicalize()) {
        (Ok(left), Ok(right)) => left == right,
        _ => false,
    }
}

#[tauri::command]
pub fn local_asr_get_settings(coord: CoordinatorState<'_>) -> serde_json::Value {
    let prefs = coord.prefs().get();
    let models_base_dir = non_empty_string(prefs.local_asr_models_base_dir.clone());
    let models_root_dir = crate::persistence::models_root_for_base_dir(models_base_dir.as_deref())
        .map(|path| path.display().to_string())
        .unwrap_or_default();
    serde_json::json!({
        "providerId": "",
        "activeModel": "",
        "mirror": "",
        "modelsBaseDir": models_base_dir,
        "modelsRootDir": models_root_dir,
        "engineAvailable": false,
    })
}

#[tauri::command]
pub fn local_asr_storage_settings(
    coord: CoordinatorState<'_>,
) -> Result<LocalAsrStorageSettings, String> {
    let prefs = coord.prefs().get();
    let models_base_dir = non_empty_string(prefs.local_asr_models_base_dir.clone());
    let models_root_dir = crate::persistence::models_root_for_base_dir(models_base_dir.as_deref())
        .map_err(|e| format!("{e:#}"))?
        .display()
        .to_string();
    Ok(LocalAsrStorageSettings {
        is_default: models_base_dir.is_none(),
        models_base_dir,
        models_root_dir,
    })
}

#[tauri::command]
pub async fn local_asr_set_models_base_dir(
    coord: CoordinatorState<'_>,
    foundry_runtime: State<'_, Arc<FoundryLocalRuntime>>,
    sherpa_manager: State<'_, Arc<SherpaDownloadManager>>,
    sherpa_runtime: State<'_, Arc<SherpaOnnxRuntime>>,
    models_base_dir: Option<String>,
) -> Result<LocalAsrStorageSettings, String> {
    let next_base_dir = models_base_dir
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);
    let new_root = crate::persistence::validate_models_base_dir(next_base_dir.as_deref())
        .map_err(|e| format!("{e:#}"))?;

    let prefs = coord.prefs().get();
    let current_base_dir = non_empty_string(prefs.local_asr_models_base_dir.clone());
    let old_root = crate::persistence::models_root_for_base_dir(current_base_dir.as_deref())
        .map_err(|e| format!("{e:#}"))?;
    let same_root = same_path_for_command(&old_root, &new_root);
    if same_root && current_base_dir == next_base_dir {
        return local_asr_storage_settings(coord);
    }
    if !same_root && foundry_runtime.storage_configuration_locked() {
        return Err(
            "Foundry Local has already been initialized in this app session; restart before changing the model storage location"
                .to_string(),
        );
    }

    quiesce_local_asr_storage_users(
        coord.inner(),
        foundry_runtime.inner(),
        sherpa_manager.inner(),
        sherpa_runtime.inner(),
    ).await?;

    let prefs = coord.prefs().get();
    let current_base_dir = non_empty_string(prefs.local_asr_models_base_dir.clone());
    let old_root = crate::persistence::models_root_for_base_dir(current_base_dir.as_deref())
        .map_err(|e| format!("{e:#}"))?;
    if same_path_for_command(&old_root, &new_root) {
        let mut prefs = coord.prefs().get();
        prefs.local_asr_models_base_dir = next_base_dir.unwrap_or_default();
        coord.prefs().set(prefs).map_err(|e| e.to_string())?;
        return local_asr_storage_settings(coord);
    }
    crate::persistence::migrate_models_root(&old_root, &new_root)
        .map_err(|e| format!("{e:#}"))?;

    let mut prefs = coord.prefs().get();
    prefs.local_asr_models_base_dir = next_base_dir.unwrap_or_default();
    coord.prefs().set(prefs).map_err(|e| e.to_string())?;
    local_asr_storage_settings(coord)
}

async fn quiesce_local_asr_storage_users(
    _coord: &Arc<Coordinator>,
    foundry_runtime: &Arc<FoundryLocalRuntime>,
    sherpa_manager: &Arc<SherpaDownloadManager>,
    sherpa_runtime: &Arc<SherpaOnnxRuntime>,
) -> Result<(), String> {
    for model in crate::asr::local::sherpa::MODELS {
        sherpa_manager.cancel(model.alias);
    }
    foundry_runtime.request_cancel_prepare();
    sherpa_runtime.request_cancel_prepare();
    foundry_runtime
        .release_now()
        .await
        .map_err(|e| format!("{e:#}"))?;
    sherpa_runtime
        .release_now()
        .await
        .map_err(|e| format!("{e:#}"))?;

    for _ in 0..50 {
        let sherpa_active = crate::asr::local::sherpa::MODELS
            .iter()
            .any(|model| sherpa_manager.is_active(model.alias));
        if !sherpa_active {
            return Ok(());
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    Err("local ASR downloads are still stopping; retry after cancellation finishes".to_string())
}

#[tauri::command]
pub fn local_asr_reveal_models_root(coord: CoordinatorState<'_>) -> Result<(), String> {
    let prefs = coord.prefs().get();
    let base_dir = non_empty_string(prefs.local_asr_models_base_dir);
    let dir = crate::persistence::models_root_for_base_dir(base_dir.as_deref())
        .map_err(|e| format!("{e:#}"))?;
    open_path_in_file_manager(&dir)
}
