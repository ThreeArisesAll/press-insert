use super::*;

#[tauri::command]
pub async fn validate_provider_credentials(kind: String) -> Result<(), PressInsertError> {
    match kind.as_str() {
        "llm" => Ok(validate_llm_provider().await?),
        "asr" => Ok(validate_asr_provider().await?),
        _ => Err(PressInsertError::Validation {
            message: format!("unknown provider kind: {kind}"),
        }),
    }
}

#[tauri::command]
pub async fn list_provider_models(kind: String) -> Result<Vec<String>, PressInsertError> {
    if kind == "llm" {
        let provider = crate::llm_provider::active().map_err(map_llm_activation_error)?;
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
    let active_asr = CredentialsVault::get_active_asr();
    if active_asr == crate::asr::bailian::PROVIDER_ID {
        return Ok(vec![crate::asr::bailian::DEFAULT_MODEL.to_string()]);
    }
    if active_asr == crate::asr::mimo::PROVIDER_ID {
        return Ok(vec![crate::asr::mimo::DEFAULT_MODEL.to_string()]);
    }
    let config = read_asr_provider_config()?;
    Ok(fetch_provider_models(&config).await?)
}

pub(crate) struct ProviderConfig {
    pub(crate) base_url: String,
    pub(crate) api_key: String,
    pub(crate) model: String,
}

fn vault_get(account: CredentialAccount) -> Result<Option<String>, String> {
    CredentialsVault::get(account).map_err(|e| e.to_string())
}

fn read_asr_provider_config() -> Result<ProviderConfig, String> {
    let provider = CredentialsVault::get_active_asr();
    let api_key = vault_get(CredentialAccount::AsrApiKey)?.unwrap_or_default();
    let endpoint = vault_get(CredentialAccount::AsrEndpoint)?;
    let api_key_required =
        crate::provider_presets::asr_requires_api_key(&provider, endpoint.as_deref());
    if api_key_required && api_key.trim().is_empty() {
        return Err("API Key is empty".to_string());
    }
    let effective = crate::provider_presets::asr_config(
        &provider,
        endpoint,
        vault_get(CredentialAccount::AsrModel)?,
    )
    .ok_or_else(|| "Endpoint or model is empty".to_string())?;
    let base_url = effective.endpoint;
    crate::provider_endpoint::validate_http_endpoint(&base_url, "ASR endpoint")
        .map_err(|_| "endpointInvalid".to_string())?;
    Ok(ProviderConfig {
        base_url,
        api_key,
        model: effective.model,
    })
}

async fn validate_llm_provider() -> Result<(), String> {
    let provider = crate::llm_provider::active().map_err(map_llm_activation_error)?;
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
    let active_asr = CredentialsVault::get_active_asr();
    if active_asr == "volcengine" {
        return validate_volcengine_asr_provider().await;
    }
    if active_asr == crate::asr::bailian::PROVIDER_ID {
        return validate_bailian_asr_provider().await;
    }
    if active_asr == crate::asr::mimo::PROVIDER_ID {
        return validate_mimo_asr_provider().await;
    }

    let config = read_asr_provider_config()?;
    validate_asr_transcription(&config, config.model.as_str()).await
}

async fn validate_volcengine_asr_provider() -> Result<(), String> {
    let credentials = crate::coordinator::read_volc_credentials();
    if credentials.app_id.trim().is_empty() || credentials.access_token.trim().is_empty() {
        return Err("Volcengine App Key or Access Key is empty".to_string());
    }
    let asr = std::sync::Arc::new(crate::asr::VolcengineStreamingASR::new(
        credentials,
        Vec::new(),
    ));
    asr.open_session().await.map_err(|e| e.to_string())?;
    crate::recorder::AudioConsumer::consume_pcm_chunk(
        &*asr,
        &encode_wav_16k_mono_silence(250)[44..],
    );
    asr.send_last_frame().await.map_err(|e| e.to_string())?;
    asr.await_final_result()
        .await
        .map(|_| ())
        .map_err(|e| e.to_string())
}

async fn validate_mimo_asr_provider() -> Result<(), String> {
    let config = read_asr_provider_config()?;
    let asr = crate::asr::MimoBatchASR::new(config.api_key, config.base_url, config.model);
    crate::recorder::AudioConsumer::consume_pcm_chunk(
        &asr,
        &encode_wav_16k_mono_silence(250)[44..],
    );
    asr.transcribe()
        .await
        .map(|_| ())
        .map_err(|e| e.to_string())
}

async fn validate_bailian_asr_provider() -> Result<(), String> {
    let api_key = vault_get(CredentialAccount::AsrApiKey)?.unwrap_or_default();
    if api_key.trim().is_empty() {
        return Err("API Key is empty".to_string());
    }
    let config = crate::provider_presets::asr_config(
        crate::asr::bailian::PROVIDER_ID,
        vault_get(CredentialAccount::AsrEndpoint)?,
        vault_get(CredentialAccount::AsrModel)?,
    )
    .expect("Bailian preset must define endpoint and model");
    crate::provider_endpoint::validate_websocket_endpoint(
        &config.endpoint,
        "ASR WebSocket endpoint",
    )
    .map_err(|_| "endpointInvalid".to_string())?;
    let vocabulary_id =
        vault_get(CredentialAccount::AsrVocabularyId)?.filter(|s| !s.trim().is_empty());
    let asr = std::sync::Arc::new(crate::asr::BailianRealtimeASR::new(
        crate::asr::BailianCredentials {
            api_key,
            endpoint: config.endpoint,
            model: config.model,
            vocabulary_id,
        },
    ));
    asr.open_session().await.map_err(|e| e.to_string())?;
    crate::recorder::AudioConsumer::consume_pcm_chunk(
        &*asr,
        &vec![0u8; crate::asr::bailian::TARGET_AUDIO_CHUNK_BYTES],
    );
    asr.send_last_frame().await.map_err(|e| e.to_string())?;
    asr.await_final_result()
        .await
        .map(|_| ())
        .map_err(|e| e.to_string())
}

async fn validate_asr_transcription(config: &ProviderConfig, model: &str) -> Result<(), String> {
    const MAX_ASR_VALIDATE_BODY_BYTES: usize = 1024 * 1024;
    const MAX_ATTEMPTS: u32 = 6;
    let url = asr_transcriptions_url(&config.base_url)?;
    let wav = encode_wav_16k_mono_silence(250);
    let client = http_client_builder(&url, 20)
        .build()
        .map_err(|_| "providerClientInitFailed".to_string())?;
    let mut attempt: u32 = 0;
    let response = loop {
        attempt += 1;
        let wav_part = reqwest::multipart::Part::bytes(wav.clone())
            .file_name("press-insert-asr-check.wav")
            .mime_str("audio/wav")
            .map_err(|e| format!("Failed to build request body: {e}"))?;
        let form = reqwest::multipart::Form::new()
            .part("file", wav_part)
            .text("model", model.to_string());
        match client
            .post(&url)
            .header("Authorization", format!("Bearer {}", config.api_key))
            .multipart(form)
            .send()
            .await
        {
            Ok(resp) => break resp,
            Err(e) if e.is_timeout() => return Err("providerRequestTimeout".to_string()),
            Err(e) if (e.is_connect() || e.is_request()) && attempt < MAX_ATTEMPTS => {
                let backoff = (200u64 * 2u64.pow((attempt - 1).min(3))).min(900);
                tokio::time::sleep(std::time::Duration::from_millis(backoff)).await;
                continue;
            }
            Err(_) => return Err("providerNetworkError".to_string()),
        }
    };
    let status = response.status();
    if !status.is_success() {
        return Err(format!("providerHttpStatus:{}", status.as_u16()));
    }
    if let Some(len) = response.content_length() {
        if len as usize > MAX_ASR_VALIDATE_BODY_BYTES {
            return Err("providerResponseTooLarge".to_string());
        }
    }
    use futures_util::StreamExt;
    let mut body = Vec::<u8>::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| "providerReadResponseFailed".to_string())?;
        if body.len().saturating_add(chunk.len()) > MAX_ASR_VALIDATE_BODY_BYTES {
            return Err("providerResponseTooLarge".to_string());
        }
        body.extend_from_slice(&chunk);
    }
    let json: Value = serde_json::from_slice(&body).map_err(|_| "asrInvalidJson".to_string())?;
    if !json.is_object() || json.get("text").is_none() {
        return Err("asrMissingTextField".to_string());
    }
    Ok(())
}

pub(crate) fn asr_transcriptions_url(base_url: &str) -> Result<String, String> {
    let mut url =
        reqwest::Url::parse(base_url.trim()).map_err(|_| "endpointInvalid".to_string())?;
    let path = url.path().trim_end_matches('/').to_string();
    let next_path = if path.ends_with("/audio/transcriptions") {
        path.to_string()
    } else if path.ends_with("/audio") {
        format!("{path}/transcriptions")
    } else if let Some(prefix) = path.strip_suffix("/chat/completions") {
        format!("{prefix}/audio/transcriptions")
    } else {
        format!("{path}/audio/transcriptions")
    };
    url.set_path(&next_path);
    Ok(url.to_string())
}

fn encode_wav_16k_mono_silence(duration_ms: u32) -> Vec<u8> {
    let sample_count = (16_000usize * duration_ms as usize) / 1_000;
    crate::asr::wav::encode_wav_16k_mono(&vec![0; sample_count])
}

pub(crate) async fn fetch_provider_models(config: &ProviderConfig) -> Result<Vec<String>, String> {
    let url = crate::provider_models::models_url(&config.base_url);
    log::info!("[provider-check] GET {url}");
    let client = http_client_builder(&config.base_url, 15)
        .build()
        .map_err(|e| format!("HTTP client initialization failed: {e}"))?;
    let mut request = client.get(&url);
    if !config.api_key.trim().is_empty() {
        request = request.header("Authorization", format!("Bearer {}", config.api_key));
    }
    let response = request.send().await.map_err(|e| {
        if e.is_timeout() {
            "Request timeout".to_string()
        } else {
            format!("Network error: {e}")
        }
    })?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!("providerHttpStatus:{}", status.as_u16()));
    }
    let body = crate::provider_models::read_models_body(response)
        .await
        .map_err(|error| match error {
            crate::provider_models::ModelResponseError::TooLarge => {
                "providerResponseTooLarge".to_string()
            }
            crate::provider_models::ModelResponseError::Read(message) => {
                format!("Failed to read response: {message}")
            }
        })?;
    crate::provider_models::parse_openai_model_ids(&body)
}

#[cfg(test)]
mod tests {
    use crate::provider_endpoint::validate_http_endpoint;

    #[tokio::test]
    async fn unknown_model_provider_kind_preserves_internal_error_shape() {
        let error = super::list_provider_models("unknown".into())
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
        validate_http_endpoint(crate::asr::mimo::DEFAULT_ENDPOINT, "ASR endpoint")
            .expect("Mimo official default endpoint must pass");
    }
}
