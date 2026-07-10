//! 各渠道 thinking / reasoning 参数控制策略。
//!
//! 不同厂商对“思考模式”的字段命名不同（OpenAI `reasoning_effort`、DeepSeek `thinking`、
//! MiniMax `thinking`、OpenRouter `reasoning` 等）。本模块按 provider_id / base_url
//! 识别渠道并写入正确的请求体字段，UI 的 thinking 开关才能生效。

use serde_json::{json, Value};

use crate::polish::types::OpenAICompatibleConfig;

pub(crate) fn apply_openai_compatible_thinking_control(
    body: &mut Value,
    config: &OpenAICompatibleConfig,
) {
    // Prefer provider_id preset dispatch; fallback to base_url for custom /
    // undeclared providers, so users using "custom" preset to access MiniMax
    // can also correctly receive thinking control parameters.
    let control = openai_compatible_thinking_control(&config.provider_id)
        .or_else(|| openai_compatible_thinking_control_for_base_url(&config.base_url));
    match control {
        Some(ThinkingControl::ReasoningEffort) => {
            // OpenAI official Chat Completions only accepts reasoning_effort for
            // reasoning model families; regular chat models get 400 directly.
            // Other compatible channels continue dispatching per channel declaration.
            let effort = if config.provider_id.trim() == "openai" {
                openai_chat_reasoning_effort(&config.model, config.thinking_enabled)
            } else {
                Some(if config.thinking_enabled {
                    "medium"
                } else {
                    "low"
                })
            };
            if let Some(effort) = effort {
                body["reasoning_effort"] = json!(effort);
            }
        }
        Some(ThinkingControl::EnableThinking) => {
            body["enable_thinking"] = json!(config.thinking_enabled);
        }
        Some(ThinkingControl::OpenRouterReasoning) => {
            body["reasoning"] = json!({
                "effort": if config.thinking_enabled { "medium" } else { "none" },
                // PressInsert QA/polish output only displays final answers; reasoning
                // content should not enter UI even if generated.
                "exclude": true,
            });
        }
        Some(ThinkingControl::DeepSeekThinking) => {
            body["thinking"] = json!({
                "type": if config.thinking_enabled { "enabled" } else { "disabled" },
            });
        }
        // MiniMax OpenAI-compatible Chat Completions accepts official `thinking` field,
        // use `disabled` to turn off, `adaptive` to turn on (defaults to on if not
        // passed, explicitly sending `adaptive` here to align with channel docs).
        // Schema is same as DeepSeekThinking, only literal values differ — using
        // separate variant to avoid PressInsert default (DeepSeek writes "enabled")
        // polluting MiniMax field. Note: M2.x series doesn't support disable; even
        // if backend sends `disabled`, server keeps it enabled. This aligns with
        // PressInsert channel-level "dispatch per official parameter declaration"
        // strategy, no per-model whitelist maintained.
        Some(ThinkingControl::MiniMaxThinking) => {
            body["thinking"] = json!({
                "type": if config.thinking_enabled { "adaptive" } else { "disabled" },
            });
        }
        None => {}
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ThinkingControl {
    ReasoningEffort,
    EnableThinking,
    OpenRouterReasoning,
    DeepSeekThinking,
    MiniMaxThinking,
}

fn openai_compatible_thinking_control(provider_id: &str) -> Option<ThinkingControl> {
    match provider_id.trim() {
        "deepseek" => Some(ThinkingControl::DeepSeekThinking),
        // provider_id presets (see Providers.tsx::LLM_PRESETS).
        "minimax" => Some(ThinkingControl::MiniMaxThinking),
        "openrouterFree" => Some(ThinkingControl::OpenRouterReasoning),
        "alibabaCoding" => Some(ThinkingControl::EnableThinking),
        "openai" | "codingPlanX" => Some(ThinkingControl::ReasoningEffort),
        // custom / other undeclared providers use base_url fallback recognition —
        // when user uses custom endpoint to access MiniMax, base_url match triggers
        // official thinking parameter dispatch.
        _ => None,
    }
}

/// When provider_id is not in the known list (typical scenario: user accesses via
/// "custom" preset), infers which thinking control strategy to use via base_url.
/// Returns `None` if unable to identify, falls back to original "no proactive intervention" behavior.
///
/// Matching strategy: base_url hostname contains vendor keywords.
fn openai_compatible_thinking_control_for_base_url(base_url: &str) -> Option<ThinkingControl> {
    // Extract host (case-insensitive), allow port. `base_url` may end with `/v1`,
    // `/v1/`, or even `/v1/chat/completions` — extract first `/` segment as host.
    let host = base_url
        .trim()
        .trim_end_matches('/')
        .split_once("://")
        .map(|(_, rest)| rest.split('/').next().unwrap_or(rest).to_ascii_lowercase())
        .unwrap_or_default();
    if host.is_empty() {
        return None;
    }
    if host.contains("minimax") {
        return Some(ThinkingControl::MiniMaxThinking);
    }
    if host.contains("deepseek") {
        return Some(ThinkingControl::DeepSeekThinking);
    }
    if host.contains("openrouter") {
        return Some(ThinkingControl::OpenRouterReasoning);
    }
    if host.contains("dashscope") || host.contains("aliyuncs") {
        return Some(ThinkingControl::EnableThinking);
    }
    None
}

pub(crate) fn openai_chat_reasoning_effort(
    model: &str,
    thinking_enabled: bool,
) -> Option<&'static str> {
    let trimmed = model.trim();
    let normalized = trimmed
        .strip_prefix("openai/")
        .unwrap_or(trimmed)
        .to_ascii_lowercase();

    if normalized.starts_with("gpt-5-pro") {
        return Some("high");
    }

    if normalized.starts_with("o1")
        || normalized.starts_with("o3")
        || normalized.starts_with("o4")
        || normalized.starts_with("gpt-5")
    {
        Some(if thinking_enabled { "medium" } else { "low" })
    } else {
        None
    }
}
