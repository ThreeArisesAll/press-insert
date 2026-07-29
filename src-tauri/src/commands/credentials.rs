use super::*;

#[tauri::command]
pub fn get_credentials() -> CredentialsStatus {
    let snap = CredentialsVault::snapshot();
    let active_asr_provider = CredentialsVault::get_active_asr();
    let active_llm_provider = CredentialsVault::get_active_llm();
    CredentialsStatus {
        asr_configured: asr_configured_for_provider(&active_asr_provider, &snap),
        llm_configured: llm_configured_for_provider(&active_llm_provider, &snap),
        active_asr_provider,
        active_llm_provider,
    }
}

fn volcengine_configured(snap: &CredentialsSnapshot) -> bool {
    configured(&snap.volcengine_app_key) && configured(&snap.volcengine_access_key)
}

pub(crate) fn asr_configured_for_provider(provider: &str, snap: &CredentialsSnapshot) -> bool {
    match provider {
        "volcengine" => volcengine_configured(snap),
        _ => {
            let effective = crate::provider_presets::asr_config(
                provider,
                snap.asr_endpoint.clone(),
                snap.asr_model.clone(),
            );
            effective.is_some()
                && (!crate::provider_presets::asr_requires_api_key(
                    provider,
                    snap.asr_endpoint.as_deref(),
                ) || configured(&snap.asr_api_key))
        }
    }
}

pub(crate) fn llm_configured_for_provider(provider: &str, snap: &CredentialsSnapshot) -> bool {
    if provider == CODEX_OAUTH_PROVIDER_ID {
        return CodexOAuthCredentials::load_default().is_ok();
    }
    let effective = crate::provider_presets::llm_config(
        provider,
        snap.ark_endpoint.clone(),
        snap.ark_model_id.clone(),
    );
    effective.is_some()
        && (!crate::provider_presets::llm_requires_api_key(provider, snap.ark_endpoint.as_deref())
            || configured(&snap.ark_api_key))
}

fn configured(field: &Option<String>) -> bool {
    field.as_ref().is_some_and(|s| !s.trim().is_empty())
}

#[tauri::command]
pub fn set_credential(
    window: Window,
    account: String,
    value: String,
    provider: String,
) -> Result<(), PressInsertError> {
    ensure_main_window(&window)?;
    let acc = parse_account(&account)?;
    ensure_provider(&provider)?;
    if value.is_empty() {
        CredentialsVault::remove_for_provider(acc, &provider)
            .map_err(|e| PressInsertError::Internal(e.to_string()))?;
    } else {
        CredentialsVault::set_for_provider(acc, &value, &provider)
            .map_err(|e| PressInsertError::Internal(e.to_string()))?;
    }
    let _ = window.emit(crate::events::CREDENTIALS_CHANGED, ());
    Ok(())
}

#[tauri::command]
pub fn read_credential(
    window: Window,
    account: String,
    provider: String,
) -> Result<Option<String>, PressInsertError> {
    ensure_main_window(&window)?;
    let acc = parse_account(&account)?;
    ensure_provider(&provider)?;
    CredentialsVault::get_for_provider(acc, &provider)
        .map_err(|e| PressInsertError::Internal(e.to_string()))
}

fn ensure_provider(provider: &str) -> Result<(), PressInsertError> {
    if provider.trim().is_empty() {
        Err(PressInsertError::Validation {
            message: "credential provider cannot be empty".into(),
        })
    } else {
        Ok(())
    }
}

fn ensure_main_window(window: &Window) -> Result<(), PressInsertError> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err(PressInsertError::PermissionDenied(
            "credential access is only allowed from the main window".into(),
        ))
    }
}

fn parse_account(s: &str) -> Result<CredentialAccount, PressInsertError> {
    // ponytail: reverse lookup of keyring_account() — auto-adapts when variants are added
    CredentialAccount::all()
        .iter()
        .find(|a| a.keyring_account() == s)
        .copied()
        .ok_or_else(|| PressInsertError::Validation {
            message: format!("unknown account: {s}"),
        })
}
