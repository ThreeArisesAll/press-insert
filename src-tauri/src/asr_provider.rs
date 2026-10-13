//! Selection, configuration, and recording lifecycle for the active ASR provider.

use std::sync::Arc;
use std::time::Duration;

use parking_lot::Mutex;
use thiserror::Error;

use crate::asr::whisper::{build_prompt_from_phrases, AsrRequestFormat};
use crate::asr::{
    BailianCredentials, BailianRealtimeASR, DictionaryHotword, MimoBatchASR, RawTranscript,
    VolcengineCredentials, VolcengineStreamingASR, WhisperBatchASR,
};
use crate::persistence::{CredentialsSnapshot, CredentialsVault};
use crate::recorder::AudioConsumer;

const FINAL_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, Error)]
pub(crate) enum ActivationError {
    #[error("Please fill in the Volcengine ASR App Key and Access Key in settings first")]
    MissingVolcengineCredentials,
    #[error("Please configure the ASR provider endpoint and model first")]
    MissingConfiguration,
    #[error("Please fill in the ASR provider API Key in settings first")]
    MissingApiKey,
    #[error("Invalid ASR endpoint: {0}")]
    InvalidEndpoint(String),
    #[error("Unknown ASR provider: {0}")]
    UnknownProvider(String),
}

impl ActivationError {
    pub(crate) fn settings_message(&self) -> String {
        match self {
            Self::MissingVolcengineCredentials => {
                "Volcengine App Key or Access Key is empty".into()
            }
            Self::MissingConfiguration => "Endpoint or model is empty".into(),
            Self::MissingApiKey => "API Key is empty".into(),
            Self::InvalidEndpoint(_) => "endpointInvalid".into(),
            Self::UnknownProvider(_) => self.to_string(),
        }
    }
}

enum ProviderConfig {
    Volcengine(VolcengineCredentials),
    Bailian(BailianCredentials),
    Mimo {
        api_key: String,
        endpoint: String,
        model: String,
    },
    Whisper {
        api_key: String,
        endpoint: String,
        model: String,
        request_format: AsrRequestFormat,
        verbose_json: bool,
        chunk_limit_ms: Option<u64>,
    },
}

pub(crate) struct ActiveAsrProvider {
    id: String,
    config: ProviderConfig,
}

pub(crate) fn active() -> Result<ActiveAsrProvider, ActivationError> {
    let (id, credentials) = CredentialsVault::active_asr_snapshot();
    active_from_snapshot(id, &credentials)
}

pub(crate) fn configured(id: &str, credentials: &CredentialsSnapshot) -> bool {
    active_from_snapshot(id.to_string(), credentials).is_ok()
}

pub(crate) async fn list_selected_models() -> Result<Vec<String>, String> {
    let (id, credentials) = CredentialsVault::active_asr_snapshot();
    list_models_from_snapshot(id, &credentials).await
}

async fn list_models_from_snapshot(
    id: String,
    credentials: &CredentialsSnapshot,
) -> Result<Vec<String>, String> {
    match id.as_str() {
        crate::asr::bailian::PROVIDER_ID => {
            return Ok(vec![crate::asr::bailian::DEFAULT_MODEL.to_string()]);
        }
        crate::asr::mimo::PROVIDER_ID => {
            return Ok(vec![crate::asr::mimo::DEFAULT_MODEL.to_string()]);
        }
        _ => {}
    }
    let provider =
        active_from_snapshot(id, credentials).map_err(|error| error.settings_message())?;
    provider.list_models().await
}

pub(crate) fn active_from_snapshot(
    id: String,
    credentials: &CredentialsSnapshot,
) -> Result<ActiveAsrProvider, ActivationError> {
    let config = match id.as_str() {
        "volcengine" => {
            let app_id = credentials.volcengine_app_key.clone().unwrap_or_default();
            let access_token = credentials
                .volcengine_access_key
                .clone()
                .unwrap_or_default();
            if app_id.trim().is_empty() || access_token.trim().is_empty() {
                return Err(ActivationError::MissingVolcengineCredentials);
            }
            ProviderConfig::Volcengine(VolcengineCredentials {
                app_id,
                access_token,
                resource_id: crate::provider_presets::volcengine_resource_id(
                    credentials.volcengine_resource_id.clone(),
                ),
            })
        }
        crate::asr::bailian::PROVIDER_ID => {
            let effective = effective_config(&id, credentials)?;
            crate::provider_endpoint::validate_websocket_endpoint(
                &effective.endpoint,
                "ASR WebSocket endpoint",
            )
            .map_err(|error| ActivationError::InvalidEndpoint(error.to_string()))?;
            let api_key = require_api_key(credentials)?;
            ProviderConfig::Bailian(BailianCredentials {
                api_key,
                endpoint: effective.endpoint,
                model: effective.model,
                vocabulary_id: credentials
                    .asr_vocabulary_id
                    .clone()
                    .filter(|value| !value.trim().is_empty()),
            })
        }
        crate::asr::mimo::PROVIDER_ID => {
            let effective = effective_config(&id, credentials)?;
            validate_http_endpoint(&effective.endpoint)?;
            let api_key = require_api_key(credentials)?;
            ProviderConfig::Mimo {
                api_key,
                endpoint: effective.endpoint,
                model: effective.model,
            }
        }
        "whisper" | "siliconflow" | "zhipu" | "groq" | "openrouter" => {
            let effective = effective_config(&id, credentials)?;
            validate_http_endpoint(&effective.endpoint)?;
            let api_key = credentials.asr_api_key.clone().unwrap_or_default();
            if api_key.trim().is_empty()
                && crate::provider_presets::asr_requires_api_key(
                    &id,
                    credentials.asr_endpoint.as_deref(),
                )
            {
                return Err(ActivationError::MissingApiKey);
            }
            ProviderConfig::Whisper {
                api_key,
                endpoint: effective.endpoint,
                model: effective.model,
                request_format: if id == "openrouter" {
                    AsrRequestFormat::OpenRouterJson
                } else {
                    AsrRequestFormat::Multipart
                },
                verbose_json: matches!(id.as_str(), "whisper" | "groq"),
                chunk_limit_ms: matches!(id.as_str(), "zhipu" | "openrouter").then_some(30_000),
            }
        }
        _ => return Err(ActivationError::UnknownProvider(id)),
    };
    Ok(ActiveAsrProvider { id, config })
}

fn require_api_key(credentials: &CredentialsSnapshot) -> Result<String, ActivationError> {
    let key = credentials.asr_api_key.clone().unwrap_or_default();
    if key.trim().is_empty() {
        Err(ActivationError::MissingApiKey)
    } else {
        Ok(key)
    }
}

fn effective_config(
    id: &str,
    credentials: &CredentialsSnapshot,
) -> Result<crate::provider_presets::EffectiveProviderConfig, ActivationError> {
    crate::provider_presets::asr_config(
        id,
        credentials.asr_endpoint.clone(),
        credentials.asr_model.clone(),
    )
    .ok_or(ActivationError::MissingConfiguration)
}

fn validate_http_endpoint(endpoint: &str) -> Result<(), ActivationError> {
    crate::provider_endpoint::validate_http_endpoint(endpoint, "ASR endpoint")
        .map_err(|error| ActivationError::InvalidEndpoint(error.to_string()))
}

impl ActiveAsrProvider {
    pub(crate) fn id(&self) -> &str {
        &self.id
    }

    pub(crate) fn begin(&self, hotwords: Vec<DictionaryHotword>) -> Arc<AsrSession> {
        let adapter = match &self.config {
            ProviderConfig::Volcengine(credentials) => SessionAdapter::Volcengine(Arc::new(
                VolcengineStreamingASR::new(credentials.clone(), hotwords),
            )),
            ProviderConfig::Bailian(credentials) => {
                SessionAdapter::Bailian(Arc::new(BailianRealtimeASR::new(credentials.clone())))
            }
            ProviderConfig::Mimo {
                api_key,
                endpoint,
                model,
            } => SessionAdapter::Mimo(Arc::new(MimoBatchASR::new(
                api_key.clone(),
                endpoint.clone(),
                model.clone(),
            ))),
            ProviderConfig::Whisper {
                api_key,
                endpoint,
                model,
                request_format,
                verbose_json,
                chunk_limit_ms,
            } => {
                let phrases = hotwords
                    .into_iter()
                    .filter(|hotword| hotword.enabled)
                    .map(|hotword| hotword.phrase)
                    .collect::<Vec<_>>();
                SessionAdapter::Whisper(Arc::new(
                    WhisperBatchASR::new(
                        api_key.clone(),
                        endpoint.clone(),
                        model.clone(),
                        build_prompt_from_phrases(&phrases),
                        *chunk_limit_ms,
                        *verbose_json,
                    )
                    .with_request_format(*request_format),
                ))
            }
        };
        Arc::new(AsrSession {
            bridge: matches!(
                &adapter,
                SessionAdapter::Volcengine(_) | SessionAdapter::Bailian(_)
            )
            .then(DeferredAsrBridge::new),
            adapter,
        })
    }

    pub(crate) async fn validate(&self) -> Result<(), String> {
        // Connection checks probe the selected protocol without recording-specific vocabulary.
        let session = self.begin(Vec::new());
        if let SessionAdapter::Whisper(asr) = &session.adapter {
            return asr.validate().await;
        }
        session.ensure_ready().await?;
        let pcm_bytes = if matches!(&session.adapter, SessionAdapter::Bailian(_)) {
            crate::asr::bailian::TARGET_AUDIO_CHUNK_BYTES
        } else {
            16_000 * 2 * 250 / 1_000
        };
        session.consume_pcm_chunk(&vec![0; pcm_bytes]);
        session
            .finish()
            .await
            .map(|_| ())
            .map_err(|error| error.to_string())
    }

    pub(crate) async fn list_models(&self) -> Result<Vec<String>, String> {
        match &self.config {
            ProviderConfig::Bailian(_) => Ok(vec![crate::asr::bailian::DEFAULT_MODEL.to_string()]),
            ProviderConfig::Mimo { .. } => Ok(vec![crate::asr::mimo::DEFAULT_MODEL.to_string()]),
            ProviderConfig::Volcengine(_) => Err("providerCapabilityUnsupported".into()),
            ProviderConfig::Whisper {
                api_key, endpoint, ..
            } => fetch_models(endpoint, api_key).await,
        }
    }
}

enum SessionAdapter {
    Volcengine(Arc<VolcengineStreamingASR>),
    Bailian(Arc<BailianRealtimeASR>),
    Mimo(Arc<MimoBatchASR>),
    Whisper(Arc<WhisperBatchASR>),
}

pub(crate) struct AsrSession {
    adapter: SessionAdapter,
    bridge: Option<DeferredAsrBridge>,
}

impl AsrSession {
    pub(crate) fn streaming_label(&self) -> Option<&'static str> {
        match &self.adapter {
            SessionAdapter::Volcengine(_) => Some("ASR"),
            SessionAdapter::Bailian(_) => Some("Bailian"),
            SessionAdapter::Mimo(_) | SessionAdapter::Whisper(_) => None,
        }
    }

    /// Make the session ready to consume PCM.
    ///
    /// Streaming adapters open their network session; batch adapters are a
    /// no-op. Product callers (dictation / QA) should use this instead of
    /// branching on [`Self::streaming_label`].
    pub(crate) async fn ensure_ready(&self) -> Result<(), String> {
        self.connect().await
    }

    /// Label for streaming open-session diagnostics, if this session streams.
    /// Prefer [`Self::ensure_ready`] at product call sites.
    pub(crate) async fn connect(&self) -> Result<(), String> {
        let target: Arc<dyn AudioConsumer> = match &self.adapter {
            SessionAdapter::Volcengine(asr) => {
                asr.open_session()
                    .await
                    .map_err(|error| error.to_string())?;
                Arc::clone(asr) as _
            }
            SessionAdapter::Bailian(asr) => {
                asr.open_session()
                    .await
                    .map_err(|error| error.to_string())?;
                Arc::clone(asr) as _
            }
            SessionAdapter::Mimo(_) | SessionAdapter::Whisper(_) => return Ok(()),
        };
        let flushed = self
            .bridge
            .as_ref()
            .expect("streaming session has bridge")
            .attach(target);
        log::info!("[asr] connected; flushed {flushed} deferred audio bytes");
        Ok(())
    }

    pub(crate) async fn finish(&self) -> Result<RawTranscript, FinalizeError> {
        match &self.adapter {
            SessionAdapter::Volcengine(asr) => {
                if let Err(error) = asr.send_last_frame().await {
                    log::error!("[asr] volcengine send last frame failed: {error}");
                }
                finish_with_timeout(asr.await_final_result(), "volcengine await final", || {
                    asr.cancel()
                })
                .await
            }
            SessionAdapter::Bailian(asr) => {
                if let Err(error) = asr.send_last_frame().await {
                    log::error!("[asr] bailian send last frame failed: {error}");
                }
                finish_with_timeout(asr.await_final_result(), "bailian await final", || {
                    asr.cancel()
                })
                .await
            }
            SessionAdapter::Mimo(asr) => {
                finish_with_timeout(asr.transcribe(), "mimo asr transcribe", || {}).await
            }
            SessionAdapter::Whisper(asr) => {
                finish_with_timeout(asr.transcribe(), "whisper transcribe", || {}).await
            }
        }
    }

    pub(crate) fn cancel(&self) {
        match &self.adapter {
            SessionAdapter::Volcengine(asr) => asr.cancel(),
            SessionAdapter::Bailian(asr) => asr.cancel(),
            SessionAdapter::Mimo(asr) => asr.cancel(),
            SessionAdapter::Whisper(asr) => asr.cancel(),
        }
    }
}

impl AudioConsumer for AsrSession {
    fn consume_pcm_chunk(&self, pcm: &[u8]) {
        if let Some(bridge) = &self.bridge {
            bridge.consume_pcm_chunk(pcm);
            return;
        }
        match &self.adapter {
            SessionAdapter::Mimo(asr) => asr.consume_pcm_chunk(pcm),
            SessionAdapter::Whisper(asr) => asr.consume_pcm_chunk(pcm),
            SessionAdapter::Volcengine(_) | SessionAdapter::Bailian(_) => unreachable!(),
        }
    }
}

#[derive(Debug)]
pub(crate) enum FinalizeError {
    Failed(String),
    Timeout(&'static str),
}

impl std::fmt::Display for FinalizeError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Failed(message) => formatter.write_str(message),
            Self::Timeout(message) => formatter.write_str(message),
        }
    }
}

async fn finish_with_timeout<T, E: std::fmt::Display>(
    future: impl std::future::Future<Output = Result<T, E>>,
    label: &str,
    on_timeout: impl FnOnce(),
) -> Result<T, FinalizeError> {
    match tokio::time::timeout(FINAL_TIMEOUT, future).await {
        Ok(Ok(result)) => Ok(result),
        Ok(Err(error)) => {
            log::error!("[asr] {label} failed: {error}");
            Err(FinalizeError::Failed(error.to_string()))
        }
        Err(_) => {
            log::error!("[asr] {label} global timeout {}s", FINAL_TIMEOUT.as_secs());
            on_timeout();
            Err(FinalizeError::Timeout("global timeout"))
        }
    }
}

struct DeferredAsrBridge {
    state: Mutex<DeferredAsrState>,
}

struct DeferredAsrState {
    target: Option<Arc<dyn AudioConsumer>>,
    pending_audio: Vec<u8>,
    attaching: bool,
}

impl DeferredAsrBridge {
    fn new() -> Self {
        Self {
            state: Mutex::new(DeferredAsrState {
                target: None,
                pending_audio: Vec::new(),
                attaching: false,
            }),
        }
    }

    fn attach(&self, target: Arc<dyn AudioConsumer>) -> usize {
        let mut flushed_bytes = 0;
        self.state.lock().attaching = true;
        loop {
            let pending = {
                let mut state = self.state.lock();
                if state.pending_audio.is_empty() {
                    state.target = Some(Arc::clone(&target));
                    state.attaching = false;
                    return flushed_bytes;
                }
                std::mem::take(&mut state.pending_audio)
            };
            flushed_bytes += pending.len();
            target.consume_pcm_chunk(&pending);
        }
    }
}

impl AudioConsumer for DeferredAsrBridge {
    fn consume_pcm_chunk(&self, pcm: &[u8]) {
        let target = {
            let mut state = self.state.lock();
            if state.attaching {
                state.pending_audio.extend_from_slice(pcm);
                return;
            }
            if let Some(target) = state.target.as_ref() {
                Some(Arc::clone(target))
            } else {
                state.pending_audio.extend_from_slice(pcm);
                None
            }
        };
        if let Some(target) = target {
            target.consume_pcm_chunk(pcm);
        }
    }
}

async fn fetch_models(endpoint: &str, api_key: &str) -> Result<Vec<String>, String> {
    let url = asr_models_url(endpoint)?;
    let client = crate::polish::http_client_builder(endpoint, 15)
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "providerClientInitFailed".to_string())?;
    let mut request = client.get(&url);
    if !api_key.trim().is_empty() {
        request = request.header("Authorization", format!("Bearer {api_key}"));
    }
    let response = request.send().await.map_err(|error| {
        if error.is_timeout() {
            "Request timeout".to_string()
        } else {
            "providerNetworkError".to_string()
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
            crate::provider_models::ModelResponseError::Read(_) => {
                "providerReadResponseFailed".into()
            }
        })?;
    crate::provider_models::parse_openai_model_ids(&body)
}

fn asr_models_url(endpoint: &str) -> Result<String, String> {
    let transcription = crate::asr::whisper::transcription_url(endpoint)
        .map_err(|_| "endpointInvalid".to_string())?;
    let mut url = reqwest::Url::parse(&transcription).map_err(|_| "endpointInvalid".to_string())?;
    let prefix = url
        .path()
        .strip_suffix("/audio/transcriptions")
        .expect("normalized ASR transcription path")
        .to_string();
    url.set_path(&format!("{prefix}/models"));
    Ok(url.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::{TcpListener, TcpStream};
    use std::thread;

    #[test]
    fn invalid_selected_endpoint_fails_before_recording() {
        for (id, endpoint) in [
            ("whisper", "http://169.254.169.254/v1"),
            ("bailian", "ws://169.254.169.254/inference"),
        ] {
            let result = active_from_snapshot(
                id.into(),
                &CredentialsSnapshot {
                    asr_endpoint: Some(endpoint.into()),
                    ..Default::default()
                },
            );
            assert!(matches!(result, Err(ActivationError::InvalidEndpoint(_))));
        }
    }

    #[tokio::test]
    async fn built_in_model_choices_are_available_before_entering_credentials() {
        let empty = CredentialsSnapshot::default();
        assert_eq!(
            list_models_from_snapshot("bailian".into(), &empty)
                .await
                .unwrap(),
            vec![crate::asr::bailian::DEFAULT_MODEL]
        );
        assert_eq!(
            list_models_from_snapshot(crate::asr::mimo::PROVIDER_ID.into(), &empty)
                .await
                .unwrap(),
            vec![crate::asr::mimo::DEFAULT_MODEL]
        );
    }

    #[test]
    fn model_listing_uses_provider_root_for_audio_endpoints() {
        for endpoint in [
            "http://localhost:9000/v1",
            "http://localhost:9000/v1/audio",
            "http://localhost:9000/v1/audio/transcriptions",
        ] {
            assert_eq!(
                asr_models_url(endpoint).unwrap(),
                "http://localhost:9000/v1/models"
            );
        }
    }

    #[tokio::test]
    async fn model_listing_rejects_redirected_destination() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let request = read_request(&mut stream);
            assert!(request.starts_with(b"GET /v1/models HTTP/1.1"));
            stream
                .write_all(b"HTTP/1.1 307 Temporary Redirect\r\nLocation: http://169.254.169.254/latest/meta-data\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                .unwrap();
        });

        let provider = active_from_snapshot(
            "whisper".into(),
            &CredentialsSnapshot {
                asr_endpoint: Some(format!("http://{address}/v1")),
                asr_model: Some("local-model".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(
            provider.list_models().await.unwrap_err(),
            "providerHttpStatus:307"
        );
        server.join().unwrap();
    }

    #[tokio::test]
    async fn keyless_selected_provider_validates_and_records_with_one_protocol() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = thread::spawn(move || {
            for _ in 0..2 {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let request = read_request(&mut stream);
                let text = String::from_utf8_lossy(&request);
                let headers = text.split("\r\n\r\n").next().unwrap().to_ascii_lowercase();
                assert!(headers.starts_with("post /audio/transcriptions http/1.1"));
                assert!(headers.contains("content-type: application/json"));
                assert!(!headers.contains("authorization:"));
                assert!(text.contains("input_audio"));
                let body = r#"{"text":"works"}"#;
                write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                )
                .unwrap();
            }
        });

        let provider = active_from_snapshot(
            "openrouter".into(),
            &CredentialsSnapshot {
                asr_endpoint: Some(format!("http://{address}")),
                asr_model: Some("local-model".into()),
                ..Default::default()
            },
        )
        .unwrap();
        provider.validate().await.unwrap();
        let session = provider.begin(Vec::new());
        session.consume_pcm_chunk(&[0; 8_000]);
        assert_eq!(session.finish().await.unwrap().text, "works");
        server.join().unwrap();
    }

    #[test]
    fn streaming_bridge_flushes_audio_before_live_chunks() {
        #[derive(Default)]
        struct RecordingConsumer(Mutex<Vec<u8>>);
        impl AudioConsumer for RecordingConsumer {
            fn consume_pcm_chunk(&self, pcm: &[u8]) {
                self.0.lock().extend_from_slice(pcm);
            }
        }

        let bridge = DeferredAsrBridge::new();
        bridge.consume_pcm_chunk(&[1, 2]);
        bridge.consume_pcm_chunk(&[3, 4]);
        let target = Arc::new(RecordingConsumer::default());
        let consumer: Arc<dyn AudioConsumer> = target.clone();
        assert_eq!(bridge.attach(consumer), 4);
        bridge.consume_pcm_chunk(&[5, 6]);
        assert_eq!(&*target.0.lock(), &[1, 2, 3, 4, 5, 6]);
    }

    fn read_request(stream: &mut TcpStream) -> Vec<u8> {
        let mut request = Vec::new();
        let mut chunk = [0; 8192];
        loop {
            let read = stream.read(&mut chunk).unwrap();
            if read == 0 {
                break;
            }
            request.extend_from_slice(&chunk[..read]);
            let Some(header_end) = request.windows(4).position(|bytes| bytes == b"\r\n\r\n") else {
                continue;
            };
            let headers = String::from_utf8_lossy(&request[..header_end]);
            let content_length = headers
                .lines()
                .find_map(|line| {
                    line.to_ascii_lowercase()
                        .strip_prefix("content-length:")
                        .and_then(|value| value.trim().parse::<usize>().ok())
                })
                .unwrap_or(0);
            if request.len() >= header_end + 4 + content_length {
                break;
            }
        }
        request
    }
}
