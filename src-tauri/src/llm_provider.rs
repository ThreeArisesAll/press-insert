//! Active LLM Provider resolution and operations.
//!
//! Callers supply product intent only. Provider selection, scoped credentials,
//! presets, endpoint policy, protocol construction, validation, and model
//! discovery remain behind the opaque [`ActiveLlmProvider`] handle.

#![allow(clippy::too_many_arguments)]

use std::collections::HashMap;

use thiserror::Error;

use crate::llm_gemini::{GeminiConfig, GeminiProvider};
use crate::persistence::{CredentialsSnapshot, CredentialsVault, PreferencesStore};
use crate::polish::{
    http_client_builder, CodexOAuthConfig, CodexOAuthCredentials, CodexOAuthLLMProvider, LLMError,
    OpenAICompatibleConfig, OpenAICompatibleLLMProvider, CODEX_DEFAULT_MODEL,
    CODEX_OAUTH_PROVIDER_ID,
};
use crate::provider_endpoint::validate_http_endpoint;
use crate::provider_models::{
    models_url, parse_openai_model_ids, read_models_body, ModelResponseError,
};
use crate::types::{PolishMode, QaChatMessage};

#[derive(Debug, Error)]
pub(crate) enum LlmProviderError {
    #[error("API Key is empty")]
    MissingApiKey,
    #[error("LLM endpoint or model is empty")]
    MissingConfiguration,
    #[error("endpoint invalid: {0}")]
    InvalidEndpoint(String),
    #[error("failed to read provider configuration: {0}")]
    ConfigurationSource(String),
    #[error("network error")]
    Network,
    #[error("timeout")]
    Timeout,
    #[error("provider HTTP status: {0}")]
    HttpStatus(u16),
    #[error("{0}")]
    InvalidResponse(String),
    #[error("codex oauth credentials unavailable: {0}")]
    CodexAuth(String),
    #[error("provider response too large")]
    ResponseTooLarge,
}

impl From<LLMError> for LlmProviderError {
    fn from(error: LLMError) -> Self {
        match error {
            LLMError::Network(_) => Self::Network,
            LLMError::Timeout => Self::Timeout,
            LLMError::InvalidResponse { status, .. } => Self::HttpStatus(status),
            LLMError::ParseError(message) => {
                Self::InvalidResponse(format!("parse error: {message}"))
            }
            LLMError::CodexAuth(message) => Self::CodexAuth(message),
        }
    }
}

pub(crate) enum CapabilityResult<T> {
    Supported(T),
    #[allow(dead_code)] // Kept explicit at the seam so callers can preserve product fallbacks.
    Unsupported,
}

struct StreamCallbacks<'a> {
    on_delta: &'a (dyn Fn(&str) + Send + Sync),
    should_cancel: &'a (dyn Fn() -> bool + Send + Sync),
}

enum PolishDelivery<'a> {
    OneShot,
    Streaming(StreamCallbacks<'a>),
}

pub(crate) struct RuntimeRequest<'a>(RuntimeIntent<'a>);

enum RuntimeIntent<'a> {
    Polish {
        raw_text: &'a str,
        mode: PolishMode,
        hotwords: &'a [String],
        style_system_prompt: &'a str,
        output_language_variants: &'a HashMap<String, String>,
        front_app: Option<&'a str>,
        prior_turns: &'a [(String, String)],
        delivery: PolishDelivery<'a>,
    },
    Translate {
        raw_text: &'a str,
        target_language: &'a str,
        front_app: Option<&'a str>,
    },
    AnswerChat {
        messages: &'a [QaChatMessage],
        output_language_variants: &'a HashMap<String, String>,
        front_app: Option<&'a str>,
        stream: StreamCallbacks<'a>,
    },
}

impl<'a> RuntimeRequest<'a> {
    pub(crate) fn polish(
        raw_text: &'a str,
        mode: PolishMode,
        hotwords: &'a [String],
        style_system_prompt: &'a str,
        output_language_variants: &'a HashMap<String, String>,
        front_app: Option<&'a str>,
        prior_turns: &'a [(String, String)],
    ) -> Self {
        Self(RuntimeIntent::Polish {
            raw_text,
            mode,
            hotwords,
            style_system_prompt,
            output_language_variants,
            front_app,
            prior_turns,
            delivery: PolishDelivery::OneShot,
        })
    }

    pub(crate) fn streaming_polish(
        raw_text: &'a str,
        mode: PolishMode,
        hotwords: &'a [String],
        style_system_prompt: &'a str,
        output_language_variants: &'a HashMap<String, String>,
        front_app: Option<&'a str>,
        prior_turns: &'a [(String, String)],
        on_delta: &'a (dyn Fn(&str) + Send + Sync),
        should_cancel: &'a (dyn Fn() -> bool + Send + Sync),
    ) -> Self {
        Self(RuntimeIntent::Polish {
            raw_text,
            mode,
            hotwords,
            style_system_prompt,
            output_language_variants,
            front_app,
            prior_turns,
            delivery: PolishDelivery::Streaming(StreamCallbacks {
                on_delta,
                should_cancel,
            }),
        })
    }

    pub(crate) fn translate(
        raw_text: &'a str,
        target_language: &'a str,
        front_app: Option<&'a str>,
    ) -> Self {
        Self(RuntimeIntent::Translate {
            raw_text,
            target_language,
            front_app,
        })
    }

    pub(crate) fn answer_chat(
        messages: &'a [QaChatMessage],
        output_language_variants: &'a HashMap<String, String>,
        front_app: Option<&'a str>,
        on_delta: &'a (dyn Fn(&str) + Send + Sync),
        should_cancel: &'a (dyn Fn() -> bool + Send + Sync),
    ) -> Self {
        Self(RuntimeIntent::AnswerChat {
            messages,
            output_language_variants,
            front_app,
            stream: StreamCallbacks {
                on_delta,
                should_cancel,
            },
        })
    }
}

enum ProviderAdapter {
    OpenAi(OpenAICompatibleLLMProvider),
    Codex(CodexOAuthLLMProvider),
    Gemini(GeminiProvider),
}

enum ModelListing {
    OpenAi { base_url: String, api_key: String },
    Gemini { base_url: String, api_key: String },
    Static(Vec<String>),
}

/// Immutable, short-lived snapshot of the selected LLM provider and its configuration.
pub(crate) struct ActiveLlmProvider {
    adapter: ProviderAdapter,
    model_listing: ModelListing,
}

impl ActiveLlmProvider {
    pub(crate) async fn run(
        &self,
        request: RuntimeRequest<'_>,
    ) -> Result<CapabilityResult<String>, LlmProviderError> {
        let text = match request.0 {
            RuntimeIntent::Polish {
                raw_text,
                mode,
                hotwords,
                style_system_prompt,
                output_language_variants,
                front_app,
                prior_turns,
                delivery: PolishDelivery::OneShot,
            } => match &self.adapter {
                ProviderAdapter::OpenAi(provider) => {
                    provider
                        .polish(
                            raw_text,
                            mode,
                            hotwords,
                            style_system_prompt,
                            output_language_variants,
                            front_app,
                            prior_turns,
                        )
                        .await
                }
                ProviderAdapter::Codex(provider) => {
                    provider
                        .polish(
                            raw_text,
                            mode,
                            hotwords,
                            style_system_prompt,
                            output_language_variants,
                            front_app,
                            prior_turns,
                        )
                        .await
                }
                ProviderAdapter::Gemini(provider) => {
                    provider
                        .polish(
                            raw_text,
                            mode,
                            hotwords,
                            style_system_prompt,
                            output_language_variants,
                            front_app,
                            prior_turns,
                        )
                        .await
                }
            },
            RuntimeIntent::Polish {
                raw_text,
                mode,
                hotwords,
                style_system_prompt,
                output_language_variants,
                front_app,
                prior_turns,
                delivery: PolishDelivery::Streaming(stream),
            } => match &self.adapter {
                ProviderAdapter::OpenAi(provider) => {
                    provider
                        .polish_streaming(
                            raw_text,
                            mode,
                            hotwords,
                            style_system_prompt,
                            output_language_variants,
                            front_app,
                            prior_turns,
                            stream.on_delta,
                            stream.should_cancel,
                        )
                        .await
                }
                ProviderAdapter::Codex(provider) => {
                    provider
                        .polish_streaming(
                            raw_text,
                            mode,
                            hotwords,
                            style_system_prompt,
                            output_language_variants,
                            front_app,
                            prior_turns,
                            stream.on_delta,
                            stream.should_cancel,
                        )
                        .await
                }
                ProviderAdapter::Gemini(provider) => {
                    provider
                        .polish_streaming(
                            raw_text,
                            mode,
                            hotwords,
                            style_system_prompt,
                            output_language_variants,
                            front_app,
                            prior_turns,
                            stream.on_delta,
                            stream.should_cancel,
                        )
                        .await
                }
            },
            RuntimeIntent::Translate {
                raw_text,
                target_language,
                front_app,
            } => match &self.adapter {
                ProviderAdapter::OpenAi(provider) => {
                    provider
                        .translate_to(raw_text, target_language, front_app)
                        .await
                }
                ProviderAdapter::Codex(provider) => {
                    provider
                        .translate_to(raw_text, target_language, front_app)
                        .await
                }
                ProviderAdapter::Gemini(provider) => {
                    provider
                        .translate_to(raw_text, target_language, front_app)
                        .await
                }
            },
            RuntimeIntent::AnswerChat {
                messages,
                output_language_variants,
                front_app,
                stream,
            } => match &self.adapter {
                ProviderAdapter::OpenAi(provider) => {
                    provider
                        .answer_chat_streaming(
                            messages,
                            output_language_variants,
                            front_app,
                            stream.on_delta,
                            stream.should_cancel,
                        )
                        .await
                }
                ProviderAdapter::Codex(provider) => {
                    provider
                        .answer_chat_streaming(
                            messages,
                            output_language_variants,
                            front_app,
                            stream.on_delta,
                            stream.should_cancel,
                        )
                        .await
                }
                ProviderAdapter::Gemini(provider) => {
                    provider
                        .answer_chat_streaming(
                            messages,
                            output_language_variants,
                            front_app,
                            stream.on_delta,
                            stream.should_cancel,
                        )
                        .await
                }
            },
        }?;
        Ok(CapabilityResult::Supported(text))
    }

    pub(crate) async fn validate(&self) -> Result<CapabilityResult<()>, LlmProviderError> {
        let output_language_variants = HashMap::new();
        match self
            .run(RuntimeRequest::polish(
                "验证连接",
                PolishMode::Raw,
                &[],
                "",
                &output_language_variants,
                None,
                &[],
            ))
            .await?
        {
            CapabilityResult::Supported(_) => Ok(CapabilityResult::Supported(())),
            CapabilityResult::Unsupported => Ok(CapabilityResult::Unsupported),
        }
    }

    pub(crate) async fn list_models(
        &self,
    ) -> Result<CapabilityResult<Vec<String>>, LlmProviderError> {
        let models = match &self.model_listing {
            ModelListing::OpenAi { base_url, api_key } => {
                fetch_models(base_url, api_key, ModelProtocol::OpenAi).await?
            }
            ModelListing::Gemini { base_url, api_key } => {
                fetch_models(base_url, api_key, ModelProtocol::Gemini).await?
            }
            ModelListing::Static(models) => models.clone(),
        };
        Ok(CapabilityResult::Supported(models))
    }
}

#[derive(Clone)]
struct ConfigurationSnapshot {
    provider_id: String,
    api_key: String,
    endpoint: Option<String>,
    model: Option<String>,
    thinking_enabled: bool,
}

trait ConfigurationSource {
    fn snapshot(&self) -> Result<ConfigurationSnapshot, LlmProviderError>;
}

struct VaultConfigurationSource;

impl ConfigurationSource for VaultConfigurationSource {
    fn snapshot(&self) -> Result<ConfigurationSnapshot, LlmProviderError> {
        let (provider_id, credentials) = CredentialsVault::active_llm_snapshot();
        let thinking_enabled = PreferencesStore::new()
            .map_err(|error| LlmProviderError::ConfigurationSource(error.to_string()))?
            .get()
            .llm_thinking_enabled;
        Ok(ConfigurationSnapshot {
            provider_id,
            api_key: credentials.ark_api_key.unwrap_or_default(),
            endpoint: credentials.ark_endpoint,
            model: credentials.ark_model_id,
            thinking_enabled,
        })
    }
}

pub(crate) fn active() -> Result<ActiveLlmProvider, LlmProviderError> {
    active_from_source(&VaultConfigurationSource)
}

pub(crate) fn configured(provider_id: &str, snapshot: &CredentialsSnapshot) -> bool {
    if provider_id == CODEX_OAUTH_PROVIDER_ID {
        return CodexOAuthCredentials::load_default().is_ok();
    }
    crate::provider_presets::llm_config(
        provider_id,
        snapshot.ark_endpoint.clone(),
        snapshot.ark_model_id.clone(),
    )
    .is_some()
        && (!crate::provider_presets::llm_requires_api_key(
            provider_id,
            snapshot.ark_endpoint.as_deref(),
        ) || option_is_configured(&snapshot.ark_api_key))
}

fn option_is_configured(value: &Option<String>) -> bool {
    value.as_ref().is_some_and(|value| !value.trim().is_empty())
}

fn active_from_source(
    source: &impl ConfigurationSource,
) -> Result<ActiveLlmProvider, LlmProviderError> {
    let snapshot = source.snapshot()?;
    if snapshot.provider_id == CODEX_OAUTH_PROVIDER_ID {
        let model = snapshot
            .model
            .filter(|model| !model.trim().is_empty())
            .unwrap_or_else(|| CODEX_DEFAULT_MODEL.to_string());
        let adapter = ProviderAdapter::Codex(CodexOAuthLLMProvider::new(
            CodexOAuthConfig::new(model).with_thinking_enabled(snapshot.thinking_enabled),
        ));
        return Ok(ActiveLlmProvider {
            adapter,
            model_listing: ModelListing::Static(vec![
                CODEX_DEFAULT_MODEL.to_string(),
                "gpt-5.3-codex".to_string(),
                "gpt-5.5".to_string(),
            ]),
        });
    }

    if snapshot.api_key.trim().is_empty()
        && crate::provider_presets::llm_requires_api_key(
            &snapshot.provider_id,
            snapshot.endpoint.as_deref(),
        )
    {
        return Err(LlmProviderError::MissingApiKey);
    }
    let effective = crate::provider_presets::llm_config(
        &snapshot.provider_id,
        snapshot.endpoint,
        snapshot.model,
    )
    .ok_or(LlmProviderError::MissingConfiguration)?;
    validate_endpoint(&effective.endpoint)?;

    if snapshot.provider_id == "gemini" {
        let base_url = effective.endpoint.trim_end_matches('/').to_string();
        return Ok(ActiveLlmProvider {
            adapter: ProviderAdapter::Gemini(GeminiProvider::new(
                GeminiConfig::new(snapshot.api_key.clone(), effective.model, base_url.clone())
                    .with_thinking_enabled(snapshot.thinking_enabled),
            )),
            model_listing: ModelListing::Gemini {
                base_url,
                api_key: snapshot.api_key,
            },
        });
    }

    let base_url = effective
        .endpoint
        .trim_end_matches("/chat/completions")
        .trim_end_matches('/')
        .to_string();
    Ok(ActiveLlmProvider {
        adapter: ProviderAdapter::OpenAi(OpenAICompatibleLLMProvider::new(
            OpenAICompatibleConfig::new(
                snapshot.provider_id,
                "PressInsert LLM",
                base_url.clone(),
                snapshot.api_key.clone(),
                effective.model,
            )
            .with_thinking_enabled(snapshot.thinking_enabled),
        )),
        model_listing: ModelListing::OpenAi {
            base_url,
            api_key: snapshot.api_key,
        },
    })
}

fn validate_endpoint(endpoint: &str) -> Result<(), LlmProviderError> {
    validate_http_endpoint(endpoint, "LLM endpoint")
        .map_err(|error| LlmProviderError::InvalidEndpoint(error.to_string()))
}

#[derive(Clone, Copy)]
enum ModelProtocol {
    OpenAi,
    Gemini,
}

async fn fetch_models(
    base_url: &str,
    api_key: &str,
    protocol: ModelProtocol,
) -> Result<Vec<String>, LlmProviderError> {
    let url = models_url(base_url);
    let client = http_client_builder(base_url, 15)
        .build()
        .map_err(|_| LlmProviderError::Network)?;
    let mut request = client.get(&url);
    if !api_key.trim().is_empty() {
        request = match protocol {
            ModelProtocol::OpenAi => request.header("Authorization", format!("Bearer {api_key}")),
            ModelProtocol::Gemini => request.header("x-goog-api-key", api_key),
        };
    }
    let response = request.send().await.map_err(|error| {
        if error.is_timeout() {
            LlmProviderError::Timeout
        } else {
            LlmProviderError::Network
        }
    })?;
    let status = response.status();
    if !status.is_success() {
        return Err(LlmProviderError::HttpStatus(status.as_u16()));
    }
    let body = read_models_body(response)
        .await
        .map_err(|error| match error {
            ModelResponseError::TooLarge => LlmProviderError::ResponseTooLarge,
            ModelResponseError::Read(message) => {
                LlmProviderError::InvalidResponse(format!("Failed to read response: {message}"))
            }
        })?;
    match protocol {
        ModelProtocol::OpenAi => {
            parse_openai_model_ids(&body).map_err(LlmProviderError::InvalidResponse)
        }
        ModelProtocol::Gemini => parse_gemini_model_ids(&body),
    }
}

fn parse_gemini_model_ids(body: &str) -> Result<Vec<String>, LlmProviderError> {
    let json: serde_json::Value = serde_json::from_str(body).map_err(|error| {
        LlmProviderError::InvalidResponse(format!("Model list is not valid JSON: {error}"))
    })?;
    let models = json
        .get("models")
        .and_then(|value| value.as_array())
        .ok_or_else(|| {
            LlmProviderError::InvalidResponse("Gemini model list missing models array".into())
        })?;
    let mut ids = models
        .iter()
        .filter(|item| {
            item.get("supportedGenerationMethods")
                .and_then(|value| value.as_array())
                .is_none_or(|methods| {
                    methods
                        .iter()
                        .any(|method| method.as_str() == Some("generateContent"))
                })
        })
        .filter_map(|item| item.get("name").and_then(|name| name.as_str()))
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
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::Mutex;
    use std::thread;

    use super::*;

    struct InMemoryConfigurationSource {
        snapshot: Mutex<ConfigurationSnapshot>,
    }

    impl ConfigurationSource for InMemoryConfigurationSource {
        fn snapshot(&self) -> Result<ConfigurationSnapshot, LlmProviderError> {
            Ok(self.snapshot.lock().unwrap().clone())
        }
    }

    fn gemini_snapshot(endpoint: String) -> ConfigurationSnapshot {
        ConfigurationSnapshot {
            provider_id: "gemini".into(),
            api_key: "gemini-secret".into(),
            endpoint: Some(endpoint),
            model: Some("gemini-test".into()),
            thinking_enabled: false,
        }
    }

    fn openai_snapshot(endpoint: String) -> ConfigurationSnapshot {
        ConfigurationSnapshot {
            provider_id: "openai".into(),
            api_key: "openai-secret".into(),
            endpoint: Some(endpoint),
            model: Some("openai-test".into()),
            thinking_enabled: false,
        }
    }

    fn read_request(stream: &mut std::net::TcpStream) -> String {
        let mut bytes = Vec::new();
        let mut buffer = [0u8; 4096];
        loop {
            let count = stream.read(&mut buffer).unwrap();
            if count == 0 {
                break;
            }
            bytes.extend_from_slice(&buffer[..count]);
            let Some(header_end) = bytes.windows(4).position(|window| window == b"\r\n\r\n") else {
                continue;
            };
            let headers = String::from_utf8_lossy(&bytes[..header_end]);
            let content_length = headers
                .lines()
                .find_map(|line| {
                    line.to_ascii_lowercase()
                        .strip_prefix("content-length:")
                        .and_then(|value| value.trim().parse::<usize>().ok())
                })
                .unwrap_or(0);
            if bytes.len() >= header_end + 4 + content_length {
                break;
            }
        }
        String::from_utf8_lossy(&bytes).into_owned()
    }

    #[tokio::test]
    async fn active_snapshot_validates_gemini_with_native_protocol_after_source_changes() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let request = read_request(&mut stream);
            assert!(request.starts_with("POST /models/gemini-test:generateContent HTTP/1.1"));
            assert!(request
                .to_ascii_lowercase()
                .contains("x-goog-api-key: gemini-secret"));
            assert!(!request
                .to_ascii_lowercase()
                .contains("authorization: bearer"));
            assert!(request.contains("systemInstruction"));

            let body = r#"{"candidates":[{"content":{"parts":[{"text":"ok"}]}}]}"#;
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(), body
            );
            stream.write_all(response.as_bytes()).unwrap();
        });

        let source = InMemoryConfigurationSource {
            snapshot: Mutex::new(gemini_snapshot(format!("http://{address}"))),
        };
        let active = active_from_source(&source).unwrap();
        source.snapshot.lock().unwrap().provider_id = "openai".into();

        assert!(matches!(
            active.validate().await.unwrap(),
            CapabilityResult::Supported(())
        ));
        server.join().unwrap();
    }

    #[tokio::test]
    async fn gemini_model_listing_uses_native_auth_and_filters_capabilities() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let request = read_request(&mut stream);
            assert!(request.starts_with("GET /v1beta/models HTTP/1.1"));
            assert!(request
                .to_ascii_lowercase()
                .contains("x-goog-api-key: gemini-secret"));
            assert!(!request
                .to_ascii_lowercase()
                .contains("authorization: bearer"));

            let body = r#"{"models":[{"name":"models/gemini-b","supportedGenerationMethods":["generateContent"]},{"name":"models/embed","supportedGenerationMethods":["embedContent"]},{"name":"models/gemini-a"}]}"#;
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(), body
            );
            stream.write_all(response.as_bytes()).unwrap();
        });

        let source = InMemoryConfigurationSource {
            snapshot: Mutex::new(gemini_snapshot(format!("http://{address}/v1beta"))),
        };
        let active = active_from_source(&source).unwrap();
        let models = match active.list_models().await.unwrap() {
            CapabilityResult::Supported(models) => models,
            CapabilityResult::Unsupported => panic!("Gemini model listing must be supported"),
        };
        assert_eq!(models, vec!["gemini-a".to_string(), "gemini-b".to_string()]);
        server.join().unwrap();
    }

    #[tokio::test]
    async fn openai_snapshot_uses_one_adapter_for_validation_and_model_listing() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = thread::spawn(move || {
            let (mut validation_stream, _) = listener.accept().unwrap();
            let request = read_request(&mut validation_stream);
            assert!(request.starts_with("POST /chat/completions HTTP/1.1"));
            assert!(request
                .to_ascii_lowercase()
                .contains("authorization: bearer openai-secret"));
            assert!(!request.to_ascii_lowercase().contains("x-goog-api-key"));
            let body = r#"{"choices":[{"message":{"content":"ok"}}]}"#;
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(), body
            );
            validation_stream.write_all(response.as_bytes()).unwrap();

            let (mut models_stream, _) = listener.accept().unwrap();
            let request = read_request(&mut models_stream);
            assert!(request.starts_with("GET /models HTTP/1.1"));
            assert!(request
                .to_ascii_lowercase()
                .contains("authorization: bearer openai-secret"));
            let body = r#"{"data":[{"id":"model-b"},{"id":"model-a"},{"id":"model-b"}]}"#;
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(), body
            );
            models_stream.write_all(response.as_bytes()).unwrap();
        });

        let source = InMemoryConfigurationSource {
            snapshot: Mutex::new(openai_snapshot(format!("http://{address}"))),
        };
        let active = active_from_source(&source).unwrap();
        assert!(matches!(
            active.validate().await.unwrap(),
            CapabilityResult::Supported(())
        ));
        let models = match active.list_models().await.unwrap() {
            CapabilityResult::Supported(models) => models,
            CapabilityResult::Unsupported => panic!("OpenAI model listing must be supported"),
        };
        assert_eq!(models, vec!["model-a".to_string(), "model-b".to_string()]);
        server.join().unwrap();
    }

    #[tokio::test]
    async fn codex_snapshot_provides_the_curated_model_catalog() {
        let source = InMemoryConfigurationSource {
            snapshot: Mutex::new(ConfigurationSnapshot {
                provider_id: CODEX_OAUTH_PROVIDER_ID.into(),
                api_key: String::new(),
                endpoint: None,
                model: None,
                thinking_enabled: true,
            }),
        };
        let active = active_from_source(&source).unwrap();
        assert!(matches!(&active.adapter, ProviderAdapter::Codex(_)));
        let models = match active.list_models().await.unwrap() {
            CapabilityResult::Supported(models) => models,
            CapabilityResult::Unsupported => panic!("Codex model listing must be supported"),
        };
        assert_eq!(
            models,
            vec![
                CODEX_DEFAULT_MODEL.to_string(),
                "gpt-5.3-codex".to_string(),
                "gpt-5.5".to_string(),
            ]
        );
    }

    #[test]
    fn endpoint_policy_preserves_custom_keyless_and_gemini_ssrf_rules() {
        let ark_without_key = ConfigurationSnapshot {
            provider_id: "ark".into(),
            api_key: String::new(),
            endpoint: None,
            model: None,
            thinking_enabled: false,
        };
        let source = InMemoryConfigurationSource {
            snapshot: Mutex::new(ark_without_key),
        };
        assert!(matches!(
            active_from_source(&source),
            Err(LlmProviderError::MissingApiKey)
        ));

        let custom = ConfigurationSnapshot {
            provider_id: "custom".into(),
            api_key: String::new(),
            endpoint: Some("https://example.com/v1/chat/completions".into()),
            model: Some("local-model".into()),
            thinking_enabled: false,
        };
        let source = InMemoryConfigurationSource {
            snapshot: Mutex::new(custom),
        };
        active_from_source(&source).expect("custom keyless endpoint must remain supported");

        let mut default_gemini = gemini_snapshot(String::new());
        default_gemini.endpoint = None;
        let source = InMemoryConfigurationSource {
            snapshot: Mutex::new(default_gemini),
        };
        active_from_source(&source).expect("default Gemini endpoint must remain supported");

        let source = InMemoryConfigurationSource {
            snapshot: Mutex::new(gemini_snapshot("http://169.254.169.254/v1beta".into())),
        };
        assert!(matches!(
            active_from_source(&source),
            Err(LlmProviderError::InvalidEndpoint(_))
        ));

        let message = validate_endpoint("http://user:password@api.example.com/v1")
            .unwrap_err()
            .to_string();
        assert!(!message.contains("user"));
        assert!(!message.contains("password"));
    }

    #[test]
    fn network_errors_drop_request_context_at_the_module_seam() {
        let error = LlmProviderError::from(LLMError::Network(
            "request failed for https://user:password@api.example.com/v1?token=secret".into(),
        ));
        assert_eq!(error.to_string(), "network error");
    }
}
