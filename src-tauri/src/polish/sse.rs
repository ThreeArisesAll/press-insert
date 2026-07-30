//! SSE（Server-Sent Events）流式响应的 UTF-8 解码工具。
//!
//! HTTP chunk 边界可能切在多字节 UTF-8 码点中间；本模块负责把不完整字节
//! 缓冲到下一次 chunk 到达后再解码，保证中文字符与 emoji 不被截断。

use crate::polish::types::LLMError;
use serde_json::Value;

pub(crate) const MAX_SSE_EVENT_BUFFER_BYTES: usize = 1024 * 1024;
pub(crate) const MAX_LLM_STREAM_TEXT_BYTES: usize = 1024 * 1024;

pub(crate) fn append_utf8_sse_chunk(
    buffer: &mut String,
    pending: &mut Vec<u8>,
    chunk: &[u8],
) -> Result<(), LLMError> {
    ensure_sse_event_buffer_limit(buffer.len().saturating_add(pending.len()), chunk.len())?;
    pending.extend_from_slice(chunk);
    drain_complete_utf8(buffer, pending)
}

pub(crate) fn ensure_sse_event_buffer_limit(
    buffered_len: usize,
    incoming_len: usize,
) -> Result<(), LLMError> {
    if buffered_len.saturating_add(incoming_len) > MAX_SSE_EVENT_BUFFER_BYTES {
        return Err(LLMError::InvalidResponse {
            status: 200,
            body: format!(
                "SSE event exceeds {} byte limit",
                MAX_SSE_EVENT_BUFFER_BYTES
            ),
        });
    }
    Ok(())
}

pub(crate) fn append_stream_text(output: &mut String, delta: &str) -> Result<(), LLMError> {
    if output.len().saturating_add(delta.len()) > MAX_LLM_STREAM_TEXT_BYTES {
        return Err(LLMError::InvalidResponse {
            status: 200,
            body: format!(
                "streamed text exceeds {} byte limit",
                MAX_LLM_STREAM_TEXT_BYTES
            ),
        });
    }
    output.push_str(delta);
    Ok(())
}

pub(crate) fn finish_utf8_sse_chunks(
    buffer: &mut String,
    pending: &mut Vec<u8>,
) -> Result<(), LLMError> {
    drain_complete_utf8(buffer, pending)?;
    if pending.is_empty() {
        Ok(())
    } else {
        Err(LLMError::Network(
            "non-utf8 SSE chunk: stream ended in the middle of a UTF-8 codepoint".to_string(),
        ))
    }
}

pub(crate) fn drain_complete_utf8(
    buffer: &mut String,
    pending: &mut Vec<u8>,
) -> Result<(), LLMError> {
    // from_utf8 reports the first error; valid_up_to is everything valid before it.
    // After draining that prefix the remainder is either an incomplete tail
    // (error_len None → wait for more bytes) or an invalid byte (error_len Some →
    // error), so no re-scan/loop is needed.
    match std::str::from_utf8(pending) {
        Ok(s) => {
            buffer.push_str(s);
            pending.clear();
            Ok(())
        }
        Err(e) => {
            let valid_up_to = e.valid_up_to();
            if valid_up_to > 0 {
                buffer
                    .push_str(std::str::from_utf8(&pending[..valid_up_to]).expect("valid prefix"));
                pending.drain(..valid_up_to);
            }
            if e.error_len().is_some() {
                Err(LLMError::Network(format!("non-utf8 SSE chunk: {e}")))
            } else {
                Ok(())
            }
        }
    }
}

/// Earliest SSE frame delimiter in `s`: `\n\n` (len 2) or `\r\n\r\n` (len 4).
/// Returns `(byte_index, delimiter_len)` or `None` if no complete event boundary.
///
/// Both delimiters are pure ASCII; `\r\n\r\n` (0d 0a 0d 0a) does not contain
/// `\n\n` (0a 0a) as a substring, so the two searches never overlap ambiguously.
pub(crate) fn find_sse_event_end(s: &str) -> Option<(usize, usize)> {
    let lf = s.find("\n\n").map(|i| (i, 2));
    let crlf = s.find("\r\n\r\n").map(|i| (i, 4));
    match (lf, crlf) {
        (Some(a), Some(b)) => Some(if a.0 <= b.0 { a } else { b }),
        (Some(a), None) | (None, Some(a)) => Some(a),
        (None, None) => None,
    }
}

/// Drain an OpenAI-compatible chat-completions SSE stream from a
/// `reqwest::Response`, parsing `choices[0].delta.content` deltas and
/// forwarding each to `on_delta`.
///
/// - `log_label` distinguishes callers in log lines (e.g. `"chat"` vs `"polish"`).
/// - `should_cancel` is polled each iteration; when true the loop breaks
///   immediately to avoid burning LLM quota after a user cancel (issue #161).
///
/// Returns the fully assembled text, or `InvalidResponse` if the stream
/// produced no content.
pub(crate) async fn drain_openai_sse_stream<F, C>(
    response: &mut reqwest::Response,
    log_label: &str,
    on_delta: F,
    should_cancel: C,
) -> Result<String, LLMError>
where
    F: Fn(&str) + Send + Sync,
    C: Fn() -> bool + Send + Sync,
{
    let mut buffer = String::new();
    let mut utf8_pending: Vec<u8> = Vec::new();
    let mut full_text = String::new();
    let mut delta_count: u64 = 0;
    let mut cancelled = false;
    loop {
        if should_cancel() {
            log::info!(
                "[llm] {log_label} stream cancelled by caller after {delta_count} deltas ({} chars); breaking SSE loop",
                full_text.chars().count()
            );
            cancelled = true;
            break;
        }
        let chunk_opt = response
            .chunk()
            .await
            .map_err(|e| LLMError::Network(e.to_string()))?;
        let Some(chunk) = chunk_opt else { break };
        append_utf8_sse_chunk(&mut buffer, &mut utf8_pending, &chunk)?;

        while let Some((idx, delim_len)) = find_sse_event_end(&buffer) {
            let event = buffer[..idx].to_string();
            buffer.drain(..idx + delim_len);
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
                            "[llm] {log_label} SSE parse skip: {e}; payload preview: {}",
                            crate::polish::http::safe_str_slice(payload, 80)
                        );
                        continue;
                    }
                };
                if let Some(delta) = v["choices"][0]["delta"]["content"].as_str() {
                    if !delta.is_empty() {
                        append_stream_text(&mut full_text, delta)?;
                        delta_count += 1;
                        on_delta(delta);
                    }
                }
            }
        }
    }
    if !cancelled {
        finish_utf8_sse_chunks(&mut buffer, &mut utf8_pending)?;
    }
    log::info!(
        "[llm] {log_label} stream done; total deltas={delta_count} chars={}",
        full_text.chars().count()
    );
    if full_text.is_empty() {
        return Err(LLMError::InvalidResponse {
            status: 200,
            body: format!("empty {log_label} stream"),
        });
    }
    Ok(full_text)
}
