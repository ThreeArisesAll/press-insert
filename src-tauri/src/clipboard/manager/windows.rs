//! Windows-specific clipboard reading and monitoring.
//!
//! Provides the Windows monitoring loop (using `GetClipboardSequenceNumber`
//! for change detection), clipboard image fallback readers (PNG, WebP, DIB,
//! Bitmap), GIF detection, HDROP file reading, and DIB-to-BMP conversion.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use tauri::AppHandle;

use crate::clipboard::content::{self, has_gif_signature, is_valid_clipboard_size, is_webp_signature, ClipboardContent, MAX_CLIPBOARD_READ_SIZE, PNG_MAGIC};
use crate::clipboard::image;
use crate::clipboard::monitor::MonitorCadence;
use crate::clipboard::persistence;
use crate::file_utils;

/// Start the Windows-specific clipboard monitoring loop.
///
/// Uses `GetClipboardSequenceNumber` to detect clipboard changes efficiently,
/// checks for GIF data before arboard (which decodes images), and falls back
/// to the standard arboard reading path.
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
        let mut last_sequence_number = None;
        let mut cadence = MonitorCadence::new();

        while is_running.lock().map(|g| *g).unwrap_or(false)
            && monitor_epoch.load(Ordering::Relaxed) == worker_epoch
        {
            // Windows sequence number optimization: skip if clipboard unchanged
            if let Some(current_sequence_number) = windows_clipboard_sequence_number() {
                if last_sequence_number == Some(current_sequence_number) {
                    std::thread::sleep(cadence.sleep_after_idle());
                    continue;
                }
                last_sequence_number = Some(current_sequence_number);
            }

            // Check for GIF before arboard (which decodes images)
            let mut observed_change = false;
            if let Some(gif_data) = check_for_gif() {
                let content = ClipboardContent::AnimatedGif(gif_data);
                let content_hash = content.hash_content();
                observed_change =
                    super::core::ClipboardManager::save_if_content_changed(&last_hash, content_hash, || {
                        persistence::save_content_static(&app_handle, content)
                    });
            } else {
                // Standard clipboard reading via arboard
                let mut ctx = match arboard::Clipboard::new() {
                    Ok(ctx) => ctx,
                    Err(_) => {
                        std::thread::sleep(cadence.sleep_after_retryable_error());
                        continue;
                    }
                };

                if let Some(content) = super::core::ClipboardManager::read_clipboard_content(&mut ctx) {
                    let content_hash = content.hash_content();
                    observed_change =
                        super::core::ClipboardManager::save_if_content_changed(&last_hash, content_hash, || {
                            persistence::save_content_static(&app_handle, content)
                        });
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

/// Get the Windows clipboard sequence number.
///
/// Returns `None` if the function fails (returns 0).
fn windows_clipboard_sequence_number() -> Option<u32> {
    use windows::Win32::System::DataExchange::GetClipboardSequenceNumber;

    let sequence_number = unsafe { GetClipboardSequenceNumber() };
    if sequence_number == 0 {
        None
    } else {
        Some(sequence_number)
    }
}

/// Check if clipboard contains GIF data (Windows only).
///
/// Iterates over known GIF clipboard format names and validates the data
/// has a valid GIF signature and size.
pub(crate) fn check_for_gif() -> Option<Vec<u8>> {
    use clipboard_win::{raw, Clipboard};

    let _clipboard_guard = Clipboard::new_attempts(3).ok()?;

    for format_name in ["GIF", "image/gif", "image/x-gif", "gif"] {
        let Some(format) = raw::register_format(format_name) else {
            continue;
        };
        let format_code = format.get();
        if !raw::is_format_avail(format_code) {
            continue;
        }

        let mut bytes = Vec::new();
        if raw::get_vec(format_code, &mut bytes).is_err() {
            continue;
        }
        if !is_valid_clipboard_size(&bytes) || !has_gif_signature(&bytes) {
            continue;
        }

        return Some(bytes);
    }

    None
}

// ============================================================================
// Windows: Image Fallback Reading
// ============================================================================

/// Read image content from the Windows clipboard using platform-specific fallbacks.
///
/// Tries PNG, WebP, DIB, and Bitmap formats in order.
pub(crate) fn read_windows_image_fallback_content() -> Option<ClipboardContent> {
    use clipboard_win::Clipboard;

    let _clipboard_guard = Clipboard::new_attempts(3).ok()?;

    read_windows_png_clipboard_content()
        .or_else(read_windows_webp_clipboard_content)
        .or_else(read_windows_dib_clipboard_content)
        .or_else(read_windows_bitmap_clipboard_content)
}

/// Read PNG image data from the Windows clipboard.
fn read_windows_png_clipboard_content() -> Option<ClipboardContent> {
    use clipboard_win::raw;

    let format = raw::register_format("PNG")?;
    let format_code = format.get();
    if !raw::is_format_avail(format_code) {
        return None;
    }

    let mut bytes = Vec::new();
    raw::get_vec(format_code, &mut bytes).ok()?;
    if !is_valid_clipboard_size(&bytes) {
        return None;
    }

    if bytes.starts_with(PNG_MAGIC) {
        return Some(ClipboardContent::Image(bytes));
    }

    let image = ::image::load_from_memory(&bytes).ok()?;
    let png_bytes = image::dynamic_image_to_png_bytes(&image).ok()?;
    Some(ClipboardContent::Image(png_bytes))
}

/// Read WebP image data from the Windows clipboard and convert to PNG.
fn read_windows_webp_clipboard_content() -> Option<ClipboardContent> {
    use clipboard_win::raw;

    for format_name in ["WebP", "WEBP", "webp", "image/webp"] {
        let Some(format) = raw::register_format(format_name) else {
            continue;
        };
        let format_code = format.get();
        if !raw::is_format_avail(format_code) {
            continue;
        }

        let mut bytes = Vec::new();
        if raw::get_vec(format_code, &mut bytes).is_err() {
            continue;
        }
        if bytes.is_empty()
            || bytes.len() > MAX_CLIPBOARD_READ_SIZE
            || !is_webp_signature(&bytes)
        {
            continue;
        }

        let image = ::image::load_from_memory_with_format(&bytes, ::image::ImageFormat::WebP)
            .or_else(|_| ::image::load_from_memory(&bytes))
            .ok()?;
        let png_bytes = image::dynamic_image_to_png_bytes(&image).ok()?;
        return Some(ClipboardContent::Image(png_bytes));
    }

    None
}

/// Read DIB (Device-Independent Bitmap) data from the Windows clipboard.
///
/// Wraps the DIB data with a BMP file header and decodes it to PNG.
fn read_windows_dib_clipboard_content() -> Option<ClipboardContent> {
    use clipboard_win::{formats, raw};

    let dib_format = if raw::is_format_avail(formats::CF_DIBV5) {
        formats::CF_DIBV5
    } else if raw::is_format_avail(formats::CF_DIB) {
        formats::CF_DIB
    } else {
        return None;
    };

    let mut dib_bytes = Vec::new();
    raw::get_vec(dib_format, &mut dib_bytes).ok()?;
    if dib_bytes.is_empty() || dib_bytes.len() > MAX_CLIPBOARD_READ_SIZE {
        return None;
    }
    let bmp_bytes = wrap_dib_with_bitmap_file_header(&dib_bytes)?;
    let image =
        ::image::load_from_memory_with_format(&bmp_bytes, ::image::ImageFormat::Bmp).ok()?;
    let png_bytes = image::dynamic_image_to_png_bytes(&image).ok()?;
    Some(ClipboardContent::Image(png_bytes))
}

/// Read bitmap data from the Windows clipboard and convert to PNG.
fn read_windows_bitmap_clipboard_content() -> Option<ClipboardContent> {
    use clipboard_win::{formats, raw};

    if !raw::is_format_avail(formats::CF_BITMAP) {
        return None;
    }

    let mut bmp_bytes = Vec::new();
    raw::get_bitmap(&mut bmp_bytes).ok()?;
    if bmp_bytes.is_empty() || bmp_bytes.len() > MAX_CLIPBOARD_READ_SIZE {
        return None;
    }
    let image =
        ::image::load_from_memory_with_format(&bmp_bytes, ::image::ImageFormat::Bmp).ok()?;
    let png_bytes = image::dynamic_image_to_png_bytes(&image).ok()?;
    Some(ClipboardContent::Image(png_bytes))
}

/// Wrap DIB (Device-Independent Bitmap) bytes with a BMP file header.
///
/// Constructs a valid BMP file by prepending the 14-byte BITMAPFILEHEADER
/// to the raw DIB data, computing the correct pixel offset based on the
/// BITMAPINFOHEADER size and optional color palette.
pub(crate) fn wrap_dib_with_bitmap_file_header(dib_bytes: &[u8]) -> Option<Vec<u8>> {
    if dib_bytes.len() < 40 {
        return None;
    }

    let header_size = u32::from_le_bytes(dib_bytes.get(0..4)?.try_into().ok()?);
    if header_size < 40 || header_size as usize > dib_bytes.len() {
        return None;
    }

    let bit_count = u16::from_le_bytes(dib_bytes.get(14..16)?.try_into().ok()?);
    let clr_used = u32::from_le_bytes(dib_bytes.get(32..36)?.try_into().ok()?);
    let palette_entries = if clr_used > 0 {
        clr_used
    } else if bit_count <= 8 {
        1u32 << bit_count
    } else {
        0
    };
    let palette_bytes = palette_entries.saturating_mul(4);

    let mut pixel_offset = 14u32
        .saturating_add(header_size)
        .saturating_add(palette_bytes);
    let max_offset = 14u32.saturating_add(dib_bytes.len() as u32);
    if pixel_offset > max_offset {
        pixel_offset = 14u32.saturating_add(header_size);
    }

    let file_size = 14u32.saturating_add(dib_bytes.len() as u32);

    let mut bmp_bytes = Vec::with_capacity(file_size as usize);
    bmp_bytes.extend_from_slice(b"BM");
    bmp_bytes.extend_from_slice(&file_size.to_le_bytes());
    bmp_bytes.extend_from_slice(&0u16.to_le_bytes());
    bmp_bytes.extend_from_slice(&0u16.to_le_bytes());
    bmp_bytes.extend_from_slice(&pixel_offset.to_le_bytes());
    bmp_bytes.extend_from_slice(dib_bytes);

    Some(bmp_bytes)
}

// ============================================================================
// Windows: HDROP File Reading
// ============================================================================

/// Read file content from the Windows clipboard via HDROP format.
///
/// Iterates over file paths in the HDROP, reading supported image, video,
/// and audio files.
pub(crate) fn read_windows_hdrop_file_content() -> Option<ClipboardContent> {
    use clipboard_win::{formats, raw, Clipboard};
    use std::path::Path;

    let _clipboard_guard = Clipboard::new_attempts(3).ok()?;
    if !raw::is_format_avail(formats::CF_HDROP) {
        return None;
    }

    let mut files = Vec::<String>::new();
    raw::get_file_list(&mut files).ok()?;

    for raw_file in files {
        let file = raw_file.trim();
        if file.is_empty() {
            continue;
        }

        let path = Path::new(file);

        if is_supported_image_file(path) {
            if let Some(bytes) = content::try_read_file(path) {
                let extension = file_utils::get_extension_lowercase(path).unwrap_or_default();

                if extension == "gif" && has_gif_signature(&bytes) {
                    return Some(ClipboardContent::AnimatedGif(bytes));
                }

                if bytes.starts_with(PNG_MAGIC) {
                    return Some(ClipboardContent::Image(bytes));
                }

                if let Ok(image_data) = ::image::load_from_memory(&bytes) {
                    if let Ok(png_bytes) = image::dynamic_image_to_png_bytes(&image_data) {
                        return Some(ClipboardContent::Image(png_bytes));
                    }
                }
            }
        }

        if is_supported_video_file(path) {
            if let Some(bytes) = content::try_read_file(path) {
                return Some(ClipboardContent::VideoFile {
                    data: bytes,
                    extension: file_utils::normalize_video_extension_from_path(path),
                });
            }
        }

        if is_supported_audio_file(path) {
            if let Some(bytes) = content::try_read_file(path) {
                return Some(ClipboardContent::AudioFile {
                    data: bytes,
                    extension: file_utils::normalize_audio_extension_from_path(path),
                });
            }
        }
    }

    None
}

/// Check if the given path has a supported image file extension.
pub(crate) fn is_supported_image_file(path: &std::path::Path) -> bool {
    file_utils::is_supported_image_extension(
        file_utils::get_extension_lowercase(path).as_deref(),
    )
}

/// Check if the given path has a supported video file extension.
pub(crate) fn is_supported_video_file(path: &std::path::Path) -> bool {
    file_utils::is_supported_video_extension(
        file_utils::get_extension_lowercase(path).as_deref(),
    )
}

/// Check if the given path has a supported audio file extension.
pub(crate) fn is_supported_audio_file(path: &std::path::Path) -> bool {
    file_utils::is_supported_audio_extension(
        file_utils::get_extension_lowercase(path).as_deref(),
    )
}
