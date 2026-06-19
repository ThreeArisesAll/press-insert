//! Codex OAuth / Responses API 专属工具。
//!
//! 负责读取 Codex CLI 的 `auth.json`、解析 JWT access token、构造 Responses API
//! 请求体以及解析其 SSE 事件格式。与普通 OpenAI-compatible 路径分离，避免互相污染。

use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};

use crate::polish::http::safe_str_slice;
use crate::polish::output::clean_polish_output;
use crate::polish::types::{LLMError, CODEX_DEFAULT_MODEL};

pub(crate) fn codex_responses_url(base_url: &str) -> String {
    let trimmed = base_url.trim();
    if trimmed.ends_with("/codex/responses") {
        return trimmed.to_string();
    }
    let without_trailing = trimmed.strip_suffix('/').unwrap_or(trimmed);
    format!("{}/codex/responses", without_trailing)
}

pub(crate) fn default_codex_auth_path() -> PathBuf {
    if let Ok(path) = std::env::var("PRESSINSERT_CODEX_AUTH_PATH") {
        let trimmed = path.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    default_codex_home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".codex")
        .join("auth.json")
}

pub(crate) fn default_codex_home_dir() -> Option<PathBuf> {
    if let Some(home) = non_empty_env_path("HOME") {
        return Some(home);
    }
    if let Some(userprofile) = non_empty_env_path("USERPROFILE") {
        return Some(userprofile);
    }
    let drive = std::env::var_os("HOMEDRIVE")?;
    let path = std::env::var_os("HOMEPATH")?;
    let drive = drive.to_string_lossy();
    let path = path.to_string_lossy();
    if drive.trim().is_empty() || path.trim().is_empty() {
        return None;
    }
    Some(PathBuf::from(format!("{drive}{path}")))
}

pub(crate) fn non_empty_env_path(key: &str) -> Option<PathBuf> {
    std::env::var_os(key)
        .map(PathBuf::from)
        .filter(|path| !path.as_os_str().is_empty())
}
pub(crate) fn normalize_codex_model(model: &str) -> String {
    let trimmed = model.trim();
    let normalized = trimmed
        .rsplit_once('/')
        .map(|(_, tail)| tail.trim())
        .unwrap_or(trimmed);
    if normalized.is_empty() {
        CODEX_DEFAULT_MODEL.to_string()
    } else {
        normalized.to_string()
    }
}
pub(crate) fn codex_input_from_chat_messages(messages: &[Value]) -> Vec<Value> {
    messages
        .iter()
        .filter_map(|message| {
            let role = message.get("role").and_then(|v| v.as_str())?;
            let text = message.get("content").and_then(|v| v.as_str())?;
            let (codex_role, content_type) = match role {
                "system" => ("developer", "input_text"),
                "assistant" => ("assistant", "output_text"),
                _ => ("user", "input_text"),
            };
            Some(json!({
                "type": "message",
                "role": codex_role,
                "content": [{ "type": content_type, "text": text }],
            }))
        })
        .collect()
}
pub(crate) fn handle_codex_sse_event<F>(
    event: &str,
    full_text: &mut String,
    final_text: &mut String,
    on_delta: &F,
) where
    F: Fn(&str) + Send + Sync,
{
    for line in event.lines() {
        let Some(payload) = line
            .strip_prefix("data: ")
            .or_else(|| line.strip_prefix("data:"))
        else {
            continue;
        };
        let payload = payload.trim();
        if payload.is_empty() || payload == "[DONE]" {
            continue;
        }
        let v: Value = match serde_json::from_str(payload) {
            Ok(v) => v,
            Err(e) => {
                log::warn!(
                    "[llm] codex SSE parse skip: {e}; payload preview: {}",
                    safe_str_slice(payload, 80)
                );
                continue;
            }
        };
        if let Some(delta) = extract_codex_text_delta(&v) {
            if !delta.is_empty() {
                full_text.push_str(delta);
                on_delta(delta);
            }
        }
        let event_type = v.get("type").and_then(|t| t.as_str()).unwrap_or_default();
        if matches!(event_type, "response.done" | "response.completed") {
            if let Some(text) = extract_codex_response_text(v.get("response").unwrap_or(&v)) {
                *final_text = text;
            }
        }
    }
}
pub(crate) fn extract_codex_text_delta(event: &Value) -> Option<&str> {
    let event_type = event
        .get("type")
        .and_then(|v| v.as_str())
        .unwrap_or_default();
    if !(event_type.ends_with("output_text.delta") || event_type.ends_with("text.delta")) {
        return None;
    }
    event
        .get("delta")
        .and_then(|v| v.as_str())
        .or_else(|| event.get("text").and_then(|v| v.as_str()))
}
pub(crate) fn extract_codex_response_text(response: &Value) -> Option<String> {
    if let Some(text) = response.get("output_text").and_then(|v| v.as_str()) {
        return Some(clean_polish_output(text));
    }

    let mut pieces = Vec::new();
    let output = response.get("output").and_then(|v| v.as_array())?;
    for item in output {
        if item.get("type").and_then(|v| v.as_str()) != Some("message") {
            continue;
        }
        let Some(content) = item.get("content").and_then(|v| v.as_array()) else {
            continue;
        };
        for part in content {
            let text = part
                .get("text")
                .and_then(|v| v.as_str())
                .or_else(|| part.get("content").and_then(|v| v.as_str()));
            if let Some(text) = text {
                pieces.push(text);
            }
        }
    }
    if pieces.is_empty() {
        None
    } else {
        Some(clean_polish_output(&pieces.join("")))
    }
}
pub(crate) fn decode_jwt_payload(token: &str) -> Result<Value, LLMError> {
    let payload = token
        .split('.')
        .nth(1)
        .ok_or_else(|| LLMError::CodexAuth("Codex access token is not in JWT format".into()))?;
    let bytes = decode_base64_url(payload)
        .map_err(|e| LLMError::CodexAuth(format!("Codex access token payload decode failed: {e}")))?;
    serde_json::from_slice(&bytes)
        .map_err(|e| LLMError::CodexAuth(format!("Codex access token payload is not valid JSON: {e}")))
}
pub(crate) fn decode_base64_url(input: &str) -> Result<Vec<u8>, String> {
    let mut buffer = 0u32;
    let mut bits = 0u8;
    let mut out = Vec::with_capacity(input.len() * 3 / 4);
    for byte in input.bytes() {
        let value = match byte {
            b'A'..=b'Z' => byte - b'A',
            b'a'..=b'z' => byte - b'a' + 26,
            b'0'..=b'9' => byte - b'0' + 52,
            b'-' => 62,
            b'_' => 63,
            b'=' => continue,
            _ => return Err(format!("invalid base64url byte 0x{byte:02x}")),
        };
        buffer = (buffer << 6) | u32::from(value);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buffer >> bits) & 0xff) as u8);
        }
    }
    Ok(out)
}
pub(crate) fn unix_now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_codex_model_strips_prefix_and_defaults_when_empty() {
        assert_eq!(normalize_codex_model("gpt-5.5"), "gpt-5.5");
        assert_eq!(normalize_codex_model("openai/gpt-5.5"), "gpt-5.5");
        assert_eq!(normalize_codex_model("  "), CODEX_DEFAULT_MODEL);
        assert_eq!(normalize_codex_model(""), CODEX_DEFAULT_MODEL);
    }

    #[test]
    fn decode_base64_url_round_trips_with_standard_and_url_alphabet() {
        assert_eq!(decode_base64_url("SGVsbG8").unwrap(), b"Hello");
        assert_eq!(decode_base64_url("SGVsbG8=").unwrap(), b"Hello");
        assert_eq!(
            decode_base64_url("SGVsbG8gV29ybGQ").unwrap(),
            b"Hello World"
        );
        assert_eq!(decode_base64_url("____").unwrap(), vec![0xff, 0xff, 0xff]);
    }

    #[test]
    fn decode_base64_url_rejects_invalid_bytes() {
        assert!(decode_base64_url("SGVsbG8!").is_err());
    }
}
