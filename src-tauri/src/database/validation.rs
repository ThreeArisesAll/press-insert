use std::collections::HashSet;

use super::constants::*;
use super::error::LibraryError;

pub(crate) fn normalize_library_type(input: &str) -> Result<&'static str, LibraryError> {
    match input.trim().to_ascii_lowercase().as_str() {
        LIBRARY_TYPE_CUSTOM => Ok(LIBRARY_TYPE_CUSTOM),
        DEFAULT_CLIPBOARD_LIBRARY_TYPE => Ok(DEFAULT_CLIPBOARD_LIBRARY_TYPE),
        other => Err(LibraryError::InvalidInput(format!(
            "Invalid library_type '{}'. Supported values: custom, clipboard",
            other
        ))),
    }
}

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
        Some(text) => {
            if text.trim().is_empty() {
                return Err(rusqlite::Error::InvalidParameterName(format!(
                    "{} cannot be empty",
                    field_name
                )));
            }
            Ok(Some(text.clone()))
        }
        None => Ok(None),
    }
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

/// Truncates a string to at most max_chars characters
pub(crate) fn truncate_at_char_count(text: &str, max_chars: usize) -> String {
    text.chars().take(max_chars).collect()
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
        let char_count = trimmed.chars().count();
        let capped = if char_count > MAX_TAG_LENGTH {
            truncated_originals.push(tag.clone());
            truncate_at_char_count(&trimmed, MAX_TAG_LENGTH)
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
