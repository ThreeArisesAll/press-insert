use futures_util::StreamExt;
use reqwest::{Client, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, State};
use tokio::sync::{Mutex, Semaphore};

const AI_STREAM_EVENT: &str = "ai://stream";
const AI_COMPLETED_EVENT: &str = "ai://completed";
const AI_FAILED_EVENT: &str = "ai://failed";

#[derive(Clone)]
pub struct AiEngineState {
    inner: Arc<AiEngineStateInner>,
}

struct AiEngineStateInner {
    task_counter: AtomicU64,
    task_cancellations: Mutex<HashMap<String, Arc<AtomicBool>>>,
    instance_limiters: Mutex<HashMap<String, Arc<InstanceLimiter>>>,
}

struct InstanceLimiter {
    semaphore: Arc<Semaphore>,
    next_allowed_at: Mutex<Option<Instant>>,
}

impl InstanceLimiter {
    fn new(max_concurrent: usize) -> Self {
        Self {
            semaphore: Arc::new(Semaphore::new(max_concurrent.max(1))),
            next_allowed_at: Mutex::new(None),
        }
    }

    async fn wait_for_window(&self) {
        loop {
            let wait_duration = {
                let guard = self.next_allowed_at.lock().await;
                guard.and_then(|deadline| {
                    let now = Instant::now();
                    if deadline > now {
                        Some(deadline.saturating_duration_since(now))
                    } else {
                        None
                    }
                })
            };

            if let Some(duration) = wait_duration {
                tokio::time::sleep(duration).await;
                continue;
            }

            return;
        }
    }

    async fn set_retry_after(&self, retry_after_secs: u64) {
        let mut guard = self.next_allowed_at.lock().await;
        let min_wait = Duration::from_secs(retry_after_secs.max(1));
        let deadline = Instant::now() + min_wait;

        *guard = match *guard {
            Some(existing) if existing > deadline => Some(existing),
            _ => Some(deadline),
        };
    }
}

impl AiEngineState {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(AiEngineStateInner {
                task_counter: AtomicU64::new(0),
                task_cancellations: Mutex::new(HashMap::new()),
                instance_limiters: Mutex::new(HashMap::new()),
            }),
        }
    }

    async fn register_task(&self, task_id: String) -> Arc<AtomicBool> {
        let token = Arc::new(AtomicBool::new(false));
        self.inner
            .task_cancellations
            .lock()
            .await
            .insert(task_id, token.clone());
        token
    }

    async fn cancel_task(&self, task_id: &str) {
        if let Some(token) = self
            .inner
            .task_cancellations
            .lock()
            .await
            .get(task_id)
            .cloned()
        {
            token.store(true, Ordering::Relaxed);
        }
    }

    async fn remove_task(&self, task_id: &str) {
        self.inner.task_cancellations.lock().await.remove(task_id);
    }

    async fn get_instance_limiter(&self, instance_key: &str) -> Arc<InstanceLimiter> {
        let mut guard = self.inner.instance_limiters.lock().await;
        if let Some(existing) = guard.get(instance_key) {
            return existing.clone();
        }

        let created = Arc::new(InstanceLimiter::new(1));
        guard.insert(instance_key.to_string(), created.clone());
        created
    }

    fn next_task_id(&self) -> String {
        let seq = self.inner.task_counter.fetch_add(1, Ordering::Relaxed) + 1;
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        format!("ai-{ts}-{seq}")
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct AiTaskProviderConfig {
    pub provider_type: String,
    pub api_base_url: String,
    pub api_key: String,
    pub model: String,
    pub max_tokens: i64,
    pub temperature: f64,
    pub timeout_ms: i64,
    pub instance_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct AiCustomPromptInput {
    pub system_prompt: String,
    pub user_prompt: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct TranslationParams {
    #[serde(default)]
    pub target_languages_priority: Vec<String>,
    #[serde(default)]
    pub system_prompt_override: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct WritingImproveParams {
    #[serde(default = "default_writing_tone")]
    pub tone: String,
    #[serde(default)]
    pub system_prompt_override: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct PromptOptimizeParams {
    #[serde(default = "default_prompt_output_format")]
    pub output_format: String,
    #[serde(default)]
    pub system_prompt_override: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct TikTokScriptParams {
    #[serde(default = "default_tiktok_script_duration")]
    pub duration: String,
    #[serde(default = "default_tiktok_script_tone")]
    pub tone: String,
    #[serde(default)]
    pub system_prompt_override: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct XPostParams {
    #[serde(default = "default_x_post_tone")]
    pub tone: String,
    #[serde(default = "default_x_post_max_length")]
    pub max_length: String,
    #[serde(default)]
    pub system_prompt_override: Option<String>,
}

fn default_writing_tone() -> String {
    "friendly".to_string()
}

fn default_prompt_output_format() -> String {
    "structured".to_string()
}

fn default_tiktok_script_duration() -> String {
    "30s".to_string()
}

fn default_tiktok_script_tone() -> String {
    "engaging".to_string()
}

fn default_x_post_tone() -> String {
    "engaging".to_string()
}

fn default_x_post_max_length() -> String {
    "280".to_string()
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
pub struct FunctionParams {
    #[serde(default)]
    pub translation: TranslationParams,
    #[serde(default)]
    pub writing_improve: WritingImproveParams,
    #[serde(default)]
    pub prompt_optimize: PromptOptimizeParams,
    #[serde(default)]
    pub tiktok_script: TikTokScriptParams,
    #[serde(default)]
    pub x_post: XPostParams,
}

impl Default for TranslationParams {
    fn default() -> Self {
        Self {
            target_languages_priority: vec![
                "en".to_string(),
                "zh-CN".to_string(),
                "ja".to_string(),
            ],
            system_prompt_override: None,
        }
    }
}

impl Default for WritingImproveParams {
    fn default() -> Self {
        Self {
            tone: default_writing_tone(),
            system_prompt_override: None,
        }
    }
}

impl Default for PromptOptimizeParams {
    fn default() -> Self {
        Self {
            output_format: default_prompt_output_format(),
            system_prompt_override: None,
        }
    }
}

impl Default for TikTokScriptParams {
    fn default() -> Self {
        Self {
            duration: default_tiktok_script_duration(),
            tone: default_tiktok_script_tone(),
            system_prompt_override: None,
        }
    }
}

impl Default for XPostParams {
    fn default() -> Self {
        Self {
            tone: default_x_post_tone(),
            max_length: default_x_post_max_length(),
            system_prompt_override: None,
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct AiStartTaskInput {
    pub function_type: String,
    pub input_text: String,
    pub provider: AiTaskProviderConfig,
    #[serde(default)]
    pub function_params: FunctionParams,
    #[serde(default)]
    pub custom_prompt: Option<AiCustomPromptInput>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AiStartTaskResult {
    pub task_id: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct AiValidateProviderResult {
    pub ok: bool,
    pub latency_ms: Option<i64>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
struct AiStreamEvent {
    task_id: String,
    delta: String,
    accumulated: String,
    done: bool,
}

#[derive(Debug, Clone, Serialize)]
struct AiCompletedEvent {
    task_id: String,
    result_text: String,
}

#[derive(Debug, Clone, Serialize)]
struct AiFailedEvent {
    task_id: String,
    code: String,
    message: String,
    retryable: bool,
}

#[derive(Debug)]
struct AiTaskError {
    code: String,
    message: String,
    retryable: bool,
    retry_after_secs: Option<u64>,
}

impl AiTaskError {
    fn new(code: &str, message: impl Into<String>, retryable: bool) -> Self {
        Self {
            code: code.to_string(),
            message: message.into(),
            retryable,
            retry_after_secs: None,
        }
    }

    fn with_retry_after(mut self, retry_after_secs: Option<u64>) -> Self {
        self.retry_after_secs = retry_after_secs;
        self
    }
}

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

#[tauri::command]
pub async fn ai_cancel_task(
    state: State<'_, AiEngineState>,
    task_id: String,
) -> Result<(), String> {
    state.cancel_task(&task_id).await;
    Ok(())
}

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
    let client = create_http_client(input.provider.timeout_ms);
    let (system_prompt, user_prompt) = build_prompts(
        &input.function_type,
        &input.input_text,
        &input.function_params,
        input.custom_prompt.as_ref(),
    );

    match input.provider.provider_type.as_str() {
        "anthropic" => {
            let url = normalize_endpoint(&input.provider.api_base_url, "v1/messages");
            let mut request_builder = client
                .post(url)
                .header("Content-Type", "application/json")
                .header("anthropic-version", "2023-06-01")
                .json(&json!({
                    "model": input.provider.model,
                    "stream": false,
                    "max_tokens": clamp_max_tokens(input.provider.max_tokens),
                    "temperature": clamp_temperature(input.provider.temperature),
                    "system": system_prompt,
                    "messages": [
                        { "role": "user", "content": user_prompt }
                    ]
                }));

            if !input.provider.api_key.trim().is_empty() {
                request_builder =
                    request_builder.header("x-api-key", input.provider.api_key.clone());
            }

            let response = request_builder
                .send()
                .await
                .map_err(classify_reqwest_error)?;

            if !response.status().is_success() {
                let status = response.status();
                let body = response.text().await.unwrap_or_default();
                return Err(classify_http_error(status, body, None));
            }

            Ok(())
        }
        _ => {
            let url = normalize_openai_compatible_endpoint(&input.provider.api_base_url);
            let mut request_builder = client
                .post(url)
                .header("Content-Type", "application/json")
                .json(&json!({
                    "model": input.provider.model,
                    "stream": false,
                    "max_tokens": clamp_max_tokens(input.provider.max_tokens),
                    "temperature": clamp_temperature(input.provider.temperature),
                    "messages": [
                        { "role": "system", "content": system_prompt },
                        { "role": "user", "content": user_prompt }
                    ]
                }));

            if !input.provider.api_key.trim().is_empty() {
                request_builder = request_builder.header(
                    "Authorization",
                    format!("Bearer {}", input.provider.api_key),
                );
            }

            let response = request_builder
                .send()
                .await
                .map_err(classify_reqwest_error)?;

            if !response.status().is_success() {
                let status = response.status();
                let body = response.text().await.unwrap_or_default();
                return Err(classify_http_error(status, body, None));
            }

            Ok(())
        }
    }
}

async fn execute_provider_stream(
    app_handle: &AppHandle,
    task_id: &str,
    input: &AiStartTaskInput,
    cancel_token: Arc<AtomicBool>,
    limiter: &InstanceLimiter,
    accumulated: &mut String,
) -> Result<(), AiTaskError> {
    let client = create_http_client(input.provider.timeout_ms);
    let (system_prompt, user_prompt) = build_prompts(
        &input.function_type,
        &input.input_text,
        &input.function_params,
        input.custom_prompt.as_ref(),
    );

    let provider_type = input.provider.provider_type.as_str();

    let response = if provider_type == "anthropic" {
        let url = normalize_endpoint(&input.provider.api_base_url, "v1/messages");
        let mut request_builder = client
            .post(url)
            .header("Content-Type", "application/json")
            .header("anthropic-version", "2023-06-01")
            .json(&json!({
                "model": input.provider.model,
                "stream": true,
                "max_tokens": clamp_max_tokens(input.provider.max_tokens),
                "temperature": clamp_temperature(input.provider.temperature),
                "system": system_prompt,
                "messages": [
                    { "role": "user", "content": user_prompt }
                ]
            }));

        if !input.provider.api_key.trim().is_empty() {
            request_builder = request_builder.header("x-api-key", input.provider.api_key.clone());
        }

        request_builder
            .send()
            .await
            .map_err(classify_reqwest_error)?
    } else {
        let url = normalize_openai_compatible_endpoint(&input.provider.api_base_url);

        let mut request_builder = client
            .post(url)
            .header("Content-Type", "application/json")
            .json(&json!({
                "model": input.provider.model,
                "stream": true,
                "max_tokens": clamp_max_tokens(input.provider.max_tokens),
                "temperature": clamp_temperature(input.provider.temperature),
                "messages": [
                    { "role": "system", "content": system_prompt },
                    { "role": "user", "content": user_prompt }
                ]
            }));

        if !input.provider.api_key.trim().is_empty() {
            request_builder = request_builder.header(
                "Authorization",
                format!("Bearer {}", input.provider.api_key),
            );
        }

        request_builder
            .send()
            .await
            .map_err(classify_reqwest_error)?
    };

    if !response.status().is_success() {
        let status = response.status();
        let retry_after = parse_retry_after(response.headers().get("retry-after"));
        if status == StatusCode::TOO_MANY_REQUESTS {
            if let Some(wait_secs) = retry_after {
                limiter.set_retry_after(wait_secs).await;
            }
        }

        let body = response.text().await.unwrap_or_default();
        return Err(classify_http_error(status, body, retry_after));
    }

    let mut stream = response.bytes_stream();
    let mut sse_buffer = String::new();

    while let Some(chunk_result) = stream.next().await {
        if cancel_token.load(Ordering::Relaxed) {
            return Err(AiTaskError::new("cancelled", "Request cancelled", false));
        }

        let chunk = chunk_result.map_err(classify_reqwest_error)?;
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

            if provider_type == "anthropic" {
                if let Some(delta_text) = extract_anthropic_delta(&parsed) {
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
            } else if let Some(delta_text) = extract_openai_delta(&parsed) {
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

fn extract_openai_delta(value: &Value) -> Option<String> {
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

fn extract_anthropic_delta(value: &Value) -> Option<String> {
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

fn build_prompts(
    function_type: &str,
    input_text: &str,
    params: &FunctionParams,
    custom_prompt: Option<&AiCustomPromptInput>,
) -> (String, String) {
    if let Some(custom) = custom_prompt {
        let user_prompt = custom.user_prompt.trim();
        if !user_prompt.is_empty() {
            return (
                custom.system_prompt.trim().to_string(),
                user_prompt.to_string(),
            );
        }
    }

    match function_type {
        "translation" => (
            resolve_system_prompt(
                &params.translation.system_prompt_override,
                default_translation_system_prompt(&params.translation),
            ),
            input_text.to_string(),
        ),
        "prompt_optimize" => (
            resolve_system_prompt(
                &params.prompt_optimize.system_prompt_override,
                default_prompt_optimize_system_prompt(&params.prompt_optimize),
            ),
            input_text.to_string(),
        ),
        "tiktok_script" => (
            resolve_system_prompt(
                &params.tiktok_script.system_prompt_override,
                default_tiktok_script_system_prompt(&params.tiktok_script),
            ),
            input_text.to_string(),
        ),
        "x_post" => (
            resolve_system_prompt(
                &params.x_post.system_prompt_override,
                default_x_post_system_prompt(&params.x_post),
            ),
            input_text.to_string(),
        ),
        _ => (
            resolve_system_prompt(
                &params.writing_improve.system_prompt_override,
                default_writing_improve_system_prompt(&params.writing_improve),
            ),
            input_text.to_string(),
        ),
    }
}

fn resolve_system_prompt(override_prompt: &Option<String>, default_prompt: String) -> String {
    override_prompt
        .as_ref()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .map(|value| value.to_string())
        .unwrap_or(default_prompt)
}

fn default_translation_system_prompt(params: &TranslationParams) -> String {
    let languages = if params.target_languages_priority.is_empty() {
        "en, zh-CN, ja".to_string()
    } else {
        params.target_languages_priority.join(", ")
    };

    format!(
        "You are a professional translation assistant. Translate accurately and preserve meaning. Produce translations following priority languages: {languages}. Do NOT add language code prefixes or labels to the output. Provide clean translation text only."
    )
}

fn default_writing_improve_system_prompt(params: &WritingImproveParams) -> String {
    let tone = params.tone.trim();
    let tone = if tone.is_empty() { "friendly" } else { tone };

    format!(
        "You are a writing improvement assistant. Improve grammar, clarity, and structure while preserving meaning. Tone style: {tone}."
    )
}

fn default_prompt_optimize_system_prompt(params: &PromptOptimizeParams) -> String {
    let output_format = params.output_format.trim();
    let output_format = if output_format.is_empty() {
        "structured"
    } else {
        output_format
    };

    format!(
        "You improve prompts for LLMs. Keep intent unchanged, improve clarity and constraints. Output format preference: {output_format}."
    )
}

fn default_tiktok_script_system_prompt(params: &TikTokScriptParams) -> String {
    let duration = params.duration.trim();
    let duration = if duration.is_empty() { "30s" } else { duration };
    let tone = params.tone.trim();
    let tone = if tone.is_empty() { "engaging" } else { tone };

    format!(
        "You are a short-form video scriptwriter. Turn the input into a structured TikTok script for spoken delivery. Target duration: {duration}. Tone: {tone}. Output plain text with exactly these section headings in order: Hook, Main Beats, CTA, Shot Ideas. Keep each section concise, specific, and production-ready."
    )
}

fn default_x_post_system_prompt(params: &XPostParams) -> String {
    let tone = params.tone.trim();
    let tone = if tone.is_empty() { "engaging" } else { tone };
    let max_length = params.max_length.trim();
    let max_length = if max_length.is_empty() {
        "280"
    } else {
        max_length
    };

    format!(
        "You are a social media copywriter for X. Turn the input into exactly one publish-ready X post. Tone: {tone}. Maximum length: {max_length} characters. Output plain text only with no title, no explanation, no bullet list, no surrounding quotes, and no alternative versions."
    )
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

fn parse_retry_after(header_value: Option<&reqwest::header::HeaderValue>) -> Option<u64> {
    let raw = header_value?.to_str().ok()?.trim();
    raw.parse::<u64>().ok()
}

fn create_http_client(timeout_ms: i64) -> Client {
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

fn classify_reqwest_error(error: reqwest::Error) -> AiTaskError {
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

fn classify_http_error(status: StatusCode, body: String, retry_after: Option<u64>) -> AiTaskError {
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

#[cfg(test)]
mod tests {
    use super::{
        build_prompts, default_prompt_optimize_system_prompt, default_tiktok_script_system_prompt,
        default_translation_system_prompt, default_writing_improve_system_prompt,
        default_x_post_system_prompt, AiCustomPromptInput, FunctionParams, PromptOptimizeParams,
        TikTokScriptParams, TranslationParams, WritingImproveParams, XPostParams,
    };

    #[test]
    fn translation_prompt_uses_override_when_present() {
        let mut params = FunctionParams::default();
        params.translation.system_prompt_override = Some("custom translation prompt".to_string());

        let (system_prompt, user_prompt) = build_prompts("translation", "hello", &params, None);

        assert_eq!(system_prompt, "custom translation prompt");
        assert_eq!(user_prompt, "hello");
    }

    #[test]
    fn translation_prompt_falls_back_to_default_when_override_blank() {
        let mut params = FunctionParams::default();
        params.translation.target_languages_priority = vec!["fr".to_string()];
        params.translation.system_prompt_override = Some("   ".to_string());

        let (system_prompt, _) = build_prompts("translation", "hello", &params, None);

        assert_eq!(
            system_prompt,
            default_translation_system_prompt(&TranslationParams {
                target_languages_priority: vec!["fr".to_string()],
                system_prompt_override: Some("   ".to_string()),
            })
        );
    }

    #[test]
    fn writing_prompt_default_includes_tone() {
        let prompt = default_writing_improve_system_prompt(&WritingImproveParams {
            tone: "formal".to_string(),
            system_prompt_override: None,
        });

        assert!(prompt.contains("Tone style: formal."));
    }

    #[test]
    fn prompt_optimize_default_includes_output_format() {
        let prompt = default_prompt_optimize_system_prompt(&PromptOptimizeParams {
            output_format: "natural".to_string(),
            system_prompt_override: None,
        });

        assert!(prompt.contains("Output format preference: natural."));
    }

    #[test]
    fn tiktok_script_default_prompt_includes_duration_and_tone() {
        let prompt = default_tiktok_script_system_prompt(&TikTokScriptParams {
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

        let (system_prompt, user_prompt) = build_prompts("tiktok_script", "hello", &params, None);

        assert_eq!(system_prompt, "custom tiktok prompt");
        assert_eq!(user_prompt, "hello");
    }

    #[test]
    fn tiktok_script_prompt_falls_back_to_default_when_override_blank() {
        let mut params = FunctionParams::default();
        params.tiktok_script.duration = "60s".to_string();
        params.tiktok_script.tone = "persuasive".to_string();
        params.tiktok_script.system_prompt_override = Some("   ".to_string());

        let (system_prompt, _) = build_prompts("tiktok_script", "hello", &params, None);

        assert_eq!(
            system_prompt,
            default_tiktok_script_system_prompt(&TikTokScriptParams {
                duration: "60s".to_string(),
                tone: "persuasive".to_string(),
                system_prompt_override: Some("   ".to_string()),
            })
        );
    }

    #[test]
    fn tiktok_script_build_prompts_does_not_fall_back_to_writing_improve() {
        let params = FunctionParams::default();

        let (system_prompt, user_prompt) = build_prompts("tiktok_script", "idea", &params, None);

        assert!(system_prompt.contains("structured TikTok script"));
        assert_eq!(user_prompt, "idea");
    }

    #[test]
    fn x_post_default_prompt_includes_tone_and_max_length() {
        let prompt = default_x_post_system_prompt(&XPostParams {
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

        let (system_prompt, user_prompt) = build_prompts("x_post", "hello", &params, None);

        assert_eq!(system_prompt, "custom x post prompt");
        assert_eq!(user_prompt, "hello");
    }

    #[test]
    fn x_post_prompt_falls_back_to_default_when_override_blank() {
        let mut params = FunctionParams::default();
        params.x_post.tone = "casual".to_string();
        params.x_post.max_length = "140".to_string();
        params.x_post.system_prompt_override = Some("   ".to_string());

        let (system_prompt, _) = build_prompts("x_post", "hello", &params, None);

        assert_eq!(
            system_prompt,
            default_x_post_system_prompt(&XPostParams {
                tone: "casual".to_string(),
                max_length: "140".to_string(),
                system_prompt_override: Some("   ".to_string()),
            })
        );
    }

    #[test]
    fn x_post_build_prompts_does_not_fall_back_to_writing_improve() {
        let params = FunctionParams::default();

        let (system_prompt, user_prompt) = build_prompts("x_post", "idea", &params, None);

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
            build_prompts("translation", "hello", &params, Some(&custom_prompt));

        assert_eq!(system_prompt, "custom system");
        assert_eq!(user_prompt, "custom user");
    }

    #[test]
    fn translation_default_prompt_does_not_require_language_prefixes() {
        let params = TranslationParams {
            target_languages_priority: vec!["en".to_string(), "zh-CN".to_string()],
            system_prompt_override: None,
        };

        let prompt = default_translation_system_prompt(&params);

        // Verify the new instruction is present
        assert!(prompt.contains("Do NOT add language code prefixes or labels"));
        assert!(prompt.contains("Provide clean translation text only"));

        // Verify the old instruction is NOT present
        assert!(!prompt.contains("Separate each translation clearly with the language code"));

        // Verify languages are included
        assert!(prompt.contains("en, zh-CN"));
    }
}
