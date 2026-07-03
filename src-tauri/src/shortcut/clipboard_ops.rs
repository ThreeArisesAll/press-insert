use crate::shortcut::types::{ClipboardWriteMode, InsertPart};
use crate::ErrorContext;
use tauri::{AppHandle, Runtime};

pub fn copy_to_clipboard_internal(text: &str) -> Result<(), String> {
    let mut clipboard = arboard::Clipboard::new().context("Failed to access clipboard")?;

    clipboard
        .set_text(text)
        .context("Failed to set clipboard text")?;

    Ok(())
}

#[cfg_attr(not(test), allow(dead_code))]
pub(crate) fn preferred_clipboard_write_mode(part: &InsertPart) -> ClipboardWriteMode {
    match part {
        InsertPart::Text(_) => ClipboardWriteMode::Text,
        InsertPart::FilePath(_) => ClipboardWriteMode::FileList,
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
        InsertPart::FilePath(path) => copy_media_file_to_clipboard_internal("File", path),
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
                tracing::warn!(error = %error, "macOS native pasteboard fallback to arboard");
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

    let mut clipboard = arboard::Clipboard::new().context("Failed to access clipboard")?;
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

    let canonical_path =
        std::fs::canonicalize(source_path).context("Failed to resolve file path")?;
    let canonical = canonical_path.to_string_lossy().to_string();
    let file_list = [canonical.as_str()];

    let _clipboard =
        clipboard_win::Clipboard::new_attempts(10).context("Failed to open Windows clipboard")?;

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
        InsertPart::FilePath(_) => {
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

pub struct ClipboardMonitoringPauseGuard<R: Runtime> {
    resume_needed: bool,
    log_prefix: String,
    app_handle: AppHandle<R>,
    /// Text content of the clipboard before the insert operation, saved so it
    /// can be restored if the paste fails and the user needs to manually paste
    /// or if the operation should be rolled back.
    saved_clipboard_text: Option<String>,
}

impl<R: Runtime> ClipboardMonitoringPauseGuard<R> {
    pub(crate) fn pause(app_handle: &AppHandle<R>, log_prefix: &str) -> Self {
        use tauri::Manager;
        let mut resume_needed = false;

        // Save the current clipboard text content so it can be restored if
        // the insert operation fails.  Only text is saved — file/image
        // clipboard formats are more complex to round-trip and the common
        // case for insert operations is text.
        let saved_clipboard_text = arboard::Clipboard::new()
            .ok()
            .and_then(|mut cb| cb.get_text().ok());

        if let Some(manager) = app_handle.try_state::<crate::clipboard::ClipboardManager>() {
            if manager.is_running() {
                match manager.stop() {
                    Ok(_) => {
                        resume_needed = true;
                        tracing::debug!(context = log_prefix, "Clipboard monitoring paused");
                    }
                    Err(error) => {
                        tracing::error!(context = log_prefix, error = %error, "Failed to pause clipboard monitoring");
                    }
                }
            }
        } else {
            tracing::warn!(
                context = log_prefix,
                "Clipboard manager unavailable while pausing monitor"
            );
        }

        Self {
            resume_needed,
            log_prefix: log_prefix.to_string(),
            app_handle: app_handle.clone(),
            saved_clipboard_text,
        }
    }

    /// Restore the clipboard to its state before `pause()` was called.
    ///
    /// Call this on insert failure paths to give the user back their original
    /// clipboard content.  Only text content is restored; binary formats
    /// (images, file lists) are not round-tripped.
    pub fn restore_clipboard(&mut self) {
        if let Some(text) = &self.saved_clipboard_text {
            if let Ok(mut cb) = arboard::Clipboard::new() {
                if let Err(e) = cb.set_text(text) {
                    tracing::warn!(
                        context = %self.log_prefix,
                        error = %e,
                        "Failed to restore original clipboard text"
                    );
                } else {
                    tracing::debug!(
                        context = %self.log_prefix,
                        "Restored original clipboard text"
                    );
                }
            }
        }
    }
}

impl<R: Runtime> Drop for ClipboardMonitoringPauseGuard<R> {
    fn drop(&mut self) {
        use tauri::Manager;
        if !self.resume_needed {
            return;
        }

        if let Some(manager) = self
            .app_handle
            .try_state::<crate::clipboard::ClipboardManager>()
        {
            manager.sync_last_hash_with_clipboard();

            if let Err(error) = manager.start() {
                tracing::error!(context = %self.log_prefix, error = %error, "Failed to resume clipboard monitoring");
            } else {
                tracing::debug!(context = %self.log_prefix, "Clipboard monitoring resumed");
            }
        } else {
            tracing::warn!(context = %self.log_prefix, "Clipboard manager unavailable while resuming monitor");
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
        let error =
            copy_media_file_to_clipboard_internal("Video", "").expect_err("empty path should fail");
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
    // copy_insert_part_to_clipboard_with_mode — error paths
    // -------------------------------------------------------------------

    #[test]
    fn copy_insert_part_rejects_empty_file_path() {
        let part = InsertPart::FilePath("".to_string());
        let error = copy_insert_part_to_clipboard_with_mode(&part)
            .expect_err("empty file path should fail");
        assert!(error.contains("path is empty"));
    }

    #[test]
    fn copy_insert_part_rejects_nonexistent_file() {
        let part = InsertPart::FilePath("/nonexistent/file.mp4".to_string());
        let error =
            copy_insert_part_to_clipboard_with_mode(&part).expect_err("missing file should fail");
        assert!(error.contains("file not found"));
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
    fn file_part_uses_file_list_mode() {
        assert_eq!(
            preferred_clipboard_write_mode(&InsertPart::FilePath("/tmp/img.png".to_string())),
            ClipboardWriteMode::FileList
        );
    }

    #[test]
    fn video_and_audio_parts_use_file_list_mode() {
        assert_eq!(
            preferred_clipboard_write_mode(&InsertPart::FilePath("/tmp/clip.mp4".to_string())),
            ClipboardWriteMode::FileList
        );
        assert_eq!(
            preferred_clipboard_write_mode(&InsertPart::FilePath("/tmp/audio.mp3".to_string())),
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
        let error = canonicalize_clipboard_file_path("").expect_err("empty path should fail");
        assert!(error.contains("File path is empty"));
    }

    #[cfg(not(windows))]
    #[test]
    fn canonicalize_rejects_blank_path() {
        let error = canonicalize_clipboard_file_path("   ").expect_err("blank path should fail");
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

        let result =
            canonicalize_clipboard_file_path(&path).expect("existing file should canonicalize");
        assert!(result.exists(), "canonicalized path should exist");
    }
}
