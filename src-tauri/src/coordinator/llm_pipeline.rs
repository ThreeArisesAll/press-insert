//! LLM polish / translate and recording vocabulary context.
//!
//! Mechanically extracted from `coordinator.rs` (behavior preserved, only visibility promoted): streaming/one-shot
//! polish, polish+translate unified, Chinese script conversion, and vocabulary reading.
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
    /// Streaming polish succeeded. Providers may clean this result after sending
    /// deltas, so history and clipboard must use the actual typed prefix. Do not
    /// insert the full result again when characters have already reached the target.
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
    preferences: &PreferencesStore,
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
    let provider = match llm_provider::active(preferences) {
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
    preferences: &PreferencesStore,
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
        preferences,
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
    preferences: &PreferencesStore,
    raw: &str,
    mode: PolishMode,
    hotwords: &[String],
    style_system_prompt: &str,
    output_language_variants: &HashMap<String, String>,
    front_app: Option<&str>,
    prior_turns: &[(String, String)],
) -> anyhow::Result<String> {
    let provider = llm_provider::active(preferences)?;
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
    preferences: &PreferencesStore,
    raw: &RawTranscript,
    target_language: &str,
    mode: PolishMode,
    hotwords: &[String],
    front_app: Option<&str>,
    prior_turns: &[(String, String)],
) -> (String, Option<String>, Option<String>) {
    let system_prompt = build_polish_translate_system_prompt(target_language);
    let no_output_language_overrides = HashMap::new();
    let provider = match llm_provider::active(preferences) {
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
    preferences: &PreferencesStore,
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
    let provider = llm_provider::active(preferences)?;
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
