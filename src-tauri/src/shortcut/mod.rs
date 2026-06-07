//! Shortcut subsystem: handles the end-to-end insert flow triggered by the global
//! Insert key shortcut (or Ctrl+Alt+I fallback).
//!
//! # Architecture
//!
//! * [`clipboard_ops`] — low-level clipboard read/write and readiness polling.
//! * [`commands`] — Tauri command handlers that register shortcuts and orchestrate
//!   the copy-and-paste workflow.
//! * [`foreground`] — platform-specific foreground-window tracking and focus
//!   restoration (Win32 HWND / macOS AXObserver).
//! * [`insert_flow`] — sequence planner (batching text, skipping unavailable media)
//!   and the top-level [`execute_insert_sequence`] orchestrator.
//! * [`paste`] — platform-specific keystroke simulation (Ctrl+V / Ctrl+Shift+V /
//!   Alt+Tab).
//! * [`types`] — shared enums, structs, constants, and helper functions used
//!   across the subsystem.

mod clipboard_ops;
mod commands;
mod foreground;
mod insert_flow;
mod paste;
mod types;

pub use clipboard_ops::ClipboardMonitoringPauseGuard;
pub use commands::*;
pub use foreground::{get_foreground_window_info_internal, restore_focus_to_previous_window};
pub use insert_flow::execute_insert_sequence;
pub use types::{
    get_insert_flow_thresholds, CopyPasteResult, FocusAnchorContext, FocusAnchorRect,
    InsertFlowThresholds, InsertPart, InsertPartInput, PasteHotkeyMode, COMBO_AOT_HIDE_WAIT_MS,
    COMBO_FOCUS_STABILIZE_WAIT_MS, COMBO_TRANSITION_WAIT_MS, IMAGE_CLIPBOARD_POLL_INTERVAL_MS,
    IMAGE_CLIPBOARD_READY_TIMEOUT_MS, IMAGE_FOCUS_CONFIRM_TIMEOUT_MS, IMAGE_FOCUS_POLL_INTERVAL_MS,
    IMAGE_FOCUS_STABILITY_TIMEOUT_MS, IMAGE_FOCUS_UNCONFIRMABLE_WAIT_MS,
    IMAGE_POST_PASTE_RESTORE_DELAY_MS, INTER_PART_FILE_DELAY_MS, INTER_PART_TEXT_DELAY_MS,
    TEXT_CLIPBOARD_POLL_INTERVAL_MS, TEXT_CLIPBOARD_READY_TIMEOUT_MS,
    TEXT_FOCUS_CONFIRM_TIMEOUT_MS, TEXT_FOCUS_POLL_INTERVAL_MS, TEXT_FOCUS_STABILITY_TIMEOUT_MS,
    TEXT_FOCUS_UNCONFIRMABLE_WAIT_MS, TEXT_POST_PASTE_RESTORE_DELAY_MS,
};

pub fn init_shortcut_state() -> crate::insert_session::ShortcutGlobalState {
    crate::insert_session::ShortcutGlobalState::new()
}

#[cfg(test)]
mod tests {
    #[cfg(windows)]
    use super::clipboard_ops::{
        copy_file_path_to_file_list_clipboard_windows, copy_image_to_clipboard_with_mode,
    };
    use super::clipboard_ops::{is_clipboard_ready_for_content, preferred_clipboard_write_mode};
    use super::foreground::update_previous_window_from_observed;
    #[cfg(not(windows))]
    use super::foreground::{has_previous_window_focus, is_focus_confirmation_supported};
    use super::insert_flow::{activate_main_window_input_flow, build_focus_restore_plan, plan_insert_sequence, InsertStep};
    use super::types::{
        build_insert_capability_diagnostics, detect_skippable_media_payload_error,
        format_insert_sequence_part_error, get_insert_flow_thresholds,
        is_media_path_unavailable_error, prepare_combo_insert_parts,
        prepare_insert_part_from_combo_input, prepare_insert_part_from_content,
        should_skip_insert_part_copy_error, should_skip_media_prepare_error, ClipboardWriteMode,
        FocusRestorePlan, InsertFlowKind, InsertPart, InsertPartInput, PasteHotkeyMode,
    };
    use crate::database::{Content, ContentType};
    use crate::insert_session::{
        active_insert_session, begin_insert_session, build_macos_application_handle,
        build_macos_focus_handle, clear_insert_session, derive_focus_target,
        end_main_window_input_flow, ensure_insert_session_available,
        foreground_matches_previous_window, previous_window_has_strong_target,
        set_main_window_visibility, ForegroundWindowInfo, InsertSessionGuard, InsertSessionOwner,
        InsertTargetIdentity, InsertTargetStrength, ShortcutGlobalState,
    };
    use crate::pi_trigger::DirectInsertListenerStatus;
    use crate::window::WindowBehaviorMode;
    use std::collections::HashMap;
    use std::sync::{Mutex, OnceLock};
    use std::time::Duration;

    fn clipboard_test_lock() -> std::sync::MutexGuard<'static, ()> {
        static CLIPBOARD_TEST_MUTEX: OnceLock<Mutex<()>> = OnceLock::new();
        CLIPBOARD_TEST_MUTEX
            .get_or_init(|| Mutex::new(()))
            .lock()
            .expect("clipboard test mutex poisoned")
    }

    fn retry_clipboard_result<T>(
        attempts: usize,
        delay_ms: u64,
        mut op: impl FnMut() -> Result<T, String>,
    ) -> Result<T, String> {
        let mut last_error = String::new();
        for attempt in 0..attempts {
            match op() {
                Ok(value) => return Ok(value),
                Err(error) => {
                    last_error = error;
                    if attempt + 1 < attempts {
                        std::thread::sleep(Duration::from_millis(delay_ms));
                    }
                }
            }
        }

        Err(last_error)
    }

    fn make_content(
        content_type: ContentType,
        text_value: Option<&str>,
        image_path: Option<&str>,
        video_path: Option<&str>,
        audio_path: Option<&str>,
    ) -> Content {
        Content {
            id: 1,
            rapid_id: 1,
            library_id: 1,
            content_type,
            text_value: text_value.map(|v| v.to_string()),
            image_path: image_path.map(|v| v.to_string()),
            video_path: video_path.map(|v| v.to_string()),
            audio_path: audio_path.map(|v| v.to_string()),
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

    fn make_template_values(entries: &[(&str, &str)]) -> HashMap<String, String> {
        entries
            .iter()
            .map(|(key, value)| ((*key).to_string(), (*value).to_string()))
            .collect()
    }

    fn collapse_sequence_parts_after_skipped_media(
        sequence_parts: &[InsertPart],
        skipped_part_indices: &[usize],
        auto_append_space: bool,
    ) -> Vec<InsertPart> {
        let mut collapsed_parts = Vec::new();
        let mut pending_text_parts: Vec<String> = Vec::new();

        for (index, part) in sequence_parts.iter().enumerate() {
            if let InsertPart::Text(text) = part {
                pending_text_parts.push(text.clone());
                continue;
            }

            if skipped_part_indices.contains(&(index + 1)) {
                continue;
            }

            if !pending_text_parts.is_empty() {
                collapsed_parts.push(InsertPart::Text(crate::pi_trigger::join_combo_text_parts(
                    &pending_text_parts,
                    auto_append_space,
                )));
                pending_text_parts.clear();
            }

            collapsed_parts.push(part.clone());
        }

        if !pending_text_parts.is_empty() {
            collapsed_parts.push(InsertPart::Text(crate::pi_trigger::join_combo_text_parts(
                &pending_text_parts,
                auto_append_space,
            )));
        }

        collapsed_parts
    }

    #[test]
    fn prepare_text_insert_part_from_content() {
        let content = make_content(ContentType::Text, Some("hello"), None, None, None);
        let template_values = HashMap::new();

        let insert_part = prepare_insert_part_from_content(&content, &template_values)
            .expect("text insert part should resolve");

        assert_eq!(insert_part, InsertPart::Text("hello".to_string()));
    }

    #[test]
    fn prepare_text_insert_part_from_content_renders_template_variables() {
        let content = make_content(ContentType::Text, Some("hello {{name}}"), None, None, None);
        let template_values = make_template_values(&[("name", "world")]);

        let insert_part = prepare_insert_part_from_content(&content, &template_values)
            .expect("text insert part should render template values");

        assert_eq!(insert_part, InsertPart::Text("hello world".to_string()));
    }

    #[test]
    fn skipped_media_precheck_matches_unavailable_payload_contract() {
        assert_eq!(
            detect_skippable_media_payload_error(&InsertPart::ImagePath("   ".to_string())),
            Some("Image path is empty".to_string())
        );
        assert_eq!(
            detect_skippable_media_payload_error(&InsertPart::VideoPath(
                "C:/tmp/missing.mp4".to_string()
            )),
            Some("Video file not found: C:/tmp/missing.mp4".to_string())
        );
        assert_eq!(
            detect_skippable_media_payload_error(&InsertPart::AudioPath("".to_string())),
            Some("Audio path is empty".to_string())
        );
    }

    #[test]
    fn skipped_media_items_collapse_text_groups_with_auto_space() {
        let collapsed = collapse_sequence_parts_after_skipped_media(
            &[
                InsertPart::Text("Alpha".to_string()),
                InsertPart::ImagePath("C:/tmp/missing.png".to_string()),
                InsertPart::Text("Beta".to_string()),
                InsertPart::VideoPath("C:/tmp/missing.mp4".to_string()),
                InsertPart::Text("Gamma".to_string()),
            ],
            &[2, 4],
            true,
        );

        assert_eq!(
            collapsed,
            vec![InsertPart::Text("Alpha Beta Gamma".to_string())]
        );
    }

    #[test]
    fn skipped_media_items_respect_disabled_auto_space() {
        let collapsed = collapse_sequence_parts_after_skipped_media(
            &[
                InsertPart::Text("Alpha".to_string()),
                InsertPart::ImagePath("C:/tmp/missing.png".to_string()),
                InsertPart::Text("Beta".to_string()),
            ],
            &[2],
            false,
        );

        assert_eq!(collapsed, vec![InsertPart::Text("AlphaBeta".to_string())]);
    }

    #[test]
    fn inserted_media_still_breaks_text_groups_when_other_media_is_skipped() {
        let collapsed = collapse_sequence_parts_after_skipped_media(
            &[
                InsertPart::Text("Alpha".to_string()),
                InsertPart::ImagePath("C:/tmp/kept.png".to_string()),
                InsertPart::AudioPath("C:/tmp/missing.mp3".to_string()),
                InsertPart::Text("Beta".to_string()),
            ],
            &[3],
            true,
        );

        assert_eq!(
            collapsed,
            vec![
                InsertPart::Text("Alpha".to_string()),
                InsertPart::ImagePath("C:/tmp/kept.png".to_string()),
                InsertPart::Text("Beta".to_string()),
            ]
        );
    }

    #[test]
    fn prepare_text_insert_part_from_content_keeps_empty_rendered_text() {
        let content = make_content(ContentType::Text, Some(""), None, None, None);
        let template_values = HashMap::new();

        let insert_part = prepare_insert_part_from_content(&content, &template_values)
            .expect("empty text is still a valid single insert payload");

        assert_eq!(insert_part, InsertPart::Text(String::new()));
    }

    #[test]
    fn prepare_image_insert_part_from_content() {
        let content = make_content(
            ContentType::Image,
            None,
            Some("C:\\tmp\\image.png"),
            None,
            None,
        );
        let template_values = HashMap::new();

        let insert_part = prepare_insert_part_from_content(&content, &template_values)
            .expect("image insert part should resolve");

        assert_eq!(
            insert_part,
            InsertPart::ImagePath("C:\\tmp\\image.png".to_string())
        );
    }

    #[test]
    fn prepare_video_insert_part_from_content() {
        let content = make_content(
            ContentType::Video,
            None,
            None,
            Some("C:\\tmp\\clip.mp4"),
            None,
        );
        let template_values = HashMap::new();

        let insert_part = prepare_insert_part_from_content(&content, &template_values)
            .expect("video insert part should resolve");

        assert_eq!(
            insert_part,
            InsertPart::VideoPath("C:\\tmp\\clip.mp4".to_string())
        );
    }

    #[test]
    fn reject_text_insert_part_without_text_value() {
        let content = make_content(ContentType::Text, None, None, None, None);
        let template_values = HashMap::new();
        let error = prepare_insert_part_from_content(&content, &template_values)
            .expect_err("missing text should fail");
        assert!(error.contains("no text value"));
    }

    #[test]
    fn reject_image_insert_part_without_path() {
        let content = make_content(ContentType::Image, None, None, None, None);
        let template_values = HashMap::new();
        let error = prepare_insert_part_from_content(&content, &template_values)
            .expect_err("missing image path should fail");
        assert!(error.contains("no image path"));
    }

    #[test]
    fn reject_video_insert_part_without_path() {
        let content = make_content(ContentType::Video, None, None, None, None);
        let template_values = HashMap::new();
        let error = prepare_insert_part_from_content(&content, &template_values)
            .expect_err("missing video path should fail");
        assert!(error.contains("no video path"));
    }

    #[test]
    fn prepare_audio_insert_part_from_content() {
        let content = make_content(
            ContentType::Audio,
            None,
            None,
            None,
            Some("C:\\tmp\\clip.mp3"),
        );
        let template_values = HashMap::new();

        let insert_part = prepare_insert_part_from_content(&content, &template_values)
            .expect("audio insert part should resolve");

        assert_eq!(
            insert_part,
            InsertPart::AudioPath("C:\\tmp\\clip.mp3".to_string())
        );
    }

    #[test]
    fn reject_audio_insert_part_without_path() {
        let content = make_content(ContentType::Audio, None, None, None, None);
        let template_values = HashMap::new();
        let error = prepare_insert_part_from_content(&content, &template_values)
            .expect_err("missing audio path should fail");
        assert!(error.contains("no audio path"));
    }

    #[test]
    fn insert_part_resolution_stays_target_app_agnostic_for_all_supported_types() {
        let template_values = make_template_values(&[("name", "world")]);
        let cases = vec![
            (
                make_content(ContentType::Text, Some("hello {{name}}"), None, None, None),
                InsertPart::Text("hello world".to_string()),
            ),
            (
                make_content(
                    ContentType::Image,
                    None,
                    Some("C:\\tmp\\image.png"),
                    None,
                    None,
                ),
                InsertPart::ImagePath("C:\\tmp\\image.png".to_string()),
            ),
            (
                make_content(
                    ContentType::Video,
                    None,
                    None,
                    Some("C:\\tmp\\clip.mp4"),
                    None,
                ),
                InsertPart::VideoPath("C:\\tmp\\clip.mp4".to_string()),
            ),
            (
                make_content(
                    ContentType::Audio,
                    None,
                    None,
                    None,
                    Some("C:\\tmp\\clip.mp3"),
                ),
                InsertPart::AudioPath("C:\\tmp\\clip.mp3".to_string()),
            ),
        ];

        for (content, expected) in cases {
            let part = prepare_insert_part_from_content(&content, &template_values)
                .expect("supported content type should resolve without target-app gating");
            assert_eq!(part, expected);
        }
    }

    #[test]
    fn prepare_combo_text_part_renders_template_variables() {
        let part = InsertPartInput {
            kind: "text".to_string(),
            text: Some("hello {{name}}".to_string()),
            image_path: None,
            video_path: None,
            audio_path: None,
        };
        let template_values = make_template_values(&[("name", "world")]);

        let insert_part = prepare_insert_part_from_combo_input(part, &template_values)
            .expect("combo text part should render")
            .expect("rendered combo text should not be filtered out");

        assert_eq!(insert_part, InsertPart::Text("hello world".to_string()));
    }

    #[test]
    fn prepare_combo_text_part_filters_empty_rendered_text() {
        let part = InsertPartInput {
            kind: "text".to_string(),
            text: Some(String::new()),
            image_path: None,
            video_path: None,
            audio_path: None,
        };
        let template_values = HashMap::new();

        let insert_part = prepare_insert_part_from_combo_input(part, &template_values)
            .expect("empty combo text should be filtered");

        assert_eq!(insert_part, None);
    }

    #[test]
    fn prepare_combo_media_part_filters_blank_path() {
        let part = InsertPartInput {
            kind: "image".to_string(),
            text: None,
            image_path: Some("   ".to_string()),
            video_path: None,
            audio_path: None,
        };
        let template_values = HashMap::new();

        let insert_part = prepare_insert_part_from_combo_input(part, &template_values)
            .expect("blank media path should be filtered");

        assert_eq!(insert_part, None);
    }

    #[test]
    fn reject_combo_text_part_without_payload() {
        let part = InsertPartInput {
            kind: "text".to_string(),
            text: None,
            image_path: None,
            video_path: None,
            audio_path: None,
        };
        let template_values = HashMap::new();

        let error = prepare_insert_part_from_combo_input(part, &template_values)
            .expect_err("missing combo text payload should fail");

        assert!(error.contains("Text combo part is missing text payload"));
    }

    #[test]
    fn reject_combo_part_with_unsupported_kind() {
        let part = InsertPartInput {
            kind: "pdf".to_string(),
            text: None,
            image_path: None,
            video_path: None,
            audio_path: None,
        };
        let template_values = HashMap::new();

        let error = prepare_insert_part_from_combo_input(part, &template_values)
            .expect_err("unsupported combo kind should fail");

        assert!(error.contains("Unsupported combo part kind"));
    }

    #[test]
    fn prepare_combo_insert_parts_falls_back_to_text_input() {
        let template_values = make_template_values(&[("name", "world")]);

        let sequence_parts =
            prepare_combo_insert_parts(Some("hello {{name}}".to_string()), None, &template_values)
                .expect("combo fallback text should resolve");

        assert_eq!(
            sequence_parts,
            vec![InsertPart::Text("hello world".to_string())]
        );
    }

    #[test]
    fn reject_combo_insert_parts_when_fallback_text_is_blank_after_trim() {
        let template_values = HashMap::new();
        let error = prepare_combo_insert_parts(Some("   ".to_string()), None, &template_values)
            .expect_err("blank fallback text should fail");

        assert!(error.contains("Assembled content is empty"));
    }

    #[test]
    fn format_insert_sequence_part_error_preserves_caller_specific_wording() {
        assert_eq!(
            format_insert_sequence_part_error("copy", "combo part", 2, "clipboard denied"),
            "Failed to copy combo part 2: clipboard denied"
        );
        assert_eq!(
            format_insert_sequence_part_error("paste", "insert part", 1, "hotkey blocked"),
            "Failed to paste insert part 1: hotkey blocked"
        );
    }

    #[test]
    fn media_payload_errors_match_skip_detection_rules() {
        assert!(is_media_path_unavailable_error("Video path is empty"));
        assert!(is_media_path_unavailable_error(
            "Video file not found: C:/tmp/clip.mp4"
        ));
        assert!(is_media_path_unavailable_error(
            "Failed to resolve file path: access denied"
        ));
        assert!(!is_media_path_unavailable_error(
            "Failed to access clipboard: permission denied"
        ));
    }

    #[test]
    fn sequence_copy_rules_skip_media_errors_and_keep_supported_parts() {
        let parts = vec![
            InsertPart::Text("Alpha".to_string()),
            InsertPart::VideoPath("C:/tmp/missing.mp4".to_string()),
            InsertPart::ImagePath("C:/tmp/image.png".to_string()),
            InsertPart::AudioPath("C:/tmp/missing.mp3".to_string()),
        ];

        let mut copied_part_indices: Vec<usize> = Vec::new();
        let mut skipped_part_indices: Vec<usize> = Vec::new();

        for (index, part) in parts.iter().enumerate() {
            let copy_outcome: Result<ClipboardWriteMode, String> = match index {
                0 => Ok(ClipboardWriteMode::Text),
                1 => Err("Video file not found: C:/tmp/missing.mp4".to_string()),
                2 => Ok(ClipboardWriteMode::FileList),
                3 => Err("Audio path is empty".to_string()),
                _ => unreachable!(),
            };

            match copy_outcome {
                Ok(_) => copied_part_indices.push(index + 1),
                Err(error) => {
                    if should_skip_insert_part_copy_error(part, &error) {
                        skipped_part_indices.push(index + 1);
                        continue;
                    }
                    panic!("copy error should have been skippable for media part: {error}");
                }
            }
        }

        assert_eq!(copied_part_indices, vec![1, 3]);
        assert_eq!(skipped_part_indices, vec![2, 4]);
    }

    #[test]
    fn text_copy_failure_stays_non_skippable() {
        let text_part = InsertPart::Text("Alpha".to_string());
        let copy_error = "Failed to access clipboard: denied";

        assert!(!should_skip_insert_part_copy_error(&text_part, copy_error));
        assert_eq!(
            format_insert_sequence_part_error("copy", "insert part", 1, copy_error),
            "Failed to copy insert part 1: Failed to access clipboard: denied"
        );
    }

    #[test]
    fn media_prepare_failures_are_skippable_for_single_insert() {
        assert!(should_skip_media_prepare_error(
            ContentType::Video,
            "Content has no video path"
        ));
        assert!(should_skip_media_prepare_error(
            ContentType::Audio,
            "Content has no audio path"
        ));
        assert!(should_skip_media_prepare_error(
            ContentType::Image,
            "Content has no image path"
        ));
        assert!(!should_skip_media_prepare_error(
            ContentType::Text,
            "Content has no text value"
        ));
    }

    #[test]
    fn prepare_combo_insert_parts_matches_single_insert_text_normalization() {
        let content = make_content(ContentType::Text, Some("hello {{name}}"), None, None, None);
        let template_values = make_template_values(&[("name", "world")]);

        let single_part = prepare_insert_part_from_content(&content, &template_values)
            .expect("single insert text should resolve");
        let combo_parts =
            prepare_combo_insert_parts(Some("hello {{name}}".to_string()), None, &template_values)
                .expect("combo insert text should resolve");

        assert_eq!(combo_parts, vec![single_part]);
    }

    #[test]
    fn insert_flow_thresholds_set_unconfirmable_focus_wait() {
        let text_thresholds = get_insert_flow_thresholds(false);
        let image_thresholds = get_insert_flow_thresholds(true);

        assert!(
            text_thresholds.focus_unconfirmable_wait_ms > 0,
            "text fallback wait should be configured"
        );
        assert!(
            image_thresholds.focus_unconfirmable_wait_ms
                > text_thresholds.focus_unconfirmable_wait_ms,
            "image fallback wait should be longer than text"
        );
    }

    #[test]
    fn build_focus_restore_plan_single_text_has_no_extra_waits() {
        assert_eq!(
            build_focus_restore_plan(InsertFlowKind::Single, &WindowBehaviorMode::Normal, false),
            FocusRestorePlan {
                transition_wait_ms: 0,
                restore_focus_after_transition: false,
                post_restore_wait_ms: 0,
                restore_focus_for_file_payload: false,
            }
        );
    }

    #[test]
    fn build_focus_restore_plan_single_file_requests_file_focus_nudge() {
        assert_eq!(
            build_focus_restore_plan(
                InsertFlowKind::Single,
                &WindowBehaviorMode::AlwaysOnTop,
                true,
            ),
            FocusRestorePlan {
                transition_wait_ms: 0,
                restore_focus_after_transition: false,
                post_restore_wait_ms: 0,
                restore_focus_for_file_payload: true,
            }
        );
    }

    #[test]
    fn build_focus_restore_plan_combo_always_on_top_waits_and_restores_once() {
        assert_eq!(
            build_focus_restore_plan(
                InsertFlowKind::Combo,
                &WindowBehaviorMode::AlwaysOnTop,
                false,
            ),
            FocusRestorePlan {
                transition_wait_ms: super::types::COMBO_AOT_HIDE_WAIT_MS,
                restore_focus_after_transition: true,
                post_restore_wait_ms: super::types::COMBO_FOCUS_STABILIZE_WAIT_MS,
                restore_focus_for_file_payload: false,
            }
        );
    }

    #[test]
    fn build_focus_restore_plan_combo_non_aot_waits_without_immediate_restore() {
        assert_eq!(
            build_focus_restore_plan(InsertFlowKind::Combo, &WindowBehaviorMode::Minimize, false,),
            FocusRestorePlan {
                transition_wait_ms: super::types::COMBO_TRANSITION_WAIT_MS,
                restore_focus_after_transition: false,
                post_restore_wait_ms: 0,
                restore_focus_for_file_payload: false,
            }
        );
    }

    #[test]
    fn build_focus_restore_plan_combo_file_keeps_file_focus_nudge() {
        assert_eq!(
            build_focus_restore_plan(InsertFlowKind::Combo, &WindowBehaviorMode::Normal, true),
            FocusRestorePlan {
                transition_wait_ms: super::types::COMBO_TRANSITION_WAIT_MS,
                restore_focus_after_transition: false,
                post_restore_wait_ms: 0,
                restore_focus_for_file_payload: true,
            }
        );
    }

    #[test]
    fn text_part_prefers_text_clipboard_strategy() {
        assert_eq!(
            preferred_clipboard_write_mode(&InsertPart::Text("hello".to_string())),
            ClipboardWriteMode::Text
        );
    }

    #[test]
    fn image_part_prefers_image_clipboard_strategy() {
        assert_eq!(
            preferred_clipboard_write_mode(&InsertPart::ImagePath("/tmp/image.png".to_string())),
            ClipboardWriteMode::ImageData
        );
    }

    #[test]
    fn media_file_parts_prefer_file_list_strategy() {
        assert_eq!(
            preferred_clipboard_write_mode(&InsertPart::VideoPath("clip.mp4".to_string())),
            ClipboardWriteMode::FileList
        );
        assert_eq!(
            preferred_clipboard_write_mode(&InsertPart::AudioPath("clip.mp3".to_string())),
            ClipboardWriteMode::FileList
        );
    }

    #[test]
    fn image_clipboard_readiness_rejects_text_only_clipboard() {
        let _clipboard_guard = clipboard_test_lock();
        let content = make_content(
            ContentType::Image,
            None,
            Some("C:\\tmp\\placeholder.png"),
            None,
            None,
        );
        let mut clipboard = match arboard::Clipboard::new() {
            Ok(clipboard) => clipboard,
            Err(_) => return,
        };
        let set_result = retry_clipboard_result(12, 25, || {
            clipboard
                .set_text("press-insert-clipboard-readiness-test")
                .map_err(|e| e.to_string())
        });
        if set_result.is_err() {
            return;
        }

        for _ in 0..12 {
            if !is_clipboard_ready_for_content(&content, false) {
                return;
            }
            std::thread::sleep(Duration::from_millis(25));
        }

        panic!("image payload should not be considered ready when clipboard only has text");
    }

    #[test]
    fn keep_existing_previous_window_when_observed_foreground_is_app_window() {
        let state = ShortcutGlobalState::new();
        let external_window = ForegroundWindowInfo {
            window_title: Some("WeChat".to_string()),
            process_name: Some("PID: 999999".to_string()),
            window_handle: Some("0x123".to_string()),
            focus_handle: Some("0xabc".to_string()),
        };
        let app_window = ForegroundWindowInfo {
            window_title: Some("Press Insert".to_string()),
            process_name: Some(format!("PID: {}", std::process::id())),
            window_handle: Some("0x456".to_string()),
            focus_handle: Some("0xdef".to_string()),
        };

        let first = update_previous_window_from_observed(&state, external_window.clone(), "[test]")
            .expect("update_previous_window_from_observed should succeed");
        assert_eq!(first.window_handle, external_window.window_handle);

        let second = update_previous_window_from_observed(&state, app_window, "[test]")
            .expect("update_previous_window_from_observed should succeed");
        assert_eq!(second.window_handle, external_window.window_handle);
    }

    #[test]
    fn derive_focus_target_prefers_focus_handle() {
        let window = ForegroundWindowInfo {
            window_title: Some("Editor".to_string()),
            process_name: Some("PID: 42".to_string()),
            window_handle: Some("0x111".to_string()),
            focus_handle: Some("0x222".to_string()),
        };

        assert_eq!(
            derive_focus_target(&window),
            Some(InsertTargetIdentity {
                key: "focus:0x222".to_string(),
                strength: InsertTargetStrength::Strong,
            })
        );
    }

    #[test]
    fn derive_focus_target_falls_back_to_strong_window_handle() {
        let window = ForegroundWindowInfo {
            window_title: Some("Editor".to_string()),
            process_name: Some("PID: 42".to_string()),
            window_handle: Some("0x111".to_string()),
            focus_handle: Some("   ".to_string()),
        };

        assert_eq!(
            derive_focus_target(&window),
            Some(InsertTargetIdentity {
                key: "window:0x111".to_string(),
                strength: InsertTargetStrength::Strong,
            })
        );
    }

    #[test]
    fn derive_focus_target_marks_process_only_identity_as_weak() {
        let window = ForegroundWindowInfo {
            window_title: Some("macOS Application".to_string()),
            process_name: Some("12345".to_string()),
            window_handle: None,
            focus_handle: None,
        };

        let target = derive_focus_target(&window).expect("process-only identity should exist");
        assert_eq!(target.key, "process:12345");
        assert_eq!(target.strength, InsertTargetStrength::Weak);
        assert!(!target.is_strong());
    }

    #[test]
    fn derive_focus_target_rejects_blank_values() {
        let window = ForegroundWindowInfo {
            window_title: Some("Unsupported Session".to_string()),
            process_name: Some("   ".to_string()),
            window_handle: Some("   ".to_string()),
            focus_handle: Some("   ".to_string()),
        };

        assert_eq!(derive_focus_target(&window), None);
    }

    #[test]
    fn previous_window_requires_strong_target_for_focus_confirmation() {
        let state = ShortcutGlobalState::new();
        *state.previous_window.lock().expect("lock should succeed") = Some(ForegroundWindowInfo {
            window_title: Some("macOS Application".to_string()),
            process_name: Some("12345".to_string()),
            window_handle: None,
            focus_handle: None,
        });

        assert!(
            !previous_window_has_strong_target(&state).unwrap_or(false),
            "process-only targets must not be treated as focus-confirmable"
        );
    }

    #[test]
    fn macos_application_handle_prefers_bundle_identifier() {
        assert_eq!(
            build_macos_application_handle(Some("com.apple.TextEdit"), Some(42)),
            Some("bundle:com.apple.TextEdit".to_string())
        );
    }

    #[test]
    fn macos_application_handle_falls_back_to_pid() {
        assert_eq!(
            build_macos_application_handle(Some("   "), Some(42)),
            Some("pid:42".to_string())
        );
        assert_eq!(build_macos_application_handle(None, Some(0)), None);
    }

    #[test]
    fn macos_focus_handle_requires_app_handle_and_window_title() {
        assert_eq!(
            build_macos_focus_handle(Some("bundle:com.apple.TextEdit"), Some("  Notes  ")),
            Some("bundle:com.apple.TextEdit#window:Notes".to_string())
        );
        assert_eq!(
            build_macos_focus_handle(Some("bundle:com.apple.TextEdit"), Some("   ")),
            None
        );
    }

    #[test]
    fn insert_capability_diagnostics_report_macos_application_scope_when_window_confirmation_missing(
    ) {
        let diagnostics = build_insert_capability_diagnostics(
            "macos",
            "macos",
            "application",
            false,
            DirectInsertListenerStatus {
                ready: false,
                mode: "unavailable".to_string(),
                detail: Some("Passive listener failed to start.".to_string()),
            },
            PasteHotkeyMode::Standard,
        );

        assert_eq!(diagnostics.confirmation_scope, "application");
        assert!(!diagnostics.window_confirmation_available);
        assert!(!diagnostics.direct_insert_listener_ready);
        assert!(diagnostics
            .summary
            .contains("frontmost application, but not a focused window title"));
    }

    #[test]
    fn insert_capability_diagnostics_report_macos_window_scope_when_available() {
        let diagnostics = build_insert_capability_diagnostics(
            "macos",
            "macos",
            "window",
            true,
            DirectInsertListenerStatus {
                ready: true,
                mode: "grab".to_string(),
                detail: Some("Global keyboard grab is active.".to_string()),
            },
            PasteHotkeyMode::Standard,
        );

        assert_eq!(diagnostics.confirmation_scope, "window");
        assert!(diagnostics.window_confirmation_available);
        assert!(diagnostics.direct_insert_listener_ready);
        assert!(diagnostics
            .details
            .iter()
            .any(|detail: &String| detail.contains("window title enrichment is available")));
    }

    #[test]
    fn insert_capability_diagnostics_report_unsupported_platform_as_limited() {
        let diagnostics = build_insert_capability_diagnostics(
            "unsupported",
            "unsupported",
            "limited",
            false,
            DirectInsertListenerStatus {
                ready: true,
                mode: "listen".to_string(),
                detail: Some("Passive listener is active.".to_string()),
            },
            PasteHotkeyMode::Standard,
        );

        assert_eq!(diagnostics.confirmation_scope, "limited");
        assert!(diagnostics.summary.contains("unsupported"));
        assert!(diagnostics
            .summary
            .contains("limited insertion-confirmation mode"));
    }

    #[test]
    fn foreground_matching_prefers_focus_handle_when_available() {
        let previous_window = ForegroundWindowInfo {
            window_title: Some("Draft".to_string()),
            process_name: Some("com.apple.TextEdit".to_string()),
            window_handle: Some("bundle:com.apple.TextEdit".to_string()),
            focus_handle: Some("bundle:com.apple.TextEdit#window:Draft".to_string()),
        };
        let current_window = ForegroundWindowInfo {
            window_title: Some("Draft".to_string()),
            process_name: Some("com.apple.TextEdit".to_string()),
            window_handle: Some("bundle:com.apple.TextEdit".to_string()),
            focus_handle: Some("bundle:com.apple.TextEdit#window:Draft".to_string()),
        };

        assert!(foreground_matches_previous_window(
            &previous_window,
            &current_window
        ));
    }

    #[test]
    fn foreground_matching_falls_back_to_window_handle() {
        let previous_window = ForegroundWindowInfo {
            window_title: Some("TextEdit".to_string()),
            process_name: Some("com.apple.TextEdit".to_string()),
            window_handle: Some("bundle:com.apple.TextEdit".to_string()),
            focus_handle: Some("   ".to_string()),
        };
        let current_window = ForegroundWindowInfo {
            window_title: Some("Another Draft".to_string()),
            process_name: Some("com.apple.TextEdit".to_string()),
            window_handle: Some("bundle:com.apple.TextEdit".to_string()),
            focus_handle: None,
        };

        assert!(foreground_matches_previous_window(
            &previous_window,
            &current_window
        ));
    }

    #[test]
    fn direct_insert_session_blocks_main_window_owner() {
        let state = ShortcutGlobalState::new();
        begin_insert_session(
            &state,
            InsertSessionOwner::DirectInsert,
            Some(InsertTargetIdentity {
                key: "window:0x123".to_string(),
                strength: InsertTargetStrength::Strong,
            }),
        )
        .expect("begin_insert_session should succeed");

        let error = ensure_insert_session_available(&state, InsertSessionOwner::MainWindow)
            .expect_err("main window flow should be blocked by direct insert");
        assert!(error.contains("Direct Insert is active"));
    }

    #[test]
    fn direct_insert_guard_takes_over_main_window_input_flow_and_replaces_target() {
        let state = ShortcutGlobalState::new();
        begin_insert_session(
            &state,
            InsertSessionOwner::MainWindow,
            Some(InsertTargetIdentity {
                key: "window:0xmain".to_string(),
                strength: InsertTargetStrength::Strong,
            }),
        )
        .expect("begin_insert_session should succeed");
        set_main_window_visibility(&state, true).expect("visibility update should succeed");

        let guard = InsertSessionGuard::new(
            &state,
            InsertSessionOwner::DirectInsert,
            Some(InsertTargetIdentity {
                key: "window:0xdirect".to_string(),
                strength: InsertTargetStrength::Strong,
            }),
        )
        .expect("direct insert should take over main window input flow");

        let active_session = active_insert_session(&state)
            .expect("active_insert_session should succeed")
            .expect("session should exist");
        assert_eq!(active_session.owner, InsertSessionOwner::DirectInsert);
        assert_eq!(
            active_session.target,
            Some(InsertTargetIdentity {
                key: "window:0xdirect".to_string(),
                strength: InsertTargetStrength::Strong,
            })
        );
        assert!(!*state
            .is_window_visible
            .lock()
            .expect("visibility lock should succeed"));

        drop(guard);

        assert!(active_insert_session(&state)
            .expect("active_insert_session should succeed")
            .is_none());
    }

    #[test]
    fn activate_main_window_input_flow_is_blocked_by_direct_insert_session() {
        let state = ShortcutGlobalState::new();
        begin_insert_session(
            &state,
            InsertSessionOwner::DirectInsert,
            Some(InsertTargetIdentity {
                key: "window:0xdirect".to_string(),
                strength: InsertTargetStrength::Strong,
            }),
        )
        .expect("begin_insert_session should succeed");

        let error = activate_main_window_input_flow(
            &state,
            Some(InsertTargetIdentity {
                key: "window:0xmain".to_string(),
                strength: InsertTargetStrength::Strong,
            }),
            || Ok(()),
        )
        .expect_err("main window flow should be blocked while direct insert is active");

        assert!(error.contains("Direct Insert is active"));
        assert_eq!(
            active_insert_session(&state)
                .expect("active_insert_session should succeed")
                .expect("direct insert session should remain active")
                .target,
            Some(InsertTargetIdentity {
                key: "window:0xdirect".to_string(),
                strength: InsertTargetStrength::Strong,
            })
        );
        assert!(!*state
            .is_window_visible
            .lock()
            .expect("visibility lock should succeed"));
    }

    #[test]
    fn late_main_window_cleanup_does_not_clear_direct_insert_takeover_session() {
        let state = ShortcutGlobalState::new();
        begin_insert_session(
            &state,
            InsertSessionOwner::MainWindow,
            Some(InsertTargetIdentity {
                key: "window:0xmain".to_string(),
                strength: InsertTargetStrength::Strong,
            }),
        )
        .expect("begin_insert_session should succeed");
        set_main_window_visibility(&state, true).expect("visibility update should succeed");

        let guard = InsertSessionGuard::new(
            &state,
            InsertSessionOwner::DirectInsert,
            Some(InsertTargetIdentity {
                key: "window:0xdirect".to_string(),
                strength: InsertTargetStrength::Strong,
            }),
        )
        .expect("direct insert should take over main window input flow");

        end_main_window_input_flow(&state)
            .expect("late main window cleanup should still complete safely");

        let active_session = active_insert_session(&state)
            .expect("active_insert_session should succeed")
            .expect("direct insert session should remain active");
        assert_eq!(active_session.owner, InsertSessionOwner::DirectInsert);
        assert_eq!(
            active_session.target,
            Some(InsertTargetIdentity {
                key: "window:0xdirect".to_string(),
                strength: InsertTargetStrength::Strong,
            })
        );
        assert!(!*state
            .is_window_visible
            .lock()
            .expect("visibility lock should succeed"));

        drop(guard);

        assert!(active_insert_session(&state)
            .expect("active_insert_session should succeed")
            .is_none());
    }

    #[test]
    fn insert_session_preserves_weak_target_metadata() {
        let state = ShortcutGlobalState::new();
        begin_insert_session(
            &state,
            InsertSessionOwner::DirectInsert,
            Some(InsertTargetIdentity {
                key: "process:12345".to_string(),
                strength: InsertTargetStrength::Weak,
            }),
        )
        .expect("begin_insert_session should succeed");

        let session = active_insert_session(&state)
            .expect("active_insert_session should succeed")
            .expect("session should exist");
        let target = session.target.expect("target metadata should be stored");
        assert_eq!(target.key, "process:12345");
        assert_eq!(target.strength, InsertTargetStrength::Weak);
        assert!(!target.is_strong());
    }

    #[test]
    fn clear_insert_session_only_removes_matching_owner() {
        let state = ShortcutGlobalState::new();
        begin_insert_session(
            &state,
            InsertSessionOwner::DirectInsert,
            Some(InsertTargetIdentity {
                key: "window:0x123".to_string(),
                strength: InsertTargetStrength::Strong,
            }),
        )
        .expect("begin_insert_session should succeed");

        clear_insert_session(&state, InsertSessionOwner::MainWindow)
            .expect("clear_insert_session should succeed");
        assert_eq!(
            active_insert_session(&state)
                .expect("active_insert_session should succeed")
                .map(|session| session.owner),
            Some(InsertSessionOwner::DirectInsert)
        );

        clear_insert_session(&state, InsertSessionOwner::DirectInsert)
            .expect("clear_insert_session should succeed");
        assert!(active_insert_session(&state)
            .expect("active_insert_session should succeed")
            .is_none());
    }

    #[test]
    fn end_main_window_input_flow_clears_session_and_visibility() {
        let state = ShortcutGlobalState::new();
        begin_insert_session(
            &state,
            InsertSessionOwner::MainWindow,
            Some(InsertTargetIdentity {
                key: "window:0x123".to_string(),
                strength: InsertTargetStrength::Strong,
            }),
        )
        .expect("begin_insert_session should succeed");
        set_main_window_visibility(&state, true).expect("visibility update should succeed");

        end_main_window_input_flow(&state).expect("main window flow cleanup should succeed");

        assert!(active_insert_session(&state)
            .expect("active_insert_session should succeed")
            .is_none());
        assert!(!*state
            .is_window_visible
            .lock()
            .expect("visibility lock should succeed"));
    }

    #[test]
    fn activate_main_window_input_flow_rolls_back_when_window_activation_fails() {
        let state = ShortcutGlobalState::new();

        let error = activate_main_window_input_flow(
            &state,
            Some(InsertTargetIdentity {
                key: "window:0x123".to_string(),
                strength: InsertTargetStrength::Strong,
            }),
            || Err("boom".to_string()),
        )
        .expect_err("window activation failure should bubble up");

        assert_eq!(error, "boom");
        assert!(active_insert_session(&state)
            .expect("active_insert_session should succeed")
            .is_none());
        assert!(!*state
            .is_window_visible
            .lock()
            .expect("visibility lock should succeed"));
    }

    #[cfg(not(windows))]
    #[test]
    fn non_windows_focus_checks_require_previous_window_handle() {
        let state = ShortcutGlobalState::new();
        assert!(
            !has_previous_window_focus(&state),
            "non-windows focus check must not pass without a previous target handle"
        );
        assert!(
            !is_focus_confirmation_supported(&state),
            "focus confirmation should not be supported without a previous target handle"
        );
    }

    #[cfg(not(windows))]
    #[test]
    fn non_windows_focus_checks_reject_blank_previous_window_handle() {
        let state = ShortcutGlobalState::new();
        *state.previous_window.lock().expect("lock should succeed") = Some(ForegroundWindowInfo {
            window_title: Some("test".to_string()),
            process_name: Some("PID: 1".to_string()),
            window_handle: Some("   ".to_string()),
            focus_handle: None,
        });

        assert!(
            !has_previous_window_focus(&state),
            "blank handle must never be treated as focused"
        );
        assert!(
            !is_focus_confirmation_supported(&state),
            "blank handle must never enable focus confirmation"
        );
    }

    #[cfg(windows)]
    #[test]
    fn image_clipboard_roundtrip_for_file_list() {
        let _clipboard_guard = clipboard_test_lock();
        use std::fs;
        use tempfile::tempdir;

        let dir = tempdir().expect("temp dir");
        let image_path = dir.path().join("roundtrip.png");
        fs::write(&image_path, b"not-a-real-image-but-valid-file").expect("write test file");

        let path_str = image_path.to_string_lossy().to_string();
        retry_clipboard_result(12, 30, || {
            copy_image_to_clipboard_with_mode(&path_str).map(|_| ())
        })
        .expect("copy image to clipboard");

        let mut files = Vec::<String>::new();
        let count = retry_clipboard_result(12, 30, || {
            let _open_guard = clipboard_win::Clipboard::new_attempts(10)
                .map_err(|error| format!("open clipboard: {}", error))?;

            if !clipboard_win::raw::is_format_avail(clipboard_win::formats::CF_HDROP) {
                return Err("CF_HDROP is not available yet".to_string());
            }

            let mut current_files = Vec::<String>::new();
            let current_count = clipboard_win::raw::get_file_list(&mut current_files)
                .map_err(|error| format!("read file list: {:?}", error))?;
            files = current_files;
            Ok(current_count)
        })
        .expect("read file list");
        assert!(count >= 1);
        assert!(files[0].to_ascii_lowercase().contains("roundtrip.png"));
    }

    #[cfg(windows)]
    #[test]
    fn file_list_write_clears_stale_unicode_text_format() {
        let _clipboard_guard = clipboard_test_lock();
        use std::fs;
        use tempfile::tempdir;

        let dir = tempdir().expect("temp dir");
        let media_path = dir.path().join("roundtrip.mp4");
        fs::write(&media_path, b"not-a-real-video-but-valid-file").expect("write test file");
        let path_str = media_path.to_string_lossy().to_string();

        retry_clipboard_result(12, 30, || {
            let _open_guard = clipboard_win::Clipboard::new_attempts(10)
                .map_err(|error| format!("open clipboard: {}", error))?;
            clipboard_win::set_clipboard_string("stale-text")
                .map_err(|error| format!("seed stale unicode text: {}", error))
        })
        .expect("seed stale unicode text");

        retry_clipboard_result(12, 30, || {
            copy_file_path_to_file_list_clipboard_windows(&path_str)
        })
        .expect("copy file list to clipboard");

        retry_clipboard_result(12, 30, || {
            let _open_guard = clipboard_win::Clipboard::new_attempts(10)
                .map_err(|error| format!("open clipboard: {}", error))?;

            if !clipboard_win::raw::is_format_avail(clipboard_win::formats::CF_HDROP) {
                return Err("CF_HDROP is not available yet".to_string());
            }

            if clipboard_win::raw::is_format_avail(clipboard_win::formats::CF_UNICODETEXT) {
                return Err("CF_UNICODETEXT should be cleared when writing CF_HDROP".to_string());
            }

            Ok(())
        })
        .expect("verify file-list write clears stale unicode text format");
    }

    // -----------------------------------------------------------------------
    // plan_insert_sequence tests
    // -----------------------------------------------------------------------

    #[test]
    fn plan_insert_sequence_empty_input() {
        let steps = plan_insert_sequence(&[], false);
        assert!(steps.is_empty());
    }

    #[test]
    fn plan_insert_sequence_single_text() {
        let parts = [InsertPart::Text("hello".to_string())];
        let steps = plan_insert_sequence(&parts, false);
        assert_eq!(steps.len(), 1);
        assert_eq!(
            steps[0],
            InsertStep::Paste {
                part: InsertPart::Text("hello".to_string()),
                part_index: 1,
            }
        );
    }

    #[test]
    fn plan_insert_sequence_consecutive_text_parts_are_merged() {
        let parts = [
            InsertPart::Text("hello".to_string()),
            InsertPart::Text("world".to_string()),
        ];
        let steps = plan_insert_sequence(&parts, false);
        assert_eq!(steps.len(), 1);
        match &steps[0] {
            InsertStep::Paste { part, part_index } => {
                assert_eq!(*part_index, 1);
                match part {
                    InsertPart::Text(merged) => assert_eq!(merged, "helloworld"),
                    _ => panic!("expected Text part"),
                }
            }
            InsertStep::Skip { .. } => panic!("expected Paste step"),
        }
    }

    #[test]
    fn plan_insert_sequence_consecutive_text_parts_merged_with_space() {
        let parts = [
            InsertPart::Text("hello".to_string()),
            InsertPart::Text("world".to_string()),
        ];
        let steps = plan_insert_sequence(&parts, true);
        assert_eq!(steps.len(), 1);
        match &steps[0] {
            InsertStep::Paste { part, part_index } => {
                assert_eq!(*part_index, 1);
                match part {
                    InsertPart::Text(merged) => assert_eq!(merged, "hello world"),
                    _ => panic!("expected Text part"),
                }
            }
            InsertStep::Skip { .. } => panic!("expected Paste step"),
        }
    }

    #[test]
    fn plan_insert_sequence_text_then_image_separates_steps() {
        // Use /dev/null which exists on macOS/Linux — it won't be skipped
        let parts = [
            InsertPart::Text("hello".to_string()),
            InsertPart::ImagePath("/dev/null".to_string()),
        ];
        let steps = plan_insert_sequence(&parts, false);
        assert_eq!(steps.len(), 2);
        // First step: merged text
        match &steps[0] {
            InsertStep::Paste { part_index, .. } => assert_eq!(*part_index, 1),
            InsertStep::Skip { .. } => panic!("expected Paste"),
        }
        // Second step: image
        match &steps[1] {
            InsertStep::Paste { part_index, .. } => assert_eq!(*part_index, 2),
            InsertStep::Skip { .. } => panic!("expected Paste"),
        }
    }

    #[test]
    fn plan_insert_sequence_image_then_text_separates_steps() {
        let parts = [
            InsertPart::ImagePath("/dev/null".to_string()),
            InsertPart::Text("hello".to_string()),
        ];
        let steps = plan_insert_sequence(&parts, false);
        assert_eq!(steps.len(), 2);
        match &steps[0] {
            InsertStep::Paste { part_index, .. } => assert_eq!(*part_index, 1),
            InsertStep::Skip { .. } => panic!("expected Paste"),
        }
        match &steps[1] {
            InsertStep::Paste { part_index, .. } => assert_eq!(*part_index, 2),
            InsertStep::Skip { .. } => panic!("expected Paste"),
        }
    }

    #[test]
    fn plan_insert_sequence_text_image_text_produces_three_steps() {
        let parts = [
            InsertPart::Text("a".to_string()),
            InsertPart::ImagePath("/dev/null".to_string()),
            InsertPart::Text("b".to_string()),
        ];
        let steps = plan_insert_sequence(&parts, false);
        assert_eq!(steps.len(), 3);
    }

    #[test]
    fn plan_insert_sequence_skips_unavailable_image() {
        let parts = [
            InsertPart::Text("before".to_string()),
            InsertPart::ImagePath("/nonexistent/image.png".to_string()),
            InsertPart::Text("after".to_string()),
        ];
        let steps = plan_insert_sequence(&parts, false);
        // The image path doesn't exist on disk, so detect_skippable_media_payload_error
        // should flag it and should_skip_insert_part_copy_error should return true.
        // Expected: [Paste(text="before"), Skip(image), Paste(text="after")]
        assert!(steps.len() >= 2, "expected at least 2 steps, got {:?}", steps);
        let skip_steps: Vec<&InsertStep> = steps.iter().filter(|s| matches!(s, InsertStep::Skip { .. })).collect();
        assert!(!skip_steps.is_empty(), "expected at least one Skip step, got {:?}", steps);
    }

    #[test]
    fn plan_insert_sequence_skips_unavailable_video() {
        let parts = [InsertPart::VideoPath("/nonexistent/video.mp4".to_string())];
        let steps = plan_insert_sequence(&parts, false);
        // Video path doesn't exist on disk — should be skipped
        assert_eq!(steps.len(), 1, "expected 1 step, got {:?}", steps);
        match &steps[0] {
            InsertStep::Skip { part_index } => assert_eq!(*part_index, 1),
            InsertStep::Paste { .. } => panic!("expected Skip for unavailable video"),
        }
    }

    #[test]
    fn plan_insert_sequence_skips_unavailable_audio() {
        let parts = [InsertPart::AudioPath("/nonexistent/audio.mp3".to_string())];
        let steps = plan_insert_sequence(&parts, false);
        assert_eq!(steps.len(), 1, "expected 1 step, got {:?}", steps);
        match &steps[0] {
            InsertStep::Skip { part_index } => assert_eq!(*part_index, 1),
            InsertStep::Paste { .. } => panic!("expected Skip for unavailable audio"),
        }
    }

    #[test]
    fn plan_insert_sequence_all_skipped_media() {
        let parts = [
            InsertPart::ImagePath("/nonexistent/a.png".to_string()),
            InsertPart::VideoPath("/nonexistent/b.mp4".to_string()),
        ];
        let steps = plan_insert_sequence(&parts, false);
        assert_eq!(steps.len(), 2);
        assert!(steps.iter().all(|s| matches!(s, InsertStep::Skip { .. })));
    }

    #[test]
    fn plan_insert_sequence_flushes_pending_text_before_skip() {
        // Text → unavailable image: text should be flushed as a Paste step before the Skip
        let parts = [
            InsertPart::Text("hello".to_string()),
            InsertPart::ImagePath("/nonexistent/img.png".to_string()),
        ];
        let steps = plan_insert_sequence(&parts, false);
        assert_eq!(steps.len(), 2);
        match &steps[0] {
            InsertStep::Paste { part_index, .. } => assert_eq!(*part_index, 1),
            InsertStep::Skip { .. } => panic!("expected Paste for text"),
        }
        match &steps[1] {
            InsertStep::Skip { part_index } => assert_eq!(*part_index, 2),
            InsertStep::Paste { .. } => panic!("expected Skip for unavailable image"),
        }
    }

    #[test]
    fn plan_insert_sequence_trailing_text_is_flushed() {
        let parts = [
            InsertPart::ImagePath("/dev/null".to_string()),
            InsertPart::Text("trailing".to_string()),
        ];
        let steps = plan_insert_sequence(&parts, false);
        assert_eq!(steps.len(), 2);
        match &steps[1] {
            InsertStep::Paste { part_index, part } => {
                assert_eq!(*part_index, 2);
                match part {
                    InsertPart::Text(t) => assert_eq!(t, "trailing"),
                    _ => panic!("expected Text part"),
                }
            }
            InsertStep::Skip { .. } => panic!("expected Paste for trailing text"),
        }
    }

    #[test]
    fn plan_insert_sequence_mixed_text_image_text_with_skip() {
        let parts = [
            InsertPart::Text("a".to_string()),
            InsertPart::Text("b".to_string()),
            InsertPart::ImagePath("/nonexistent/img.png".to_string()),
            InsertPart::Text("c".to_string()),
        ];
        let steps = plan_insert_sequence(&parts, false);
        // Expected: [Paste("ab"), Skip(3), Paste("c")]
        assert_eq!(steps.len(), 3);
        match &steps[0] {
            InsertStep::Paste { part_index, .. } => assert_eq!(*part_index, 1),
            InsertStep::Skip { .. } => panic!("expected Paste"),
        }
        match &steps[1] {
            InsertStep::Skip { part_index } => assert_eq!(*part_index, 3),
            InsertStep::Paste { .. } => panic!("expected Skip"),
        }
        match &steps[2] {
            InsertStep::Paste { part_index, .. } => assert_eq!(*part_index, 4),
            InsertStep::Skip { .. } => panic!("expected Paste"),
        }
    }
}
