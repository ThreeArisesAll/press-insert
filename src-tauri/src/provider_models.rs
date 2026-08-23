//! Protocol-neutral helpers shared by ASR and LLM model discovery.

use futures_util::StreamExt;
use thiserror::Error;

pub(crate) const MAX_MODELS_BODY_BYTES: usize = 1024 * 1024;

#[derive(Debug, Error)]
pub(crate) enum ModelResponseError {
    #[error("provider response too large")]
    TooLarge,
    #[error("Failed to read response: {0}")]
    Read(String),
}

pub(crate) fn models_url(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.ends_with("/models") {
        return trimmed.to_string();
    }
    if let Some(prefix) = trimmed.strip_suffix("/chat/completions") {
        return format!("{prefix}/models");
    }
    format!("{trimmed}/models")
}

pub(crate) async fn read_models_body(
    response: reqwest::Response,
) -> Result<String, ModelResponseError> {
    if response
        .content_length()
        .is_some_and(|length| length > MAX_MODELS_BODY_BYTES as u64)
    {
        return Err(ModelResponseError::TooLarge);
    }

    let mut body = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|error| ModelResponseError::Read(error.to_string()))?;
        if body.len().saturating_add(chunk.len()) > MAX_MODELS_BODY_BYTES {
            return Err(ModelResponseError::TooLarge);
        }
        body.extend_from_slice(&chunk);
    }
    String::from_utf8(body).map_err(|error| ModelResponseError::Read(error.to_string()))
}

pub(crate) fn parse_openai_model_ids(body: &str) -> Result<Vec<String>, String> {
    let json: serde_json::Value = serde_json::from_str(body)
        .map_err(|error| format!("Model list is not valid JSON: {error}"))?;
    let data = json
        .get("data")
        .and_then(|value| value.as_array())
        .ok_or_else(|| "Model list missing data array".to_string())?;
    let mut models = data
        .iter()
        .filter_map(|item| item.get("id").and_then(|id| id.as_str()))
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .map(ToOwned::to_owned)
        .collect::<Vec<_>>();
    models.sort();
    models.dedup();
    Ok(models)
}
