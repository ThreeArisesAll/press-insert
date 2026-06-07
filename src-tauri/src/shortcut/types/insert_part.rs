//! Insert part building logic.
//!
//! Functions for converting database content and combo-input payloads into
//! [`InsertPart`] values, validating media file availability, and determining
//! whether an error should cause a skip or a hard failure.

use std::collections::HashMap;

use crate::database::{Content, ContentType};
use super::core::{
    is_media_path_unavailable_error, render_template_text,
    InsertPart, InsertPartInput,
};

/// Build an [`InsertPart`] from a database `Content` row.
///
/// Text-like types (Text, Url) go through template rendering and become
/// [`InsertPart::Text`]. File-based types (Image, Video, Audio) map to
/// their respective path variants. Unsupported types produce an error.
pub(crate) fn prepare_insert_part_from_content(
    content: &Content,
    template_values: &HashMap<String, String>,
) -> Result<InsertPart, String> {
    // Text-like types (Text, Url): render template and return as text insert
    if content.content_type.is_text_like() {
        let value = match content.content_type {
            ContentType::Url => content.url_value.as_deref(),
            _ => content.text_value.as_deref(),
        };
        let value = value.ok_or_else(|| {
            format!("Content has no {} value", content.content_type.as_str())
        })?;
        let rendered = render_template_text(value, template_values)?;
        return Ok(InsertPart::Text(rendered));
    }

    // File-based types: use media_column_name metadata for dispatch
    match content.content_type {
        ContentType::Image => content
            .image_path
            .clone()
            .map(InsertPart::ImagePath)
            .ok_or_else(|| "Content has no image path".to_string()),
        ContentType::Video => content
            .video_path
            .clone()
            .map(InsertPart::VideoPath)
            .ok_or_else(|| "Content has no video path".to_string()),
        ContentType::Audio => content
            .audio_path
            .clone()
            .map(InsertPart::AudioPath)
            .ok_or_else(|| "Content has no audio path".to_string()),
        // New/custom types: insert the file path as text (e.g., Pdf)
        _ => {
            let col = content
                .content_type
                .media_column_name()
                .unwrap_or("file_path");
            Err(format!(
                "Insert not yet implemented for content type '{}' (column: {})",
                content.content_type.as_str(),
                col
            ))
        }
    }
}

/// Parse a media part from a combo input, filtering blank paths.
pub(crate) fn parse_combo_media_part(
    path: Option<String>,
    missing_message: &str,
    make_part: fn(String) -> InsertPart,
) -> Result<Option<InsertPart>, String> {
    let path = path.ok_or_else(|| missing_message.to_string())?;
    if path.trim().is_empty() {
        return Ok(None);
    }
    Ok(Some(make_part(path)))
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
        "image" => parse_combo_media_part(
            part.image_path,
            "Image combo part is missing imagePath payload",
            InsertPart::ImagePath,
        ),
        "video" => parse_combo_media_part(
            part.video_path,
            "Video combo part is missing videoPath payload",
            InsertPart::VideoPath,
        ),
        "audio" => parse_combo_media_part(
            part.audio_path,
            "Audio combo part is missing audioPath payload",
            InsertPart::AudioPath,
        ),
        _ => Err(format!("Unsupported combo part kind: {}", part.kind)),
    }
}

/// Assemble a sequence of [`InsertPart`]s from combo insert parameters.
///
/// Falls back to a single text part if no explicit parts are provided.
pub(crate) fn prepare_combo_insert_parts(
    text: Option<String>,
    parts: Option<Vec<InsertPartInput>>,
    template_values: &HashMap<String, String>,
) -> Result<Vec<InsertPart>, String> {
    let capacity = parts.as_ref().map_or(0, |v| v.len());
    let mut sequence_parts = Vec::with_capacity(capacity);

    if let Some(parts) = parts {
        for part in parts {
            if let Some(insert_part) = prepare_insert_part_from_combo_input(part, template_values)? {
                sequence_parts.push(insert_part);
            }
        }
    }

    if sequence_parts.is_empty() {
        let text = text.ok_or_else(|| "No combo content provided for insert".to_string())?;
        let rendered_text = render_template_text(&text, template_values)?;
        if rendered_text.trim().is_empty() {
            return Err("Assembled content is empty".to_string());
        }
        sequence_parts.push(InsertPart::Text(rendered_text));
    }

    Ok(sequence_parts)
}

/// Decide whether a `prepare_insert_part_from_content` error should be
/// silently skipped rather than propagated.
pub(crate) fn should_skip_media_prepare_error(
    content_type: ContentType,
    error: &str,
) -> bool {
    content_type.is_media() && is_media_path_unavailable_error(error)
}

/// Decide whether a clipboard-copy error should be silently skipped for a
/// file-based [`InsertPart`].
pub(crate) fn should_skip_insert_part_copy_error(part: &InsertPart, error: &str) -> bool {
    part.is_file() && is_media_path_unavailable_error(error)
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

/// Check whether a media part's payload is unavailable (empty path or
/// missing file).
pub(crate) fn detect_skippable_media_payload_error(part: &InsertPart) -> Option<String> {
    match part {
        InsertPart::ImagePath(path) => detect_skippable_file_media_error("Image", path),
        InsertPart::VideoPath(path) => detect_skippable_file_media_error("Video", path),
        InsertPart::AudioPath(path) => detect_skippable_file_media_error("Audio", path),
        InsertPart::Text(_) => None,
    }
}

/// Check a media file path for availability.
pub(crate) fn detect_skippable_file_media_error(media_type: &str, path: &str) -> Option<String> {
    if path.trim().is_empty() {
        return Some(format!("{} path is empty", media_type));
    }

    let path_ref = std::path::Path::new(path);
    if !path_ref.exists() {
        return Some(format!("{} file not found: {}", media_type, path));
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

    // --- parse_combo_media_part ---

    #[test]
    fn parse_combo_media_part_with_valid_path() {
        let result = parse_combo_media_part(
            Some("/tmp/image.png".to_string()),
            "Image combo part is missing imagePath payload",
            InsertPart::ImagePath,
        )
        .expect("parse should succeed");
        assert_eq!(
            result,
            Some(InsertPart::ImagePath("/tmp/image.png".to_string()))
        );
    }

    #[test]
    fn parse_combo_media_part_filters_blank_path() {
        let result = parse_combo_media_part(
            Some("   ".to_string()),
            "Image combo part is missing imagePath payload",
            InsertPart::ImagePath,
        )
        .expect("parse should succeed");
        assert_eq!(result, None);
    }

    #[test]
    fn parse_combo_media_part_rejects_missing_path() {
        let error = parse_combo_media_part(
            None,
            "Image combo part is missing imagePath payload",
            InsertPart::ImagePath,
        )
        .expect_err("missing path should fail");
        assert!(error.contains("missing imagePath payload"));
    }

    // --- detect_skippable_file_media_error ---

    #[test]
    fn detect_skippable_file_media_error_empty_path() {
        assert_eq!(
            detect_skippable_file_media_error("Image", ""),
            Some("Image path is empty".to_string())
        );
        assert_eq!(
            detect_skippable_file_media_error("Video", "   "),
            Some("Video path is empty".to_string())
        );
    }

    #[test]
    fn detect_skippable_file_media_error_nonexistent_file() {
        let result = detect_skippable_file_media_error("Audio", "/nonexistent/file.mp3");
        assert!(result.is_some());
        assert!(result.unwrap().contains("Audio file not found"));
    }

    #[test]
    fn detect_skippable_file_media_error_existing_file_is_none() {
        use std::fs;
        use tempfile::NamedTempFile;

        let temp = NamedTempFile::new().expect("temp file creation");
        let path = temp.path().to_string_lossy().to_string();
        let _ = fs::write(temp.path(), b"test");

        let result = detect_skippable_file_media_error("Image", &path);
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
            image_path: None,
            video_path: None,
            audio_path: None,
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
        let insert_part =
            prepare_insert_part_from_content(&content, &template_values)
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
            image_path: None,
            video_path: None,
            audio_path: None,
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
        let insert_part =
            prepare_insert_part_from_content(&content, &template_values)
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
            image_path: None,
            video_path: None,
            audio_path: None,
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
        let error =
            prepare_insert_part_from_content(&content, &template_values)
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
                image_path: None,
                video_path: None,
                audio_path: None,
            },
            InsertPartInput {
                kind: "image".to_string(),
                text: None,
                image_path: Some("/tmp/img.png".to_string()),
                video_path: None,
                audio_path: None,
            },
        ];
        let template_values = HashMap::new();
        let result =
            prepare_combo_insert_parts(None, Some(parts), &template_values)
                .expect("combo with parts should resolve");
        assert_eq!(result.len(), 2);
        assert_eq!(result[0], InsertPart::Text("hello".to_string()));
        assert_eq!(
            result[1],
            InsertPart::ImagePath("/tmp/img.png".to_string())
        );
    }

    #[test]
    fn prepare_combo_insert_parts_rejects_no_content_at_all() {
        let template_values = HashMap::new();
        let error =
            prepare_combo_insert_parts(None, None, &template_values)
                .expect_err("no content should fail");
        assert!(error.contains("No combo content provided"));
    }
}
