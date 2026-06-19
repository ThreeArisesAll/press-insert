//! macOS-specific clipboard reading and monitoring.
//!
//! Provides the macOS monitoring loop (using `NSPasteboard.changeCount` for
//! change detection), pasteboard file-content reading, image fallback readers
//! (TIFF, PNG), and GIF detection via Objective-C FFI.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use tauri::AppHandle;

use crate::clipboard::content::{
    has_gif_signature, is_valid_clipboard_size, ClipboardContent, MAX_CLIPBOARD_READ_SIZE,
    PNG_MAGIC,
};
use crate::clipboard::image;
use crate::clipboard::monitor::MonitorCadence;
use crate::clipboard::persistence;
use crate::file_utils;

/// Start the macOS-specific clipboard monitoring loop.
///
/// Uses `NSPasteboard.changeCount` to detect clipboard changes efficiently,
/// then checks for GIF data, pasteboard file content, and falls back to
/// arboard for text and simple images.
pub(crate) fn start_platform_monitoring(
    app_handle: &AppHandle,
    is_running: &Arc<Mutex<bool>>,
    last_hash: &Arc<Mutex<Option<u64>>>,
    monitor_epoch: &Arc<AtomicU64>,
    worker_epoch: u64,
) -> Result<(), String> {
    let app_handle = app_handle.clone();
    let is_running = is_running.clone();
    let last_hash = last_hash.clone();
    let monitor_epoch = monitor_epoch.clone();

    std::thread::spawn(move || {
        let mut last_change_count: i64 = -1;
        let mut cadence = MonitorCadence::new();

        while *is_running.lock().unwrap_or_else(|e| e.into_inner())
            && monitor_epoch.load(Ordering::Relaxed) == worker_epoch
        {
            // macOS changeCount optimization: skip if pasteboard unchanged
            let change_count = get_macos_pasteboard_change_count();
            if last_change_count >= 0 && change_count == last_change_count {
                std::thread::sleep(cadence.sleep_after_idle());
                continue;
            }
            last_change_count = change_count;

            let mut observed_change = false;

            // Check for GIF before arboard (which decodes images)
            if let Some(gif_data) = check_macos_for_gif() {
                let content = ClipboardContent::BinaryFile {
                    data: gif_data,
                    extension: "gif".to_string(),
                };
                let content_hash = content.hash_content();
                observed_change = super::core::ClipboardManager::save_if_content_changed(
                    &last_hash,
                    content_hash,
                    || persistence::save_content_static(&app_handle, content),
                );
            }

            // Try file content from pasteboard (media files)
            if !observed_change {
                if let Some(file_content) = read_macos_pasteboard_file_content() {
                    let content_hash = file_content.hash_content();
                    observed_change = super::core::ClipboardManager::save_if_content_changed(
                        &last_hash,
                        content_hash,
                        || persistence::save_content_static(&app_handle, file_content),
                    );
                }
            }

            // Fall back to arboard for text and simple images
            if !observed_change {
                let mut ctx = match arboard::Clipboard::new() {
                    Ok(ctx) => ctx,
                    Err(_) => {
                        std::thread::sleep(cadence.sleep_after_retryable_error());
                        continue;
                    }
                };

                if let Some(content) =
                    super::core::ClipboardManager::read_clipboard_content(&mut ctx)
                {
                    let content_hash = content.hash_content();
                    observed_change = super::core::ClipboardManager::save_if_content_changed(
                        &last_hash,
                        content_hash,
                        || persistence::save_content_static(&app_handle, content),
                    );
                }
            }

            std::thread::sleep(if observed_change {
                cadence.sleep_after_activity()
            } else {
                cadence.sleep_after_idle()
            });
        }
    });

    Ok(())
}

/// Get the macOS pasteboard change count.
///
/// Returns the current `NSPasteboard.generalPasteboard.changeCount` value,
/// used to detect when the clipboard content has changed without reading it.
#[allow(unused_imports)]
pub(crate) fn get_macos_pasteboard_change_count() -> i64 {
    use cocoa::appkit::NSPasteboard;
    use cocoa::base::id;
    use objc::{class, msg_send, sel, sel_impl};

    unsafe {
        let pasteboard: id = msg_send![class!(NSPasteboard), generalPasteboard];
        msg_send![pasteboard, changeCount]
    }
}

/// Read file content from the macOS pasteboard.
///
/// Checks for file URLs on the pasteboard and reads the referenced file,
/// handling images (with PNG conversion), videos, and audio files.
#[allow(unused_imports)]
pub(crate) fn read_macos_pasteboard_file_content() -> Option<ClipboardContent> {
    use cocoa::appkit::NSPasteboard;
    use cocoa::base::{id, nil};
    use cocoa::foundation::NSArray;
    use objc::{class, msg_send, sel, sel_impl};
    use std::path::Path;

    unsafe {
        let pasteboard: id = msg_send![class!(NSPasteboard), generalPasteboard];

        // Check for file URLs on the pasteboard
        let nsurl_class: id = msg_send![class!(NSURL), class];
        let classes: id = msg_send![class!(NSArray), arrayWithObject: nsurl_class];
        let options: id = msg_send![class!(NSDictionary), dictionary];
        let urls: id = msg_send![pasteboard, readObjectsForClasses: classes options: options];

        if urls == nil {
            return None;
        }

        let count: usize = msg_send![urls, count];
        if count == 0 {
            return None;
        }

        let first_url: id = msg_send![urls, objectAtIndex: 0u64];
        if first_url == nil {
            return None;
        }

        // Get file path from NSURL
        let path_str: id = msg_send![first_url, path];
        if path_str == nil {
            return None;
        }

        let utf8: *const std::os::raw::c_char = msg_send![path_str, UTF8String];
        if utf8.is_null() {
            return None;
        }

        let path = std::ffi::CStr::from_ptr(utf8).to_string_lossy().to_string();
        let file_path = Path::new(&path);

        let bytes = match std::fs::read(file_path) {
            Ok(b) => b,
            Err(_) => return None,
        };

        if !is_valid_clipboard_size(&bytes) {
            return None;
        }

        let ext = file_utils::get_extension_lowercase(file_path).unwrap_or_default();

        // Preserve animated GIF
        if ext == "gif" && has_gif_signature(&bytes) {
            return Some(ClipboardContent::BinaryFile {
                data: bytes,
                extension: "gif".to_string(),
            });
        }

        // Known media files (image, video, audio)
        if file_utils::is_known_media_extension(Some(&ext)) {
            // Image files - try to convert to PNG
            if matches!(
                ext.as_str(),
                "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "tif" | "tiff"
            ) {
                if bytes.starts_with(PNG_MAGIC) {
                    return Some(ClipboardContent::BinaryFile {
                        data: bytes,
                        extension: ext,
                    });
                }
                // Try to decode and convert to PNG
                if let Ok(image_data) = ::image::load_from_memory(&bytes) {
                    if let Ok(png_bytes) = image::dynamic_image_to_png_bytes(&image_data) {
                        return Some(ClipboardContent::BinaryFile {
                            data: png_bytes,
                            extension: "png".to_string(),
                        });
                    }
                }
                return None;
            }

            // Video and audio files
            return Some(ClipboardContent::BinaryFile {
                data: bytes,
                extension: ext,
            });
        }

        None
    }
}

/// Read image content from macOS pasteboard using platform-specific fallbacks.
///
/// Tries TIFF first, then PNG format directly from the pasteboard.
pub(crate) fn read_macos_image_fallback_content() -> Option<ClipboardContent> {
    read_macos_tiff_clipboard_content().or_else(read_macos_png_clipboard_content)
}

/// Read TIFF image data from the macOS pasteboard and convert to PNG.
fn read_macos_tiff_clipboard_content() -> Option<ClipboardContent> {
    use cocoa::base::{id, nil};
    use cocoa::foundation::NSString;
    use objc::{class, msg_send, sel, sel_impl};

    unsafe {
        let pasteboard: id = msg_send![class!(NSPasteboard), generalPasteboard];
        if pasteboard == nil {
            return None;
        }

        let type_str = NSString::alloc(nil).init_str("public.tiff");
        let data: id = msg_send![pasteboard, dataForType: type_str];
        if data == nil {
            return None;
        }

        let length: usize = msg_send![data, length];
        if length == 0 || length > MAX_CLIPBOARD_READ_SIZE {
            return None;
        }

        let bytes_ptr: *const u8 = msg_send![data, bytes];
        if bytes_ptr.is_null() {
            return None;
        }

        let bytes = std::slice::from_raw_parts(bytes_ptr, length).to_vec();
        let decoded = ::image::load_from_memory_with_format(&bytes, ::image::ImageFormat::Tiff)
            .or_else(|_| ::image::load_from_memory(&bytes))
            .ok()?;
        let png_bytes = image::dynamic_image_to_png_bytes(&decoded).ok()?;
        Some(ClipboardContent::BinaryFile {
            data: png_bytes,
            extension: "png".to_string(),
        })
    }
}

/// Read PNG image data from the macOS pasteboard.
fn read_macos_png_clipboard_content() -> Option<ClipboardContent> {
    use cocoa::base::{id, nil};
    use cocoa::foundation::NSString;
    use objc::{class, msg_send, sel, sel_impl};

    unsafe {
        let pasteboard: id = msg_send![class!(NSPasteboard), generalPasteboard];
        if pasteboard == nil {
            return None;
        }

        let type_str = NSString::alloc(nil).init_str("public.png");
        let data: id = msg_send![pasteboard, dataForType: type_str];
        if data == nil {
            return None;
        }

        let length: usize = msg_send![data, length];
        if length == 0 || length > MAX_CLIPBOARD_READ_SIZE {
            return None;
        }

        let bytes_ptr: *const u8 = msg_send![data, bytes];
        if bytes_ptr.is_null() {
            return None;
        }

        let bytes = std::slice::from_raw_parts(bytes_ptr, length).to_vec();
        if bytes.starts_with(PNG_MAGIC) {
            return Some(ClipboardContent::BinaryFile {
                data: bytes,
                extension: "png".to_string(),
            });
        }

        let decoded = ::image::load_from_memory(&bytes).ok()?;
        let png_bytes = image::dynamic_image_to_png_bytes(&decoded).ok()?;
        Some(ClipboardContent::BinaryFile {
            data: png_bytes,
            extension: "png".to_string(),
        })
    }
}

/// Check if the macOS pasteboard contains GIF data.
///
/// Iterates over known GIF UTI types to find animated GIF data before
/// arboard (which would decode it into a static frame).
pub(crate) fn check_macos_for_gif() -> Option<Vec<u8>> {
    use cocoa::base::{id, nil};
    use cocoa::foundation::NSString;
    use objc::{class, msg_send, sel, sel_impl};

    unsafe {
        let pasteboard: id = msg_send![class!(NSPasteboard), generalPasteboard];
        if pasteboard == nil {
            return None;
        }

        for type_name in &["com.compuserve.gif", "public.gif", "image/gif"] {
            let type_str = NSString::alloc(nil).init_str(type_name);
            let data: id = msg_send![pasteboard, dataForType: type_str];
            if data == nil {
                continue;
            }

            let length: usize = msg_send![data, length];
            if length == 0 || length > MAX_CLIPBOARD_READ_SIZE {
                continue;
            }

            let bytes_ptr: *const u8 = msg_send![data, bytes];
            if bytes_ptr.is_null() {
                continue;
            }

            let bytes = std::slice::from_raw_parts(bytes_ptr, length).to_vec();
            if !has_gif_signature(&bytes) {
                continue;
            }

            return Some(bytes);
        }

        None
    }
}
