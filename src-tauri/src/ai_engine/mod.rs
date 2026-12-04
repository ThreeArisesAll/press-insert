//! AI writing engine: provides the backend for AI-powered text transformation
//! features (translation, writing improvement, prompt optimization, TikTok /
//! X-post script generation).
//!
//! # Architecture
//!
//! * [`prompts`] — builds system + user prompt pairs for each function type.
//! * [`provider`] — HTTP client abstraction: sends chat-completion requests to
//!   Anthropic and OpenAI-compatible endpoints, parses streaming deltas, and
//!   classifies HTTP errors.
//! * [`state`] — shared state ([`AiEngineState`]) with task cancellation tokens
//!   and per-instance concurrency limiting.
//! * [`types`] — provider config, function parameters, streaming event payloads.
//!
//! # Tauri IPC
//!
//! * [`ai_start_task`] — spawns an async worker, streams token deltas via
//!   `ai://stream` events.
//! * [`ai_cancel_task`] — sets the cancellation token for a running task.
//! * [`ai_validate_provider`] — sends a minimal test request to verify
//!   connectivity.

mod prompts;
mod provider;
mod state;
mod types;

use futures_util::StreamExt;
use reqwest::StatusCode;
use serde::Serialize;
use serde_json::Value;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Instant;
use tauri::{AppHandle, Emitter, Runtime, State};

use state::InstanceLimiter;
use types::{AiCompletedEvent, AiFailedEvent, AiStreamEvent, AiTaskError, FunctionParams};

pub use state::AiEngineState;
pub use types::{
    AiStartTaskInput, AiStartTaskResult, AiTaskProviderConfig, AiValidateProviderResult,
};

use crate::error::PressInsertError;
use crate::events::{
    AI_COMPLETED as AI_COMPLETED_EVENT, AI_FAILED as AI_FAILED_EVENT, AI_STREAM as AI_STREAM_EVENT,
};

/// Start an AI task. Spawns an async worker that streams events back to the frontend.
#[tauri::command]
pub async fn ai_start_task(
    app_handle: AppHandle,
    state: State<'_, AiEngineState>,
    input: AiStartTaskInput,
) -> Result<AiStartTaskResult, PressInsertError> {
    if input.input_text.trim().is_empty() {
        return Err(PressInsertError::Validation {
            message: "Input text cannot be empty".to_string(),
        });
    }
    if input.provider.model.trim().is_empty() {
        return Err(PressInsertError::Validation {
            message: "Model cannot be empty".to_string(),
        });
    }
    if input.provider.api_base_url.trim().is_empty() {
        return Err(PressInsertError::Validation {
            message: "API endpoint cannot be empty".to_string(),
        });
    }
    if let Some(custom_prompt) = &input.custom_prompt {
        if custom_prompt.user_prompt.trim().is_empty() {
            return Err(PressInsertError::Validation {
                message: "Custom user prompt cannot be empty".to_string(),
            });
        }
    }

    // Prefer the caller-supplied id so the frontend can route events that the
    // worker emits before this IPC call returns.
    let task_id = resolve_task_id(input.task_id.as_deref(), &state);
    let cancel_token = state.register_task(task_id.clone()).await;
    let state_clone = state.inner().clone();
    let app_clone = app_handle.clone();
    let task_id_clone = task_id.clone();

    tauri::async_runtime::spawn(async move {
        let outcome = run_ai_task(
            app_clone.clone(),
            state_clone.clone(),
            task_id_clone.clone(),
            input,
            cancel_token,
        )
        .await;

        if let Err(error) = outcome {
            emit(
                &app_clone,
                AI_FAILED_EVENT,
                AiFailedEvent {
                    task_id: task_id_clone.clone(),
                    code: error.code,
                    message: error.message,
                    retryable: error.retryable,
                },
            );
        }

        state_clone.remove_task(&task_id_clone).await;
    });

    Ok(AiStartTaskResult { task_id })
}

/// Cancel a running AI task by ID.
#[tauri::command]
pub async fn ai_cancel_task(
    state: State<'_, AiEngineState>,
    task_id: String,
) -> Result<(), PressInsertError> {
    state.cancel_task(&task_id).await;
    Ok(())
}

/// Validate an AI provider configuration by sending a probe request.
#[tauri::command]
pub async fn ai_validate_provider(
    input: AiTaskProviderConfig,
) -> Result<AiValidateProviderResult, PressInsertError> {
    let started = Instant::now();
    let probe_input = AiStartTaskInput {
        task_id: None,
        function_type: "writing_improve".to_string(),
        input_text: "ping".to_string(),
        provider: input,
        function_params: FunctionParams::default(),
        custom_prompt: None,
    };

    let latency_ms = started.elapsed().as_millis() as i64;
    match validate_provider_request(probe_input).await {
        Ok(_) => Ok(AiValidateProviderResult {
            ok: true,
            latency_ms,
            error: None,
        }),
        Err(error) => Ok(AiValidateProviderResult {
            ok: false,
            latency_ms,
            error: Some(error.message),
        }),
    }
}

async fn run_ai_task(
    app_handle: AppHandle,
    state: AiEngineState,
    task_id: String,
    input: AiStartTaskInput,
    cancel_token: Arc<AtomicBool>,
) -> Result<(), AiTaskError> {
    let instance_key = resolve_instance_key(&input.provider);
    let limiter = state.get_instance_limiter(&instance_key).await;

    let permit = limiter
        .semaphore
        .clone()
        .acquire_owned()
        .await
        .map_err(|_| {
            AiTaskError::new("internal", "Failed to acquire request queue permit", true)
        })?;

    limiter.wait_for_window().await;

    if cancel_token.load(Ordering::Relaxed) {
        return Err(AiTaskError::new("cancelled", "Request cancelled", false));
    }

    let mut accumulated = String::new();

    let request_result = execute_provider_stream(
        &app_handle,
        &task_id,
        &input,
        cancel_token,
        &limiter,
        &mut accumulated,
    )
    .await;

    drop(permit);

    request_result?;

    emit(
        &app_handle,
        AI_COMPLETED_EVENT,
        AiCompletedEvent {
            task_id,
            result_text: accumulated,
        },
    );
    Ok(())
}

async fn validate_provider_request(input: AiStartTaskInput) -> Result<(), AiTaskError> {
    let client = provider::create_http_client(input.provider.timeout_ms);
    let (system_prompt, user_prompt) = prompts::build_prompts(
        &input.function_type,
        &input.input_text,
        &input.function_params,
        input.custom_prompt.as_ref(),
    );

    let response = provider::send_provider_chat_request(
        &client,
        &input.provider,
        &system_prompt,
        &user_prompt,
        false,
    )
    .await?;

    if !response.status().is_success() {
        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        return Err(provider::classify_http_error(status, body));
    }

    Ok(())
}

async fn execute_provider_stream<R: Runtime>(
    app_handle: &AppHandle<R>,
    task_id: &str,
    input: &AiStartTaskInput,
    cancel_token: Arc<AtomicBool>,
    limiter: &InstanceLimiter,
    accumulated: &mut String,
) -> Result<(), AiTaskError> {
    let client = provider::create_http_client(input.provider.timeout_ms);
    let (system_prompt, user_prompt) = prompts::build_prompts(
        &input.function_type,
        &input.input_text,
        &input.function_params,
        input.custom_prompt.as_ref(),
    );

    let extract_delta: fn(&Value) -> Option<String> = if input.provider.provider_type == "anthropic"
    {
        provider::extract_anthropic_delta
    } else {
        provider::extract_openai_delta
    };

    let response = provider::send_provider_chat_request(
        &client,
        &input.provider,
        &system_prompt,
        &user_prompt,
        true,
    )
    .await?;

    if !response.status().is_success() {
        let status = response.status();
        let retry_after = provider::parse_retry_after(response.headers().get("retry-after"));
        if status == StatusCode::TOO_MANY_REQUESTS {
            if let Some(wait_secs) = retry_after {
                limiter.set_retry_after(wait_secs).await;
            }
        }

        let body = response.text().await.unwrap_or_default();
        return Err(provider::classify_http_error(status, body));
    }

    let mut stream = response.bytes_stream();
    let mut sse_buffer = String::new();
    // HTTP chunk boundaries may split a multi-byte UTF-8 codepoint; carry the
    // incomplete tail across chunks instead of lossy-decoding each chunk on its
    // own (which would replace CJK/emoji bytes with U+FFFD permanently).
    let mut utf8_pending: Vec<u8> = Vec::new();

    while let Some(chunk_result) = stream.next().await {
        if cancel_token.load(Ordering::Relaxed) {
            return Err(AiTaskError::new("cancelled", "Request cancelled", false));
        }

        let chunk = chunk_result.map_err(provider::classify_reqwest_error)?;
        if chunk.is_empty() {
            continue;
        }

        crate::polish::append_utf8_sse_chunk(&mut sse_buffer, &mut utf8_pending, &chunk)
            .map_err(|e| AiTaskError::new("provider_error", e.to_string(), true))?;

        while let Some(line_break_idx) = sse_buffer.find('\n') {
            let line = sse_buffer[..line_break_idx]
                .trim_end_matches('\r')
                .to_string();
            sse_buffer = sse_buffer[line_break_idx + 1..].to_string();

            if line.is_empty() || line.starts_with("event:") {
                continue;
            }

            if !line.starts_with("data:") {
                continue;
            }

            let payload = line[5..].trim();
            if payload == "[DONE]" {
                continue;
            }

            let parsed = serde_json::from_str::<Value>(payload).map_err(|_| {
                AiTaskError::new(
                    "provider_error",
                    "Invalid stream payload from provider",
                    true,
                )
            })?;

            if let Some(delta_text) = extract_delta(&parsed) {
                if !delta_text.is_empty() {
                    accumulated.push_str(&delta_text);
                    emit(
                        app_handle,
                        AI_STREAM_EVENT,
                        AiStreamEvent {
                            task_id: task_id.to_string(),
                            delta: delta_text,
                            accumulated: accumulated.clone(),
                            done: false,
                        },
                    );
                }
            }
        }
    }

    crate::polish::finish_utf8_sse_chunks(&mut sse_buffer, &mut utf8_pending)
        .map_err(|e| AiTaskError::new("provider_error", e.to_string(), true))?;

    emit(
        app_handle,
        AI_STREAM_EVENT,
        AiStreamEvent {
            task_id: task_id.to_string(),
            delta: String::new(),
            accumulated: accumulated.clone(),
            done: true,
        },
    );

    Ok(())
}

fn resolve_instance_key(provider: &AiTaskProviderConfig) -> String {
    if let Some(instance_id) = provider
        .instance_id
        .as_ref()
        .map(|id| id.trim())
        .filter(|id| !id.is_empty())
    {
        return instance_id.to_string();
    }

    format!(
        "{}|{}|{}",
        provider.provider_type,
        provider.api_base_url.trim(),
        provider.model.trim()
    )
}

/// Resolve the task id for a start request.
///
/// A non-blank caller-supplied id wins: the frontend registers event routing for
/// it before the start IPC round-trip, so the worker's early
/// `ai://completed` / `ai://failed` events are attributed correctly. Otherwise a
/// backend id is allocated.
fn resolve_task_id(requested: Option<&str>, state: &AiEngineState) -> String {
    requested
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| state.next_task_id())
}

fn emit<R: Runtime, T: Serialize + Clone>(app_handle: &AppHandle<R>, event: &str, payload: T) {
    if let Err(error) = app_handle.emit(event, payload) {
        tracing::error!(error = %error, "Failed to emit {event} event");
    }
}

#[cfg(test)]
mod tests {
    use super::{
        prompts, provider, types::AiCustomPromptInput, types::FunctionParams,
        types::PromptOptimizeParams, types::TikTokScriptParams, types::TranslationParams,
        types::WritingImproveParams, types::XPostParams,
    };
    use reqwest::StatusCode;

    #[test]
    fn translation_prompt_uses_override_when_present() {
        let mut params = FunctionParams::default();
        params.translation.system_prompt_override = Some("custom translation prompt".to_string());

        let (system_prompt, user_prompt) =
            prompts::build_prompts("translation", "hello", &params, None);

        assert_eq!(system_prompt, "custom translation prompt");
        assert_eq!(user_prompt, "hello");
    }

    #[test]
    fn translation_prompt_falls_back_to_default_when_override_blank() {
        let mut params = FunctionParams::default();
        params.translation.target_languages_priority = vec!["fr".to_string()];
        params.translation.system_prompt_override = Some("   ".to_string());

        let (system_prompt, _) = prompts::build_prompts("translation", "hello", &params, None);

        assert_eq!(
            system_prompt,
            prompts::default_translation_system_prompt(&TranslationParams {
                target_languages_priority: vec!["fr".to_string()],
                system_prompt_override: Some("   ".to_string()),
            })
        );
    }

    #[test]
    fn writing_prompt_default_includes_tone() {
        let prompt = prompts::default_writing_improve_system_prompt(&WritingImproveParams {
            tone: "formal".to_string(),
            system_prompt_override: None,
        });

        assert!(prompt.contains("Tone style: formal."));
    }

    #[test]
    fn prompt_optimize_default_includes_output_format() {
        let prompt = prompts::default_prompt_optimize_system_prompt(&PromptOptimizeParams {
            output_format: "natural".to_string(),
            system_prompt_override: None,
        });

        assert!(prompt.contains("Output format preference: natural."));
    }

    #[test]
    fn tiktok_script_default_prompt_includes_duration_and_tone() {
        let prompt = prompts::default_tiktok_script_system_prompt(&TikTokScriptParams {
            duration: "15s".to_string(),
            tone: "educational".to_string(),
            system_prompt_override: None,
        });

        assert!(prompt.contains("Target duration: 15s."));
        assert!(prompt.contains("Tone: educational."));
        assert!(prompt.contains("Hook, Main Beats, CTA, Shot Ideas"));
    }

    #[test]
    fn tiktok_script_prompt_uses_override_when_present() {
        let mut params = FunctionParams::default();
        params.tiktok_script.system_prompt_override = Some("custom tiktok prompt".to_string());

        let (system_prompt, user_prompt) =
            prompts::build_prompts("tiktok_script", "hello", &params, None);

        assert_eq!(system_prompt, "custom tiktok prompt");
        assert_eq!(user_prompt, "hello");
    }

    #[test]
    fn tiktok_script_prompt_falls_back_to_default_when_override_blank() {
        let mut params = FunctionParams::default();
        params.tiktok_script.duration = "60s".to_string();
        params.tiktok_script.tone = "persuasive".to_string();
        params.tiktok_script.system_prompt_override = Some("   ".to_string());

        let (system_prompt, _) = prompts::build_prompts("tiktok_script", "hello", &params, None);

        assert_eq!(
            system_prompt,
            prompts::default_tiktok_script_system_prompt(&TikTokScriptParams {
                duration: "60s".to_string(),
                tone: "persuasive".to_string(),
                system_prompt_override: Some("   ".to_string()),
            })
        );
    }

    #[test]
    fn tiktok_script_build_prompts_does_not_fall_back_to_writing_improve() {
        let params = FunctionParams::default();

        let (system_prompt, user_prompt) =
            prompts::build_prompts("tiktok_script", "idea", &params, None);

        assert!(system_prompt.contains("structured TikTok script"));
        assert_eq!(user_prompt, "idea");
    }

    #[test]
    fn x_post_default_prompt_includes_tone_and_max_length() {
        let prompt = prompts::default_x_post_system_prompt(&XPostParams {
            tone: "professional".to_string(),
            max_length: "220".to_string(),
            system_prompt_override: None,
        });

        assert!(prompt.contains("Tone: professional."));
        assert!(prompt.contains("Maximum length: 220 characters."));
        assert!(prompt.contains("exactly one publish-ready X post"));
    }

    #[test]
    fn x_post_prompt_uses_override_when_present() {
        let mut params = FunctionParams::default();
        params.x_post.system_prompt_override = Some("custom x post prompt".to_string());

        let (system_prompt, user_prompt) = prompts::build_prompts("x_post", "hello", &params, None);

        assert_eq!(system_prompt, "custom x post prompt");
        assert_eq!(user_prompt, "hello");
    }

    #[test]
    fn x_post_prompt_falls_back_to_default_when_override_blank() {
        let mut params = FunctionParams::default();
        params.x_post.tone = "casual".to_string();
        params.x_post.max_length = "140".to_string();
        params.x_post.system_prompt_override = Some("   ".to_string());

        let (system_prompt, _) = prompts::build_prompts("x_post", "hello", &params, None);

        assert_eq!(
            system_prompt,
            prompts::default_x_post_system_prompt(&XPostParams {
                tone: "casual".to_string(),
                max_length: "140".to_string(),
                system_prompt_override: Some("   ".to_string()),
            })
        );
    }

    #[test]
    fn x_post_build_prompts_does_not_fall_back_to_writing_improve() {
        let params = FunctionParams::default();

        let (system_prompt, user_prompt) = prompts::build_prompts("x_post", "idea", &params, None);

        assert!(system_prompt.contains("publish-ready X post"));
        assert_eq!(user_prompt, "idea");
    }

    #[test]
    fn custom_prompt_overrides_builtin_function_prompt() {
        let params = FunctionParams::default();
        let custom_prompt = AiCustomPromptInput {
            system_prompt: "custom system".to_string(),
            user_prompt: "custom user".to_string(),
        };

        let (system_prompt, user_prompt) =
            prompts::build_prompts("translation", "hello", &params, Some(&custom_prompt));

        assert_eq!(system_prompt, "custom system");
        assert_eq!(user_prompt, "custom user");
    }

    // ============================================================================
    // provider.rs tests
    // ============================================================================

    #[test]
    fn extract_openai_delta_returns_text_from_simple_delta() {
        let value = serde_json::json!({
            "choices": [{
                "delta": { "content": "Hello" }
            }]
        });
        assert_eq!(
            provider::extract_openai_delta(&value),
            Some("Hello".to_string())
        );
    }

    #[test]
    fn extract_openai_delta_returns_text_from_content_array() {
        let value = serde_json::json!({
            "choices": [{
                "delta": {
                    "content": [
                        { "text": "Hello" },
                        { "text": " World" }
                    ]
                }
            }]
        });
        assert_eq!(
            provider::extract_openai_delta(&value),
            Some("Hello World".to_string())
        );
    }

    #[test]
    fn extract_openai_delta_returns_none_when_no_choices() {
        let value = serde_json::json!({});
        assert_eq!(provider::extract_openai_delta(&value), None);
    }

    #[test]
    fn extract_openai_delta_returns_none_when_choices_empty() {
        let value = serde_json::json!({ "choices": [] });
        assert_eq!(provider::extract_openai_delta(&value), None);
    }

    #[test]
    fn extract_openai_delta_returns_none_when_delta_missing_content() {
        let value = serde_json::json!({
            "choices": [{
                "delta": { "role": "assistant" }
            }]
        });
        assert_eq!(provider::extract_openai_delta(&value), None);
    }

    #[test]
    fn extract_anthropic_delta_returns_text_from_content_block_delta() {
        let value = serde_json::json!({
            "type": "content_block_delta",
            "delta": { "text": "Hello" }
        });
        assert_eq!(
            provider::extract_anthropic_delta(&value),
            Some("Hello".to_string())
        );
    }

    #[test]
    fn extract_anthropic_delta_returns_none_for_non_delta_events() {
        let value = serde_json::json!({
            "type": "message_start",
            "message": { "id": "msg_123" }
        });
        assert_eq!(provider::extract_anthropic_delta(&value), None);
    }

    #[test]
    fn extract_anthropic_delta_returns_none_when_type_missing() {
        let value = serde_json::json!({ "delta": { "text": "Hello" } });
        assert_eq!(provider::extract_anthropic_delta(&value), None);
    }

    #[test]
    fn classify_http_error_rate_limit_is_retryable() {
        let error = provider::classify_http_error(StatusCode::TOO_MANY_REQUESTS, String::new());
        assert_eq!(error.code, "rate_limit");
        assert!(error.retryable);
    }

    #[test]
    fn classify_http_error_unauthorized_not_retryable() {
        let error =
            provider::classify_http_error(StatusCode::UNAUTHORIZED, "invalid key".to_string());
        assert_eq!(error.code, "auth");
        assert!(!error.retryable);
    }

    #[test]
    fn translation_default_prompt_does_not_require_language_prefixes() {
        let params = TranslationParams {
            target_languages_priority: vec!["en".to_string(), "zh-CN".to_string()],
            system_prompt_override: None,
        };

        let prompt = prompts::default_translation_system_prompt(&params);

        assert!(prompt.contains("Do NOT add language code prefixes or labels"));
        assert!(prompt.contains("Provide clean translation text only"));
        assert!(!prompt.contains("Separate each translation clearly with the language code"));
        assert!(prompt.contains("en, zh-CN"));
    }

    #[test]
    fn classify_http_error_forbidden_not_retryable() {
        let error = provider::classify_http_error(StatusCode::FORBIDDEN, String::new());
        assert_eq!(error.code, "auth");
        assert!(!error.retryable);
    }

    #[test]
    fn classify_http_error_server_error_is_retryable() {
        let error = provider::classify_http_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "server error".to_string(),
        );
        assert_eq!(error.code, "provider_error");
        assert!(error.retryable);
    }

    #[test]
    fn classify_http_error_client_error_not_retryable() {
        let error = provider::classify_http_error(StatusCode::NOT_FOUND, "not found".to_string());
        assert_eq!(error.code, "provider_error");
        assert!(!error.retryable);
    }

    #[test]
    fn classify_http_error_truncates_long_body() {
        let long_body = "x".repeat(300);
        let error = provider::classify_http_error(StatusCode::BAD_REQUEST, long_body.clone());
        let message = error.message;
        assert!(message.len() < long_body.len() + 100);
        assert!(message.contains("HTTP 400"));
    }

    #[test]
    fn classify_http_error_timeout_retryable() {
        let error = provider::classify_http_error(StatusCode::REQUEST_TIMEOUT, String::new());
        assert_eq!(error.code, "timeout");
        assert!(error.retryable);

        let error = provider::classify_http_error(StatusCode::GATEWAY_TIMEOUT, String::new());
        assert_eq!(error.code, "timeout");
        assert!(error.retryable);
    }

    #[test]
    fn classify_http_error_empty_body_uses_status_only() {
        let error = provider::classify_http_error(StatusCode::SERVICE_UNAVAILABLE, String::new());
        assert!(error.message.contains("HTTP 503"));
        assert!(!error.message.contains(": "));
    }

    #[test]
    fn parse_retry_after_parses_integer_value() {
        let header = reqwest::header::HeaderValue::from_static("30");
        assert_eq!(provider::parse_retry_after(Some(&header)), Some(30));
    }

    #[test]
    fn parse_retry_after_returns_none_for_none_input() {
        assert_eq!(provider::parse_retry_after(None), None);
    }

    #[test]
    fn parse_retry_after_returns_none_for_invalid_value() {
        let header = reqwest::header::HeaderValue::from_static("not-a-number");
        assert_eq!(provider::parse_retry_after(Some(&header)), None);
    }

    #[test]
    fn extract_openai_delta_returns_none_when_content_is_null() {
        let value = serde_json::json!({
            "choices": [{
                "delta": { "content": null }
            }]
        });
        assert_eq!(provider::extract_openai_delta(&value), None);
    }

    #[test]
    fn extract_openai_delta_returns_none_when_content_array_has_no_text() {
        let value = serde_json::json!({
            "choices": [{
                "delta": {
                    "content": [
                        { "not_text": "Hello" }
                    ]
                }
            }]
        });
        assert_eq!(provider::extract_openai_delta(&value), None);
    }

    #[test]
    fn create_http_client_uses_default_timeout_for_zero() {
        let client = provider::create_http_client(0);
        let _ = client;
    }

    #[test]
    fn create_http_client_uses_default_timeout_for_negative() {
        let client = provider::create_http_client(-1);
        let _ = client;
    }

    #[test]
    fn create_http_client_accepts_positive_timeout() {
        let client = provider::create_http_client(5000);
        let _ = client;
    }

    #[test]
    fn resolve_task_id_prefers_the_caller_supplied_id() {
        let state = super::AiEngineState::new();

        assert_eq!(
            super::resolve_task_id(Some("ai-fe-123"), &state),
            "ai-fe-123"
        );
        // Blank ids are treated as absent so the backend still assigns one.
        assert!(super::resolve_task_id(Some("   "), &state).starts_with("ai-"));
        assert!(super::resolve_task_id(None, &state).starts_with("ai-"));
    }

    // ── streaming UTF-8 chunk boundary (P2: lossy per-chunk decode) ──

    /// Serve one chunked SSE response whose chunk boundary splits a multi-byte
    /// codepoint, then assert the accumulated stream text is not corrupted.
    #[cfg(feature = "tauri-test")]
    #[tokio::test]
    async fn stream_preserves_multibyte_content_split_across_http_chunks() {
        use std::io::{Read, Write};
        use std::net::TcpListener;
        use std::sync::atomic::AtomicBool;
        use std::sync::Arc;
        use tauri::Manager;

        let listener = TcpListener::bind("127.0.0.1:0").expect("listener should bind");
        let addr = listener.local_addr().expect("listener should have an addr");
        let event = "data: {\"choices\":[{\"delta\":{\"content\":\"你好🙂\"}}]}\n\n";
        let split = event.find('好').expect("event contains CJK char") + 1;
        let first = event.as_bytes()[..split].to_vec();
        let second = event.as_bytes()[split..].to_vec();

        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("server should accept");
            let mut buf = [0u8; 8192];
            loop {
                let read = stream.read(&mut buf).expect("request should read");
                if read == 0 || buf[..read].windows(4).any(|w| w == b"\r\n\r\n") {
                    break;
                }
            }
            stream
                .write_all(
                    b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n",
                )
                .expect("headers should write");
            for chunk in [&first, &second] {
                write!(stream, "{:X}\r\n", chunk.len()).expect("chunk size should write");
                stream.write_all(chunk).expect("chunk should write");
                stream
                    .write_all(b"\r\n")
                    .expect("chunk terminator should write");
            }
            stream
                .write_all(b"0\r\n\r\n")
                .expect("end marker should write");
        });

        let app = tauri::test::mock_app();
        let app_handle = app.app_handle().clone();
        let state = super::AiEngineState::new();
        let limiter = state.get_instance_limiter("test-instance").await;
        let input = super::AiStartTaskInput {
            task_id: None,
            function_type: "writing_improve".to_string(),
            input_text: "hello".to_string(),
            provider: super::types::AiTaskProviderConfig {
                provider_type: "custom".to_string(),
                api_base_url: format!("http://{addr}"),
                api_key: String::new(),
                model: "test-model".to_string(),
                max_tokens: 100,
                temperature: 0.5,
                timeout_ms: 5000,
                instance_id: None,
            },
            function_params: super::types::FunctionParams::default(),
            custom_prompt: None,
        };

        let mut accumulated = String::new();
        super::execute_provider_stream(
            &app_handle,
            "task-1",
            &input,
            Arc::new(AtomicBool::new(false)),
            &limiter,
            &mut accumulated,
        )
        .await
        .expect("stream should succeed");

        assert_eq!(
            accumulated, "你好🙂",
            "multi-byte content split across HTTP chunks must decode intact"
        );
        server.join().expect("server thread should not panic");
    }
}
