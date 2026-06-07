//! Shared types, enums, constants, and helper functions for the shortcut module.
//!
//! Key types:
//! * [`InsertPart`] — a paste-able content unit (text, image, video, or audio).
//! * [`FocusAnchorRect`] / [`FocusAnchorContext`] — window-geometry data for
//!   positioning the quick-insert popup near the cursor.
//! * [`InsertFlowThresholds`] — timeout and interval constants, split by text
//!   vs. image flows, for clipboard polling and focus confirmation.
//! * [`PasteHotkeyMode`] — Standard (Ctrl+V) or Ctrl+Shift+V paste.
//! * [`CopyPasteResult`] — outcome payload returned to the frontend after a
//!   copy-and-paste operation.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use tauri::AppHandle;

pub(crate) const APP_WINDOW_TITLE_SUBSTR: &str = "press insert";
pub(crate) const PASTE_HOTKEY_MODE_SETTING_KEY: &str = "pi_paste_hotkey_mode";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FocusAnchorRect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FocusAnchorContext {
    pub anchor: FocusAnchorRect,
    pub monitor_work_area: FocusAnchorRect,
}

#[cfg(test)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InsertCapabilityDiagnostics {
    pub platform: String,
    pub runtime_context: String,
    pub confirmation_scope: String,
    pub window_confirmation_available: bool,
    pub direct_insert_listener_ready: bool,
    pub direct_insert_listener_mode: String,
    pub paste_hotkey_mode: String,
    pub paste_hotkey_label: String,
    pub summary: String,
    pub details: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CopyPasteResult {
    pub success: bool,
    pub message: String,
    pub needs_manual_paste: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PasteHotkeyMode {
    Standard,
    CtrlShiftV,
}

impl PasteHotkeyMode {
    pub(crate) fn from_setting_value(value: Option<&str>) -> Self {
        match value.map(str::trim).filter(|value| !value.is_empty()) {
            Some(value) if value.eq_ignore_ascii_case("ctrl-shift-v") => Self::CtrlShiftV,
            _ => Self::Standard,
        }
    }

    #[cfg(test)]
    pub(crate) fn as_setting_value(self) -> &'static str {
        match self {
            Self::Standard => "ctrl-v",
            Self::CtrlShiftV => "ctrl-shift-v",
        }
    }

    #[allow(dead_code)]
    pub(crate) fn setting_label(self) -> &'static str {
        match self {
            Self::Standard => "Ctrl+V",
            Self::CtrlShiftV => "Ctrl+Shift+V",
        }
    }

    #[cfg(windows)]
    pub(crate) fn effective_paste_label(self) -> &'static str {
        self.setting_label()
    }

    #[cfg(target_os = "macos")]
    pub(crate) fn effective_paste_label(self) -> &'static str {
        match self {
            Self::Standard => "Cmd+V",
            Self::CtrlShiftV => "Cmd+Shift+Option+V",
        }
    }

    #[cfg(not(any(windows, target_os = "macos")))]
    pub(crate) fn effective_paste_label(self) -> &'static str {
        let _ = self;
        "paste shortcut"
    }
}

pub(crate) fn load_paste_hotkey_mode_from_db(app_handle: &AppHandle) -> PasteHotkeyMode {
    let raw_value = crate::database::with_database(app_handle, |db| {
        db.get_setting(PASTE_HOTKEY_MODE_SETTING_KEY)
            .map_err(|error| error.to_string())
    })
    .ok()
    .flatten();

    PasteHotkeyMode::from_setting_value(raw_value.as_deref())
}

pub(crate) fn detect_insert_runtime_context() -> &'static str {
    #[cfg(windows)]
    {
        "windows"
    }

    #[cfg(target_os = "macos")]
    {
        "macos"
    }

    #[cfg(not(any(windows, target_os = "macos")))]
    {
        "unsupported"
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InsertPartInput {
    pub kind: String,
    pub text: Option<String>,
    pub image_path: Option<String>,
    pub video_path: Option<String>,
    pub audio_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum InsertPart {
    Text(String),
    ImagePath(String),
    VideoPath(String),
    AudioPath(String),
}

impl InsertPart {
    pub fn is_file(&self) -> bool {
        matches!(
            self,
            InsertPart::ImagePath(_) | InsertPart::VideoPath(_) | InsertPart::AudioPath(_)
        )
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ClipboardWriteMode {
    Text,
    ImageData,
    FileList,
}

impl ClipboardWriteMode {
    pub(crate) fn uses_file_list_readiness(self) -> bool {
        matches!(self, Self::FileList)
    }
}

#[derive(Debug, Clone, Copy)]
pub struct InsertFlowThresholds {
    pub clipboard_ready_timeout_ms: u64,
    pub clipboard_poll_interval_ms: u64,
    pub focus_confirm_timeout_ms: u64,
    pub focus_poll_interval_ms: u64,
    pub focus_unconfirmable_wait_ms: u64,
    pub image_focus_stability_timeout_ms: u64,
    pub post_paste_restore_delay_ms: u64,
}

pub const IMAGE_CLIPBOARD_READY_TIMEOUT_MS: u64 = 420;
pub const IMAGE_CLIPBOARD_POLL_INTERVAL_MS: u64 = 40;
pub const IMAGE_FOCUS_CONFIRM_TIMEOUT_MS: u64 = 1250;
pub const IMAGE_FOCUS_POLL_INTERVAL_MS: u64 = 60;
pub const IMAGE_FOCUS_UNCONFIRMABLE_WAIT_MS: u64 = 320;
pub const IMAGE_FOCUS_STABILITY_TIMEOUT_MS: u64 = 260;
pub const IMAGE_POST_PASTE_RESTORE_DELAY_MS: u64 = 120;

pub const TEXT_CLIPBOARD_READY_TIMEOUT_MS: u64 = 120;
pub const TEXT_CLIPBOARD_POLL_INTERVAL_MS: u64 = 20;
pub const TEXT_FOCUS_CONFIRM_TIMEOUT_MS: u64 = 520;
pub const TEXT_FOCUS_POLL_INTERVAL_MS: u64 = 35;
pub const TEXT_FOCUS_UNCONFIRMABLE_WAIT_MS: u64 = 110;
pub const TEXT_FOCUS_STABILITY_TIMEOUT_MS: u64 = 0;
pub const TEXT_POST_PASTE_RESTORE_DELAY_MS: u64 = 60;

pub const INTER_PART_FILE_DELAY_MS: u64 = 140;
pub const INTER_PART_TEXT_DELAY_MS: u64 = 80;

pub const COMBO_AOT_HIDE_WAIT_MS: u64 = 150;
pub const COMBO_FOCUS_STABILIZE_WAIT_MS: u64 = 100;
pub const COMBO_TRANSITION_WAIT_MS: u64 = 100;

pub fn get_insert_flow_thresholds(is_image_content: bool) -> InsertFlowThresholds {
    InsertFlowThresholds {
        clipboard_ready_timeout_ms: if is_image_content {
            IMAGE_CLIPBOARD_READY_TIMEOUT_MS
        } else {
            TEXT_CLIPBOARD_READY_TIMEOUT_MS
        },
        clipboard_poll_interval_ms: if is_image_content {
            IMAGE_CLIPBOARD_POLL_INTERVAL_MS
        } else {
            TEXT_CLIPBOARD_POLL_INTERVAL_MS
        },
        focus_confirm_timeout_ms: if is_image_content {
            IMAGE_FOCUS_CONFIRM_TIMEOUT_MS
        } else {
            TEXT_FOCUS_CONFIRM_TIMEOUT_MS
        },
        focus_poll_interval_ms: if is_image_content {
            IMAGE_FOCUS_POLL_INTERVAL_MS
        } else {
            TEXT_FOCUS_POLL_INTERVAL_MS
        },
        focus_unconfirmable_wait_ms: if is_image_content {
            IMAGE_FOCUS_UNCONFIRMABLE_WAIT_MS
        } else {
            TEXT_FOCUS_UNCONFIRMABLE_WAIT_MS
        },
        image_focus_stability_timeout_ms: if is_image_content {
            IMAGE_FOCUS_STABILITY_TIMEOUT_MS
        } else {
            TEXT_FOCUS_STABILITY_TIMEOUT_MS
        },
        post_paste_restore_delay_ms: if is_image_content {
            IMAGE_POST_PASTE_RESTORE_DELAY_MS
        } else {
            TEXT_POST_PASTE_RESTORE_DELAY_MS
        },
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InsertFlowKind {
    Single,
    Combo,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct FocusRestorePlan {
    pub transition_wait_ms: u64,
    pub restore_focus_after_transition: bool,
    pub post_restore_wait_ms: u64,
    pub restore_focus_for_file_payload: bool,
}

#[derive(Clone, Copy)]
pub(crate) struct FocusPreparationOptions<'a> {
    pub unsupported_focus_log: Option<&'a str>,
    pub unconfirmed_focus_log: &'a str,
    pub stability_timeout_log: Option<&'a str>,
    pub focus_stage_name: Option<&'a str>,
}

pub(crate) fn is_media_path_unavailable_error(error: &str) -> bool {
    error.contains("path is empty")
        || error.contains("no image path")
        || error.contains("no video path")
        || error.contains("no audio path")
        || error.contains("file not found")
        || error.contains("Failed to resolve file path")
}

pub(crate) fn should_skip_media_prepare_error(
    content_type: crate::database::ContentType,
    error: &str,
) -> bool {
    content_type.is_media() && is_media_path_unavailable_error(error)
}

pub(crate) fn should_skip_insert_part_copy_error(part: &InsertPart, error: &str) -> bool {
    part.is_file() && is_media_path_unavailable_error(error)
}

pub(crate) fn build_insert_success_result() -> CopyPasteResult {
    CopyPasteResult {
        success: true,
        message: "Content inserted successfully".to_string(),
        needs_manual_paste: false,
    }
}

pub(crate) fn build_manual_paste_result(message: String) -> CopyPasteResult {
    CopyPasteResult {
        success: false,
        message,
        needs_manual_paste: true,
    }
}

pub(crate) fn render_template_text(
    text: &str,
    template_values: &HashMap<String, String>,
) -> Result<String, String> {
    crate::template::render_text(text, template_values)
        .map_err(|error| format!("Template rendering failed: {}", error))
}

pub(crate) fn prepare_insert_part_from_content(
    content: &crate::database::Content,
    template_values: &HashMap<String, String>,
) -> Result<InsertPart, String> {
    use crate::database::ContentType;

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

pub(crate) fn prepare_combo_insert_parts(
    text: Option<String>,
    parts: Option<Vec<InsertPartInput>>,
    template_values: &HashMap<String, String>,
) -> Result<Vec<InsertPart>, String> {
    let capacity = parts.as_ref().map_or(0, |v| v.len());
    let mut sequence_parts = Vec::with_capacity(capacity);

    if let Some(parts) = parts {
        for part in parts {
            if let Some(insert_part) = prepare_insert_part_from_combo_input(part, template_values)?
            {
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

pub(crate) fn detect_skippable_media_payload_error(part: &InsertPart) -> Option<String> {
    match part {
        InsertPart::ImagePath(path) => detect_skippable_file_media_error("Image", path),
        InsertPart::VideoPath(path) => detect_skippable_file_media_error("Video", path),
        InsertPart::AudioPath(path) => detect_skippable_file_media_error("Audio", path),
        InsertPart::Text(_) => None,
    }
}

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

#[cfg(test)]
pub(crate) fn build_insert_capability_diagnostics(
    platform: &str,
    runtime_context: &str,
    confirmation_scope: &str,
    window_confirmation_available: bool,
    direct_insert_listener: crate::pi_trigger::DirectInsertListenerStatus,
    paste_hotkey_mode: PasteHotkeyMode,
) -> InsertCapabilityDiagnostics {
    let summary = match (platform, confirmation_scope) {
        ("windows", "window") => {
            "Windows currently uses native window handles for window-level focus confirmation."
        }
        ("macos", "window") => {
            "macOS currently confirms both the frontmost application and the focused window title."
        }
        ("macos", "application") => {
            "macOS currently confirms the frontmost application, but not a focused window title."
        }
        ("unsupported", "limited") => {
            "This platform is unsupported and is running in a limited insertion-confirmation mode."
        }
        _ => "This platform is currently using a limited insertion-confirmation path.",
    }
    .to_string();

    let mut details = Vec::new();
    match (platform, confirmation_scope) {
        ("macos", "window") => {
            details.push(
                "Accessibility-backed window title enrichment is available, so Direct Insert can distinguish the target window more precisely.".to_string(),
            );
        }
        ("macos", "application") => {
            details.push(
                "Grant macOS Accessibility if you want focused-window title confirmation instead of application-level confirmation.".to_string(),
            );
        }
        ("unsupported", "limited") => {
            details.push(
                "This platform is outside the supported Windows/macOS surface, so insertion confirmation is intentionally limited.".to_string(),
            );
        }
        _ => {}
    }

    if direct_insert_listener.ready {
        details.push(format!(
            "Direct Insert trigger listener is active in `{}` mode.",
            direct_insert_listener.mode
        ));
    } else {
        details.push(
            "Direct Insert trigger listener is not ready. If *-/=- does not fire globally, review platform permissions and restart the app."
                .to_string(),
        );
    }

    if let Some(detail) = direct_insert_listener.detail {
        details.push(detail);
    }

    details.push(format!(
        "Paste shortcut is currently set to `{}`.",
        paste_hotkey_mode.setting_label()
    ));

    #[cfg(target_os = "macos")]
    if paste_hotkey_mode == PasteHotkeyMode::CtrlShiftV {
        details.push(
            "The Ctrl+Shift+V compatibility shortcut maps to Cmd+Shift+Option+V (Paste and Match Style) on macOS.".to_string(),
        );
    }

    InsertCapabilityDiagnostics {
        platform: platform.to_string(),
        runtime_context: runtime_context.to_string(),
        confirmation_scope: confirmation_scope.to_string(),
        window_confirmation_available,
        direct_insert_listener_ready: direct_insert_listener.ready,
        direct_insert_listener_mode: direct_insert_listener.mode,
        paste_hotkey_mode: paste_hotkey_mode.as_setting_value().to_string(),
        paste_hotkey_label: paste_hotkey_mode.effective_paste_label().to_string(),
        summary,
        details,
    }
}

#[cfg(test)]
mod tests;
