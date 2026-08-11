use super::*;

#[cfg(target_os = "windows")]
pub(crate) fn ensure_microphone_permission() -> Result<(), String> {
    if crate::permissions::windows_microphone_access_explicitly_denied() {
        return Err("Microphone permission required, current status: Denied".to_string());
    }
    Ok(())
}

#[cfg(not(target_os = "windows"))]
pub(crate) fn ensure_microphone_permission() -> Result<(), String> {
    use crate::permissions::{self, PermissionStatus};

    let status = permissions::check_microphone();
    if !matches!(
        status,
        PermissionStatus::Granted | PermissionStatus::NotApplicable
    ) {
        let requested = permissions::request_microphone();
        if !matches!(
            requested,
            PermissionStatus::Granted | PermissionStatus::NotApplicable
        ) {
            return Err(format!(
                "Microphone permission required, current status: {requested:?}"
            ));
        }
    }
    Ok(())
}

pub(crate) fn ensure_asr_credentials() -> Result<(), String> {
    let active_asr = CredentialsVault::get_active_asr();

    if active_asr_provider_kind(&active_asr) == ActiveAsrProviderKind::Volcengine {
        let creds = read_volc_credentials();
        if creds.app_id.trim().is_empty() || creds.access_token.trim().is_empty() {
            return Err(
                "Please fill in the Volcengine ASR App Key and Access Key in settings first"
                    .to_string(),
            );
        }
        return Ok(());
    }

    // Whisper-compatible, Bailian, Mimo — all use AsrApiKey.
    let api_key = vault_get(CredentialAccount::AsrApiKey).unwrap_or_default();
    let endpoint = vault_get(CredentialAccount::AsrEndpoint);
    let model = vault_get(CredentialAccount::AsrModel);
    if crate::provider_presets::asr_config(&active_asr, endpoint.clone(), model).is_none() {
        return Err("Please configure the ASR provider endpoint and model first".to_string());
    }
    if api_key.trim().is_empty()
        && crate::provider_presets::asr_requires_api_key(&active_asr, endpoint.as_deref())
    {
        Err("Please fill in the ASR provider API Key in settings first".to_string())
    } else {
        Ok(())
    }
}

pub(crate) enum AsrStart {
    Volcengine {
        asr: Arc<VolcengineStreamingASR>,
        bridge: Arc<DeferredAsrBridge>,
    },
    Bailian {
        asr: Arc<BailianRealtimeASR>,
        bridge: Arc<DeferredAsrBridge>,
    },
    Ready {
        active: ActiveAsr,
        consumer: Arc<dyn crate::recorder::AudioConsumer>,
    },
}

impl AsrStart {
    pub(crate) fn active_asr(&self) -> ActiveAsr {
        match self {
            AsrStart::Volcengine { asr, .. } => ActiveAsr::Volcengine(Arc::clone(asr)),
            AsrStart::Bailian { asr, .. } => ActiveAsr::Bailian(Arc::clone(asr)),
            AsrStart::Ready { active, .. } => active.clone(),
        }
    }

    pub(crate) fn recorder_consumer(&self) -> Arc<dyn crate::recorder::AudioConsumer> {
        match self {
            AsrStart::Volcengine { bridge, .. } => Arc::clone(bridge) as _,
            AsrStart::Bailian { bridge, .. } => Arc::clone(bridge) as _,
            AsrStart::Ready { consumer, .. } => Arc::clone(consumer),
        }
    }

    pub(crate) async fn open_streaming_session(&self, log_prefix: &str) -> Result<(), String> {
        match self {
            AsrStart::Volcengine { asr, bridge } => {
                asr.open_session().await.map_err(|e| e.to_string())?;
                let target: Arc<dyn crate::recorder::AudioConsumer> = Arc::clone(asr) as _;
                let flushed = bridge.attach(target);
                log::info!(
                    "[coord] {log_prefix}ASR connected; flushed {flushed} deferred audio bytes"
                );
                Ok(())
            }
            AsrStart::Bailian { asr, bridge } => {
                asr.open_session().await.map_err(|e| e.to_string())?;
                let target: Arc<dyn crate::recorder::AudioConsumer> = Arc::clone(asr) as _;
                let flushed = bridge.attach(target);
                log::info!(
                    "[coord] {log_prefix}Bailian ASR connected; flushed {flushed} deferred audio bytes"
                );
                Ok(())
            }
            AsrStart::Ready { .. } => Ok(()),
        }
    }

    pub(crate) fn streaming_label(&self) -> Option<&'static str> {
        match self {
            AsrStart::Bailian { .. } => Some("Bailian"),
            AsrStart::Volcengine { .. } => Some("ASR"),
            AsrStart::Ready { .. } => None,
        }
    }
}

pub(crate) fn build_asr_start(inner: &Arc<Inner>, active_asr: &str) -> AsrStart {
    match active_asr_provider_kind(active_asr) {
        ActiveAsrProviderKind::Bailian => AsrStart::Bailian {
            asr: Arc::new(BailianRealtimeASR::new(read_bailian_credentials())),
            bridge: Arc::new(DeferredAsrBridge::new()),
        },
        ActiveAsrProviderKind::Mimo => {
            let (api_key, base_url, model) = read_mimo_credentials();
            let mimo = Arc::new(MimoBatchASR::new(api_key, base_url, model));
            let active = ActiveAsr::Mimo(Arc::clone(&mimo));
            let consumer: Arc<dyn crate::recorder::AudioConsumer> = mimo;
            AsrStart::Ready { active, consumer }
        }
        ActiveAsrProviderKind::WhisperCompatible => {
            let (api_key, base_url, model) = read_whisper_credentials(active_asr);
            let whisper_prompt =
                crate::asr::whisper::build_prompt_from_phrases(&enabled_phrases(inner));
            let whisper = Arc::new(
                WhisperBatchASR::new(
                    api_key,
                    base_url,
                    model,
                    whisper_prompt,
                    batch_asr_chunk_limit_ms(active_asr),
                    whisper_supports_verbose_json(active_asr),
                )
                .with_request_format(whisper_request_format(active_asr)),
            );
            let active = ActiveAsr::Whisper(Arc::clone(&whisper));
            let consumer: Arc<dyn crate::recorder::AudioConsumer> = whisper;
            AsrStart::Ready { active, consumer }
        }
        ActiveAsrProviderKind::Volcengine => AsrStart::Volcengine {
            asr: Arc::new(VolcengineStreamingASR::new(
                read_volc_credentials(),
                enabled_hotwords(inner),
            )),
            bridge: Arc::new(DeferredAsrBridge::new()),
        },
    }
}

pub(crate) const COORDINATOR_GLOBAL_TIMEOUT_SECS: u64 = 15;

pub(crate) struct DeferredAsrBridge {
    state: Mutex<DeferredAsrState>,
}

pub(crate) struct DeferredAsrState {
    target: Option<Arc<dyn crate::recorder::AudioConsumer>>,
    pending_audio: Vec<u8>,
    attaching: bool,
}

impl DeferredAsrBridge {
    pub(crate) fn new() -> Self {
        Self {
            state: Mutex::new(DeferredAsrState {
                target: None,
                pending_audio: Vec::new(),
                attaching: false,
            }),
        }
    }

    pub(crate) fn attach(&self, target: Arc<dyn crate::recorder::AudioConsumer>) -> usize {
        let mut flushed_bytes = 0;
        {
            let mut state = self.state.lock();
            state.attaching = true;
        }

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

impl crate::recorder::AudioConsumer for DeferredAsrBridge {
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
