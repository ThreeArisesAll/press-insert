mod prompts;
mod provider;
mod state;
mod types;

use futures_util::StreamExt;
use reqwest::StatusCode;
use serde_json::Value;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Instant;
use tauri::{AppHandle, Emitter, State};

use state::InstanceLimiter;
use types::{AiCompletedEvent, AiFailedEvent, AiStreamEvent, AiTaskError, FunctionParams};

pub use state::AiEngineState;
pub use types::{
    AiStartTaskInput, AiStartTaskResult, AiTaskProviderConfig, AiValidateProviderResult,
};

const AI_STREAM_EVENT: &str = "ai://stream";
const AI_COMPLETED_EVENT: &str = "ai://completed";
const AI_FAILED_EVENT: &str = "ai://failed";

/// Start an AI task. Spawns an async worker that streams events back to the frontend.
#[tauri::command]
pub async fn ai_start_task(
    app_handle: AppHandle,
    state: State<'_, AiEngineState>,
    input: AiStartTaskInput,
) -> Result<AiStartTaskResult, String> {
    if input.input_text.trim().is_empty() {
        return Err("Input text cannot be empty".to_string());
    }
    if input.provider.model.trim().is_empty() {
        return Err("Model cannot be empty".to_string());
    }
    if input.provider.api_base_url.trim().is_empty() {
        return Err("API endpoint cannot be empty".to_string());
    }
    if let Some(custom_prompt) = input.custom_prompt.as_ref() {
        if custom_prompt.user_prompt.trim().is_empty() {
            return Err("Custom user prompt cannot be empty".to_string());
        }
    }

    let task_id = state.next_task_id();
    let cancel_token = state.register_task(task_id.clone()).await;
    let state_for_run = state.inner().clone();
    let state_for_cleanup = state_for_run.clone();
    let app_for_task = app_handle.clone();
    let task_id_for_spawn = task_id.clone();

    tauri::async_runtime::spawn(async move {
        let outcome = run_ai_task(
            app_for_task.clone(),
            state_for_run,
            task_id_for_spawn.clone(),
            input,
            cancel_token,
        )
        .await;

        if let Err(error) = outcome {
            emit_failed_event(
                &app_for_task,
                AiFailedEvent {
                    task_id: task_id_for_spawn.clone(),
                    code: error.code,
                    message: error.message,
                    retryable: error.retryable,
                },
            );
        }

        state_for_cleanup.remove_task(&task_id_for_spawn).await;
    });

    Ok(AiStartTaskResult { task_id })
}

/// Cancel a running AI task by ID.
#[tauri::command]
pub async fn ai_cancel_task(
    state: State<'_, AiEngineState>,
    task_id: String,
) -> Result<(), String> {
    state.cancel_task(&task_id).await;
    Ok(())
}

/// Validate an AI provider configuration by sending a probe request.
#[tauri::command]
pub async fn ai_validate_provider(
    input: AiTaskProviderConfig,
) -> Result<AiValidateProviderResult, String> {
    let started = Instant::now();
    let probe_input = AiStartTaskInput {
        function_type: "writing_improve".to_string(),
        input_text: "ping".to_string(),
        provider: input,
        function_params: FunctionParams::default(),
        custom_prompt: None,
    };

    let validation_result = validate_provider_request(probe_input).await;
    match validation_result {
        Ok(_) => Ok(AiValidateProviderResult {
            ok: true,
            latency_ms: Some(started.elapsed().as_millis() as i64),
            error: None,
        }),
        Err(error) => Ok(AiValidateProviderResult {
            ok: false,
            latency_ms: Some(started.elapsed().as_millis() as i64),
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

    emit_completed_event(
        &app_handle,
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
        return Err(provider::classify_http_error(status, body, None));
    }

    Ok(())
}

async fn execute_provider_stream(
    app_handle: &AppHandle,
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

    let provider_type = input.provider.provider_type.as_str();
    let extract_delta: fn(&Value) -> Option<String> = if provider_type == "anthropic" {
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
        return Err(provider::classify_http_error(status, body, retry_after));
    }

    let mut stream = response.bytes_stream();
    let mut sse_buffer = String::new();

    while let Some(chunk_result) = stream.next().await {
        if cancel_token.load(Ordering::Relaxed) {
            return Err(AiTaskError::new("cancelled", "Request cancelled", false));
        }

        let chunk = chunk_result.map_err(provider::classify_reqwest_error)?;
        if chunk.is_empty() {
            continue;
        }

        sse_buffer.push_str(&String::from_utf8_lossy(&chunk));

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
                    emit_stream_event(
                        app_handle,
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

    emit_stream_event(
        app_handle,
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

fn emit_stream_event(app_handle: &AppHandle, payload: AiStreamEvent) {
    if let Err(error) = app_handle.emit(AI_STREAM_EVENT, payload) {
        eprintln!("[ai_engine] Failed to emit stream event: {}", error);
    }
}

fn emit_completed_event(app_handle: &AppHandle, payload: AiCompletedEvent) {
    if let Err(error) = app_handle.emit(AI_COMPLETED_EVENT, payload) {
        eprintln!("[ai_engine] Failed to emit completed event: {}", error);
    }
}

fn emit_failed_event(app_handle: &AppHandle, payload: AiFailedEvent) {
    if let Err(error) = app_handle.emit(AI_FAILED_EVENT, payload) {
        eprintln!("[ai_engine] Failed to emit failed event: {}", error);
    }
}

#[cfg(test)]
mod tests {
    use super::{
        prompts, types::AiCustomPromptInput, types::FunctionParams, types::PromptOptimizeParams,
        types::TikTokScriptParams, types::TranslationParams, types::WritingImproveParams,
        types::XPostParams,
    };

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
}
