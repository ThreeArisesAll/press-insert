//! Google Gemini native generateContent / streamGenerateContent client.
//!
//! Why not reuse `polish.rs::OpenAICompatibleLLMProvider`:
//! 1. **Thinking mode control** — Gemini native `thinkingConfig` is more direct than OpenAI-compatible shim
//!    provider private fields; PressInsert only maintains channel-level switch, not per-model adaptation table.
//! 2. **Authentication** — Native uses `x-goog-api-key` header (Bearer not recognized),
//!    OpenAICompatibleLLMProvider hardcodes Bearer Authorization.
//! 3. **Request/response shape** — Native `contents` uses `role: user|model`, no
//!    system role in chat completions; must use `systemInstruction` field.
//!
//! Prompt assembly (system_prompt / user_prompt / qa system_prompt) reuses
//! `polish.rs::compose_*` pub(crate) assembly functions, avoiding drift between two LLM client paths.
//! `clean_polish_output` also reused — the "Below is the organized content" prefix banned by polish prompts
//! can only be stripped on the native path via this function.

#![allow(clippy::too_many_arguments)]

use std::collections::HashMap;
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use crate::polish::{
    append_stream_text, clean_polish_output, compose_polish_prompts, compose_qa_system_prompt,
    compose_translate_prompts, ensure_sse_event_buffer_limit, read_response_text_with_limit,
    LLMError,
};
use crate::types::{PolishMode, QaChatMessage};

const DEFAULT_TEMPERATURE: f32 = 0.3;
const DEFAULT_REQUEST_TIMEOUT_SECS: u64 = 30;

#[derive(Clone, Debug)]
pub struct GeminiConfig {
    pub api_key: String,
    pub model: String,
    /// e.g. `https://generativelanguage.googleapis.com/v1beta`. Trailing `/` allowed.
    /// Backend composes `{base_url}/models/{model}:generateContent`.
    pub base_url: String,
    pub temperature: f32,
    pub request_timeout_secs: u64,
    /// true = do not send thinkingConfig to disable thinking, let model use its own default thinking;
    /// false = send Gemini native channel-level minimum thinking config.
    pub thinking_enabled: bool,
}

impl GeminiConfig {
    pub fn new(
        api_key: impl Into<String>,
        model: impl Into<String>,
        base_url: impl Into<String>,
    ) -> Self {
        Self {
            api_key: api_key.into(),
            model: model.into(),
            base_url: base_url.into(),
            temperature: DEFAULT_TEMPERATURE,
            request_timeout_secs: DEFAULT_REQUEST_TIMEOUT_SECS,
            thinking_enabled: false,
        }
    }

    pub fn with_thinking_enabled(mut self, enabled: bool) -> Self {
        self.thinking_enabled = enabled;
        self
    }
}

pub struct GeminiProvider {
    config: GeminiConfig,
    client: reqwest::Client,
}

impl GeminiProvider {
    pub fn new(config: GeminiConfig) -> Self {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(config.request_timeout_secs))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self { config, client }
    }

    pub async fn polish(
        &self,
        raw_text: &str,
        mode: PolishMode,
        hotwords: &[String],
        style_system_prompt: &str,
        output_language_variants: &HashMap<String, String>,
        front_app: Option<&str>,
        prior_turns: &[(String, String)],
    ) -> Result<String, LLMError> {
        let (system_prompt, user_prompt) = compose_polish_prompts(
            raw_text,
            mode,
            hotwords,
            style_system_prompt,
            output_language_variants,
            front_app,
            !prior_turns.is_empty(),
        );

        let contents = build_polish_history_contents(prior_turns, &user_prompt);
        let body = self.build_generate_body(&system_prompt, contents);
        let url = generate_content_url(&self.config.base_url, &self.config.model);

        log::info!(
            "[llm] POST {} provider=gemini model={} prior_turns={}",
            url,
            self.config.model,
            prior_turns.len()
        );

        let body_text = self.send_unary(&url, &body).await?;
        let raw = extract_assistant_content(&body_text)?;
        Ok(clean_polish_output(&raw))
    }

    /// Gemini native SSE streaming polish — shares prompt assembly with `polish()`,
    /// uses `:streamGenerateContent?alt=sse` endpoint + `send_streaming` pipeline.
    /// `send_streaming` returns full text then runs through `clean_polish_output` to strip model's
    /// possible opening remarks prefix.
    pub async fn polish_streaming<F, C>(
        &self,
        raw_text: &str,
        mode: PolishMode,
        hotwords: &[String],
        style_system_prompt: &str,
        output_language_variants: &HashMap<String, String>,
        front_app: Option<&str>,
        prior_turns: &[(String, String)],
        on_delta: F,
        should_cancel: C,
    ) -> Result<String, LLMError>
    where
        F: Fn(&str) + Send + Sync,
        C: Fn() -> bool + Send + Sync,
    {
        let (system_prompt, user_prompt) = compose_polish_prompts(
            raw_text,
            mode,
            hotwords,
            style_system_prompt,
            output_language_variants,
            front_app,
            !prior_turns.is_empty(),
        );
        let contents = build_polish_history_contents(prior_turns, &user_prompt);
        let body = self.build_generate_body(&system_prompt, contents);
        let url = stream_generate_content_url(&self.config.base_url, &self.config.model);

        log::info!(
            "[llm] POST {} provider=gemini model={} prior_turns={} stream=true",
            url,
            self.config.model,
            prior_turns.len()
        );

        let raw = self
            .send_streaming(&url, &body, on_delta, should_cancel)
            .await?;
        Ok(clean_polish_output(&raw))
    }

    pub async fn translate_to(
        &self,
        raw_text: &str,
        target_language: &str,
        front_app: Option<&str>,
    ) -> Result<String, LLMError> {
        let (system_prompt, user_prompt) =
            compose_translate_prompts(raw_text, target_language, front_app);

        let contents = vec![user_content(&user_prompt)];
        let body = self.build_generate_body(&system_prompt, contents);
        let url = generate_content_url(&self.config.base_url, &self.config.model);

        log::info!(
            "[llm] POST {} provider=gemini model={} translate=true",
            url,
            self.config.model
        );

        let body_text = self.send_unary(&url, &body).await?;
        let raw = extract_assistant_content(&body_text)?;
        Ok(clean_polish_output(&raw))
    }

    /// Streaming answer for text selection QA. Gemini native SSE: `:streamGenerateContent?alt=sse`,
    /// each `data: {...}` frame has `candidates[0].content.parts[0].text` as delta;
    /// stream ends without [DONE] sentinel, stream terminates naturally.
    pub async fn answer_chat_streaming<F, C>(
        &self,
        messages: &[QaChatMessage],
        output_language_variants: &HashMap<String, String>,
        front_app: Option<&str>,
        on_delta: F,
        should_cancel: C,
    ) -> Result<String, LLMError>
    where
        F: Fn(&str) + Send + Sync,
        C: Fn() -> bool + Send + Sync,
    {
        let system_prompt = compose_qa_system_prompt(output_language_variants, front_app);

        let contents = qa_messages_to_contents(messages);
        let body = self.build_generate_body(&system_prompt, contents);
        let url = stream_generate_content_url(&self.config.base_url, &self.config.model);

        log::info!(
            "[llm] POST {} provider=gemini model={} chat_turns={} stream=true",
            url,
            self.config.model,
            messages.len()
        );

        self.send_streaming(&url, &body, on_delta, should_cancel)
            .await
    }

    /// `generationConfig` injection: temperature + channel-level thinkingConfig.
    fn build_generate_body(&self, system_prompt: &str, contents: Vec<Value>) -> Value {
        let mut generation_config = json!({ "temperature": self.config.temperature });
        if !self.config.thinking_enabled {
            generation_config["thinkingConfig"] = disabled_thinking_config();
        }
        json!({
            "systemInstruction": system_instruction(system_prompt),
            "contents": contents,
            "generationConfig": generation_config,
        })
    }

    /// Shared request builder: Content-Type + optional `x-goog-api-key` + JSON body.
    /// `streaming` adds `Accept: text/event-stream`.
    fn build_request(&self, url: &str, body: &Value, streaming: bool) -> reqwest::RequestBuilder {
        let mut req = self
            .client
            .post(url)
            .header("Content-Type", "application/json");
        if streaming {
            req = req.header("Accept", "text/event-stream");
        }
        if !self.config.api_key.trim().is_empty() {
            req = req.header("x-goog-api-key", self.config.api_key.as_str());
        }
        req.json(body)
    }

    async fn send_unary(&self, url: &str, body: &Value) -> Result<String, LLMError> {
        let request = self.build_request(url, body, false);
        let started_at = Instant::now();
        let response = request.send().await.map_err(map_send_err)?;

        let status = response.status();
        let body_text = read_response_text_with_limit(response).await?;

        log::info!(
            "[llm] HTTP {} response_bytes={} elapsed_ms={}",
            status.as_u16(),
            body_text.len(),
            started_at.elapsed().as_millis()
        );

        if !status.is_success() {
            return Err(LLMError::InvalidResponse {
                status: status.as_u16(),
                body: format!(
                    "provider error response omitted ({} bytes)",
                    body_text.len()
                ),
            });
        }

        Ok(body_text)
    }

    async fn send_streaming<F, C>(
        &self,
        url: &str,
        body: &Value,
        on_delta: F,
        should_cancel: C,
    ) -> Result<String, LLMError>
    where
        F: Fn(&str) + Send + Sync,
        C: Fn() -> bool + Send + Sync,
    {
        let request = self.build_request(url, body, true);
        let started_at = Instant::now();
        let response = request.send().await.map_err(map_send_err)?;

        let status = response.status();
        if !status.is_success() {
            let body_text = read_response_text_with_limit(response).await?;
            log::error!(
                "[llm] HTTP {} response_bytes={} elapsed_ms={}",
                status.as_u16(),
                body_text.len(),
                started_at.elapsed().as_millis()
            );
            return Err(LLMError::InvalidResponse {
                status: status.as_u16(),
                body: format!(
                    "provider error response omitted ({} bytes)",
                    body_text.len()
                ),
            });
        }

        let mut response = response;
        // Byte-level buffering — `reqwest::chunk()` may split mid multi-byte UTF-8 character (CJK / emoji),
        // and calling from_utf8 on each chunk independently would treat valid SSE stream as
        // "non-utf8 SSE chunk" and fail outright (PR #398 pr_agent reported vulnerability).
        // SSE frame delimiter `\n\n` is two ASCII bytes (0x0A), never in the middle of a multi-byte character,
        // so locating complete events by byte position, then from_utf8 on complete event is always safe.
        let mut byte_buffer: Vec<u8> = Vec::new();
        let mut full_text = String::new();
        loop {
            // Same cancellation flag as polish.rs streaming — user cancels / closes floating window:
            // break immediately, stop draining HTTP body to save quota.
            if should_cancel() {
                log::info!("[llm] gemini stream cancelled by caller; breaking SSE loop");
                break;
            }
            let chunk_opt = response
                .chunk()
                .await
                .map_err(|e| LLMError::Network(e.to_string()))?;
            let Some(chunk) = chunk_opt else { break };
            ensure_sse_event_buffer_limit(byte_buffer.len(), chunk.len())?;
            byte_buffer.extend_from_slice(&chunk);

            for event in drain_complete_sse_events(&mut byte_buffer) {
                for line in event.lines() {
                    let Some(payload) = line
                        .strip_prefix("data: ")
                        .or_else(|| line.strip_prefix("data:"))
                    else {
                        continue;
                    };
                    let payload = payload.trim();
                    if payload.is_empty() {
                        continue;
                    }
                    let v: Value = match serde_json::from_str(payload) {
                        Ok(v) => v,
                        Err(e) => {
                            log::warn!("[llm] gemini SSE parse skip: {e}");
                            continue;
                        }
                    };
                    // Gemini SSE: candidates[0].content.parts[*].text
                    if let Some(parts) = v["candidates"][0]["content"]["parts"].as_array() {
                        for part in parts {
                            if let Some(delta) = part["text"].as_str() {
                                if !delta.is_empty() {
                                    append_stream_text(&mut full_text, delta)?;
                                    on_delta(delta);
                                }
                            }
                        }
                    }
                }
            }
        }

        log::info!(
            "[llm] HTTP 200 gemini stream done; total_chars={} elapsed_ms={}",
            full_text.chars().count(),
            started_at.elapsed().as_millis()
        );

        if full_text.is_empty() {
            return Err(LLMError::InvalidResponse {
                status: 200,
                body: "empty stream".to_string(),
            });
        }
        Ok(full_text)
    }
}

// ─────────────────────── Internal helpers ───────────────────────

/// Timeout → `LLMError::Timeout`, everything else → `Network`. Shared by `send_unary` / `send_streaming`.
fn map_send_err(e: reqwest::Error) -> LLMError {
    if e.is_timeout() {
        LLMError::Timeout
    } else {
        LLMError::Network(e.to_string())
    }
}

fn user_content(text: &str) -> Value {
    json!({ "role": "user", "parts": [{ "text": text }] })
}

fn model_content(text: &str) -> Value {
    json!({ "role": "model", "parts": [{ "text": text }] })
}

fn system_instruction(system_prompt: &str) -> Value {
    json!({ "parts": [{ "text": system_prompt }] })
}

/// Extracts all complete SSE events from byte buffer, separated by SSE frame delimiters (`\n\n` or `\r\n\r\n`);
/// remaining incomplete bytes stay in buffer for next chunk.
///
/// Invariants: all bytes of both delimiters are ASCII (0x0A / 0x0D), never in the middle of
/// UTF-8 multi-byte character, so:
/// 1. Byte-level delimiter search is 100% safe;
/// 2. from_utf8 on complete event byte range (event_start..delim_start) never fails due to
///    chunk boundary cutting a multi-byte character;
/// 3. CRLF and LF won't both match at same position (\r\n\r\n internal \n\n), choosing "earliest"
///    delimiter is unambiguous.
///
/// This is the combined fix for two SSE vulnerabilities identified in PR #398 pr_agent:
/// (a) Original code called from_utf8 on each network chunk independently; when CJK / emoji
///     straddled chunk boundary, it errored and killed the stream;
/// (b) Original code only recognized `\n\n`, servers/CDNs doing CRLF line endings (some HTTP/2
///     middleboxes, CDNs normalizing line endings) would cause the stream to appear empty.
///
/// Both are fixed by buffering at byte level and only emitting complete events.
fn drain_complete_sse_events(buffer: &mut Vec<u8>) -> Vec<String> {
    let mut events = Vec::new();
    loop {
        let crlf = buffer.windows(4).position(|w| w == b"\r\n\r\n");
        let lf = buffer.windows(2).position(|w| w == b"\n\n");
        let (end, delim_len) = match (crlf, lf) {
            (Some(c), Some(l)) => {
                if c <= l {
                    (c, 4)
                } else {
                    (l, 2)
                }
            }
            (Some(c), None) => (c, 4),
            (None, Some(l)) => (l, 2),
            (None, None) => break,
        };
        let event_str = match std::str::from_utf8(&buffer[..end]) {
            Ok(s) => s.to_string(),
            Err(e) => {
                // Complete event itself has invalid UTF-8 (rare, possibly upstream anomaly): drop this event to keep stream alive.
                log::warn!("[llm] gemini SSE event has invalid UTF-8 (skipping): {e}");
                buffer.drain(..end + delim_len);
                continue;
            }
        };
        events.push(event_str);
        buffer.drain(..end + delim_len);
    }
    events
}

/// Contents sequence for multi-turn polish.
/// Input convention: `prior_turns` same as polish.rs (newest-first),
/// chat chronological order is oldest-first, so `iter().rev()` reverses here.
fn build_polish_history_contents(
    prior_turns: &[(String, String)],
    user_prompt: &str,
) -> Vec<Value> {
    let mut contents: Vec<Value> = Vec::with_capacity(prior_turns.len() * 2 + 1);
    for (raw, polished) in prior_turns.iter().rev() {
        contents.push(user_content(&crate::polish::prompts::user_prompt(raw)));
        contents.push(model_content(polished));
    }
    contents.push(user_content(user_prompt));
    contents
}

/// QA chat messages → Gemini contents: assistant role renamed to model.
/// QaChatMessage.role in polish.rs OpenAI path is `"user" | "assistant"`;
/// here `assistant` is translated to Gemini's `model`, others left as-is.
fn qa_messages_to_contents(messages: &[QaChatMessage]) -> Vec<Value> {
    messages
        .iter()
        .map(|m| {
            let role = if m.role == "assistant" {
                "model"
            } else {
                "user"
            };
            json!({ "role": role, "parts": [{ "text": m.content }] })
        })
        .collect()
}

/// Gemini native channel disable/minimum thinking request.
///
/// PressInsert does not maintain Gemini per-model adaptation table; when enabled, does not send thinkingConfig;
/// when disabled, uses official thinkingConfig's expressible "disable thinking" via `thinkingBudget = 0`.
/// If a specific model does not support this field or cannot fully disable thinking,
/// Gemini API itself handles it.
fn disabled_thinking_config() -> Value {
    json!({ "thinkingBudget": 0 })
}

fn generate_content_url(base_url: &str, model: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    format!("{trimmed}/models/{model}:generateContent")
}

fn stream_generate_content_url(base_url: &str, model: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    format!("{trimmed}/models/{model}:streamGenerateContent?alt=sse")
}

fn extract_assistant_content(body: &str) -> Result<String, LLMError> {
    let json: Value = serde_json::from_str(body)
        .map_err(|e| LLMError::ParseError(format!("not valid JSON: {}", e)))?;
    let candidates = json
        .get("candidates")
        .and_then(|v| v.as_array())
        .ok_or_else(|| LLMError::ParseError("missing candidates array".into()))?;
    let first = candidates
        .first()
        .ok_or_else(|| LLMError::ParseError("candidates array is empty".into()))?;
    let parts = first
        .get("content")
        .and_then(|c| c.get("parts"))
        .and_then(|p| p.as_array())
        .ok_or_else(|| LLMError::ParseError("missing content.parts".into()))?;
    // Concatenate all part.text. When thinking is enabled, model may produce multiple segments;
    // concatenating segment by segment avoids future-proofing single vs multi part differences.
    let mut buf = String::new();
    for part in parts {
        if let Some(t) = part.get("text").and_then(|v| v.as_str()) {
            buf.push_str(t);
        }
    }
    if buf.is_empty() {
        return Err(LLMError::ParseError(
            "candidates[0].content.parts[*].text is empty".into(),
        ));
    }
    Ok(buf)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::thread;

    #[test]
    fn disabled_thinking_config_uses_channel_level_budget_zero() {
        assert_eq!(disabled_thinking_config(), json!({ "thinkingBudget": 0 }));
    }

    #[test]
    fn generate_content_url_handles_trailing_slash_in_base_url() {
        let a = generate_content_url("https://x/v1beta", "gemini-2.5-flash");
        let b = generate_content_url("https://x/v1beta/", "gemini-2.5-flash");
        assert_eq!(
            a,
            "https://x/v1beta/models/gemini-2.5-flash:generateContent"
        );
        assert_eq!(
            b,
            "https://x/v1beta/models/gemini-2.5-flash:generateContent"
        );
    }

    #[test]
    fn stream_generate_content_url_appends_alt_sse() {
        let a = stream_generate_content_url("https://x/v1beta", "gemini-2.5-flash");
        assert_eq!(
            a,
            "https://x/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse"
        );
    }

    #[test]
    fn extract_assistant_content_concatenates_multiple_parts() {
        let body = r#"{"candidates":[{"content":{"parts":[{"text":"hello "},{"text":"world"}]}}]}"#;
        assert_eq!(extract_assistant_content(body).unwrap(), "hello world");
    }

    #[test]
    fn extract_assistant_content_empty_array_errors() {
        let body = r#"{"candidates":[]}"#;
        assert!(extract_assistant_content(body).is_err());
    }

    #[test]
    fn build_polish_history_contents_orders_oldest_to_newest_and_uses_model_role() {
        // prior_turns input convention is newest-first (same as polish.rs::build_polish_history_messages
        // source convention); here reversed to chat chronological order oldest-first for Gemini.
        // assistant role polished history must be attached to Gemini `model` role.
        let prior = vec![
            ("raw-newest".into(), "polished-newest".into()),
            ("raw-mid".into(), "polished-mid".into()),
            ("raw-oldest".into(), "polished-oldest".into()),
        ];
        let contents = build_polish_history_contents(&prior, "USER_NOW");
        // 3×(user/model) + 1 current user = 7
        assert_eq!(contents.len(), 7);
        assert_eq!(contents[0]["role"], "user");
        assert!(contents[0]["parts"][0]["text"]
            .as_str()
            .unwrap()
            .contains("raw-oldest"));
        assert_eq!(contents[1]["role"], "model");
        assert_eq!(contents[1]["parts"][0]["text"], "polished-oldest");
        assert_eq!(contents[5]["role"], "model");
        assert_eq!(contents[5]["parts"][0]["text"], "polished-newest");
        assert_eq!(contents[6]["role"], "user");
        assert_eq!(contents[6]["parts"][0]["text"], "USER_NOW");
    }

    #[test]
    fn qa_messages_assistant_role_is_remapped_to_model() {
        let messages = vec![
            QaChatMessage {
                role: "user".into(),
                content: "选区是什么意思".into(),
            },
            QaChatMessage {
                role: "assistant".into(),
                content: "这是一段示例文本".into(),
            },
            QaChatMessage {
                role: "user".into(),
                content: "继续问".into(),
            },
        ];
        let contents = qa_messages_to_contents(&messages);
        assert_eq!(contents[0]["role"], "user");
        assert_eq!(contents[1]["role"], "model");
        assert_eq!(contents[2]["role"], "user");
    }

    #[test]
    fn build_generate_body_disabled_includes_channel_level_thinking_budget_zero() {
        let cfg = GeminiConfig::new("k", "any-gemini-model", "https://x/v1beta");
        let provider = GeminiProvider::new(cfg);
        let body = provider.build_generate_body("SYS", vec![user_content("hi")]);
        assert_eq!(
            body["generationConfig"]["thinkingConfig"],
            json!({ "thinkingBudget": 0 })
        );
        assert_eq!(body["systemInstruction"]["parts"][0]["text"], "SYS");
        assert_eq!(body["contents"][0]["role"], "user");
    }

    #[test]
    fn build_generate_body_thinking_enabled_omits_thinking_config() {
        let cfg = GeminiConfig::new("k", "gemini-2.5-flash", "https://x/v1beta")
            .with_thinking_enabled(true);
        let provider = GeminiProvider::new(cfg);
        let body = provider.build_generate_body("SYS", vec![user_content("hi")]);
        assert!(
            body["generationConfig"].get("thinkingConfig").is_none(),
            // When thinking mode enabled, do not send thinkingConfig to disable thinking
        );
    }

    #[tokio::test]
    async fn gemini_http_error_does_not_expose_response_body() {
        const SENSITIVE_SENTINEL: &str = "GEMINI_SENSITIVE_RESPONSE_SENTINEL";
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = [0_u8; 4096];
            let _ = stream.read(&mut request).unwrap();
            let body = format!(r#"{{"error":"{SENSITIVE_SENTINEL}"}}"#);
            let response = format!(
                "HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            stream.write_all(response.as_bytes()).unwrap();
        });
        let provider = GeminiProvider::new(GeminiConfig::new(
            "",
            "test-model",
            format!("http://{}", addr),
        ));

        let error = provider
            .send_unary(
                &format!("http://{}/models/test:generateContent", addr),
                &json!({}),
            )
            .await
            .expect_err("provider should surface HTTP failure");
        let displayed = error.to_string();

        assert!(matches!(
            error,
            LLMError::InvalidResponse { status: 403, .. }
        ));
        assert!(displayed.contains("provider error response omitted"));
        assert!(!displayed.contains(SENSITIVE_SENTINEL));
        server.join().unwrap();
    }

    #[test]
    fn drain_complete_sse_events_splits_full_event_at_delimiter() {
        let mut buf = b"data: {\"a\":1}\n\ndata: {\"b\":2}\n\ndata: incompl".to_vec();
        let events = drain_complete_sse_events(&mut buf);
        assert_eq!(events, vec!["data: {\"a\":1}", "data: {\"b\":2}"]);
        // Incomplete last segment remains in buffer for next chunk concatenation
        assert_eq!(buf, b"data: incompl");
    }

    #[test]
    fn drain_complete_sse_events_handles_multibyte_split_across_chunks() {
        // Regression test for PR #398 pr_agent UTF-8 SSE vulnerability:
        // "hello" UTF-8 bytes are 68 65 6c 6c 6f (5 bytes total).
        // Simulate reqwest::chunk() cutting at byte e4 bd (first 1/3 of first character),
        // old code immediately called from_utf8(&chunk) and errored, killing the stream;
        // new code buffers bytes until complete event (\n\n) received, should decode losslessly.
        let event_bytes = b"data: {\"text\":\"\xe4\xbd\xa0\xe5\xa5\xbd\"}\n\n";
        let cut = 17; // Cut after e4 bd, before a0 — middle of multi-byte character
        assert!(cut < event_bytes.len() && event_bytes[cut] == 0xa0);

        let mut buf = Vec::new();
        buf.extend_from_slice(&event_bytes[..cut]);
        let events_round_1 = drain_complete_sse_events(&mut buf);
        assert!(
            events_round_1.is_empty(),
            "Cannot emit event without \\n\\n; buffer should not error due to half multi-byte character"
        );

        buf.extend_from_slice(&event_bytes[cut..]);
        let events_round_2 = drain_complete_sse_events(&mut buf);
        assert_eq!(
            events_round_2.len(),
            1,
            "Should produce 1 complete event after reassembly"
        );
        assert!(
            events_round_2[0].contains("你好"),
            "Chinese characters must decode correctly after reassembly; old implementation lost characters here"
        );
        assert!(buf.is_empty(), "Buffer should be empty after processing");
    }

    #[test]
    fn drain_complete_sse_events_handles_crlf_delimiter() {
        // Regression PR #398 pr_agent advisory: some servers/CDNs use \r\n\r\n to delimit SSE frames.
        // Old implementation only recognized \n\n, treating entire stream as empty. New implementation
        // searches for both \r\n\r\n and \n\n byte-by-byte, taking the earliest position. Rust str::lines()
        // automatically strips \r within events, so line processing doesn't need changes.
        let mut buf = b"data: {\"a\":1}\r\n\r\ndata: {\"b\":2}\r\n\r\n".to_vec();
        let events = drain_complete_sse_events(&mut buf);
        assert_eq!(events, vec!["data: {\"a\":1}", "data: {\"b\":2}"]);
        assert!(buf.is_empty());
    }

    #[test]
    fn drain_complete_sse_events_picks_earliest_delimiter_when_mixed() {
        // Same buffer has both LF style and CRLF style — processed in order, no event dropped.
        let mut buf = b"data: lf-event\n\ndata: crlf-event\r\n\r\nrest".to_vec();
        let events = drain_complete_sse_events(&mut buf);
        assert_eq!(events, vec!["data: lf-event", "data: crlf-event"]);
        assert_eq!(buf, b"rest");
    }

    #[test]
    fn drain_complete_sse_events_skips_invalid_utf8_event_without_failing_stream() {
        // Edge case: complete event itself has invalid UTF-8 byte sequence (upstream dirty data).
        // Old implementation would ? directly fail and kill stream; new implementation degrades to warn + skip.
        let mut buf: Vec<u8> = b"data: ok\n\n".to_vec();
        buf.extend_from_slice(&[0xff, 0xfe, b'\n', b'\n']); // Invalid event
        buf.extend_from_slice(b"data: ok2\n\n");
        let events = drain_complete_sse_events(&mut buf);
        assert_eq!(events, vec!["data: ok", "data: ok2"]);
        assert!(buf.is_empty());
    }

    #[tokio::test]
    async fn gemini_streaming_history_matches_sent_text_after_output_cleanup() {
        let wire_text = "  ```text\nHello, 中文🙂.\n```  ";
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let body = format!(
            "data: {}\n\n",
            json!({"candidates":[{"content":{"parts":[{"text":wire_text}]}}]})
        );
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = [0_u8; 8192];
            let _ = stream.read(&mut request).unwrap();
            write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body).unwrap();
        });
        let provider = GeminiProvider::new(GeminiConfig::new(
            "",
            "test-model",
            format!("http://{addr}"),
        ));
        let (tx, rx) = std::sync::mpsc::channel();
        let returned = provider
            .polish_streaming(
                "原文",
                PolishMode::Light,
                &[],
                "",
                &HashMap::new(),
                None,
                &[],
                move |delta| {
                    tx.send(delta.to_string()).unwrap();
                },
                || false,
            )
            .await
            .unwrap();
        let (typed, failure) = crate::coordinator::drain_streaming_insert_deltas_with(
            rx,
            std::time::Duration::ZERO,
            |pending, typed| {
                crate::coordinator::flush_streaming_insert_buffer_with(pending, typed, |chunk| {
                    Ok(chunk.chars().count())
                })
            },
        );
        assert_eq!(typed, wire_text);
        assert_ne!(
            returned, typed,
            "fixture must exercise provider output cleaning"
        );
        let result =
            crate::coordinator::complete_streaming_polish(returned, typed.clone(), failure);
        assert_eq!(
            result,
            (typed, None, true),
            "history and clipboard must retain the actual sent text"
        );
        server.join().unwrap();
    }
}
