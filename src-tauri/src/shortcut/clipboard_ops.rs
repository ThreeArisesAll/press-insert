//! Clipboard operations: writing text / images / file-lists and polling for
//! clipboard readiness across platforms.
//!
//! The module provides synchronous write helpers ([`copy_to_clipboard_internal`],
//! [`copy_image_to_clipboard_with_mode`], [`copy_media_file_to_clipboard_internal`])
//! and readiness checkers ([`is_clipboard_ready_for_content`],
//! [`wait_for_insert_part_clipboard_ready`]) used by the insert flow executor.
//! [`ClipboardMonitoringPauseGuard`] is a RAII guard that pauses the clipboard
//! watcher while the app owns the clipboard during an insert.

use crate::shortcut::types::{ClipboardWriteMode, InsertPart};
use crate::ErrorContext;
use tauri::AppHandle;

pub fn copy_to_clipboard_internal(text: &str) -> Result<(), String> {
    let mut clipboard =
        arboard::Clipboard::new().context("Failed to access clipboard")?;

    clipboard
        .set_text(text)
        .context("Failed to set clipboard text")?;

    Ok(())
}

#[cfg_attr(not(test), allow(dead_code))]
pub(crate) fn preferred_clipboard_write_mode(part: &InsertPart) -> ClipboardWriteMode {
    match part {
        InsertPart::Text(_) => ClipboardWriteMode::Text,
        InsertPart::ImagePath(_) => ClipboardWriteMode::ImageData,
        InsertPart::VideoPath(_) | InsertPart::AudioPath(_) => ClipboardWriteMode::FileList,
    }
}

pub(crate) fn copy_image_to_clipboard_with_mode(
    image_path: &str,
) -> Result<ClipboardWriteMode, String> {
    if image_path.trim().is_empty() {
        return Err("Image path is empty".to_string());
    }

    let path = std::path::Path::new(image_path);
    if !path.exists() {
        return Err(format!("Image file not found: {}", image_path));
    }

    use std::borrow::Cow;

    let image_result = (|| -> Result<(), String> {
        let image = image::ImageReader::open(path)
            .context("Failed to open image file")?
            .decode()
            .context("Failed to decode image file")?;

        let width = image.width();
        let height = image.height();
        if width == 0 || height == 0 {
            return Err("Image has invalid dimensions".to_string());
        }

        let rgba = image.to_rgba8();
        let mut clipboard =
            arboard::Clipboard::new().context("Failed to access clipboard")?;
        clipboard
            .set_image(arboard::ImageData {
                width: width as usize,
                height: height as usize,
                bytes: Cow::Owned(rgba.into_raw()),
            })
            .context("Failed to set clipboard image")?;
        Ok(())
    })();

    match image_result {
        Ok(()) => Ok(ClipboardWriteMode::ImageData),
        Err(error) => {
            eprintln!(
                "[copy_image_to_clipboard_internal] Falling back to file-list clipboard: {}",
                error
            );

            #[cfg(windows)]
            copy_file_path_to_file_list_clipboard_windows(image_path)?;

            #[cfg(not(windows))]
            copy_file_path_to_file_list_clipboard_cross_platform(image_path)?;

            Ok(ClipboardWriteMode::FileList)
        }
    }
}

pub(crate) fn copy_media_file_to_clipboard_internal(
    media_type: &str,
    file_path: &str,
) -> Result<ClipboardWriteMode, String> {
    if file_path.trim().is_empty() {
        return Err(format!("{} path is empty", media_type));
    }

    let path = std::path::Path::new(file_path);
    if !path.exists() {
        return Err(format!("{} file not found: {}", media_type, file_path));
    }

    #[cfg(windows)]
    {
        copy_file_path_to_file_list_clipboard_windows(file_path)?;
        Ok(ClipboardWriteMode::FileList)
    }

    #[cfg(not(windows))]
    {
        copy_file_path_to_file_list_clipboard_cross_platform(file_path)?;
        Ok(ClipboardWriteMode::FileList)
    }
}

pub(crate) fn copy_insert_part_to_clipboard_with_mode(
    part: &InsertPart,
) -> Result<ClipboardWriteMode, String> {
    match part {
        InsertPart::Text(text) => {
            copy_to_clipboard_internal(text)?;
            Ok(ClipboardWriteMode::Text)
        }
        InsertPart::ImagePath(path) => copy_image_to_clipboard_with_mode(path),
        InsertPart::VideoPath(path) => copy_media_file_to_clipboard_internal("Video", path),
        InsertPart::AudioPath(path) => copy_media_file_to_clipboard_internal("Audio", path),
    }
}

#[cfg(not(windows))]
fn copy_file_path_to_file_list_clipboard_cross_platform(file_path: &str) -> Result<(), String> {
    let canonical_path = canonicalize_clipboard_file_path(file_path)?;

    #[cfg(target_os = "macos")]
    {
        match copy_file_path_to_file_list_clipboard_macos_native(&canonical_path) {
            Ok(()) => return Ok(()),
            Err(error) => {
                eprintln!(
                    "[copy_file_path_to_file_list_clipboard_cross_platform] macOS native pasteboard fallback to arboard: {}",
                    error
                );
            }
        }
    }

    copy_file_path_to_file_list_clipboard_arboard(&canonical_path)
}

#[cfg(not(windows))]
fn canonicalize_clipboard_file_path(file_path: &str) -> Result<std::path::PathBuf, String> {
    if file_path.trim().is_empty() {
        return Err("File path is empty".to_string());
    }

    let source_path = std::path::Path::new(file_path);
    if !source_path.exists() {
        return Err(format!("File not found: {}", file_path));
    }

    std::fs::canonicalize(source_path).context("Failed to resolve file path")
}

#[cfg(not(windows))]
fn copy_file_path_to_file_list_clipboard_arboard(
    canonical_path: &std::path::PathBuf,
) -> Result<(), String> {
    let file_list = [canonical_path];

    let mut clipboard =
        arboard::Clipboard::new().context("Failed to access clipboard")?;
    clipboard
        .set()
        .file_list(&file_list)
        .context("Failed to set file-list clipboard data")
}

#[cfg(target_os = "macos")]
fn copy_file_path_to_file_list_clipboard_macos_native(
    canonical_path: &std::path::PathBuf,
) -> Result<(), String> {
    use cocoa::base::{id, nil, BOOL, YES};
    use cocoa::foundation::NSString;
    use objc::{class, msg_send, sel, sel_impl};

    let path = canonical_path.to_string_lossy();

    unsafe {
        let pasteboard: id = msg_send![class!(NSPasteboard), generalPasteboard];
        if pasteboard == nil {
            return Err("Failed to access NSPasteboard".to_string());
        }

        let _: id = msg_send![pasteboard, clearContents];

        let ns_path: id = NSString::alloc(nil).init_str(&path);
        let url: id = msg_send![class!(NSURL), fileURLWithPath: ns_path];
        if url == nil {
            return Err("Failed to create NSURL from file path".to_string());
        }

        let urls: id = msg_send![class!(NSArray), arrayWithObject: url];
        if urls == nil {
            return Err("Failed to create NSArray for pasteboard write".to_string());
        }

        let success: BOOL = msg_send![pasteboard, writeObjects: urls];
        if success == YES {
            Ok(())
        } else {
            Err("NSPasteboard writeObjects returned false".to_string())
        }
    }
}

#[cfg(windows)]
pub(crate) fn copy_file_path_to_file_list_clipboard_windows(file_path: &str) -> Result<(), String> {
    use std::path::Path;

    if file_path.trim().is_empty() {
        return Err("File path is empty".to_string());
    }

    let source_path = Path::new(file_path);
    if !source_path.exists() {
        return Err(format!("File not found: {}", file_path));
    }

    let canonical_path = std::fs::canonicalize(source_path)
        .context("Failed to resolve file path")?;
    let canonical = canonical_path.to_string_lossy().to_string();
    let file_list = [canonical.as_str()];

    let _clipboard = clipboard_win::Clipboard::new_attempts(10)
        .context("Failed to open Windows clipboard")?;

    clipboard_win::raw::set_file_list_with(&file_list, clipboard_win::options::DoClear)
        .context("Failed to set CF_HDROP clipboard data")?;

    Ok(())
}

pub(crate) fn is_text_clipboard_ready(expected_text: &str) -> bool {
    if expected_text.is_empty() {
        return false;
    }

    match arboard::Clipboard::new() {
        Ok(mut clipboard) => match clipboard.get_text() {
            Ok(current_text) => current_text == expected_text,
            Err(_) => false,
        },
        Err(_) => false,
    }
}

#[cfg(windows)]
pub(crate) fn is_file_list_clipboard_ready() -> bool {
    use clipboard_win::{raw, Clipboard};

    if Clipboard::new_attempts(3).is_err() {
        return false;
    }

    raw::is_format_avail(clipboard_win::formats::CF_HDROP)
}

#[cfg(target_os = "macos")]
#[allow(unused_imports)]
pub(crate) fn is_file_list_clipboard_ready() -> bool {
    use cocoa::base::{id, nil, BOOL, YES};
    use cocoa::foundation::NSArray;
    use objc::{class, msg_send, sel, sel_impl};

    unsafe {
        let pasteboard: id = msg_send![class!(NSPasteboard), generalPasteboard];
        if pasteboard == nil {
            return false;
        }

        let nsurl_class: id = msg_send![class!(NSURL), class];
        let classes: id = msg_send![class!(NSArray), arrayWithObject: nsurl_class];
        let options: id = msg_send![class!(NSDictionary), dictionary];

        let result: BOOL = msg_send![pasteboard, canReadObjectForClasses: classes options: options];
        result == YES
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
pub(crate) fn is_file_list_clipboard_ready() -> bool {
    true
}

pub(crate) fn is_clipboard_ready_for_insert_part(
    part: &InsertPart,
    use_file_list_clipboard_for_file: bool,
) -> bool {
    match part {
        InsertPart::Text(text) => is_text_clipboard_ready(text),
        InsertPart::ImagePath(_) => {
            if use_file_list_clipboard_for_file {
                return is_file_list_clipboard_ready();
            }

            let image_ready = match arboard::Clipboard::new() {
                Ok(mut clipboard) => match clipboard.get_image() {
                    Ok(image) => image.width > 0 && image.height > 0 && !image.bytes.is_empty(),
                    Err(_) => false,
                },
                Err(_) => false,
            };
            if image_ready {
                return true;
            }
            is_file_list_clipboard_ready()
        }
        InsertPart::VideoPath(_) | InsertPart::AudioPath(_) => is_file_list_clipboard_ready(),
    }
}

#[cfg(test)]
pub(crate) fn is_clipboard_ready_for_content(
    content: &crate::database::Content,
    use_file_list_clipboard_for_file: bool,
) -> bool {
    use crate::shortcut::types::prepare_insert_part_from_content;
    use std::collections::HashMap;

    let template_values = HashMap::new();
    let part = match prepare_insert_part_from_content(content, &template_values) {
        Ok(part) => part,
        Err(_) => return false,
    };
    is_clipboard_ready_for_insert_part(&part, use_file_list_clipboard_for_file)
}

pub(crate) async fn wait_for_insert_part_clipboard_ready(
    part: &InsertPart,
    use_file_list_clipboard_for_file: bool,
    thresholds: crate::shortcut::types::InsertFlowThresholds,
) -> bool {
    wait_for_condition_with_poll(
        thresholds.clipboard_ready_timeout_ms,
        thresholds.clipboard_poll_interval_ms,
        || is_clipboard_ready_for_insert_part(part, use_file_list_clipboard_for_file),
    )
    .await
}

async fn wait_for_condition_with_poll(
    timeout_ms: u64,
    poll_interval_ms: u64,
    mut condition: impl FnMut() -> bool,
) -> bool {
    if condition() {
        return true;
    }

    let started_at = std::time::Instant::now();
    let timeout = std::time::Duration::from_millis(timeout_ms);
    let poll = std::time::Duration::from_millis(poll_interval_ms.max(5));

    while started_at.elapsed() < timeout {
        tokio::time::sleep(poll).await;
        if condition() {
            return true;
        }
    }

    false
}

pub struct ClipboardMonitoringPauseGuard {
    resume_needed: bool,
    log_prefix: String,
    app_handle: AppHandle,
}

impl ClipboardMonitoringPauseGuard {
    pub(crate) fn pause(app_handle: &AppHandle, log_prefix: &str) -> Self {
        use tauri::Manager;
        let mut resume_needed = false;

        if let Some(manager) = app_handle.try_state::<crate::clipboard::ClipboardManager>() {
            if manager.is_running() {
                match manager.stop() {
                    Ok(_) => {
                        resume_needed = true;
                        eprintln!(
                            "{} Clipboard monitoring paused for quick insert",
                            log_prefix
                        );
                    }
                    Err(error) => {
                        eprintln!(
                            "{} Failed to pause clipboard monitoring: {}",
                            log_prefix, error
                        );
                    }
                }
            }
        } else {
            eprintln!(
                "{} Clipboard manager unavailable while pausing monitor: {}",
                log_prefix, "not initialized"
            );
        }

        Self {
            resume_needed,
            log_prefix: log_prefix.to_string(),
            app_handle: app_handle.clone(),
        }
    }
}

impl Drop for ClipboardMonitoringPauseGuard {
    fn drop(&mut self) {
        use tauri::Manager;
        if !self.resume_needed {
            return;
        }

        if let Some(manager) = self.app_handle.try_state::<crate::clipboard::ClipboardManager>() {
            manager.sync_last_hash_with_clipboard();

            if let Err(error) = manager.start() {
                eprintln!(
                    "{} Failed to resume clipboard monitoring: {}",
                    self.log_prefix, error
                );
            } else {
                eprintln!("{} Clipboard monitoring resumed", self.log_prefix);
            }
        } else {
            eprintln!(
                "{} Clipboard manager unavailable while resuming monitor: {}",
                self.log_prefix, "not initialized"
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // -------------------------------------------------------------------
    // copy_media_file_to_clipboard_internal — error paths
    // -------------------------------------------------------------------

    #[test]
    fn copy_media_file_rejects_empty_path() {
        let error = copy_media_file_to_clipboard_internal("Video", "")
            .expect_err("empty path should fail");
        assert!(error.contains("Video path is empty"));
    }

    #[test]
    fn copy_media_file_rejects_blank_path() {
        let error = copy_media_file_to_clipboard_internal("Audio", "   ")
            .expect_err("blank path should fail");
        assert!(error.contains("Audio path is empty"));
    }

    #[test]
    fn copy_media_file_rejects_nonexistent_file() {
        let error = copy_media_file_to_clipboard_internal("Video", "/nonexistent/file.mp4")
            .expect_err("missing file should fail");
        assert!(error.contains("Video file not found"));
    }

    // -------------------------------------------------------------------
    // copy_image_to_clipboard_with_mode — error paths
    // -------------------------------------------------------------------

    #[test]
    fn copy_image_rejects_empty_path() {
        let error = copy_image_to_clipboard_with_mode("")
            .expect_err("empty image path should fail");
        assert!(error.contains("Image path is empty"));
    }

    #[test]
    fn copy_image_rejects_blank_path() {
        let error = copy_image_to_clipboard_with_mode("   ")
            .expect_err("blank image path should fail");
        assert!(error.contains("Image path is empty"));
    }

    #[test]
    fn copy_image_rejects_nonexistent_file() {
        let error = copy_image_to_clipboard_with_mode("/nonexistent/image.png")
            .expect_err("missing image file should fail");
        assert!(error.contains("Image file not found"));
    }

    // -------------------------------------------------------------------
    // copy_insert_part_to_clipboard_with_mode — error paths
    // -------------------------------------------------------------------

    #[test]
    fn copy_insert_part_rejects_empty_image_path() {
        let part = InsertPart::ImagePath("".to_string());
        let error = copy_insert_part_to_clipboard_with_mode(&part)
            .expect_err("empty image path should fail");
        assert!(error.contains("Image path is empty"));
    }

    #[test]
    fn copy_insert_part_rejects_empty_video_path() {
        let part = InsertPart::VideoPath("".to_string());
        let error = copy_insert_part_to_clipboard_with_mode(&part)
            .expect_err("empty video path should fail");
        assert!(error.contains("Video path is empty"));
    }

    #[test]
    fn copy_insert_part_rejects_empty_audio_path() {
        let part = InsertPart::AudioPath("".to_string());
        let error = copy_insert_part_to_clipboard_with_mode(&part)
            .expect_err("empty audio path should fail");
        assert!(error.contains("Audio path is empty"));
    }

    #[test]
    fn copy_insert_part_rejects_nonexistent_video() {
        let part = InsertPart::VideoPath("/nonexistent/clip.mp4".to_string());
        let error = copy_insert_part_to_clipboard_with_mode(&part)
            .expect_err("missing video file should fail");
        assert!(error.contains("Video file not found"));
    }

    #[test]
    fn copy_insert_part_rejects_nonexistent_audio() {
        let part = InsertPart::AudioPath("/nonexistent/audio.mp3".to_string());
        let error = copy_insert_part_to_clipboard_with_mode(&part)
            .expect_err("missing audio file should fail");
        assert!(error.contains("Audio file not found"));
    }

    // -------------------------------------------------------------------
    // preferred_clipboard_write_mode
    // -------------------------------------------------------------------

    #[test]
    fn text_part_uses_text_mode() {
        assert_eq!(
            preferred_clipboard_write_mode(&InsertPart::Text("hello".to_string())),
            ClipboardWriteMode::Text
        );
    }

    #[test]
    fn image_part_uses_image_data_mode() {
        assert_eq!(
            preferred_clipboard_write_mode(&InsertPart::ImagePath("/tmp/img.png".to_string())),
            ClipboardWriteMode::ImageData
        );
    }

    #[test]
    fn video_and_audio_parts_use_file_list_mode() {
        assert_eq!(
            preferred_clipboard_write_mode(&InsertPart::VideoPath("/tmp/clip.mp4".to_string())),
            ClipboardWriteMode::FileList
        );
        assert_eq!(
            preferred_clipboard_write_mode(&InsertPart::AudioPath("/tmp/audio.mp3".to_string())),
            ClipboardWriteMode::FileList
        );
    }

    // -------------------------------------------------------------------
    // is_text_clipboard_ready
    // -------------------------------------------------------------------

    #[test]
    fn is_text_clipboard_ready_returns_false_for_empty_text() {
        // Empty expected text should always return false
        assert!(!is_text_clipboard_ready(""));
    }

    // -------------------------------------------------------------------
    // canonicalize_clipboard_file_path (non-Windows)
    // -------------------------------------------------------------------

    #[cfg(not(windows))]
    #[test]
    fn canonicalize_rejects_empty_path() {
        let error = canonicalize_clipboard_file_path("")
            .expect_err("empty path should fail");
        assert!(error.contains("File path is empty"));
    }

    #[cfg(not(windows))]
    #[test]
    fn canonicalize_rejects_blank_path() {
        let error = canonicalize_clipboard_file_path("   ")
            .expect_err("blank path should fail");
        assert!(error.contains("File path is empty"));
    }

    #[cfg(not(windows))]
    #[test]
    fn canonicalize_rejects_nonexistent_path() {
        let error = canonicalize_clipboard_file_path("/nonexistent/file.txt")
            .expect_err("missing file should fail");
        assert!(error.contains("File not found"));
    }

    #[cfg(not(windows))]
    #[test]
    fn canonicalize_resolves_existing_file() {
        use std::fs;
        use tempfile::NamedTempFile;

        let temp = NamedTempFile::new().expect("temp file creation");
        let _ = fs::write(temp.path(), b"test content");
        let path = temp.path().to_string_lossy().to_string();

        let result = canonicalize_clipboard_file_path(&path)
            .expect("existing file should canonicalize");
        assert!(result.exists(), "canonicalized path should exist");
    }
}
