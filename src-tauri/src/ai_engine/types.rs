//! Data types for the AI engine — provider configuration, function-specific
//! parameters, task input/output shapes, and streaming event payloads.
//!
//! Key types:
//! * [`AiTaskProviderConfig`] — API endpoint, key, model, max_tokens,
//!   temperature, timeout, and optional instance_id.
//! * [`AiStartTaskInput`] — the full task request (input text + provider +
//!   function type + params).
//! * Function parameter types — [`TranslationParams`],
//!   [`WritingImproveParams`], [`PromptOptimizeParams`],
//!   [`TikTokScriptParams`], [`XPostParams`] — each with
//!   function-specific knobs (tone, output format, language priority, etc.).
//! * Streaming event payloads — [`AiStreamEvent`],
//!   [`AiCompletedEvent`], [`AiFailedEvent`] — emitted via Tauri IPC.
//! * [`AiTaskError`] — error classification (rate-limited, auth, server error,
//!   user abort).

use serde::{Deserialize, Serialize};

pub(crate) const DEFAULT_WRITING_TONE: &str = "friendly";
pub(crate) const DEFAULT_PROMPT_OUTPUT_FORMAT: &str = "structured";
pub(crate) const DEFAULT_TIKTOK_SCRIPT_DURATION: &str = "30s";
pub(crate) const DEFAULT_TIKTOK_SCRIPT_TONE: &str = "engaging";
pub(crate) const DEFAULT_X_POST_TONE: &str = "engaging";
pub(crate) const DEFAULT_X_POST_MAX_LENGTH: &str = "280";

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

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
pub struct TranslationParams {
    #[serde(default = "default_target_languages")]
    pub target_languages_priority: Vec<String>,
    #[serde(default)]
    pub system_prompt_override: Option<String>,
}

fn default_target_languages() -> Vec<String> {
    vec!["en".to_string(), "zh-CN".to_string(), "ja".to_string()]
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
pub struct WritingImproveParams {
    #[serde(default = "default_writing_tone")]
    pub tone: String,
    #[serde(default)]
    pub system_prompt_override: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
pub struct PromptOptimizeParams {
    #[serde(default = "default_prompt_output_format")]
    pub output_format: String,
    #[serde(default)]
    pub system_prompt_override: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
pub struct TikTokScriptParams {
    #[serde(default = "default_tiktok_script_duration")]
    pub duration: String,
    #[serde(default = "default_tiktok_script_tone")]
    pub tone: String,
    #[serde(default)]
    pub system_prompt_override: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
pub struct XPostParams {
    #[serde(default = "default_x_post_tone")]
    pub tone: String,
    #[serde(default = "default_x_post_max_length")]
    pub max_length: String,
    #[serde(default)]
    pub system_prompt_override: Option<String>,
}

fn default_writing_tone() -> String {
    DEFAULT_WRITING_TONE.to_string()
}

fn default_prompt_output_format() -> String {
    DEFAULT_PROMPT_OUTPUT_FORMAT.to_string()
}

fn default_tiktok_script_duration() -> String {
    DEFAULT_TIKTOK_SCRIPT_DURATION.to_string()
}

fn default_tiktok_script_tone() -> String {
    DEFAULT_TIKTOK_SCRIPT_TONE.to_string()
}

fn default_x_post_tone() -> String {
    DEFAULT_X_POST_TONE.to_string()
}

fn default_x_post_max_length() -> String {
    DEFAULT_X_POST_MAX_LENGTH.to_string()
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

#[derive(Debug, Clone, Deserialize)]
pub struct AiStartTaskInput {
    /// Caller-supplied task id. The frontend registers event routing for this
    /// id *before* the start IPC round-trip, so a worker that emits
    /// `ai://completed` / `ai://failed` before the reply is still attributed
    /// to the right task. Falls back to a backend-generated id when absent.
    #[serde(default)]
    pub task_id: Option<String>,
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
    pub latency_ms: i64,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub(crate) struct AiStreamEvent {
    pub task_id: String,
    pub delta: String,
    pub accumulated: String,
    pub done: bool,
}

#[derive(Debug, Clone, Serialize)]
pub(crate) struct AiCompletedEvent {
    pub task_id: String,
    pub result_text: String,
}

#[derive(Debug, Clone, Serialize)]
pub(crate) struct AiFailedEvent {
    pub task_id: String,
    pub code: String,
    pub message: String,
    pub retryable: bool,
}

#[derive(Debug)]
pub(crate) struct AiTaskError {
    pub code: String,
    pub message: String,
    pub retryable: bool,
}

impl AiTaskError {
    pub fn new(code: &str, message: impl Into<String>, retryable: bool) -> Self {
        Self {
            code: code.to_string(),
            message: message.into(),
            retryable,
        }
    }
}
