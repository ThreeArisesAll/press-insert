use super::*;

#[tauri::command]
pub fn get_credentials() -> Result<CredentialsStatus, PressInsertError> {
    crate::voice_input::ensure_available()?;
    let (active_asr_provider, asr_snapshot) = CredentialsVault::active_asr_snapshot();
    let (active_llm_provider, llm_snapshot) = CredentialsVault::active_llm_snapshot();
    Ok(CredentialsStatus {
        asr_configured: crate::asr_provider::configured(&active_asr_provider, &asr_snapshot),
        llm_configured: crate::llm_provider::configured(&active_llm_provider, &llm_snapshot),
        active_asr_provider,
        active_llm_provider,
    })
}

#[tauri::command]
pub fn set_credential(
    window: Window,
    account: String,
    value: String,
    provider: String,
) -> Result<(), PressInsertError> {
    crate::voice_input::ensure_available()?;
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
    crate::voice_input::ensure_available()?;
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
