use std::collections::HashSet;

use super::constants::*;

pub(crate) fn require_non_empty_text(
    field_name: &str,
    value: &Option<String>,
) -> Result<String, rusqlite::Error> {
    let text = value.as_ref().ok_or_else(|| {
        rusqlite::Error::InvalidParameterName(format!("{} is required", field_name))
    })?;
    if text.trim().is_empty() {
        return Err(rusqlite::Error::InvalidParameterName(format!(
            "{} cannot be empty",
            field_name
        )));
    }
    Ok(text.clone())
}

pub(crate) fn normalize_optional_non_empty_text(
    field_name: &str,
    value: &Option<String>,
) -> Result<Option<String>, rusqlite::Error> {
    match value {
        Some(_) => Ok(Some(require_non_empty_text(field_name, value)?)),
        None => Ok(None),
    }
}

pub(crate) fn validate_url_scheme(url: &str) -> Result<(), rusqlite::Error> {
    let url = url.trim();
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err(rusqlite::Error::InvalidParameterName(
            "url_value must start with http:// or https://".to_string(),
        ));
    }
    Ok(())
}

pub(crate) fn validate_max_length(
    field_name: &str,
    text: &str,
    max: usize,
) -> Result<(), rusqlite::Error> {
    if text.chars().count() > max {
        return Err(rusqlite::Error::InvalidParameterName(format!(
            "{} too long. Maximum length is {} characters",
            field_name, max
        )));
    }
    Ok(())
}

/// Truncates a string at a safe character boundary, avoiding splitting multi-byte characters
pub(crate) fn truncate_at_char_boundary(text: &str, max_bytes: usize) -> &str {
    if text.len() <= max_bytes {
        return text;
    }
    let mut end = max_bytes;
    while !text.is_char_boundary(end) && end > 0 {
        end -= 1;
    }
    &text[..end]
}

pub(crate) struct NormalizeTagsResult {
    pub tags: Vec<String>,
    pub truncated_originals: Vec<String>,
}

pub(crate) fn normalize_tags(raw_tags: &[String]) -> NormalizeTagsResult {
    let mut seen = HashSet::new();
    let mut normalized = Vec::new();
    let mut truncated_originals = Vec::new();

    for tag in raw_tags {
        let trimmed = tag.trim().trim_start_matches('#').to_lowercase();
        if trimmed.is_empty() {
            continue;
        }
        let capped = if trimmed.chars().count() > MAX_TAG_LENGTH {
            truncated_originals.push(tag.clone());
            trimmed.chars().take(MAX_TAG_LENGTH).collect()
        } else {
            trimmed
        };
        if seen.insert(capped.clone()) {
            normalized.push(capped);
        }
    }

    NormalizeTagsResult {
        tags: normalized,
        truncated_originals,
    }
}

pub(crate) fn parse_tags_json(tags_json: &str) -> Vec<String> {
    let parsed = serde_json::from_str::<Vec<String>>(tags_json).unwrap_or_default();
    normalize_tags(&parsed).tags
}
