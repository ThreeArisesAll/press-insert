//! Insertable assembly: content or multi-token input → execution-ready parts.
//!
//! [`assemble_insertable`] is the single product seam for Quick Insert and
//! Direct Insert. It owns terminal-aware template sanitization and part
//! filtering. Insert Plan joining still happens at paste time in the
//! transaction (file availability can change between assemble and execute).

use std::collections::HashMap;

use super::core::{is_file_path_unavailable_error, InsertPart, InsertPartInput};
use crate::database::{Content, ContentType};
use crate::insert_types::{content_matches_token, RapidToken};

/// Product input for assembling execution-ready [`InsertPart`]s.
pub(crate) enum InsertAssembleSource<'a> {
    /// Quick Insert / main-window multi-token payloads (already Content→part shaped).
    MultiToken {
        parts: Vec<InsertPartInput>,
        template_values: &'a HashMap<String, String>,
    },
    /// Direct Insert: rapid tokens + resolved library rows.
    Contents {
        tokens: &'a [RapidToken],
        contents: &'a [Content],
        template_values: &'a HashMap<String, String>,
    },
}

/// Assemble execution-ready insert parts for one Insert Session paste.
///
/// Owns template sanitization from the frozen Insert Target terminal fact so
/// Quick and Direct do not each decide when to sanitize.
pub(crate) fn assemble_insertable(
    source: InsertAssembleSource<'_>,
    target_is_terminal: bool,
) -> Result<Vec<InsertPart>, String> {
    match source {
        InsertAssembleSource::MultiToken {
            parts,
            template_values,
        } => {
            let sanitized =
                crate::template::sanitize_template_values(template_values, target_is_terminal);
            prepare_multi_token_insert_parts(parts, &sanitized)
        }
        InsertAssembleSource::Contents {
            tokens,
            contents,
            template_values,
        } => {
            let sanitized =
                crate::template::sanitize_template_values(template_values, target_is_terminal);
            prepare_insert_parts_from_contents(tokens, contents, &sanitized)
        }
    }
}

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
/// Prefer [`assemble_insertable`] at product call sites — that seam owns
/// terminal-aware sanitization. This helper expects already-sanitized template
/// values and remains the Contents-path implementation (and test surface for
/// Direct Insert part rules). Empty text results and blank file paths are
/// silently skipped. Filesystem availability is checked later by the executor.
/// Returns an error only if **all** parts are filtered out.
pub(crate) fn prepare_insert_parts_from_contents(
    tokens: &[RapidToken],
    contents: &[Content],
    sanitized_values: &HashMap<String, String>,
) -> Result<Vec<InsertPart>, String> {
    let mut sequence_parts: Vec<InsertPart> = Vec::new();

    for token in tokens {
        let content = contents
            .iter()
            .find(|content| content_matches_token(content, token))
            .expect("token presence validated by lookup_direct_insert_context");

        if let Some(part) = insert_part_from_content(content, sanitized_values)? {
            sequence_parts.push(part);
        }
    }

    if sequence_parts.is_empty() {
        return Err("Assembled direct insert content is empty".to_string());
    }

    Ok(sequence_parts)
}

/// Convert one library [`Content`] row into an optional insert part.
fn insert_part_from_content(
    content: &Content,
    sanitized_values: &HashMap<String, String>,
) -> Result<Option<InsertPart>, String> {
    if let Some(text) = renderable_text_for_content(content) {
        if text.is_empty() {
            return Ok(None);
        }
        let rendered = crate::template::render_text(text, sanitized_values)
            .map_err(|e| format!("Template rendering failed: {}", e))?;
        return Ok(if rendered.is_empty() {
            None
        } else {
            Some(InsertPart::Text(rendered))
        });
    }

    // renderable_text_for_content returned None → only File reaches here
    Ok(content
        .file_path
        .as_deref()
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .map(|path| InsertPart::FilePath(path.to_string())))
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
/// Prefer [`assemble_insertable`] at product call sites (it sanitizes first).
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

#[cfg(test)]
mod assemble_insertable_tests {
    use super::*;
    use crate::database::ContentType;

    fn text_content(rapid_id: i64, text: &str) -> Content {
        Content {
            file_path: None,
            id: rapid_id,
            rapid_id,
            library_id: 1,
            content_type: ContentType::Text,
            text_value: Some(text.to_string()),
            note_text: None,
            tags: vec![],
            is_starred: false,
            position: rapid_id,
            created_at: 0,
            updated_at: 0,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        }
    }

    #[test]
    fn assemble_contents_and_multi_token_share_terminal_sanitize() {
        let contents = vec![text_content(1, "hello {{name}}")];
        let tokens = vec![RapidToken::Id(1)];
        let mut values = HashMap::new();
        values.insert("name".to_string(), "world\nline".to_string());

        let from_contents = assemble_insertable(
            InsertAssembleSource::Contents {
                tokens: &tokens,
                contents: &contents,
                template_values: &values,
            },
            true,
        )
        .expect("contents assemble");

        let from_multi = assemble_insertable(
            InsertAssembleSource::MultiToken {
                parts: vec![InsertPartInput {
                    kind: "text".to_string(),
                    text: Some("hello {{name}}".to_string()),
                    file_path: None,
                }],
                template_values: &values,
            },
            true,
        )
        .expect("multi-token assemble");

        assert_eq!(from_contents, from_multi);
        match &from_contents[0] {
            InsertPart::Text(text) => {
                assert!(
                    !text.contains('\n'),
                    "terminal sanitize should flatten newlines"
                );
                assert!(text.contains("world"));
            }
            other => panic!("expected text part, got {other:?}"),
        }
    }

    #[test]
    fn assemble_owns_terminal_sanitize_contents_helper_does_not() {
        let contents = vec![text_content(1, "hello {{name}}")];
        let tokens = vec![RapidToken::Id(1)];
        let values = HashMap::from([("name".to_string(), "world\nline".to_string())]);

        let via_helper = prepare_insert_parts_from_contents(&tokens, &contents, &values)
            .expect("helper renders without sanitize ownership");
        match &via_helper[0] {
            InsertPart::Text(text) => {
                assert!(
                    text.contains('\n'),
                    "Contents helper must not sanitize; assemble owns that"
                );
            }
            other => panic!("expected text part, got {other:?}"),
        }

        let via_assemble = assemble_insertable(
            InsertAssembleSource::Contents {
                tokens: &tokens,
                contents: &contents,
                template_values: &values,
            },
            true,
        )
        .expect("assemble sanitizes");
        match &via_assemble[0] {
            InsertPart::Text(text) => {
                assert!(!text.contains('\n'), "assemble must sanitize for terminal");
            }
            other => panic!("expected text part, got {other:?}"),
        }
    }
}
