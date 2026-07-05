//! Insert part building logic.
//!
//! Functions for converting database content and combo-input payloads into
//! [`InsertPart`] values, validating file availability, and determining
//! whether an error should cause a skip or a hard failure.

use std::collections::HashMap;

use super::core::{
    is_file_path_unavailable_error, render_template_text, InsertPart, InsertPartInput,
};
use crate::database::{Content, ContentType};

/// Get the renderable text value for a content (Text → `text_value`,
/// Url → `url_value`, File → `None`).
///
/// Mirrors the fields that `prepare_insert_part_from_content` feeds into
/// `render_text`: Text renders `text_value`, Url renders `url_value`, and
/// File only inserts a file path (no template rendering). Collecting
/// variables from any other field causes either unfilled prompts (Url) or
/// wasted prompts whose values are silently dropped (File).
pub(crate) fn renderable_text_for_content(content: &Content) -> Option<&str> {
    match content.content_type {
        ContentType::Text => content.text_value.as_deref(),
        ContentType::Url => content.url_value.as_deref(),
        ContentType::File => None,
    }
}

/// Build an [`InsertPart`] from a database `Content` row.
///
/// Text-like types (Text, Url) go through template rendering and become
/// [`InsertPart::Text`]. File-based types (File) map to
/// [`InsertPart::FilePath`]. Unsupported types produce an error.
pub(crate) fn prepare_insert_part_from_content(
    content: &Content,
    template_values: &HashMap<String, String>,
) -> Result<InsertPart, String> {
    // Text-like types (Text, Url): render template and return as text insert
    if content.content_type.is_text_like() {
        let text = renderable_text_for_content(content)
            .ok_or_else(|| format!("Content has no {} value", content.content_type.as_str()))?;
        let rendered = render_template_text(text, template_values)?;
        return Ok(InsertPart::Text(rendered));
    }

    // File-based types: use file_path
    match content.content_type {
        ContentType::File => content
            .file_path
            .clone()
            .map(InsertPart::FilePath)
            .ok_or_else(|| "Content has no file path".to_string()),
        _ => Err(format!(
            "Insert not yet implemented for content type '{}'",
            content.content_type.as_str(),
        )),
    }
}

/// Assemble a sequence of [`InsertPart`]s from rapid IDs and their resolved
/// [`Content`] rows.
///
/// This is the direct-insert batch converter. For each `rapid_id`, looks up
/// the corresponding `Content` and converts it. Template values are
/// sanitized (terminal-aware) before rendering. Empty text results and
/// unavailable file paths are silently skipped — the direct-insert path
/// treats these as non-fatal. Returns an error only if **all** parts are
/// skipped.
pub(crate) fn prepare_insert_parts_from_contents(
    rapid_ids: &[i64],
    contents: &[Content],
    template_values: &HashMap<String, String>,
    target_is_terminal: bool,
) -> Result<Vec<InsertPart>, String> {
    let sanitized_values =
        crate::template::sanitize_template_values(template_values, target_is_terminal);

    let mut sequence_parts: Vec<InsertPart> = Vec::new();

    for rapid_id in rapid_ids {
        let content = contents
            .iter()
            .find(|content| content.rapid_id == *rapid_id)
            .expect("rapid_id presence validated by lookup_direct_insert_context");

        if let Some(text) = renderable_text_for_content(content) {
            if !text.is_empty() {
                let rendered = render_template_text(text, &sanitized_values)?;
                if !rendered.is_empty() {
                    sequence_parts.push(InsertPart::Text(rendered));
                }
            }
            continue;
        }

        if content.content_type == ContentType::File {
            if let Some(path) =
                content.file_path.as_deref().map(str::trim).filter(|p| !p.is_empty())
            {
                sequence_parts.push(InsertPart::FilePath(path.to_string()));
            }
        }
    }

    if sequence_parts.is_empty() {
        return Err("Assembled direct insert content is empty".to_string());
    }

    Ok(sequence_parts)
}

/// Parse a file part from a combo input, filtering blank paths.
pub(crate) fn parse_combo_file_part(
    path: Option<String>,
    missing_message: &str,
) -> Result<Option<InsertPart>, String> {
    let path = path.ok_or_else(|| missing_message.to_string())?;
    if path.trim().is_empty() {
        return Ok(None);
    }
    Ok(Some(InsertPart::FilePath(path)))
}

/// Build an [`InsertPart`] from a single combo-input payload.
pub(crate) fn prepare_insert_part_from_combo_input(
    part: InsertPartInput,
    template_values: &HashMap<String, String>,
) -> Result<Option<InsertPart>, String> {
    match part.kind.as_str() {
        "text" => {
            let text = part
                .text
                .ok_or_else(|| "Text combo part is missing text payload".to_string())?;
            let rendered_text = render_template_text(&text, template_values)?;
            if rendered_text.is_empty() {
                Ok(None)
            } else {
                Ok(Some(InsertPart::Text(rendered_text)))
            }
        }
        "file" | "image" | "video" | "audio" => parse_combo_file_part(
            part.file_path,
            &format!("{} combo part is missing filePath payload", part.kind),
        ),
        _ => Err(format!("Unsupported combo part kind: {}", part.kind)),
    }
}

/// Assemble a sequence of [`InsertPart`]s from combo insert parts.
///
/// Returns an error if all parts are filtered out (e.g. blank text/file paths).
pub(crate) fn prepare_combo_insert_parts(
    parts: Vec<InsertPartInput>,
    template_values: &HashMap<String, String>,
) -> Result<Vec<InsertPart>, String> {
    let mut sequence_parts = Vec::with_capacity(parts.len());

    for part in parts {
        if let Some(insert_part) = prepare_insert_part_from_combo_input(part, template_values)? {
            sequence_parts.push(insert_part);
        }
    }

    if sequence_parts.is_empty() {
        return Err("No combo content provided for insert".to_string());
    }

    Ok(sequence_parts)
}

/// Decide whether a `prepare_insert_part_from_content` error should be
/// silently skipped rather than propagated.
pub(crate) fn should_skip_file_prepare_error(content_type: ContentType, error: &str) -> bool {
    content_type.is_file() && is_file_path_unavailable_error(error)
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
        InsertPart::FilePath(path) => detect_skippable_file_path_error("File", path),
        InsertPart::Text(_) => None,
    }
}

/// Check a file path for availability.
pub(crate) fn detect_skippable_file_path_error(file_type: &str, path: &str) -> Option<String> {
    if path.trim().is_empty() {
        return Some(format!("{} path is empty", file_type));
    }

    let path_ref = std::path::Path::new(path);
    if !path_ref.exists() {
        return Some(format!("{} file not found: {}", file_type, path));
    }

    #[cfg(not(windows))]
    {
        if let Err(error) = std::fs::canonicalize(path_ref) {
            return Some(format!("Failed to resolve file path: {}", error));
        }
    }

    None
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    fn make_minimal_content() -> Content {
        Content {
            file_path: None,
            id: 1,
            rapid_id: 1,
            library_id: 1,
            content_type: ContentType::Text,
            text_value: None,
            note_text: None,
            tags: vec![],
            is_starred: false,
            position: 0,
            created_at: 0,
            updated_at: 0,
            url_value: None,
            thumbnail_path: None,
        }
    }

    // --- renderable_text_for_content ---

    #[test]
    fn renderable_text_for_text_content_returns_text_value() {
        let content = Content {
            text_value: Some("hello".to_string()),
            content_type: ContentType::Text,
            ..make_minimal_content()
        };
        assert_eq!(renderable_text_for_content(&content), Some("hello"));
    }

    #[test]
    fn renderable_text_for_url_content_returns_url_value() {
        let content = Content {
            url_value: Some("https://example.com".to_string()),
            content_type: ContentType::Url,
            ..make_minimal_content()
        };
        assert_eq!(renderable_text_for_content(&content), Some("https://example.com"));
    }

    #[test]
    fn renderable_text_for_file_content_returns_none() {
        let content = Content {
            content_type: ContentType::File,
            ..make_minimal_content()
        };
        assert_eq!(renderable_text_for_content(&content), None);
    }

    // --- parse_combo_file_part ---

    #[test]
    fn parse_combo_file_part_with_valid_path() {
        let result = parse_combo_file_part(
            Some("/tmp/image.png".to_string()),
            "File combo part is missing filePath payload",
        )
        .expect("parse should succeed");
        assert_eq!(
            result,
            Some(InsertPart::FilePath("/tmp/image.png".to_string()))
        );
    }

    #[test]
    fn parse_combo_file_part_filters_blank_path() {
        let result = parse_combo_file_part(
            Some("   ".to_string()),
            "File combo part is missing filePath payload",
        )
        .expect("parse should succeed");
        assert_eq!(result, None);
    }

    #[test]
    fn parse_combo_file_part_rejects_missing_path() {
        let error = parse_combo_file_part(None, "File combo part is missing filePath payload")
            .expect_err("missing path should fail");
        assert!(error.contains("missing filePath payload"));
    }

    // --- detect_skippable_file_path_error ---

    #[test]
    fn detect_skippable_file_path_error_empty_path() {
        assert_eq!(
            detect_skippable_file_path_error("File", ""),
            Some("File path is empty".to_string())
        );
    }

    #[test]
    fn detect_skippable_file_path_error_nonexistent_file() {
        let result = detect_skippable_file_path_error("File", "/nonexistent/file.mp3");
        assert!(result.is_some());
        assert!(result.unwrap().contains("File file not found"));
    }

    #[test]
    fn detect_skippable_file_path_error_existing_file_is_none() {
        use std::fs;
        use tempfile::NamedTempFile;

        let temp = NamedTempFile::new().expect("temp file creation");
        let path = temp.path().to_string_lossy().to_string();
        let _ = fs::write(temp.path(), b"test");

        let result = detect_skippable_file_path_error("File", &path);
        #[cfg(not(windows))]
        assert_eq!(result, None, "existing file should not be skippable");
        #[cfg(windows)]
        let _ = result;
    }

    // --- prepare_insert_part_from_content ---

    #[test]
    fn prepare_url_insert_part_from_content() {
        let content = Content {
            file_path: None,
            id: 1,
            rapid_id: 1,
            library_id: 1,
            content_type: ContentType::Url,
            text_value: None,
            note_text: None,
            tags: vec![],
            is_starred: false,
            position: 0,
            created_at: 0,
            updated_at: 0,
            url_value: Some("https://example.com".to_string()),
            thumbnail_path: None,
        };
        let template_values = HashMap::new();
        let insert_part = prepare_insert_part_from_content(&content, &template_values)
            .expect("URL insert part should resolve");
        assert_eq!(
            insert_part,
            InsertPart::Text("https://example.com".to_string())
        );
    }

    #[test]
    fn prepare_url_insert_part_renders_template() {
        let content = Content {
            file_path: None,
            id: 1,
            rapid_id: 1,
            library_id: 1,
            content_type: ContentType::Url,
            text_value: None,
            note_text: None,
            tags: vec![],
            is_starred: false,
            position: 0,
            created_at: 0,
            updated_at: 0,
            url_value: Some("https://example.com/{{page}}".to_string()),
            thumbnail_path: None,
        };
        let mut template_values = HashMap::new();
        template_values.insert("page".to_string(), "docs".to_string());
        let insert_part = prepare_insert_part_from_content(&content, &template_values)
            .expect("URL template should render");
        assert_eq!(
            insert_part,
            InsertPart::Text("https://example.com/docs".to_string())
        );
    }

    #[test]
    fn reject_url_insert_part_without_url_value() {
        let content = Content {
            file_path: None,
            id: 1,
            rapid_id: 1,
            library_id: 1,
            content_type: ContentType::Url,
            text_value: None,
            note_text: None,
            tags: vec![],
            is_starred: false,
            position: 0,
            created_at: 0,
            updated_at: 0,
            url_value: None,
            thumbnail_path: None,
        };
        let template_values = HashMap::new();
        let error = prepare_insert_part_from_content(&content, &template_values)
            .expect_err("missing URL should fail");
        assert!(error.contains("no url value"), "got: {}", error);
    }

    // --- prepare_combo_insert_parts ---

    #[test]
    fn prepare_combo_insert_parts_with_explicit_parts() {
        let parts = vec![
            InsertPartInput {
                kind: "text".to_string(),
                text: Some("hello".to_string()),
                file_path: None,
            },
            InsertPartInput {
                kind: "file".to_string(),
                text: None,
                file_path: Some("/tmp/img.png".to_string()),
            },
        ];
        let template_values = HashMap::new();
        let result = prepare_combo_insert_parts(parts, &template_values)
            .expect("combo with parts should resolve");
        assert_eq!(result.len(), 2);
        assert_eq!(result[0], InsertPart::Text("hello".to_string()));
        assert_eq!(result[1], InsertPart::FilePath("/tmp/img.png".to_string()));
    }

    #[test]
    fn prepare_combo_insert_parts_rejects_empty_parts() {
        let template_values = HashMap::new();
        let error = prepare_combo_insert_parts(vec![], &template_values)
            .expect_err("no content should fail");
        assert!(error.contains("No combo content provided"));
    }
}
