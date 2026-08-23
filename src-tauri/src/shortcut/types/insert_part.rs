//! Insert part building logic.
//!
//! Functions for converting database content and multi_token-input payloads into
//! [`InsertPart`] values, validating file availability, and determining
//! whether an execution-time error should cause a skip or a hard failure.

use std::collections::HashMap;

use super::core::{is_file_path_unavailable_error, InsertPart, InsertPartInput};
use crate::database::{Content, ContentType};
use crate::insert_types::{content_matches_token, RapidToken};

/// Get the renderable text value for a content (Text → `text_value`,
/// Url → `url_value`, File → `None`).
///
/// Matches the fields used to prepare insert parts: Text renders `text_value`,
/// Url renders `url_value`, and File only inserts a file path (no template
/// rendering). Collecting variables from any other field causes either
/// unfilled prompts (Url) or wasted prompts whose values are silently dropped
/// (File).
pub(crate) fn renderable_text_for_content(content: &Content) -> Option<&str> {
    match content.content_type {
        ContentType::Text => content.text_value.as_deref(),
        ContentType::Url => content.url_value.as_deref(),
        ContentType::File => None,
    }
}

/// Assemble a sequence of [`InsertPart`]s from rapid IDs and their resolved
/// [`Content`] rows.
///
/// This is the direct-insert batch converter. For each `rapid_id`, looks up
/// the corresponding `Content` and converts it. Template values are
/// sanitized (terminal-aware) before rendering. Empty text results and blank
/// file paths are silently skipped. Filesystem availability is checked later
/// by the executor. Returns an error only if **all** parts are filtered out.
pub(crate) fn prepare_insert_parts_from_contents(
    tokens: &[RapidToken],
    contents: &[Content],
    template_values: &HashMap<String, String>,
    target_is_terminal: bool,
) -> Result<Vec<InsertPart>, String> {
    let sanitized_values =
        crate::template::sanitize_template_values(template_values, target_is_terminal);

    let mut sequence_parts: Vec<InsertPart> = Vec::new();

    for token in tokens {
        let content = contents
            .iter()
            .find(|content| content_matches_token(content, token))
            .expect("token presence validated by lookup_direct_insert_context");

        if let Some(text) = renderable_text_for_content(content) {
            if !text.is_empty() {
                let rendered = crate::template::render_text(text, &sanitized_values)
                    .map_err(|e| format!("Template rendering failed: {}", e))?;
                if !rendered.is_empty() {
                    sequence_parts.push(InsertPart::Text(rendered));
                }
            }
            continue;
        }

        // renderable_text_for_content returned None → only File reaches here
        if let Some(path) = content
            .file_path
            .as_deref()
            .map(str::trim)
            .filter(|p| !p.is_empty())
        {
            sequence_parts.push(InsertPart::FilePath(path.to_string()));
        }
    }

    if sequence_parts.is_empty() {
        return Err("Assembled direct insert content is empty".to_string());
    }

    Ok(sequence_parts)
}

/// Build an [`InsertPart`] from a single multi_token-input payload.
pub(crate) fn prepare_insert_part_from_multi_token_input(
    part: InsertPartInput,
    template_values: &HashMap<String, String>,
) -> Result<Option<InsertPart>, String> {
    match part.kind.as_str() {
        "text" => {
            let text = part
                .text
                .ok_or_else(|| "Text multi token part is missing text payload".to_string())?;
            let rendered_text = crate::template::render_text(&text, template_values)
                .map_err(|e| format!("Template rendering failed: {}", e))?;
            if rendered_text.is_empty() {
                Ok(None)
            } else {
                Ok(Some(InsertPart::Text(rendered_text)))
            }
        }
        "file" => {
            let path = part.file_path.ok_or_else(|| {
                format!("{} multi token part is missing filePath payload", part.kind)
            })?;
            if path.trim().is_empty() {
                Ok(None)
            } else {
                Ok(Some(InsertPart::FilePath(path)))
            }
        }
        _ => Err(format!("Unsupported multi token part kind: {}", part.kind)),
    }
}

/// Assemble a sequence of [`InsertPart`]s from multi token insert parts.
///
/// Returns an error if all parts are filtered out (e.g. blank text/file paths).
pub(crate) fn prepare_multi_token_insert_parts(
    parts: Vec<InsertPartInput>,
    template_values: &HashMap<String, String>,
) -> Result<Vec<InsertPart>, String> {
    let mut sequence_parts = Vec::with_capacity(parts.len());

    for part in parts {
        if let Some(insert_part) =
            prepare_insert_part_from_multi_token_input(part, template_values)?
        {
            sequence_parts.push(insert_part);
        }
    }

    if sequence_parts.is_empty() {
        return Err("No multi token content provided for insert".to_string());
    }

    Ok(sequence_parts)
}

/// Decide whether a clipboard-copy error should be silently skipped for a
/// file-based [`InsertPart`].
pub(crate) fn should_skip_insert_part_copy_error(part: &InsertPart, error: &str) -> bool {
    part.is_file() && is_file_path_unavailable_error(error)
}

/// Format an error message for a step in the insert sequence.
pub(crate) fn format_insert_sequence_part_error(
    action: &str,
    part_label: &str,
    part_index: usize,
    error: &str,
) -> String {
    format!(
        "Failed to {} {} {}: {}",
        action, part_label, part_index, error
    )
}

/// Check whether a file part's payload is unavailable (empty path or
/// missing file).
pub(crate) fn detect_skippable_file_payload_error(part: &InsertPart) -> Option<String> {
    match part {
        InsertPart::FilePath(path) => detect_skippable_file_path_error(path),
        InsertPart::Text(_) => None,
    }
}

/// Check a file path for availability.
fn detect_skippable_file_path_error(path: &str) -> Option<String> {
    if path.trim().is_empty() {
        return Some("File path is empty".to_string());
    }

    let path_ref = std::path::Path::new(path);
    if !path_ref.exists() {
        return Some(format!("File not found: {}", path));
    }

    None
}
