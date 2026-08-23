//! LLM polish / translate and ASR credential reading pipeline.
//!
//! Mechanically extracted from `coordinator.rs` (behavior preserved, only visibility promoted): streaming/one-shot
//! polish, polish+translate unified, ASR provider credential reading,
//! provider classifiers, Chinese script conversion, vocabulary phrases/hotwords reading.
//! polish-translate marker constants preserved as-is (parent module tests reference via super::).

#![allow(clippy::too_many_arguments)]

use std::collections::HashMap;

use super::*;

pub(crate) fn raw_style_pack_uses_llm(pack: &crate::types::StylePack) -> bool {
    !(pack.kind == crate::types::StylePackKind::Builtin
        && pack.id == crate::types::BUILTIN_STYLE_PACK_RAW_ID
        && pack.prompt == crate::types::StyleSystemPrompts::default().raw)
}

pub(crate) fn raw_mode_uses_llm(style_system_prompt: &str) -> bool {
    style_system_prompt != crate::types::StyleSystemPrompts::default().raw
}

/// `whisper` is OpenAI native; `siliconflow` / `zhipu` / `groq` all expose
/// OpenAI-compatible `/audio/transcriptions`, unified through `WhisperBatchASR`.
/// Adding a new OpenAI-compatible ASR only requires adding an entry here.
///
/// Note: DashScope's Qwen3-ASR-Flash is not in this category — it uses MultiModalConversation
/// (messages=[{content:[{audio:...}]}]) protocol, not Whisper multipart, requires
/// a separate ASR client, deferred to V2.
pub(crate) fn is_whisper_compatible_provider(id: &str) -> bool {
    matches!(
        id,
        "whisper" | "siliconflow" | "zhipu" | "groq" | "openrouter"
    )
}

/// Request body encoding for this provider. OpenRouter's `/audio/transcriptions` is
/// `application/json` + base64 audio (issue #582), other compatible providers use multipart.
pub(crate) fn whisper_request_format(provider_id: &str) -> crate::asr::whisper::AsrRequestFormat {
    match provider_id {
        "openrouter" => crate::asr::whisper::AsrRequestFormat::OpenRouterJson,
        _ => crate::asr::whisper::AsrRequestFormat::Multipart,
    }
}

/// Whether this provider's `/audio/transcriptions` supports `response_format=verbose_json`
/// and returns segments with `no_speech_prob` / `avg_logprob` / `compression_ratio`,
/// used for hallucination filtering.
///
/// - `whisper` (OpenAI) / `groq`: native Whisper, full support, filtering effective.
/// - `siliconflow`: models are SenseVoice / TeleSpeech, docs have no `response_format`,
///   sending verbose_json may be rejected, **kept off** using legacy `json`.
/// - `zhipu` (GLM-ASR): accepts verbose_json but doesn't produce the above metrics, filtering is no-op;
///   to minimize behavior change, also **kept off** here, only enabled for whisper/groq where benefit is confirmed.
pub(crate) fn whisper_supports_verbose_json(provider_id: &str) -> bool {
    matches!(provider_id, "whisper" | "groq")
}

pub(crate) fn is_bailian_provider(id: &str) -> bool {
    id == crate::asr::bailian::PROVIDER_ID
}

pub(crate) fn is_mimo_provider(id: &str) -> bool {
    id == crate::asr::mimo::PROVIDER_ID
}

pub(crate) fn apply_chinese_script_variant(text: &str, variant_key: Option<&str>) -> String {
    if text.is_empty() {
        return String::new();
    }
    let config = match variant_key {
        Some(k) if k.starts_with("zh-Hans") => Some(BuiltinConfig::T2s),
        Some(k) if k.starts_with("zh-Hant") => Some(BuiltinConfig::S2t),
        _ => None,
    };
    let Some(config) = config else {
        return text.to_string();
    };
    match OpenCC::from_config(config) {
        Ok(converter) => converter.convert(text),
        Err(err) => {
            log::warn!("[coord] OpenCC init failed, skip script conversion: {err}");
            text.to_string()
        }
    }
}

/// Polish text; on failure returns original text + reason, caller uses this to show error capsule + write history error_code.
/// Previously always returned String, caller couldn't get failure signal → user wondered "why did style setting not take effect". issue #57.
/// Three-state result for streaming polish, letting upper layer (dictation pipeline) distinguish:
/// "already streamed out", "degraded to one-shot", and "truly failed, fallback to raw" three cases.
pub(crate) enum StreamingPolishOutcome {
    /// Streaming polish succeeded, `String` is the complete text already delivered to `on_delta` during streaming (used for
    /// writing history, hit statistics). Caller should NOT call `inserter.insert(&text)` again because characters
    /// have already fallen at cursor via keyboard events.
    Streamed(String),
    /// Current config doesn't support streaming: user didn't enable streaming_insert / Gemini provider / Codex
    /// provider / Raw mode / translate mode / not macOS. Caller should fall back to existing
    /// `polish_or_passthrough` one-shot path, identical to historical behavior.
    UnsupportedFallback,
    /// Streaming failed (HTTP / parse / empty stream etc). `String` is the failure reason, caller should
    /// fall back to raw (same semantics as `polish_or_passthrough` failure branch).
    Failed(String),
}

/// Streaming polish entry. Returns `UnsupportedFallback` for all cases that don't support streaming,
/// allowing caller to transparently degrade. Does not modify any persistence / focus / cursor state.
///
/// `on_delta` is called once per SSE chunk received (synchronous), caller is responsible for actually
/// simulating keyboard events to deliver chunk to cursor — see `coordinator/dictation.rs` streaming branch.
/// `should_cancel` returns true when user cancels, immediately breaks SSE read loop to avoid burning quota.
pub(crate) async fn polish_or_passthrough_streaming<F, C>(
    raw: &RawTranscript,
    mode: PolishMode,
    hotwords: &[String],
    style_system_prompt: &str,
    output_language_variants: &HashMap<String, String>,
    front_app: Option<&str>,
    prior_turns: &[(String, String)],
    on_delta: F,
    should_cancel: C,
) -> StreamingPolishOutcome
where
    F: Fn(&str) + Send + Sync,
    C: Fn() -> bool + Send + Sync,
{
    if mode == PolishMode::Raw && !raw_mode_uses_llm(style_system_prompt) {
        log::info!("[coord] streaming polish skipped: mode=Raw, fall back to one-shot");
        return StreamingPolishOutcome::UnsupportedFallback;
    }
    let provider = match llm_provider::active() {
        Ok(p) => p,
        Err(e) => {
            log::error!("[coord] streaming polish: build provider failed: {e}");
            return StreamingPolishOutcome::Failed(e.to_string());
        }
    };
    log::info!(
        "[coord] streaming polish START: mode={:?} raw_chars={} prior_turns={}",
        mode,
        raw.text.chars().count(),
        prior_turns.len()
    );
    match provider
        .run(RuntimeRequest::streaming_polish(
            &raw.text,
            mode,
            hotwords,
            style_system_prompt,
            output_language_variants,
            front_app,
            prior_turns,
            &on_delta,
            &should_cancel,
        ))
        .await
    {
        Ok(CapabilityResult::Supported(text)) => {
            log::info!(
                "[coord] streaming polish OK: final_chars={}",
                text.chars().count()
            );
            StreamingPolishOutcome::Streamed(text)
        }
        Ok(CapabilityResult::Unsupported) => {
            log::info!(
                "[coord] streaming polish skipped: provider does not support streaming, fall back to one-shot"
            );
            StreamingPolishOutcome::UnsupportedFallback
        }
        Err(e) => {
            let reason = e.to_string();
            log::error!("[coord] streaming polish FAILED: {reason}");
            StreamingPolishOutcome::Failed(reason)
        }
    }
}

pub(crate) async fn polish_or_passthrough(
    raw: &RawTranscript,
    mode: PolishMode,
    hotwords: &[String],
    style_system_prompt: &str,
    output_language_variants: &HashMap<String, String>,
    front_app: Option<&str>,
    prior_turns: &[(String, String)],
) -> (String, Option<String>) {
    if mode == PolishMode::Raw && !raw_mode_uses_llm(style_system_prompt) {
        return (raw.text.clone(), None);
    }
    match polish_text(
        &raw.text,
        mode,
        hotwords,
        style_system_prompt,
        output_language_variants,
        front_app,
        prior_turns,
    )
    .await
    {
        Ok(s) => (s, None),
        Err(e) => {
            let reason = e.to_string();
            log::error!("[coord] polish failed, falling back to raw: {reason}");
            (raw.text.clone(), Some(reason))
        }
    }
}

pub(crate) async fn polish_text(
    raw: &str,
    mode: PolishMode,
    hotwords: &[String],
    style_system_prompt: &str,
    output_language_variants: &HashMap<String, String>,
    front_app: Option<&str>,
    prior_turns: &[(String, String)],
) -> anyhow::Result<String> {
    let provider = llm_provider::active()?;
    polish_with_provider(
        &provider,
        raw,
        mode,
        hotwords,
        style_system_prompt,
        output_language_variants,
        front_app,
        prior_turns,
    )
    .await
}

async fn polish_with_provider(
    provider: &ActiveLlmProvider,
    raw: &str,
    mode: PolishMode,
    hotwords: &[String],
    style_system_prompt: &str,
    output_language_variants: &HashMap<String, String>,
    front_app: Option<&str>,
    prior_turns: &[(String, String)],
) -> anyhow::Result<String> {
    match provider
        .run(RuntimeRequest::polish(
            raw,
            mode,
            hotwords,
            style_system_prompt,
            output_language_variants,
            front_app,
            prior_turns,
        ))
        .await?
    {
        CapabilityResult::Supported(text) => Ok(text),
        CapabilityResult::Unsupported => anyhow::bail!("LLM polish is unsupported"),
    }
}

async fn translate_with_provider(
    provider: &ActiveLlmProvider,
    raw: &str,
    target_language: &str,
    front_app: Option<&str>,
) -> anyhow::Result<String> {
    match provider
        .run(RuntimeRequest::translate(raw, target_language, front_app))
        .await?
    {
        CapabilityResult::Supported(text) => Ok(text),
        CapabilityResult::Unsupported => anyhow::bail!("LLM translation is unsupported"),
    }
}

/// Two-section sentinel for "polish+translate" single call. Model outputs `SRC\npolished_source\nTGT\ntranslation`,
/// parser splits accordingly. These two strings must exactly match what build_polish_translate_system_prompt
/// tells the model.
pub(crate) const POLISH_TRANSLATE_SRC_MARKER: &str = "[[PRESSINSERT_POLISHED_SOURCE]]";
pub(crate) const POLISH_TRANSLATE_TGT_MARKER: &str = "[[PRESSINSERT_TRANSLATION]]";

/// Compose "first polish source, then translate" system prompt: appends "additional output polished source"
/// and strict two-section format (overrides original prompt's "only output translation") on top of original
/// translation prompt. Translation is still the main product to insert at user cursor,
/// so original translation rules are fully preserved; polished source is only for conversation context, lightly cleaned.
pub(crate) fn build_polish_translate_system_prompt(target_language: &str) -> String {
    let base = crate::polish::prompts::translate_system_prompt(target_language);
    format!(
        "{base}\n\n\
         # 额外输出：润色后的源文（仅用于对话上下文，不展示给用户）\n\
         在译文之前，先把上面的原始转写**按它本来的语言**润色一遍：去掉口癖（嗯 / 那个 / um）、\
         补必要标点、纠正明显的识别错误，但**不翻译、不改写风格、不增删意思**。\n\n\
         # 输出格式（覆盖上面\u{201C}只输出译文\u{201D}的说明，严格遵守）\n\
         严格按下面两段输出，两个标记必须原样出现、各占一行，标记之外不要有任何多余文字：\n\
         {src}\n\
         （这里放润色后的源文，保持原语言）\n\
         {tgt}\n\
         （这里放翻译成\u{300C}{lang}\u{300D}的译文）",
        base = base,
        src = POLISH_TRANSLATE_SRC_MARKER,
        tgt = POLISH_TRANSLATE_TGT_MARKER,
        lang = target_language,
    )
}

/// Parse "polish+translate" single call output → Some((polished_source, translation)).
/// If translation marker found and translation non-empty → Some((source, translation)): when source marker missing
/// or source segment empty, source is None, translation takes clean body after marker.
/// **No translation marker, or translation segment empty (model truncated / only output marker) → None**,
/// means no credible translation obtained, caller should fall back to dedicated translation — avoid treating
/// empty string as "successful translation" inserted at cursor and losing characters.
pub(crate) fn split_polish_translate_output(raw: &str) -> Option<(Option<String>, String)> {
    let tgt_idx = raw.find(POLISH_TRANSLATE_TGT_MARKER)?;
    let translation = raw[tgt_idx + POLISH_TRANSLATE_TGT_MARKER.len()..]
        .trim()
        .to_string();
    if translation.is_empty() {
        return None;
    }
    let before_tgt = &raw[..tgt_idx];
    let source = before_tgt
        .find(POLISH_TRANSLATE_SRC_MARKER)
        .map(|i| {
            before_tgt[i + POLISH_TRANSLATE_SRC_MARKER.len()..]
                .trim()
                .to_string()
        })
        .filter(|s| !s.is_empty());
    Some((source, translation))
}

/// Translation path -- single LLM call polishes source + translates simultaneously. Like polish, returns
/// original text + failure reason on failure, avoiding "no character loss" contract violation (CLAUDE.md).
/// Returns (translation to insert, polished source for context, failure reason).
#[allow(clippy::too_many_arguments)]
pub(crate) async fn polish_and_translate_or_passthrough(
    raw: &RawTranscript,
    target_language: &str,
    mode: PolishMode,
    hotwords: &[String],
    front_app: Option<&str>,
    prior_turns: &[(String, String)],
) -> (String, Option<String>, Option<String>) {
    let system_prompt = build_polish_translate_system_prompt(target_language);
    let no_output_language_overrides = HashMap::new();
    let provider = match llm_provider::active() {
        Ok(provider) => provider,
        Err(error) => {
            let reason = error.to_string();
            log::error!("[coord] polish+translate provider resolution failed, using raw: {reason}");
            return (raw.text.clone(), None, Some(reason));
        }
    };
    match polish_with_provider(
        &provider,
        &raw.text,
        mode,
        hotwords,
        &system_prompt,
        &no_output_language_overrides,
        front_app,
        prior_turns,
    )
    .await
    {
        Ok(out) => match split_polish_translate_output(&out) {
            Some((source, translation)) => (translation, source, None),
            None => {
                // Model didn't output two-section format: fall back to dedicated translate to get clean
                // translation, avoid inserting malformed output at cursor. At this point there is no
                // trusted source text, this translation history does not participate in subsequent normal
                // polish context.
                log::warn!(
                    "[coord] polish+translate output missing markers; falling back to plain translate"
                );
                match translate_with_provider(&provider, &raw.text, target_language, front_app)
                    .await
                {
                    Ok(translation) => (translation, None, None),
                    Err(e) => {
                        let reason = e.to_string();
                        log::error!("[coord] fallback translate failed, using raw: {reason}");
                        (raw.text.clone(), None, Some(reason))
                    }
                }
            }
        },
        Err(e) => {
            let reason = e.to_string();
            log::error!("[coord] polish+translate failed, falling back to raw: {reason}");
            (raw.text.clone(), None, Some(reason))
        }
    }
}

/// Infallible credential read — swallows keyring errors, returns `None` for missing.
pub(crate) fn vault_get(account: CredentialAccount) -> Option<String> {
    CredentialsVault::get(account).ok().flatten()
}

/// issue #609 F-01 twin gap: ASR custom endpoints also carry API Key in requests; runtime dictation path
/// (not "Test Connection" button) previously bypassed SSRF validation entirely. Performs literal host/IP
/// validation on http/https Whisper-compatible / Mimo endpoints consistent with LLM path; when hitting
/// rejected addresses like metadata/CGNAT/link-local, **fail-closed** -- returns provided safe fallback
/// value (Whisper uses empty string -> transcription_url parsing fails, request not sent; Mimo uses
/// official DEFAULT_ENDPOINT), never points Key-carrying requests to rejected address.
/// Note: after F-01 relaxation, LAN (RFC1918/ULA) http ASR endpoints are allowed through by
/// the shared endpoint policy (supporting LAN self-hosted Whisper gateway), so we also return as-is here
/// instead of falling back (see its doc security tradeoffs).
pub(crate) fn guard_asr_http_endpoint(base_url: String, safe_fallback: &str) -> String {
    if base_url.trim().is_empty() {
        return base_url;
    }
    match crate::provider_endpoint::validate_http_endpoint(&base_url, "ASR endpoint") {
        Ok(()) => base_url,
        Err(e) => {
            log::error!(
                "[asr] Custom ASR endpoint rejected by SSRF validation, falling back to safe default (prevent credential leak): {e}"
            );
            safe_fallback.to_string()
        }
    }
}

/// Applies the same literal host/IP policy to Bailian's WebSocket endpoint.
/// Public endpoints must use `wss`; `ws` remains available for explicitly configured
/// localhost/LAN deployments, matching the HTTP ASR policy above.
pub(crate) fn guard_asr_websocket_endpoint(endpoint: String, safe_fallback: &str) -> String {
    if endpoint.trim().is_empty() {
        return endpoint;
    }
    match crate::provider_endpoint::validate_websocket_endpoint(&endpoint, "ASR WebSocket endpoint")
    {
        Ok(()) => endpoint,
        Err(e) => {
            log::error!(
                "[asr] Custom ASR WebSocket endpoint rejected by SSRF validation, falling back to safe default (prevent credential leak): {e}"
            );
            safe_fallback.to_string()
        }
    }
}

pub(crate) fn read_whisper_credentials(provider: &str) -> (String, String, String) {
    let api_key = vault_get(CredentialAccount::AsrApiKey).unwrap_or_default();
    let config = crate::provider_presets::asr_config(
        provider,
        vault_get(CredentialAccount::AsrEndpoint),
        vault_get(CredentialAccount::AsrModel),
    )
    .unwrap_or_else(|| crate::provider_presets::EffectiveProviderConfig {
        endpoint: String::new(),
        model: String::new(),
    });
    let base_url = guard_asr_http_endpoint(
        config.endpoint,
        crate::provider_presets::asr_config(provider, None, None)
            .as_ref()
            .map_or("", |default| default.endpoint.as_str()),
    );
    (api_key, base_url, config.model)
}

pub(crate) fn read_mimo_credentials() -> (String, String, String) {
    let api_key = vault_get(CredentialAccount::AsrApiKey).unwrap_or_default();
    let config = crate::provider_presets::asr_config(
        crate::asr::mimo::PROVIDER_ID,
        vault_get(CredentialAccount::AsrEndpoint),
        vault_get(CredentialAccount::AsrModel),
    )
    .expect("Mimo preset must define endpoint and model");
    let base_url = guard_asr_http_endpoint(config.endpoint, crate::asr::mimo::DEFAULT_ENDPOINT);
    (api_key, base_url, config.model)
}

pub(crate) fn read_bailian_credentials() -> BailianCredentials {
    let api_key = vault_get(CredentialAccount::AsrApiKey).unwrap_or_default();
    let config = crate::provider_presets::asr_config(
        crate::asr::bailian::PROVIDER_ID,
        vault_get(CredentialAccount::AsrEndpoint),
        vault_get(CredentialAccount::AsrModel),
    )
    .expect("Bailian preset must define endpoint and model");
    let vocabulary_id =
        vault_get(CredentialAccount::AsrVocabularyId).filter(|s| !s.trim().is_empty());
    BailianCredentials {
        api_key,
        endpoint: guard_asr_websocket_endpoint(
            config.endpoint,
            crate::asr::bailian::DEFAULT_ENDPOINT,
        ),
        model: config.model,
        vocabulary_id,
    }
}

pub(crate) fn read_volc_credentials() -> VolcengineCredentials {
    let app_id = vault_get(CredentialAccount::VolcengineAppKey).unwrap_or_default();
    let access_token = vault_get(CredentialAccount::VolcengineAccessKey).unwrap_or_default();
    let resource_id = crate::provider_presets::volcengine_resource_id(vault_get(
        CredentialAccount::VolcengineResourceId,
    ));
    VolcengineCredentials {
        app_id,
        access_token,
        resource_id,
    }
}

pub(crate) fn enabled_hotwords(inner: &Arc<Inner>) -> Vec<DictionaryHotword> {
    inner
        .stores
        .vocab
        .list()
        .unwrap_or_default()
        .into_iter()
        .map(|e| DictionaryHotword {
            phrase: e.phrase,
            enabled: e.enabled,
        })
        .collect()
}

pub(crate) async fn answer_chat_dispatch<F, C>(
    messages: &[crate::types::QaChatMessage],
    output_language_variants: &HashMap<String, String>,
    front_app: Option<&str>,
    on_delta: F,
    should_cancel: C,
) -> anyhow::Result<String>
where
    F: Fn(&str) + Send + Sync,
    C: Fn() -> bool + Send + Sync,
{
    let provider = llm_provider::active()?;
    match provider
        .run(RuntimeRequest::answer_chat(
            messages,
            output_language_variants,
            front_app,
            &on_delta,
            &should_cancel,
        ))
        .await?
    {
        CapabilityResult::Supported(text) => Ok(text),
        CapabilityResult::Unsupported => anyhow::bail!("LLM chat is unsupported"),
    }
}

pub(crate) fn enabled_phrases(inner: &Arc<Inner>) -> Vec<String> {
    inner
        .stores
        .vocab
        .list()
        .unwrap_or_default()
        .into_iter()
        .filter(|e| e.enabled)
        .map(|e| e.phrase)
        .collect()
}
