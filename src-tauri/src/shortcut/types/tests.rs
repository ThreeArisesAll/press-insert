use super::*;
use std::collections::HashMap;

// -------------------------------------------------------------------
// PasteHotkeyMode
// -------------------------------------------------------------------

#[test]
fn from_setting_value_standard_default() {
    assert_eq!(
        PasteHotkeyMode::from_setting_value(None),
        PasteHotkeyMode::Standard
    );
    assert_eq!(
        PasteHotkeyMode::from_setting_value(Some("")),
        PasteHotkeyMode::Standard
    );
    assert_eq!(
        PasteHotkeyMode::from_setting_value(Some("   ")),
        PasteHotkeyMode::Standard
    );
}

#[test]
fn from_setting_value_ctrl_shift_v() {
    assert_eq!(
        PasteHotkeyMode::from_setting_value(Some("ctrl-shift-v")),
        PasteHotkeyMode::CtrlShiftV
    );
    assert_eq!(
        PasteHotkeyMode::from_setting_value(Some("Ctrl-Shift-V")),
        PasteHotkeyMode::CtrlShiftV
    );
    assert_eq!(
        PasteHotkeyMode::from_setting_value(Some("CTRL-SHIFT-V")),
        PasteHotkeyMode::CtrlShiftV
    );
}

#[test]
fn from_setting_value_unknown_falls_back_to_standard() {
    assert_eq!(
        PasteHotkeyMode::from_setting_value(Some("unknown")),
        PasteHotkeyMode::Standard
    );
    assert_eq!(
        PasteHotkeyMode::from_setting_value(Some("ctrl-v")),
        PasteHotkeyMode::Standard
    );
}

#[test]
fn setting_label_returns_display_strings() {
    assert_eq!(PasteHotkeyMode::Standard.setting_label(), "Ctrl+V");
    assert_eq!(PasteHotkeyMode::CtrlShiftV.setting_label(), "Ctrl+Shift+V");
}

#[test]
fn as_setting_value_returns_storage_strings() {
    assert_eq!(PasteHotkeyMode::Standard.as_setting_value(), "ctrl-v");
    assert_eq!(PasteHotkeyMode::CtrlShiftV.as_setting_value(), "ctrl-shift-v");
}

// -------------------------------------------------------------------
// InsertPart
// -------------------------------------------------------------------

#[test]
fn is_file_returns_true_for_media_parts() {
    assert!(InsertPart::ImagePath("/tmp/img.png".to_string()).is_file());
    assert!(InsertPart::VideoPath("/tmp/clip.mp4".to_string()).is_file());
    assert!(InsertPart::AudioPath("/tmp/audio.mp3".to_string()).is_file());
}

#[test]
fn is_file_returns_false_for_text() {
    assert!(!InsertPart::Text("hello".to_string()).is_file());
}

// -------------------------------------------------------------------
// ClipboardWriteMode
// -------------------------------------------------------------------

#[test]
fn uses_file_list_readiness_only_for_file_list() {
    assert!(!ClipboardWriteMode::Text.uses_file_list_readiness());
    assert!(!ClipboardWriteMode::ImageData.uses_file_list_readiness());
    assert!(ClipboardWriteMode::FileList.uses_file_list_readiness());
}

// -------------------------------------------------------------------
// Result builders
// -------------------------------------------------------------------

#[test]
fn build_insert_success_result_fields() {
    let result = build_insert_success_result();
    assert!(result.success);
    assert!(!result.needs_manual_paste);
    assert!(!result.message.is_empty());
}

#[test]
fn build_manual_paste_result_fields() {
    let result = build_manual_paste_result("please paste manually".to_string());
    assert!(!result.success);
    assert!(result.needs_manual_paste);
    assert_eq!(result.message, "please paste manually");
}

// -------------------------------------------------------------------
// render_template_text
// -------------------------------------------------------------------

#[test]
fn render_template_text_substitutes_variables() {
    let mut values = HashMap::new();
    values.insert("name".to_string(), "world".to_string());
    let result = render_template_text("hello {{name}}", &values).expect("render should succeed");
    assert_eq!(result, "hello world");
}

#[test]
fn render_template_text_no_variables() {
    let values = HashMap::new();
    let result = render_template_text("plain text", &values).expect("render should succeed");
    assert_eq!(result, "plain text");
}

#[test]
fn render_template_text_missing_variable_returns_error() {
    let values = HashMap::new();
    let error = render_template_text("hello {{name}}", &values)
        .expect_err("missing variable should fail");
    assert!(error.contains("Missing template values"));
}

// -------------------------------------------------------------------
// parse_combo_media_part
// -------------------------------------------------------------------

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

// -------------------------------------------------------------------
// detect_skippable_file_media_error
// -------------------------------------------------------------------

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
    let _ = result; // Windows doesn't do canonicalize check
}

// -------------------------------------------------------------------
// get_insert_flow_thresholds
// -------------------------------------------------------------------

#[test]
fn text_thresholds_have_nonzero_timeouts() {
    let t = get_insert_flow_thresholds(false);
    assert!(t.clipboard_ready_timeout_ms > 0);
    assert!(t.clipboard_poll_interval_ms > 0);
    assert!(t.focus_confirm_timeout_ms > 0);
    assert!(t.focus_poll_interval_ms > 0);
    assert!(t.focus_unconfirmable_wait_ms > 0);
    assert!(t.post_paste_restore_delay_ms > 0);
}

#[test]
fn image_thresholds_are_larger_than_text() {
    let text = get_insert_flow_thresholds(false);
    let image = get_insert_flow_thresholds(true);
    assert!(image.clipboard_ready_timeout_ms > text.clipboard_ready_timeout_ms);
    assert!(image.focus_confirm_timeout_ms > text.focus_confirm_timeout_ms);
    assert!(image.focus_unconfirmable_wait_ms > text.focus_unconfirmable_wait_ms);
    assert!(image.post_paste_restore_delay_ms > text.post_paste_restore_delay_ms);
}

// -------------------------------------------------------------------
// prepare_insert_part_from_content — URL type
// -------------------------------------------------------------------

#[test]
fn prepare_url_insert_part_from_content() {
    let content = crate::database::Content {
        file_path: None,
        id: 1,
        rapid_id: 1,
        library_id: 1,
        content_type: crate::database::ContentType::Url,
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
    let insert_part = prepare_insert_part_from_content(&content, &template_values)
        .expect("URL insert part should resolve");
    assert_eq!(
        insert_part,
        InsertPart::Text("https://example.com".to_string())
    );
}

#[test]
fn prepare_url_insert_part_renders_template() {
    let content = crate::database::Content {
        file_path: None,
        id: 1,
        rapid_id: 1,
        library_id: 1,
        content_type: crate::database::ContentType::Url,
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
    let insert_part = prepare_insert_part_from_content(&content, &template_values)
        .expect("URL template should render");
    assert_eq!(
        insert_part,
        InsertPart::Text("https://example.com/docs".to_string())
    );
}

#[test]
fn reject_url_insert_part_without_url_value() {
    let content = crate::database::Content {
        file_path: None,
        id: 1,
        rapid_id: 1,
        library_id: 1,
        content_type: crate::database::ContentType::Url,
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
    let error = prepare_insert_part_from_content(&content, &template_values)
        .expect_err("missing URL should fail");
    assert!(error.contains("no url value"), "got: {}", error);
}

// -------------------------------------------------------------------
// prepare_combo_insert_parts — parts-only path
// -------------------------------------------------------------------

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
    let result = prepare_combo_insert_parts(None, Some(parts), &template_values)
        .expect("combo with parts should resolve");
    assert_eq!(result.len(), 2);
    assert_eq!(result[0], InsertPart::Text("hello".to_string()));
    assert_eq!(result[1], InsertPart::ImagePath("/tmp/img.png".to_string()));
}

#[test]
fn prepare_combo_insert_parts_rejects_no_content_at_all() {
    let template_values = HashMap::new();
    let error = prepare_combo_insert_parts(None, None, &template_values)
        .expect_err("no content should fail");
    assert!(error.contains("No combo content provided"));
}

// -------------------------------------------------------------------
// FocusAnchorRect
// -------------------------------------------------------------------

#[test]
fn focus_anchor_rect_serialization_roundtrip() {
    let rect = FocusAnchorRect {
        x: 100,
        y: 200,
        width: 800,
        height: 600,
    };
    let json = serde_json::to_string(&rect).expect("serialize");
    let deserialized: FocusAnchorRect = serde_json::from_str(&json).expect("deserialize");
    assert_eq!(deserialized.x, 100);
    assert_eq!(deserialized.y, 200);
    assert_eq!(deserialized.width, 800);
    assert_eq!(deserialized.height, 600);
}

// -------------------------------------------------------------------
// CopyPasteResult
// -------------------------------------------------------------------

#[test]
fn copy_paste_result_serialization_roundtrip() {
    let result = CopyPasteResult {
        success: true,
        message: "ok".to_string(),
        needs_manual_paste: false,
    };
    let json = serde_json::to_string(&result).expect("serialize");
    let deserialized: CopyPasteResult = serde_json::from_str(&json).expect("deserialize");
    assert!(deserialized.success);
    assert!(!deserialized.needs_manual_paste);
    assert_eq!(deserialized.message, "ok");
}
