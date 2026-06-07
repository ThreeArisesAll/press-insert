//! HTTP provider abstraction for communicating with AI model APIs.
//!
//! Sends chat-completion requests to both Anthropic (`/v1/messages`) and
//! OpenAI-compatible (`/v1/chat/completions`) endpoints. Handles:
//! * Request construction — model, max_tokens, temperature, streaming flag.
//! * Authentication — `x-api-key` (Anthropic) or `Authorization: Bearer`
//!   (OpenAI).
//! * Response parsing — streaming delta extraction for both API formats
//!   ([`extract_openai_delta`] / [`extract_anthropic_delta`]).
//! * Error classification — [`classify_http_error`] maps status codes and
//!   response bodies to structured [`AiTaskError`]s; [`parse_retry_after`]
//!   respects standard `Retry-After` headers.
//! * HTTP client creation — [`create_http_client`] with configurable timeout.

use crate::ai_engine::types::{AiTaskError, AiTaskProviderConfig};
use reqwest::{Client, StatusCode};
use serde_json::{json, Value};
use std::time::Duration;

pub fn create_http_client(timeout_ms: i64) -> Client {
    let timeout = if timeout_ms <= 0 {
        Duration::from_secs(30)
    } else {
        Duration::from_millis(timeout_ms as u64)
    };

    Client::builder()
        .timeout(timeout)
        .build()
        .unwrap_or_else(|_| Client::new())
}

fn normalize_endpoint(base: &str, path: &str) -> String {
    let trimmed_base = base.trim().trim_end_matches('/');
    if trimmed_base.ends_with(path) {
        return trimmed_base.to_string();
    }

    if path.starts_with('/') {
        format!("{trimmed_base}{path}")
    } else {
        format!("{trimmed_base}/{path}")
    }
}

fn normalize_openai_compatible_endpoint(base: &str) -> String {
    let trimmed_base = base.trim().trim_end_matches('/');
    if trimmed_base.ends_with("chat/completions") {
        return trimmed_base.to_string();
    }

    if trimmed_base.ends_with("v1") {
        return format!("{trimmed_base}/chat/completions");
    }

    format!("{trimmed_base}/v1/chat/completions")
}

fn clamp_max_tokens(value: i64) -> i64 {
    value.clamp(32, 8192)
}

fn clamp_temperature(value: f64) -> f64 {
    value.clamp(0.0, 2.0)
}

pub fn parse_retry_after(header_value: Option<&reqwest::header::HeaderValue>) -> Option<u64> {
    let raw = header_value?.to_str().ok()?.trim();
    raw.parse::<u64>().ok()
}

fn build_provider_chat_url(provider: &AiTaskProviderConfig) -> String {
    if provider.provider_type == "anthropic" {
        normalize_endpoint(&provider.api_base_url, "v1/messages")
    } else {
        normalize_openai_compatible_endpoint(&provider.api_base_url)
    }
}

fn build_provider_chat_body(
    provider: &AiTaskProviderConfig,
    system_prompt: &str,
    user_prompt: &str,
    stream: bool,
) -> Value {
    if provider.provider_type == "anthropic" {
        json!({
            "model": provider.model,
            "stream": stream,
            "max_tokens": clamp_max_tokens(provider.max_tokens),
            "temperature": clamp_temperature(provider.temperature),
            "system": system_prompt,
            "messages": [
                { "role": "user", "content": user_prompt }
            ]
        })
    } else {
        json!({
            "model": provider.model,
            "stream": stream,
            "max_tokens": clamp_max_tokens(provider.max_tokens),
            "temperature": clamp_temperature(provider.temperature),
            "messages": [
                { "role": "system", "content": system_prompt },
                { "role": "user", "content": user_prompt }
            ]
        })
    }
}

pub async fn send_provider_chat_request(
    client: &Client,
    provider: &AiTaskProviderConfig,
    system_prompt: &str,
    user_prompt: &str,
    stream: bool,
) -> Result<reqwest::Response, AiTaskError> {
    let url = build_provider_chat_url(provider);
    let body = build_provider_chat_body(provider, system_prompt, user_prompt, stream);

    let mut request = client
        .post(&url)
        .header("Content-Type", "application/json")
        .json(&body);

    if provider.provider_type == "anthropic" {
        request = request.header("anthropic-version", "2023-06-01");
        if !provider.api_key.trim().is_empty() {
            request = request.header("x-api-key", provider.api_key.clone());
        }
    } else if !provider.api_key.trim().is_empty() {
        request = request.header("Authorization", format!("Bearer {}", provider.api_key));
    }

    request.send().await.map_err(classify_reqwest_error)
}

pub fn extract_openai_delta(value: &Value) -> Option<String> {
    let choices = value.get("choices")?.as_array()?;
    let first = choices.first()?;
    let delta = first.get("delta")?;

    if let Some(content) = delta.get("content") {
        if let Some(text) = content.as_str() {
            return Some(text.to_string());
        }

        if let Some(parts) = content.as_array() {
            let mut joined = String::new();
            for part in parts {
                if let Some(text) = part.get("text").and_then(|v| v.as_str()) {
                    joined.push_str(text);
                }
            }
            if !joined.is_empty() {
                return Some(joined);
            }
        }
    }

    None
}

pub fn extract_anthropic_delta(value: &Value) -> Option<String> {
    let event_type = value.get("type").and_then(|v| v.as_str())?;

    if event_type == "content_block_delta" {
        return value
            .get("delta")
            .and_then(|delta| delta.get("text"))
            .and_then(|text| text.as_str())
            .map(|text| text.to_string());
    }

    None
}

pub fn classify_reqwest_error(error: reqwest::Error) -> AiTaskError {
    if error.is_timeout() {
        return AiTaskError::new(
            "timeout",
            "Request timed out. Please retry or increase timeout in AI engine settings.",
            true,
        );
    }

    if error.is_connect() {
        return AiTaskError::new(
            "network",
            "Unable to connect to AI provider. Please check network and endpoint.",
            true,
        );
    }

    AiTaskError::new("network", format!("Network request failed: {error}"), true)
}

pub fn classify_http_error(
    status: StatusCode,
    body: String,
    retry_after: Option<u64>,
) -> AiTaskError {
    let body_trimmed = body.trim();
    let message = if body_trimmed.is_empty() {
        format!("Provider returned HTTP {}", status.as_u16())
    } else {
        let short = body_trimmed.chars().take(240).collect::<String>();
        format!("Provider returned HTTP {}: {}", status.as_u16(), short)
    };

    match status {
        StatusCode::TOO_MANY_REQUESTS => AiTaskError::new(
            "rate_limit",
            "Rate limit reached. Please wait and retry.",
            true,
        )
        .with_retry_after(retry_after),
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => AiTaskError::new(
            "auth",
            "Authentication failed. Please verify API key.",
            false,
        ),
        StatusCode::REQUEST_TIMEOUT | StatusCode::GATEWAY_TIMEOUT => AiTaskError::new(
            "timeout",
            "Provider timed out. Try again or adjust timeout settings.",
            true,
        ),
        _ => AiTaskError::new("provider_error", message, status.is_server_error()),
    }
}
