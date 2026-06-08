//! Clipboard history monitoring module.
//!
//! This module is split into several sub-modules following the single-responsibility
//! principle:
//!
//! | Module | Responsibility |
//! |---|---|
//! | [`content`] | ClipboardContent enum, format-detection constants, size/signature helpers |
//! | [`image`] | PNG encoding / decoding / dimension validation |
//! | [`monitor`] | MonitorCadence adaptive sleep interval |
//! | [`persistence`] | Disk + database persistence for clipboard entries |
//! | [`manager`] | ClipboardManager lifecycle, content reading, platform monitoring |
//! | [`manager::core`] | ClipboardManager struct, lifecycle, content dedup, content selection, cross-platform reading |
//! | [`manager::macos`] | macOS-specific monitoring loop, pasteboard reading, GIF detection |
//! | [`manager::windows`] | Windows-specific monitoring loop, image fallback readers, HDROP file reading |

pub mod content;
pub mod image;
pub mod manager;
pub mod monitor;
pub mod persistence;

// Re-export the primary public API
pub use content::ClipboardContent;
pub use manager::ClipboardManager;

use tauri::{AppHandle, Manager, State};
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
use crate::ErrorContext;

/// Initialize the clipboard manager as Tauri managed state.
pub fn init_clipboard_manager(app_handle: &AppHandle) {
    if app_handle.try_state::<ClipboardManager>().is_some() {
        tracing::warn!("Clipboard manager is already initialized");
        return;
    }
    app_handle.manage(ClipboardManager::new(app_handle.clone()));
}

// ============================================================================
// Tauri Commands
// ============================================================================

/// Start the clipboard monitoring service.
#[tauri::command]
pub async fn start_clipboard_monitoring(manager: State<'_, ClipboardManager>) -> Result<(), String> {
    manager.start()
}

/// Stop the clipboard monitoring service.
#[tauri::command]
pub async fn stop_clipboard_monitoring(manager: State<'_, ClipboardManager>) -> Result<(), String> {
    manager.stop()
}

/// Check if clipboard monitoring is currently running.
#[tauri::command]
pub async fn is_clipboard_monitoring_enabled(manager: State<'_, ClipboardManager>) -> Result<bool, String> {
    Ok(manager.is_running())
}

/// Get the maximum number of clipboard history items.
#[tauri::command]
pub async fn get_clipboard_max_items() -> Result<usize, String> {
    Ok(crate::database::MAX_LIBRARY_CONTENT_ITEMS)
}

/// Read the current text content from the system clipboard.
#[tauri::command]
pub async fn get_clipboard_text() -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        use clipboard_win::get_clipboard_string;
        get_clipboard_string().map_err(|e| e.to_string())
    }

    #[cfg(target_os = "macos")]
    {
        #[allow(unused_imports)]
        use cocoa::appkit::NSPasteboard;
        use cocoa::base::{id, nil};
        use cocoa::foundation::NSString;
        use objc::{class, msg_send, sel, sel_impl};

        unsafe {
            let pasteboard: id = msg_send![class!(NSPasteboard), generalPasteboard];
            let string_type: id = NSString::alloc(nil).init_str("public.utf8-plain-text");
            let content: id = msg_send![pasteboard, stringForType: string_type];

            if content == nil {
                return Err("No text content in clipboard".to_string());
            }

            let text: *const i8 = msg_send![content, UTF8String];
            if text.is_null() {
                return Err("Failed to get clipboard text".to_string());
            }

            Ok(std::ffi::CStr::from_ptr(text).to_string_lossy().to_string())
        }
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let mut ctx =
            arboard::Clipboard::new().context("Clipboard read failed")?;
        ctx.get_text()
            .context("Clipboard read failed")
    }
}

/// Write text to the system clipboard.
#[tauri::command]
pub async fn set_clipboard_text(text: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use clipboard_win::set_clipboard_string;
        set_clipboard_string(&text).map_err(|e| e.to_string())
    }

    #[cfg(target_os = "macos")]
    {
        #[allow(unused_imports)]
        use cocoa::appkit::NSPasteboard;
        use cocoa::base::{id, nil};
        use cocoa::foundation::NSString;
        use objc::{class, msg_send, sel, sel_impl};

        unsafe {
            let pasteboard: id = msg_send![class!(NSPasteboard), generalPasteboard];
            let _: id = msg_send![pasteboard, clearContents];
            let ns_string: id = NSString::alloc(nil).init_str(&text);
            let _: i32 = msg_send![pasteboard, setString: ns_string forType: NSString::alloc(nil).init_str("public.utf8-plain-text")];
            Ok(())
        }
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let mut ctx =
            arboard::Clipboard::new().context("Clipboard write failed")?;
        ctx.set_text(&text)
            .context("Clipboard write failed")
    }
}

/// Read image from the system clipboard. Currently returns None (not fully implemented).
#[tauri::command]
pub async fn get_clipboard_image(_app_handle: AppHandle) -> Result<Option<String>, String> {
    // For now, image clipboard support is not fully implemented
    // It would require additional dependencies like the image crate
    // and more complex bitmap handling
    Ok(None)
}

// ============================================================================
// Tests
// ============================================================================

#[cfg(test)]
mod tests {
    use crate::clipboard::content::{self, has_gif_signature, ClipboardContent};
    use crate::clipboard::image::validate_image_dimensions;
    use crate::clipboard::manager::ClipboardManager;
    use crate::clipboard::monitor::MonitorCadence;
    use crate::clipboard::persistence;
    #[cfg(target_os = "windows")]
    use crate::clipboard::manager::windows;
    #[cfg(target_os = "windows")]
    use std::path::Path;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    #[test]
    fn detects_gif_signatures() {
        assert!(has_gif_signature(b"GIF87a-trace"));
        assert!(has_gif_signature(b"GIF89a-trace"));
        assert!(!has_gif_signature(b"GIF00a-trace"));
        assert!(!has_gif_signature(b"not-a-gif"));
    }

    #[test]
    fn choose_content_prefers_non_empty_text_over_image() {
        let content = ClipboardManager::choose_content_from_candidates(
            Some("hello".to_string()),
            Some(vec![1, 2, 3]),
        );

        assert_eq!(content, Some(ClipboardContent::Text("hello".to_string())));
    }

    #[test]
    fn choose_content_falls_back_to_image_when_text_is_blank() {
        let content = ClipboardManager::choose_content_from_candidates(
            Some("   ".to_string()),
            Some(vec![4, 5, 6]),
        );

        assert_eq!(
            content,
            Some(ClipboardContent::BinaryFile {
                data: vec![4, 5, 6],
                extension: "png".to_string(),
            })
        );
    }

    #[test]
    fn choose_content_returns_none_for_blank_text_without_image() {
        let content = ClipboardManager::choose_content_from_candidates(Some("".to_string()), None);

        assert_eq!(content, None);
    }

    #[test]
    fn save_if_content_changed_does_not_update_hash_on_save_failure() {
        let last_hash = Arc::new(Mutex::new(None));
        let calls = Arc::new(AtomicUsize::new(0));

        ClipboardManager::save_if_content_changed(&last_hash, 42, || {
            calls.fetch_add(1, Ordering::SeqCst);
            Err("save failed".to_string())
        });

        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert_eq!(
            *last_hash.lock().expect("hash lock should be available"),
            None,
            "hash should not be updated when save fails"
        );
    }

    #[test]
    fn save_if_content_changed_updates_hash_only_after_success() {
        let last_hash = Arc::new(Mutex::new(None));
        let calls = Arc::new(AtomicUsize::new(0));

        ClipboardManager::save_if_content_changed(&last_hash, 99, || {
            calls.fetch_add(1, Ordering::SeqCst);
            Ok(())
        });
        ClipboardManager::save_if_content_changed(&last_hash, 99, || {
            calls.fetch_add(1, Ordering::SeqCst);
            Ok(())
        });

        assert_eq!(
            calls.load(Ordering::SeqCst),
            1,
            "same hash should not trigger a second save after successful persistence"
        );
        assert_eq!(
            *last_hash.lock().expect("hash lock should be available"),
            Some(99)
        );
    }

    #[test]
    fn monitor_cadence_resets_to_fast_poll_after_activity() {
        let mut cadence = MonitorCadence::new();

        assert_eq!(cadence.sleep_after_idle(), Duration::from_millis(500));
        assert_eq!(cadence.sleep_after_idle(), Duration::from_millis(500));
        assert_eq!(cadence.sleep_after_activity(), Duration::from_millis(250));
        assert_eq!(cadence.sleep_after_idle(), Duration::from_millis(500));
    }

    #[test]
    fn monitor_cadence_backs_off_during_extended_idle_periods() {
        let mut cadence = MonitorCadence::new();

        for _ in 0..4 {
            assert_eq!(cadence.sleep_after_idle(), Duration::from_millis(500));
        }

        for _ in 0..15 {
            assert_eq!(cadence.sleep_after_idle(), Duration::from_millis(750));
        }

        assert_eq!(cadence.sleep_after_idle(), Duration::from_millis(1000));
        assert_eq!(cadence.sleep_after_idle(), Duration::from_millis(1000));
    }

    #[test]
    fn monitor_cadence_uses_fast_retry_interval_after_errors() {
        let mut cadence = MonitorCadence::new();

        let _ = cadence.sleep_after_idle();
        let _ = cadence.sleep_after_idle();

        assert_eq!(
            cadence.sleep_after_retryable_error(),
            Duration::from_millis(250)
        );
        assert_eq!(cadence.sleep_after_idle(), Duration::from_millis(500));
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn supported_image_file_extensions_include_common_formats() {
        assert!(windows::is_supported_image_file(Path::new(
            "C:/tmp/a.png"
        )));
        assert!(windows::is_supported_image_file(Path::new(
            "C:/tmp/a.jpg"
        )));
        assert!(windows::is_supported_image_file(Path::new(
            "C:/tmp/a.jpeg"
        )));
        assert!(windows::is_supported_image_file(Path::new(
            "C:/tmp/a.gif"
        )));
        assert!(windows::is_supported_image_file(Path::new(
            "C:/tmp/a.webp"
        )));
        assert!(windows::is_supported_image_file(Path::new(
            "C:/tmp/a.WEBP"
        )));
        assert!(windows::is_supported_image_file(Path::new(
            "C:/tmp/a.bmp"
        )));
        assert!(windows::is_supported_image_file(Path::new(
            "C:/tmp/a.tif"
        )));
        assert!(windows::is_supported_image_file(Path::new(
            "C:/tmp/a.tiff"
        )));
        assert!(!windows::is_supported_image_file(Path::new(
            "C:/tmp/a.txt"
        )));
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn supported_video_file_extensions_include_common_formats() {
        assert!(windows::is_supported_video_file(Path::new(
            "C:/tmp/a.mp4"
        )));
        assert!(windows::is_supported_video_file(Path::new(
            "C:/tmp/a.mov"
        )));
        assert!(windows::is_supported_video_file(Path::new(
            "C:/tmp/a.mkv"
        )));
        assert!(windows::is_supported_video_file(Path::new(
            "C:/tmp/a.avi"
        )));
        assert!(windows::is_supported_video_file(Path::new(
            "C:/tmp/a.webm"
        )));
        assert!(windows::is_supported_video_file(Path::new(
            "C:/tmp/a.m4v"
        )));
        assert!(windows::is_supported_video_file(Path::new(
            "C:/tmp/a.wmv"
        )));
        assert!(windows::is_supported_video_file(Path::new(
            "C:/tmp/a.flv"
        )));
        assert!(windows::is_supported_video_file(Path::new(
            "C:/tmp/a.mpeg"
        )));
        assert!(windows::is_supported_video_file(Path::new(
            "C:/tmp/a.mpg"
        )));
        assert!(windows::is_supported_video_file(Path::new(
            "C:/tmp/a.ts"
        )));
        assert!(!windows::is_supported_video_file(Path::new(
            "C:/tmp/a.png"
        )));
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn supported_audio_file_extensions_include_common_formats() {
        assert!(windows::is_supported_audio_file(Path::new(
            "C:/tmp/a.mp3"
        )));
        assert!(windows::is_supported_audio_file(Path::new(
            "C:/tmp/a.wav"
        )));
        assert!(windows::is_supported_audio_file(Path::new(
            "C:/tmp/a.m4a"
        )));
        assert!(windows::is_supported_audio_file(Path::new(
            "C:/tmp/a.flac"
        )));
        assert!(windows::is_supported_audio_file(Path::new(
            "C:/tmp/a.ogg"
        )));
        assert!(windows::is_supported_audio_file(Path::new(
            "C:/tmp/a.aac"
        )));
        assert!(windows::is_supported_audio_file(Path::new(
            "C:/tmp/a.opus"
        )));
        assert!(windows::is_supported_audio_file(Path::new(
            "C:/tmp/a.wma"
        )));
        assert!(!windows::is_supported_audio_file(Path::new(
            "C:/tmp/a.png"
        )));
    }

    #[test]
    fn webp_signature_detection_recognizes_valid_header() {
        let bytes = b"RIFF\x2A\x00\x00\x00WEBPVP8 ";
        assert!(content::is_webp_signature(bytes));
    }

    #[test]
    fn webp_signature_detection_rejects_invalid_header() {
        assert!(!content::is_webp_signature(b""));
        assert!(!content::is_webp_signature(b"NOTRiffHeader"));
        assert!(!content::is_webp_signature(b"RIFF\x2A\x00\x00\x00NOPEVP8 "));
    }

    #[test]
    fn image_dimensions_validation_rejects_zero() {
        let result = validate_image_dimensions(0, 100);
        assert!(result.is_err());
    }

    #[test]
    fn image_dimensions_validation_rejects_over_limit_pixels() {
        let result = validate_image_dimensions(10000, 5000);
        assert!(result.is_err());
    }

    #[test]
    fn image_dimensions_validation_accepts_reasonable_size() {
        let result = validate_image_dimensions(1920, 1080);
        assert!(result.is_ok());
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn wrap_dib_with_bitmap_header_rejects_short_payload() {
        let wrapped = windows::wrap_dib_with_bitmap_file_header(&[1, 2, 3]);
        assert!(wrapped.is_none());
    }

    #[test]
    fn clipboard_content_hash_differs_for_different_types() {
        let text = ClipboardContent::Text("hello".to_string());
        let image = ClipboardContent::BinaryFile {
            data: vec![1, 2, 3],
            extension: "png".to_string(),
        };
        assert_ne!(text.hash_content(), image.hash_content());
    }

    #[test]
    fn clipboard_content_hash_same_for_identical_text() {
        let a = ClipboardContent::Text("same".to_string());
        let b = ClipboardContent::Text("same".to_string());
        assert_eq!(a.hash_content(), b.hash_content());
    }

    #[test]
    fn clipboard_content_hash_differs_for_different_text() {
        let a = ClipboardContent::Text("hello".to_string());
        let b = ClipboardContent::Text("world".to_string());
        assert_ne!(a.hash_content(), b.hash_content());
    }

    #[test]
    fn clipboard_content_hash_same_for_identical_image_data() {
        let data = vec![1, 2, 3, 4, 5];
        let a = ClipboardContent::BinaryFile {
            data: data.clone(),
            extension: "png".to_string(),
        };
        let b = ClipboardContent::BinaryFile {
            data,
            extension: "png".to_string(),
        };
        assert_eq!(a.hash_content(), b.hash_content());
    }

    #[test]
    fn clipboard_content_hash_includes_extension_for_video() {
        let a = ClipboardContent::BinaryFile {
            data: vec![1, 2, 3],
            extension: "mp4".to_string(),
        };
        let b = ClipboardContent::BinaryFile {
            data: vec![1, 2, 3],
            extension: "mov".to_string(),
        };
        assert_ne!(a.hash_content(), b.hash_content());
    }

    #[test]
    fn clipboard_content_hash_includes_extension_for_audio() {
        let a = ClipboardContent::BinaryFile {
            data: vec![1, 2, 3],
            extension: "mp3".to_string(),
        };
        let b = ClipboardContent::BinaryFile {
            data: vec![1, 2, 3],
            extension: "wav".to_string(),
        };
        assert_ne!(a.hash_content(), b.hash_content());
    }

    #[test]
    fn clipboard_content_hash_same_for_identical_gif() {
        let data = b"GIF89a-test-data".to_vec();
        let a = ClipboardContent::BinaryFile {
            data: data.clone(),
            extension: "gif".to_string(),
        };
        let b = ClipboardContent::BinaryFile {
            data,
            extension: "gif".to_string(),
        };
        assert_eq!(a.hash_content(), b.hash_content());
    }

    #[test]
    fn clipboard_content_hash_differs_for_identical_urls() {
        let a = ClipboardContent::Url("https://example.com".to_string());
        let b = ClipboardContent::Url("https://example.com".to_string());
        assert_eq!(a.hash_content(), b.hash_content());
    }

    #[test]
    fn clipboard_content_hash_variants_are_distinct_for_different_types() {
        let text = ClipboardContent::Text("hello".to_string());
        let image = ClipboardContent::BinaryFile {
            data: b"hello".to_vec(),
            extension: "png".to_string(),
        };
        assert_ne!(text.hash_content(), image.hash_content());

        let url = ClipboardContent::Url("hello".to_string());
        assert_ne!(image.hash_content(), url.hash_content());
    }

    #[test]
    fn is_valid_clipboard_size_rejects_empty() {
        assert!(!content::is_valid_clipboard_size(&[]));
    }

    #[test]
    fn is_valid_clipboard_size_accepts_valid_data() {
        assert!(content::is_valid_clipboard_size(&[1, 2, 3]));
    }

    #[test]
    fn is_valid_clipboard_size_rejects_oversized_data() {
        let oversized = vec![0u8; content::MAX_CLIPBOARD_READ_SIZE + 1];
        assert!(!content::is_valid_clipboard_size(&oversized));
    }

    #[test]
    fn is_valid_clipboard_size_accepts_at_max_size() {
        let at_max = vec![0u8; content::MAX_CLIPBOARD_READ_SIZE];
        assert!(content::is_valid_clipboard_size(&at_max));
    }

    #[test]
    fn is_url_text_detects_http_urls() {
        assert!(content::is_url_text("http://example.com"));
        assert!(content::is_url_text("https://example.com/path?q=1"));
        assert!(content::is_url_text("  https://example.com  "));
    }

    #[test]
    fn is_url_text_rejects_non_urls() {
        assert!(!content::is_url_text(""));
        assert!(!content::is_url_text("ftp://example.com"));
        assert!(!content::is_url_text("plain text"));
        assert!(!content::is_url_text("www.example.com"));
    }

    #[test]
    fn build_clipboard_filename_includes_timestamp_and_extension() {
        let filename = persistence::build_clipboard_filename("png");
        assert!(filename.starts_with("clipboard_"));
        assert!(filename.ends_with(".png"));
        // Single underscore: "clipboard_{nanos}.png" (nanos replaces old timestamp+suffix)
        assert_eq!(filename.matches('_').count(), 1);
    }

    #[test]
    fn build_clipboard_filename_produces_unique_names() {
        let a = persistence::build_clipboard_filename("png");
        let b = persistence::build_clipboard_filename("png");
        assert_ne!(a, b, "sequential calls should produce unique filenames");
    }

    #[test]
    fn build_clipboard_filename_supports_different_extensions() {
        let png = persistence::build_clipboard_filename("png");
        let mp4 = persistence::build_clipboard_filename("mp4");
        let mp3 = persistence::build_clipboard_filename("mp3");
        assert!(png.ends_with(".png"));
        assert!(mp4.ends_with(".mp4"));
        assert!(mp3.ends_with(".mp3"));
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn wrap_dib_with_bitmap_header_builds_bm_prefix() {
        let mut dib = vec![0u8; 44];
        dib[0..4].copy_from_slice(&40u32.to_le_bytes()); // BITMAPINFOHEADER size
        dib[4..8].copy_from_slice(&1i32.to_le_bytes()); // width
        dib[8..12].copy_from_slice(&1i32.to_le_bytes()); // height
        dib[12..14].copy_from_slice(&1u16.to_le_bytes()); // planes
        dib[14..16].copy_from_slice(&24u16.to_le_bytes()); // bit count
        dib[20..24].copy_from_slice(&4u32.to_le_bytes()); // image size (1 row padded to 4 bytes)

        let wrapped =
            windows::wrap_dib_with_bitmap_file_header(&dib).expect("DIB should wrap");
        assert!(wrapped.starts_with(b"BM"));
        assert_eq!(wrapped.len(), 58);
    }
}
