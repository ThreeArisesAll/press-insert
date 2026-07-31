//! macOS-specific clipboard reading and monitoring.
//!
//! Provides the macOS monitoring loop (using `NSPasteboard.changeCount` for
//! change detection), pasteboard file-content reading, image fallback readers
//! (TIFF, PNG), and GIF detection via Objective-C FFI.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use tauri::{AppHandle, Emitter};

use crate::clipboard::content::{
    has_gif_signature, ClipboardContent, MAX_CLIPBOARD_READ_SIZE, PNG_MAGIC,
};
use crate::clipboard::image;
use crate::clipboard::monitor::MonitorCadence;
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
    monitor_write_gate: &Arc<Mutex<()>>,
    worker_epoch: u64,
) -> Result<(), String> {
    let app_handle = app_handle.clone();
    let is_running = is_running.clone();
    let last_hash = last_hash.clone();
    let monitor_epoch = monitor_epoch.clone();
    let monitor_write_gate = monitor_write_gate.clone();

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

            let Some(write_permit) = super::core::ClipboardManager::monitor_write_permit(
                &monitor_write_gate,
                &is_running,
                &monitor_epoch,
                worker_epoch,
            ) else {
                break;
            };

            let mut observed_change = false;
            let try_save = |content: ClipboardContent| -> bool {
                super::core::ClipboardManager::save_or_move_to_top(&last_hash, &app_handle, content)
            };

            // Fix #2: GIF check uses if-else (not sequential if) so that when
            // the GIF hash matches (already saved), we do NOT fall through to
            // the file-path or arboard paths — which could save a duplicate
            // entry with a different hash from the same clipboard event.
            //
            // Fix #6: file-content also uses else-if for the same reason. When
            // the file-content hash matches (already saved), we must NOT fall
            // through to arboard — which could save a duplicate entry (e.g.
            // FilePath vs Text/PNG) from the same clipboard event.
            if let Some(gif_data) = check_macos_for_gif() {
                observed_change = try_save(ClipboardContent::BinaryFile {
                    data: gif_data,
                    extension: "gif".to_string(),
                });
            } else if let Some(file_content) = read_macos_pasteboard_file_content() {
                observed_change = try_save(file_content);
            } else {
                // Fall back to arboard for text and simple images
                let mut ctx = match arboard::Clipboard::new() {
                    Ok(ctx) => ctx,
                    Err(_) => {
                        drop(write_permit);
                        std::thread::sleep(cadence.sleep_after_activity());
                        continue;
                    }
                };

                if let Some(content) =
                    super::core::ClipboardManager::read_clipboard_content(&mut ctx)
                {
                    observed_change = try_save(content);
                } else if ctx.get_image().is_ok() {
                    // Fix #5: Image data was present on the clipboard but
                    // could not be processed (likely too large for
                    // dimension validation). Notify the user instead of
                    // silently dropping the content.
                    log::warn!("[clipboard] Image skipped: too large to process");
                    let _ = app_handle.emit(crate::events::CLIPBOARD_IMAGE_SKIPPED, ());
                }
            }

            drop(write_permit);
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
pub(crate) fn get_macos_pasteboard_change_count() -> i64 {
    use cocoa::base::id;
    use objc::{class, msg_send, sel, sel_impl};

    unsafe {
        let pasteboard: id = msg_send![class!(NSPasteboard), generalPasteboard];
        msg_send![pasteboard, changeCount]
    }
}

/// Read raw bytes for a UTI type from the macOS pasteboard.
///
/// Returns `None` if the pasteboard is nil, the type is absent, the data is
/// empty/oversized, or the bytes pointer is null.
fn read_pasteboard_data_for_type(type_name: &str) -> Option<Vec<u8>> {
    use cocoa::base::{id, nil};
    use cocoa::foundation::NSString;
    use objc::{class, msg_send, sel, sel_impl};

    unsafe {
        let pasteboard: id = msg_send![class!(NSPasteboard), generalPasteboard];
        if pasteboard == nil {
            return None;
        }

        let type_str = NSString::alloc(nil).init_str(type_name);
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

        Some(std::slice::from_raw_parts(bytes_ptr, length).to_vec())
    }
}

/// Read file content from the macOS pasteboard.
///
/// Checks for file URLs on the pasteboard. Returns a `FilePath` reference
/// for any file without copying it, matching the UI `save_content_file_path`
/// contract. Media sub-classification is handled at the preview layer.
pub(crate) fn read_macos_pasteboard_file_content() -> Option<ClipboardContent> {
    use cocoa::base::{id, nil};
    use objc::{class, msg_send, sel, sel_impl};
    use std::path::Path;

    unsafe {
        let pasteboard: id = msg_send![class!(NSPasteboard), generalPasteboard];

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

        if !file_path.is_file() {
            return None;
        }

        Some(ClipboardContent::FilePath(path))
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
    let bytes = read_pasteboard_data_for_type("public.tiff")?;
    image::decode_to_png_content(&bytes)
}

/// Read PNG image data from the macOS pasteboard.
fn read_macos_png_clipboard_content() -> Option<ClipboardContent> {
    let bytes = read_pasteboard_data_for_type("public.png")?;
    if bytes.starts_with(PNG_MAGIC) {
        return Some(ClipboardContent::BinaryFile {
            data: bytes,
            extension: "png".to_string(),
        });
    }
    image::decode_to_png_content(&bytes)
}

/// Check if the macOS pasteboard contains GIF data.
///
/// Iterates over known GIF UTI types to find animated GIF data before
/// arboard (which would decode it into a static frame).
pub(crate) fn check_macos_for_gif() -> Option<Vec<u8>> {
    ["com.compuserve.gif", "public.gif", "image/gif"]
        .into_iter()
        .find_map(|type_name| {
            let bytes = read_pasteboard_data_for_type(type_name)?;
            has_gif_signature(&bytes).then_some(bytes)
        })
}
