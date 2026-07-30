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
    if kind == "asr" {
        let active_asr = CredentialsVault::get_active_asr();
        if active_asr == crate::asr::bailian::PROVIDER_ID {
            return Ok(vec![crate::asr::bailian::DEFAULT_MODEL.to_string()]);
        }
        if active_asr == crate::asr::mimo::PROVIDER_ID {
            return Ok(vec![crate::asr::mimo::DEFAULT_MODEL.to_string()]);
        }
    }
    if kind == "llm" && CredentialsVault::get_active_llm() == CODEX_OAUTH_PROVIDER_ID {
        return Ok(vec![
            CODEX_DEFAULT_MODEL.to_string(),
            "gpt-5.3-codex".to_string(),
            "gpt-5.5".to_string(),
        ]);
    }
    let config = read_openai_provider_config(&kind)?;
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

fn read_openai_provider_config(kind: &str) -> Result<ProviderConfig, String> {
    let (provider, api_key_account, endpoint_account, model_account) = match kind {
        "llm" => (
            CredentialsVault::get_active_llm(),
            CredentialAccount::ArkApiKey,
            CredentialAccount::ArkEndpoint,
            CredentialAccount::ArkModelId,
        ),
        "asr" => (
            CredentialsVault::get_active_asr(),
            CredentialAccount::AsrApiKey,
            CredentialAccount::AsrEndpoint,
            CredentialAccount::AsrModel,
        ),
        _ => return Err(format!("unknown provider kind: {kind}")),
    };
    let api_key = vault_get(api_key_account)?.unwrap_or_default();
    let endpoint = vault_get(endpoint_account)?;
    let api_key_required = match kind {
        "asr" => crate::provider_presets::asr_requires_api_key(&provider, endpoint.as_deref()),
        "llm" => crate::provider_presets::llm_requires_api_key(&provider, endpoint.as_deref()),
        _ => unreachable!(),
    };
    if api_key_required && api_key.trim().is_empty() {
        return Err("API Key is empty".to_string());
    }
    let effective = match kind {
        "llm" => {
            crate::provider_presets::llm_config(&provider, endpoint, vault_get(model_account)?)
        }
        "asr" => {
            crate::provider_presets::asr_config(&provider, endpoint, vault_get(model_account)?)
        }
        _ => unreachable!(),
    }
    .ok_or_else(|| "Endpoint or model is empty".to_string())?;
    let base_url = effective.endpoint;
    crate::coordinator::validate_llm_endpoint(&base_url)
        .map_err(|_| "endpointInvalid".to_string())?;
    Ok(ProviderConfig {
        base_url,
        api_key,
        model: effective.model,
    })
}

async fn validate_llm_provider() -> Result<(), String> {
    let llm_thinking_enabled = PreferencesStore::new()
        .map_err(|e| e.to_string())?
        .get()
        .llm_thinking_enabled;
    if CredentialsVault::get_active_llm() == CODEX_OAUTH_PROVIDER_ID {
        let model = vault_get(CredentialAccount::ArkModelId)?
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| CODEX_DEFAULT_MODEL.to_string());
        let provider = ActiveLLMProvider::Codex(CodexOAuthLLMProvider::new(
            CodexOAuthConfig::new(model).with_thinking_enabled(llm_thinking_enabled),
        ));
        return run_validation_polish(&provider).await;
    }

    let config = read_openai_provider_config("llm")?;
    let active_llm = CredentialsVault::get_active_llm();
    let provider = ActiveLLMProvider::OpenAI(OpenAICompatibleLLMProvider::new(
        OpenAICompatibleConfig::new(
            active_llm.clone(),
            active_llm,
            config.base_url,
            config.api_key,
            config.model,
        )
        .with_thinking_enabled(llm_thinking_enabled),
    ));
    run_validation_polish(&provider).await
}

async fn run_validation_polish(provider: &ActiveLLMProvider) -> Result<(), String> {
    provider
        .polish(
            "验证连接",
            PolishMode::Raw,
            &[],
            "",
            &[],
            &std::collections::HashMap::new(),
            None,
            &[],
        )
        .await
        .map(|_| ())
        .map_err(|e| match e {
            LLMError::InvalidResponse { status, .. } => {
                format!("providerHttpStatus:{status}")
            }
            other => other.to_string(),
        })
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

    let config = read_openai_provider_config("asr")?;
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
    let config = read_openai_provider_config("asr")?;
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
    crate::coordinator::validate_asr_websocket_endpoint(&config.endpoint)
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
    const MAX_PROVIDER_MODELS_BODY_BYTES: usize = 1024 * 1024;

    let url = models_url(&config.base_url);
    let is_gemini = is_gemini_base_url(&config.base_url);
    log::info!("[provider-check] GET {url} (gemini={is_gemini})");
    let client = http_client_builder(&config.base_url, 15)
        .build()
        .map_err(|e| format!("HTTP client initialization failed: {e}"))?;
    let mut request = client.get(&url);
    if !config.api_key.trim().is_empty() {
        if is_gemini {
            request = request.header("x-goog-api-key", config.api_key.as_str());
        } else {
            request = request.header("Authorization", format!("Bearer {}", config.api_key));
        }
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
    if response
        .content_length()
        .is_some_and(|len| len > MAX_PROVIDER_MODELS_BODY_BYTES as u64)
    {
        return Err("providerResponseTooLarge".to_string());
    }

    use futures_util::StreamExt;
    let mut body = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| format!("Failed to read response: {e}"))?;
        if body.len().saturating_add(chunk.len()) > MAX_PROVIDER_MODELS_BODY_BYTES {
            return Err("providerResponseTooLarge".to_string());
        }
        body.extend_from_slice(&chunk);
    }
    let body = String::from_utf8(body).map_err(|e| format!("Failed to read response: {e}"))?;
    if is_gemini {
        parse_gemini_model_ids(&body)
    } else {
        parse_model_ids(&body)
    }
}

pub(crate) fn is_gemini_base_url(base_url: &str) -> bool {
    base_url.contains("generativelanguage.googleapis.com")
}

pub(crate) fn models_url(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.ends_with("/models") {
        return trimmed.to_string();
    }
    if let Some(prefix) = trimmed.strip_suffix("/chat/completions") {
        return format!("{prefix}/models");
    }
    format!("{trimmed}/models")
}

pub(crate) fn parse_model_ids(body: &str) -> Result<Vec<String>, String> {
    let json: Value =
        serde_json::from_str(body).map_err(|e| format!("Model list is not valid JSON: {e}"))?;
    let data = json
        .get("data")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "Model list missing data array".to_string())?;
    let mut models = data
        .iter()
        .filter_map(|item| item.get("id").and_then(|id| id.as_str()))
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .map(ToOwned::to_owned)
        .collect::<Vec<_>>();
    models.sort();
    models.dedup();
    Ok(models)
}

pub(crate) fn parse_gemini_model_ids(body: &str) -> Result<Vec<String>, String> {
    let json: Value =
        serde_json::from_str(body).map_err(|e| format!("Model list is not valid JSON: {e}"))?;
    let models = json
        .get("models")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "Gemini model list missing models array".to_string())?;
    let mut ids = models
        .iter()
        .filter(|item| {
            match item
                .get("supportedGenerationMethods")
                .and_then(|v| v.as_array())
            {
                Some(methods) => methods
                    .iter()
                    .any(|m| m.as_str() == Some("generateContent")),
                None => true,
            }
        })
        .filter_map(|item| item.get("name").and_then(|n| n.as_str()))
        .map(|name| {
            name.strip_prefix("models/")
                .unwrap_or(name)
                .trim()
                .to_string()
        })
        .filter(|id| !id.is_empty())
        .collect::<Vec<_>>();
    ids.sort();
    ids.dedup();
    Ok(ids)
}

#[cfg(test)]
mod tests {
    use crate::coordinator::validate_llm_endpoint;

    #[test]
    fn asr_endpoint_rejects_metadata_cgnat_and_non_https_public() {
        assert!(validate_llm_endpoint("http://169.254.169.254/v1/audio/transcriptions").is_err());
        assert!(validate_llm_endpoint("http://100.64.0.1/v1/audio/transcriptions").is_err());
        assert!(validate_llm_endpoint("http://api.example.com/v1/audio/transcriptions").is_err());
    }

    #[test]
    fn asr_endpoint_accepts_public_https_localhost_and_lan() {
        validate_llm_endpoint("https://api.example.com/v1/audio/transcriptions")
            .expect("public https ASR endpoint must pass");
        validate_llm_endpoint("http://localhost:9000/v1").expect("local Whisper http must pass");
        validate_llm_endpoint("http://127.0.0.1:9000/v1").expect("local Whisper http must pass");
        validate_llm_endpoint("http://192.168.1.50:9000/v1/audio/transcriptions")
            .expect("LAN http ASR endpoint must pass");
        validate_llm_endpoint(crate::asr::mimo::DEFAULT_ENDPOINT)
            .expect("Mimo official default endpoint must pass");
    }
}
