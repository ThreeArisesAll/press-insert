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
    pub retry_after_secs: Option<u64>,
}

impl AiTaskError {
    pub fn new(code: &str, message: impl Into<String>, retryable: bool) -> Self {
        Self {
            code: code.to_string(),
            message: message.into(),
            retryable,
            retry_after_secs: None,
        }
    }

    pub fn with_retry_after(mut self, retry_after_secs: Option<u64>) -> Self {
        self.retry_after_secs = retry_after_secs;
        self
    }
}
