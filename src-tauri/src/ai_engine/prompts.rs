//! Prompt construction engine — builds system + user prompt pairs for each AI
//! function type.
//!
//! Supported function types and their parameter inputs:
//! * `"translation"` — [`TranslationParams`] (target languages priority, tone).
//! * `"writing_improve"` — [`WritingImproveParams`] (tone).
//! * `"prompt_optimize"` — [`PromptOptimizeParams`] (output format).
//! * `"tiktok_script"` — [`TikTokScriptParams`] (topic, duration, tone).
//! * `"x_post"` — [`XPostParams`] (tone, length).
//!
//! Each function type has its own [`default_*_system_prompt`] generator.
//! Custom prompts (from user settings) take precedence when provided.

use crate::ai_engine::types::{
    AiCustomPromptInput, FunctionParams, PromptOptimizeParams, TikTokScriptParams,
    TranslationParams, WritingImproveParams, XPostParams, DEFAULT_PROMPT_OUTPUT_FORMAT,
    DEFAULT_TIKTOK_SCRIPT_DURATION, DEFAULT_TIKTOK_SCRIPT_TONE, DEFAULT_WRITING_TONE,
    DEFAULT_X_POST_MAX_LENGTH, DEFAULT_X_POST_TONE,
};

pub fn build_prompts(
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

    let (override_prompt, default_prompt) = match function_type {
        "translation" => (
            &params.translation.system_prompt_override,
            default_translation_system_prompt(&params.translation),
        ),
        "prompt_optimize" => (
            &params.prompt_optimize.system_prompt_override,
            default_prompt_optimize_system_prompt(&params.prompt_optimize),
        ),
        "tiktok_script" => (
            &params.tiktok_script.system_prompt_override,
            default_tiktok_script_system_prompt(&params.tiktok_script),
        ),
        "x_post" => (
            &params.x_post.system_prompt_override,
            default_x_post_system_prompt(&params.x_post),
        ),
        _ => (
            &params.writing_improve.system_prompt_override,
            default_writing_improve_system_prompt(&params.writing_improve),
        ),
    };

    let system_prompt = match override_prompt {
        Some(v) if !v.trim().is_empty() => v.trim().to_string(),
        _ => default_prompt,
    };
    (system_prompt, input_text.to_string())
}

/// Trimmed value, or `default` if empty after trimming.
fn or_default<'a>(value: &'a str, default: &'a str) -> &'a str {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        default
    } else {
        trimmed
    }
}

pub fn default_translation_system_prompt(params: &TranslationParams) -> String {
    let languages = if params.target_languages_priority.is_empty() {
        "en, zh-CN, ja".to_string()
    } else {
        params.target_languages_priority.join(", ")
    };

    format!(
        "You are a professional translation assistant. Translate accurately and preserve meaning. Produce translations following priority languages: {languages}. Do NOT add language code prefixes or labels to the output. Provide clean translation text only."
    )
}

pub fn default_writing_improve_system_prompt(params: &WritingImproveParams) -> String {
    let tone = or_default(&params.tone, DEFAULT_WRITING_TONE);

    format!(
        "You are a writing improvement assistant. Improve grammar, clarity, and structure while preserving meaning. Tone style: {tone}."
    )
}

pub fn default_prompt_optimize_system_prompt(params: &PromptOptimizeParams) -> String {
    let output_format = or_default(&params.output_format, DEFAULT_PROMPT_OUTPUT_FORMAT);

    format!(
        "You improve prompts for LLMs. Keep intent unchanged, improve clarity and constraints. Output format preference: {output_format}."
    )
}

pub fn default_tiktok_script_system_prompt(params: &TikTokScriptParams) -> String {
    let duration = or_default(&params.duration, DEFAULT_TIKTOK_SCRIPT_DURATION);
    let tone = or_default(&params.tone, DEFAULT_TIKTOK_SCRIPT_TONE);

    format!(
        "You are a short-form video scriptwriter. Turn the input into a structured TikTok script for spoken delivery. Target duration: {duration}. Tone: {tone}. Output plain text with exactly these section headings in order: Hook, Main Beats, CTA, Shot Ideas. Keep each section concise, specific, and production-ready."
    )
}

pub fn default_x_post_system_prompt(params: &XPostParams) -> String {
    let tone = or_default(&params.tone, DEFAULT_X_POST_TONE);
    let max_length = or_default(&params.max_length, DEFAULT_X_POST_MAX_LENGTH);

    format!(
        "You are a social media copywriter for X. Turn the input into exactly one publish-ready X post. Tone: {tone}. Maximum length: {max_length} characters. Output plain text only with no title, no explanation, no bullet list, no surrounding quotes, and no alternative versions."
    )
}
