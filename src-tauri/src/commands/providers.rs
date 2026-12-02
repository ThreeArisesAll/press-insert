use super::*;

#[tauri::command]
pub async fn validate_provider_credentials(
    coord: CoordinatorState<'_>,
    kind: String,
) -> Result<(), PressInsertError> {
    crate::voice_input::ensure_available()?;
    match kind.as_str() {
        "llm" => Ok(validate_llm_provider(coord.prefs()).await?),
        "asr" => Ok(validate_asr_provider().await?),
        _ => Err(PressInsertError::Validation {
            message: format!("unknown provider kind: {kind}"),
        }),
    }
}

#[tauri::command]
pub async fn list_provider_models(
    coord: CoordinatorState<'_>,
    kind: String,
) -> Result<Vec<String>, PressInsertError> {
    crate::voice_input::ensure_available()?;
    if kind == "llm" {
        let provider =
            crate::llm_provider::active(coord.prefs()).map_err(map_llm_activation_error)?;
        return match provider.list_models().await.map_err(map_llm_model_error)? {
            crate::llm_provider::CapabilityResult::Supported(models) => Ok(models),
            crate::llm_provider::CapabilityResult::Unsupported => {
                Err("providerCapabilityUnsupported".to_string().into())
            }
        };
    }
    if kind != "asr" {
        return Err(format!("unknown provider kind: {kind}").into());
    }
    Ok(crate::asr_provider::list_selected_models().await?)
}

async fn validate_llm_provider(
    preferences: &crate::persistence::PreferencesStore,
) -> Result<(), String> {
    let provider = crate::llm_provider::active(preferences).map_err(map_llm_activation_error)?;
    match provider
        .validate()
        .await
        .map_err(map_llm_validation_error)?
    {
        crate::llm_provider::CapabilityResult::Supported(()) => Ok(()),
        crate::llm_provider::CapabilityResult::Unsupported => {
            Err("providerCapabilityUnsupported".to_string())
        }
    }
}

fn map_llm_activation_error(error: crate::llm_provider::LlmProviderError) -> String {
    match error {
        crate::llm_provider::LlmProviderError::MissingConfiguration => {
            "Endpoint or model is empty".to_string()
        }
        crate::llm_provider::LlmProviderError::InvalidEndpoint(_) => "endpointInvalid".to_string(),
        other => other.to_string(),
    }
}

fn map_llm_validation_error(error: crate::llm_provider::LlmProviderError) -> String {
    match error {
        crate::llm_provider::LlmProviderError::HttpStatus(status) => {
            format!("providerHttpStatus:{status}")
        }
        other => other.to_string(),
    }
}

fn map_llm_model_error(error: crate::llm_provider::LlmProviderError) -> String {
    match error {
        crate::llm_provider::LlmProviderError::Timeout => "Request timeout".to_string(),
        crate::llm_provider::LlmProviderError::Network => "Network error".to_string(),
        crate::llm_provider::LlmProviderError::HttpStatus(status) => {
            format!("providerHttpStatus:{status}")
        }
        crate::llm_provider::LlmProviderError::ResponseTooLarge => {
            "providerResponseTooLarge".to_string()
        }
        crate::llm_provider::LlmProviderError::InvalidResponse(message) => message,
        other => map_llm_activation_error(other),
    }
}

async fn validate_asr_provider() -> Result<(), String> {
    let provider = crate::asr_provider::active().map_err(|error| error.settings_message())?;
    provider.validate().await
}

#[cfg(test)]
mod tests {
    use crate::provider_endpoint::validate_http_endpoint;

    #[cfg(feature = "tauri-test")]
    #[tokio::test]
    async fn unknown_model_provider_kind_preserves_internal_error_shape() {
        use tauri::Manager;
        let app = tauri::test::mock_app();
        app.manage(std::sync::Arc::new(crate::coordinator::Coordinator::new()));
        let error = super::list_provider_models(app.state(), "unknown".into())
            .await
            .unwrap_err();
        assert_eq!(error.kind(), "Internal");
        assert_eq!(
            error.to_string(),
            "Internal error: unknown provider kind: unknown"
        );
    }

    #[test]
    fn asr_endpoint_rejects_metadata_cgnat_and_non_https_public() {
        assert!(validate_http_endpoint(
            "http://169.254.169.254/v1/audio/transcriptions",
            "ASR endpoint"
        )
        .is_err());
        assert!(validate_http_endpoint(
            "http://100.64.0.1/v1/audio/transcriptions",
            "ASR endpoint"
        )
        .is_err());
        assert!(validate_http_endpoint(
            "http://api.example.com/v1/audio/transcriptions",
            "ASR endpoint"
        )
        .is_err());
    }

    #[test]
    fn asr_endpoint_accepts_public_https_localhost_and_lan() {
        validate_http_endpoint(
            "https://api.example.com/v1/audio/transcriptions",
            "ASR endpoint",
        )
        .expect("public https ASR endpoint must pass");
        validate_http_endpoint("http://localhost:9000/v1", "ASR endpoint")
            .expect("local Whisper http must pass");
        validate_http_endpoint("http://127.0.0.1:9000/v1", "ASR endpoint")
            .expect("local Whisper http must pass");
        validate_http_endpoint(
            "http://192.168.1.50:9000/v1/audio/transcriptions",
            "ASR endpoint",
        )
        .expect("LAN http ASR endpoint must pass");
        validate_http_endpoint("https://api.xiaomimimo.com/v1", "ASR endpoint")
            .expect("Mimo official default endpoint must pass");
    }
}
