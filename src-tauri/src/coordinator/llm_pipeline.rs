//! LLM polish / translate / provider building / credential reading pipeline.
//!
//! Mechanically extracted from `coordinator.rs` (behavior preserved, only visibility promoted): streaming/one-shot
//! polish, polish+translate unified, ASR/LLM provider credential reading and ActiveLLMProvider construction,
//! provider classifiers and Chinese script preference, vocabulary phrases/hotwords reading.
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

/// Determine the Chinese variant key for OpenCC post-processing from the user's
/// working languages and language variant preferences.
///
/// Returns `None` (no-op) when:
/// - No Chinese language is in `working_languages`
/// - Both "简体中文" and "繁体中文" are selected (per design: keep input script unchanged)
pub(crate) fn chinese_variant_key_for_opencc(
    working_languages: &[String],
    language_variants: &HashMap<String, String>,
) -> Option<String> {
    let has_simplified = working_languages.iter().any(|l| l.trim() == "简体中文");
    let has_traditional = working_languages.iter().any(|l| l.trim() == "繁体中文");
    if has_simplified && has_traditional {
        return None;
    }
    if has_simplified {
        return language_variants.get("简体中文").cloned();
    }
    if has_traditional {
        return language_variants.get("繁体中文").cloned();
    }
    None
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
    working_languages: &[String],
    language_variants: &HashMap<String, String>,
    llm_thinking_enabled: bool,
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
    let active_llm = CredentialsVault::get_active_llm();
    if active_llm == "gemini" {
        // Gemini uses native :streamGenerateContent?alt=sse, does not go through ActiveLLMProvider enum.
        return match build_gemini_streaming_polish(
            &raw.text,
            mode,
            hotwords,
            style_system_prompt,
            working_languages,
            language_variants,
            front_app,
            prior_turns,
            llm_thinking_enabled,
            on_delta,
            should_cancel,
        )
        .await
        {
            Ok(text) => StreamingPolishOutcome::Streamed(text),
            Err(e) => {
                let reason = e.to_string();
                log::error!("[coord] gemini streaming polish FAILED: {reason}");
                StreamingPolishOutcome::Failed(reason)
            }
        };
    }
    let provider = match build_active_llm_provider(llm_thinking_enabled) {
        Ok(p) => p,
        Err(e) => {
            log::error!("[coord] streaming polish: build provider failed: {e}");
            return StreamingPolishOutcome::Failed(e.to_string());
        }
    };
    if !provider.supports_streaming_polish() {
        log::info!(
            "[coord] streaming polish skipped: provider does not support streaming, fall back to one-shot"
        );
        return StreamingPolishOutcome::UnsupportedFallback;
    }
    log::info!(
        "[coord] streaming polish START: mode={:?} raw_chars={} prior_turns={}",
        mode,
        raw.text.chars().count(),
        prior_turns.len()
    );
    match provider
        .polish_streaming(
            &raw.text,
            mode,
            hotwords,
            style_system_prompt,
            working_languages,
            language_variants,
            front_app,
            prior_turns,
            on_delta,
            should_cancel,
        )
        .await
    {
        Ok(text) => {
            log::info!(
                "[coord] streaming polish OK: final_chars={}",
                text.chars().count()
            );
            StreamingPolishOutcome::Streamed(text)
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
    working_languages: &[String],
    language_variants: &HashMap<String, String>,
    llm_thinking_enabled: bool,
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
        working_languages,
        language_variants,
        llm_thinking_enabled,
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
    working_languages: &[String],
    language_variants: &HashMap<String, String>,
    llm_thinking_enabled: bool,
    front_app: Option<&str>,
    prior_turns: &[(String, String)],
) -> anyhow::Result<String> {
    if CredentialsVault::get_active_llm() == "gemini" {
        let provider = build_gemini_provider(llm_thinking_enabled)?;
        return Ok(provider
            .polish(
                raw,
                mode,
                hotwords,
                style_system_prompt,
                working_languages,
                language_variants,
                front_app,
                prior_turns,
            )
            .await?);
    }

    let provider = build_active_llm_provider(llm_thinking_enabled)?;
    Ok(provider
        .polish(
            raw,
            mode,
            hotwords,
            style_system_prompt,
            working_languages,
            language_variants,
            front_app,
            prior_turns,
        )
        .await?)
}

/// Dedicated translation (translate only, no polish, single turn). Currently serves as fallback when
/// "polish+translate" unified call parsing fails — when model doesn't output two-section format,
/// falls back here to get one clean translation instead of inserting malformed output as translation.
pub(crate) async fn translate_text(
    raw: &str,
    target_language: &str,
    working_languages: &[String],
    llm_thinking_enabled: bool,
    front_app: Option<&str>,
) -> anyhow::Result<String> {
    if CredentialsVault::get_active_llm() == "gemini" {
        let provider = build_gemini_provider(llm_thinking_enabled)?;
        return Ok(provider
            .translate_to(raw, target_language, working_languages, front_app)
            .await?);
    }

    let provider = build_active_llm_provider(llm_thinking_enabled)?;
    Ok(provider
        .translate_to(raw, target_language, working_languages, front_app)
        .await?)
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
    working_languages: &[String],
    language_variants: &HashMap<String, String>,
    llm_thinking_enabled: bool,
    front_app: Option<&str>,
    prior_turns: &[(String, String)],
) -> (String, Option<String>, Option<String>) {
    let system_prompt = build_polish_translate_system_prompt(target_language);
    match polish_text(
        &raw.text,
        mode,
        hotwords,
        &system_prompt,
        working_languages,
        language_variants,
        llm_thinking_enabled,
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
                match translate_text(
                    &raw.text,
                    target_language,
                    working_languages,
                    llm_thinking_enabled,
                    front_app,
                )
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
/// `validate_llm_endpoint` (supporting LAN self-hosted Whisper gateway), so we also return as-is here
/// instead of falling back (see its doc security tradeoffs).
pub(crate) fn guard_asr_http_endpoint(base_url: String, safe_fallback: &str) -> String {
    if base_url.trim().is_empty() {
        return base_url;
    }
    match validate_llm_endpoint(&base_url) {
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
    match validate_asr_websocket_endpoint(&endpoint) {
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
    working_languages: &[String],
    language_variants: &HashMap<String, String>,
    llm_thinking_enabled: bool,
    front_app: Option<&str>,
    on_delta: F,
    should_cancel: C,
) -> anyhow::Result<String>
where
    F: Fn(&str) + Send + Sync,
    C: Fn() -> bool + Send + Sync,
{
    if CredentialsVault::get_active_llm() == "gemini" {
        let provider = build_gemini_provider(llm_thinking_enabled)?;
        return Ok(provider
            .answer_chat_streaming(
                messages,
                working_languages,
                language_variants,
                front_app,
                on_delta,
                should_cancel,
            )
            .await?);
    }

    let provider = build_active_llm_provider(llm_thinking_enabled)?;
    Ok(provider
        .answer_chat_streaming(
            messages,
            working_languages,
            language_variants,
            front_app,
            on_delta,
            should_cancel,
        )
        .await?)
}

/// Gemini native streaming polish with START/OK logging.
async fn build_gemini_streaming_polish<F, C>(
    raw_text: &str,
    mode: PolishMode,
    hotwords: &[String],
    style_system_prompt: &str,
    working_languages: &[String],
    language_variants: &HashMap<String, String>,
    front_app: Option<&str>,
    prior_turns: &[(String, String)],
    llm_thinking_enabled: bool,
    on_delta: F,
    should_cancel: C,
) -> anyhow::Result<String>
where
    F: Fn(&str) + Send + Sync,
    C: Fn() -> bool + Send + Sync,
{
    let provider = build_gemini_provider(llm_thinking_enabled)?;
    log::info!(
        "[coord] streaming polish START: provider=gemini model={} mode={:?} raw_chars={} prior_turns={}",
        provider.config().model,
        mode,
        raw_text.chars().count(),
        prior_turns.len()
    );
    let text = provider
        .polish_streaming(
            raw_text,
            mode,
            hotwords,
            style_system_prompt,
            working_languages,
            language_variants,
            front_app,
            prior_turns,
            on_delta,
            should_cancel,
        )
        .await?;
    log::info!(
        "[coord] streaming polish OK: provider=gemini final_chars={}",
        text.chars().count()
    );
    Ok(text)
}

/// Read Gemini credentials from the active provider's scoped ark.* slots.
/// Missing endpoint/model overrides resolve through the shared provider preset.
///
/// Strips trailing `/` from base_url for stable `llm_gemini::generate_content_url` concatenation.
/// Does not strip `/chat/completions` suffix -- only OpenAI-compatible path has that suffix, native
/// Gemini does not.
pub(crate) fn read_gemini_credentials() -> anyhow::Result<(String, String, String)> {
    let api_key = CredentialsVault::get(CredentialAccount::ArkApiKey)?.unwrap_or_default();
    if api_key.trim().is_empty() {
        anyhow::bail!("API Key is empty");
    }
    let config = crate::provider_presets::llm_config(
        "gemini",
        CredentialsVault::get(CredentialAccount::ArkEndpoint)?,
        CredentialsVault::get(CredentialAccount::ArkModelId)?,
    )
    .ok_or_else(|| anyhow::anyhow!("Gemini endpoint or model is empty"))?;
    let base_url = resolve_gemini_base_url(Some(config.endpoint))?;
    Ok((api_key, config.model, base_url))
}

/// Normalize and validate Gemini base_url (pure function, convenient for unit tests).
///
/// issue #609 H-01: Gemini's base_url is also attacker-controlled (user can modify
/// `ArkEndpoint` in credentials), must pass SSRF configuration validation same as ark/OpenAI path,
/// otherwise API Key-carrying requests can be pointed to internal network / metadata service.
pub(crate) fn resolve_gemini_base_url(endpoint: Option<String>) -> anyhow::Result<String> {
    let base_url = endpoint
        .unwrap_or_else(|| "https://generativelanguage.googleapis.com/v1beta".to_string())
        .trim_end_matches('/')
        .to_string();
    validate_llm_endpoint(&base_url)?;
    Ok(base_url)
}

/// Construct `GeminiProvider` from credentials. Gemini bypasses `ActiveLLMProvider` enum —
/// uses native `generateContent` + `x-goog-api-key` auth instead of OpenAI-compatible Bearer.
fn build_gemini_provider(llm_thinking_enabled: bool) -> anyhow::Result<GeminiProvider> {
    let (api_key, model, base_url) = read_gemini_credentials()?;
    Ok(GeminiProvider::new(
        GeminiConfig::new(api_key, model, base_url).with_thinking_enabled(llm_thinking_enabled),
    ))
}

pub(crate) fn build_active_llm_provider(
    llm_thinking_enabled: bool,
) -> anyhow::Result<ActiveLLMProvider> {
    let active = CredentialsVault::get_active_llm();
    let model = CredentialsVault::get(CredentialAccount::ArkModelId)?;
    if active == CODEX_OAUTH_PROVIDER_ID {
        let config = CodexOAuthConfig::new(
            model
                .filter(|model| !model.trim().is_empty())
                .unwrap_or_else(|| CODEX_DEFAULT_MODEL.to_string()),
        )
        .with_thinking_enabled(llm_thinking_enabled);
        return Ok(ActiveLLMProvider::Codex(CodexOAuthLLMProvider::new(config)));
    }

    let api_key = CredentialsVault::get(CredentialAccount::ArkApiKey)?.unwrap_or_default();
    let config = crate::provider_presets::llm_config(
        &active,
        CredentialsVault::get(CredentialAccount::ArkEndpoint)?,
        model,
    )
    .ok_or_else(|| anyhow::anyhow!("LLM endpoint or model is empty"))?;
    let endpoint = resolve_ark_endpoint_with_policy(&active, &api_key, Some(config.endpoint))?;
    let base_url = endpoint
        .trim_end_matches("/chat/completions")
        .trim_end_matches('/')
        .to_string();
    let config =
        OpenAICompatibleConfig::new(active, "PressInsert LLM", base_url, api_key, config.model)
            .with_thinking_enabled(llm_thinking_enabled);
    Ok(ActiveLLMProvider::OpenAI(OpenAICompatibleLLMProvider::new(
        config,
    )))
}

pub(crate) fn resolve_ark_endpoint_with_policy(
    provider: &str,
    api_key: &str,
    endpoint: Option<String>,
) -> anyhow::Result<String> {
    if api_key.trim().is_empty()
        && crate::provider_presets::llm_requires_api_key(provider, endpoint.as_deref())
    {
        anyhow::bail!("API Key is empty");
    }
    let resolved = crate::provider_presets::llm_endpoint(provider, endpoint)
        .ok_or_else(|| anyhow::anyhow!("Endpoint is empty"))?;
    // issue #609 F-01 (SSRF): user custom endpoint is attacker-controlled; directly using it to send
    // API Key-carrying requests equals pointing credentials wherever attacker wants. Here we validate
    // host/IP segment + scheme at configuration time; default official endpoint also goes through
    // (it's already legitimate). Note this only prevents "configuration is literal internal network address",
    // **DNS rebinding** (hostname resolves to internal network IP after resolution) is a known
    // residual, beyond this PR scope.
    validate_llm_endpoint(&resolved)?;
    Ok(resolved)
}

/// issue #609 F-01: SSRF configuration validation for LLM endpoint.
///
/// Rules:
/// - Known cloud metadata hostnames/address substrings (`metadata.google.internal`, `169.254.169.254`): unconditionally reject.
/// - loopback (`localhost` / `127.0.0.1` / `::1`) and **LAN** (RFC1918 private 10/8, 172.16/12,
///   192.168/16; IPv6 ULA `fc00::/7`): allow http or https.
/// - blocked reserved segments (link-local 169.254/16, fe80::/10; CGNAT 100.64.0.0/10 (RFC6598);
///   unspecified 0.0.0.0, `::`; broadcast 255.255.255.255): always reject.
/// - Public literal IP and public hostname: enforce `https` (reject if not https).
/// - IPv4-mapped IPv6 (`::ffff:a.b.c.d`): unpack to inner v4 and judge by inner v4 rules.
///
/// **Intentional security trade-off (issue #609 F-01 relaxation, user product decision)**:
/// This app supports "LAN self-hosted ASR/LLM service" as a real use case -- many users run
/// ollama / LM Studio / self-built Whisper gateway on internal network machines; endpoint is
/// `http://192.168.x.x` type LAN address. For this, we **actively allow through RFC1918 private
/// network and IPv6 ULA http requests**. The cost is: this validator **no longer protects against
/// "endpoint points to private network HTTP service" type SSRF**. This is acceptable because:
/// 1. endpoint is entirely **manually configured by the user** in settings UI, not remote-injectable attacker-controlled input;
/// 2. We still block **highest value** SSRF targets -- cloud metadata service (169.254.169.254 /
///    metadata.google.internal, can steal cloud credentials), CGNAT, link-local, unspecified, broadcast;
/// 3. Public addresses still enforce https, preventing credentials from leaking in plaintext on public network.
///
/// **Known residual**: this function only validates literal host/IP at configuration time, cannot
/// prevent DNS rebinding (hostname resolves then lands on internal network IP). Complete protection
/// requires resolving + validating before each request, not in this PR scope.
pub(crate) fn validate_llm_endpoint(raw: &str) -> anyhow::Result<()> {
    validate_endpoint(raw, "http", "https", "LLM endpoint")
}

/// WebSocket counterpart to [`validate_llm_endpoint`]. Bailian sends its API key
/// in the WebSocket handshake, so its custom endpoint needs the same literal
/// host/IP and public-transport checks as HTTP ASR providers.
pub(crate) fn validate_asr_websocket_endpoint(raw: &str) -> anyhow::Result<()> {
    validate_endpoint(raw, "ws", "wss", "ASR WebSocket endpoint")
}

fn validate_endpoint(
    raw: &str,
    insecure_scheme: &str,
    secure_scheme: &str,
    label: &str,
) -> anyhow::Result<()> {
    use std::net::IpAddr;

    let url =
        url::Url::parse(raw).map_err(|e| anyhow::anyhow!("{label} is not a valid URL: {e}"))?;
    let scheme = url.scheme();
    if scheme != insecure_scheme && scheme != secure_scheme {
        anyhow::bail!("{label} must use {insecure_scheme} or {secure_scheme}: {raw}");
    }

    let host = url
        .host_str()
        .ok_or_else(|| anyhow::anyhow!("{label} missing hostname"))?
        .to_ascii_lowercase();

    // ── Judgment order: metadata blacklist → loopback/LAN allow → blocked segment reject → public enforce https ──

    // 1) Known cloud metadata hostnames/address substrings: unconditionally reject (highest value SSRF target, always block).
    const METADATA_HOSTS: [&str; 2] = ["metadata.google.internal", "169.254.169.254"];
    if METADATA_HOSTS.iter().any(|m| host.contains(m)) {
        anyhow::bail!("{label} points to cloud metadata service, rejected: {host}");
    }

    // `url::Host` preserves brackets for IPv6 literals (`host_str()` returns `[::1]`, `[fc00::1]`).
    // Strip brackets once to get bare IP form; both hostname judgment and IpAddr parsing use it.
    let bare_host = host
        .strip_prefix('[')
        .and_then(|h| h.strip_suffix(']'))
        .unwrap_or(host.as_str());

    // 2) host is not a literal IP (pure hostname): localhost allows the local scheme; other public hostnames enforce the secure scheme.
    let Ok(ip) = bare_host.parse::<IpAddr>() else {
        if bare_host == "localhost" {
            return Ok(());
        }
        if scheme != secure_scheme {
            anyhow::bail!("{label} must use {secure_scheme} (only localhost / LAN allows {insecure_scheme}): {raw}");
        }
        return Ok(());
    };

    // IPv4-mapped IPv6 (::ffff:a.b.c.d): unpack to inner v4, uniformly judge LAN/blocked by v4 rules.
    let canonical = match ip {
        IpAddr::V6(v6) => v6.to_ipv4_mapped().map(IpAddr::V4).unwrap_or(ip),
        v4 => v4,
    };

    // 3) loopback / LAN (RFC1918, ULA): allow, regardless of scheme. User's own machine / LAN self-hosted service.
    let is_lan = match canonical {
        IpAddr::V4(v4) => ip_v4_is_lan(v4),
        IpAddr::V6(v6) => ip_v6_is_lan(v6),
    };
    if is_lan {
        return Ok(());
    }

    // 4) blocked reserved segments (link-local / CGNAT / unspecified / broadcast): always reject.
    let is_blocked = match canonical {
        IpAddr::V4(v4) => ip_v4_is_blocked(v4),
        IpAddr::V6(v6) => ip_v6_is_blocked(v6),
    };
    if is_blocked {
        anyhow::bail!(
            "{label} points to reserved/dangerous address, rejected (SSRF prevention): {ip}"
        );
    }

    // 5) Public literal IP: enforce secure transport, prevent credential plaintext leak.
    if scheme != secure_scheme {
        anyhow::bail!("{label} must use {secure_scheme} (only localhost / LAN allows {insecure_scheme}): {raw}");
    }

    Ok(())
}

/// Judge whether IPv4 belongs to "http-allowable" local/LAN segment:
/// loopback (127/8), RFC1918 private (10/8, 172.16/12, 192.168/16).
/// These are user's own machine/LAN, supporting LAN self-hosted services (see `validate_llm_endpoint` security trade-off).
fn ip_v4_is_lan(ip: std::net::Ipv4Addr) -> bool {
    ip.is_loopback() || ip.is_private()
}

/// Judge whether IPv4 belongs to "always reject" reserved/dangerous segment:
/// link-local (169.254/16, including cloud metadata), CGNAT (100.64.0.0/10, RFC6598),
/// unspecified (0.0.0.0), broadcast (255.255.255.255).
fn ip_v4_is_blocked(ip: std::net::Ipv4Addr) -> bool {
    // CGNAT 100.64.0.0/10 (RFC6598) -- std has no ready-made judgment, compute manually.
    let octets = ip.octets();
    let is_cgnat = octets[0] == 100 && (64..=127).contains(&octets[1]);
    ip.is_link_local() || ip.is_unspecified() || ip.is_broadcast() || is_cgnat
}

/// Judge whether IPv6 belongs to "http-allowable" local/LAN segment:
/// loopback (::1), ULA `fc00::/7`.
fn ip_v6_is_lan(ip: std::net::Ipv6Addr) -> bool {
    let segs = ip.segments();
    // ULA fc00::/7: high 7 bits of first byte == 0b1111110.
    let is_ula = (segs[0] & 0xfe00) == 0xfc00;
    ip.is_loopback() || is_ula
}

/// Judge whether IPv6 belongs to "always reject" reserved/dangerous segment:
/// link-local (fe80::/10), unspecified (::).
fn ip_v6_is_blocked(ip: std::net::Ipv6Addr) -> bool {
    let segs = ip.segments();
    // link-local fe80::/10.
    let is_link_local = (segs[0] & 0xffc0) == 0xfe80;
    ip.is_unspecified() || is_link_local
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
