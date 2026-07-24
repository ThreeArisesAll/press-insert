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
    configured(&snap.volcengine_app_key)
        && configured(&snap.volcengine_access_key)
        && configured(&snap.volcengine_resource_id)
}

pub(crate) fn asr_configured_for_provider(provider: &str, snap: &CredentialsSnapshot) -> bool {
    match provider {
        "volcengine" => volcengine_configured(snap),
        crate::asr::bailian::PROVIDER_ID => configured(&snap.asr_api_key),
        crate::asr::mimo::PROVIDER_ID => {
            configured(&snap.asr_api_key)
                && configured(&snap.asr_endpoint)
                && configured(&snap.asr_model)
        }
        _ => configured(&snap.asr_endpoint) && configured(&snap.asr_model),
    }
}

pub(crate) fn llm_configured_for_provider(provider: &str, snap: &CredentialsSnapshot) -> bool {
    if provider == CODEX_OAUTH_PROVIDER_ID {
        return CodexOAuthCredentials::load_default().is_ok();
    }
    let endpoint = snap.ark_endpoint.as_deref().unwrap_or_default();
    let endpoint_and_model = configured(&snap.ark_endpoint) && configured(&snap.ark_model_id);
    if endpoint_and_model
        && llm_provider_default_endpoint(provider)
            .is_some_and(|default| same_llm_endpoint(endpoint, default))
    {
        return configured(&snap.ark_api_key);
    }
    endpoint_and_model
}

fn llm_provider_default_endpoint(provider: &str) -> Option<&'static str> {
    match provider {
        "ark" => Some("https://ark.cn-beijing.volces.com/api/v3"),
        "deepseek" => Some("https://api.deepseek.com/v1"),
        "siliconflow" => Some("https://api.siliconflow.cn/v1"),
        "openai" => Some("https://api.openai.com/v1"),
        "gemini" => Some("https://generativelanguage.googleapis.com/v1beta"),
        "mimo" => Some("https://api.xiaomimimo.com/v1"),
        "cometapi" => Some("https://api.cometapi.com/v1"),
        "openrouterFree" => Some("https://openrouter.ai/api/v1"),
        "alibabaCoding" => Some("https://coding-intl.dashscope.aliyuncs.com/v1"),
        "codingPlanX" => Some("https://api.codingplanx.ai/v1"),
        _ => None,
    }
}

fn same_llm_endpoint(a: &str, b: &str) -> bool {
    fn normalize(value: &str) -> &str {
        value
            .trim()
            .trim_end_matches('/')
            .trim_end_matches("/chat/completions")
            .trim_end_matches('/')
    }
    normalize(a).eq_ignore_ascii_case(normalize(b))
}

fn configured(field: &Option<String>) -> bool {
    field.as_ref().is_some_and(|s| !s.trim().is_empty())
}

#[tauri::command]
pub fn set_credential(
    window: Window,
    account: String,
    value: String,
) -> Result<(), PressInsertError> {
    ensure_main_window(&window)?;
    let acc = parse_account(&account)?;
    if value.is_empty() {
        CredentialsVault::remove(acc).map_err(|e| PressInsertError::Internal(e.to_string()))?;
    } else {
        CredentialsVault::set(acc, &value)
            .map_err(|e| PressInsertError::Internal(e.to_string()))?;
    }
    let _ = window.emit(crate::events::CREDENTIALS_CHANGED, ());
    Ok(())
}

#[tauri::command]
pub async fn set_active_asr_provider(provider: String) -> Result<(), PressInsertError> {
    CredentialsVault::set_active_asr_provider(&provider)
        .map_err(|e| PressInsertError::Internal(e.to_string()))
}

#[tauri::command]
pub fn set_active_llm_provider(provider: String) -> Result<(), PressInsertError> {
    CredentialsVault::set_active_llm_provider(&provider)
        .map_err(|e| PressInsertError::Internal(e.to_string()))
}

#[tauri::command]
pub fn read_credential(
    window: Window,
    account: String,
) -> Result<Option<String>, PressInsertError> {
    ensure_main_window(&window)?;
    let acc = parse_account(&account)?;
    CredentialsVault::get(acc).map_err(|e| PressInsertError::Internal(e.to_string()))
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
