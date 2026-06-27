//! Shared file utility functions for extension handling across modules.
//!
//! This module provides common functionality for normalizing and validating
//! file extensions, used by both clipboard and database modules.

use crate::ErrorContext;
use image::{imageops, GenericImageView, ImageReader};
use std::fs;
use std::io::Cursor;
use std::path::{Path, PathBuf};

// ============================================================================
// Path Traversal Protection
// ============================================================================

/// Validate that a user-supplied file path for import/export is safe.
///
/// Rejects paths containing `..` traversal segments and canonicalizes the
/// resolved path. For imports (where the file must exist), the canonical path
/// is verified to reside within the user's home directory. For exports (where
/// the file may not exist yet), the *parent* directory is verified instead.
///
/// Returns the canonicalized safe path on success.
pub fn validate_user_path(raw: &str, must_exist: bool) -> Result<PathBuf, String> {
    // Reject empty paths.
    if raw.trim().is_empty() {
        return Err("path must not be empty".into());
    }

    // Reject paths containing `..` traversal segments.
    let path = Path::new(raw);
    for component in path.components() {
        if matches!(component, std::path::Component::ParentDir) {
            return Err(format!("path traversal rejected: {raw}"));
        }
    }

    // Resolve the home directory for boundary checks.
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .map_err(|_| "cannot determine home directory for path validation".to_string())?;
    let home = PathBuf::from(&home)
        .canonicalize()
        .map_err(|e| format!("cannot resolve home directory: {e}"))?;

    if must_exist {
        // Import: the file must exist; canonicalize it fully.
        let canonical = path
            .canonicalize()
            .map_err(|e| format!("cannot resolve path: {e}"))?;
        if !canonical.starts_with(&home) {
            return Err(format!("path is outside home directory: {raw}"));
        }
        Ok(canonical)
    } else {
        // Export: the file may not exist yet. Canonicalize the parent.
        let parent = path
            .parent()
            .ok_or_else(|| format!("path has no parent directory: {raw}"))?;
        let canonical_parent = if parent.exists() {
            parent
                .canonicalize()
                .map_err(|e| format!("cannot resolve parent directory: {e}"))?
        } else {
            return Err(format!(
                "parent directory does not exist: {}",
                parent.display()
            ));
        };
        if !canonical_parent.starts_with(&home) {
            return Err(format!("path is outside home directory: {raw}"));
        }
        // Re-join the filename with the canonical parent.
        let file_name = path
            .file_name()
            .ok_or_else(|| format!("path has no filename: {raw}"))?;
        Ok(canonical_parent.join(file_name))
    }
}

/// Validate a file extension matches an allowlist (case-insensitive).
pub fn require_extension(path: &Path, allowed: &[&str]) -> Result<(), String> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .ok_or_else(|| format!("path has no extension: {}", path.display()))?;
    if allowed.iter().any(|a| a.eq_ignore_ascii_case(&ext)) {
        Ok(())
    } else {
        Err(format!(
            "only {} files allowed, got .{ext}: {}",
            allowed
                .iter()
                .map(|e| format!(".{e}"))
                .collect::<Vec<_>>()
                .join(", "),
            path.display()
        ))
    }
}

// ============================================================================
// Unified Extension Handling
// ============================================================================

/// Normalize any file extension to a standard format.
///
/// Takes an optional file name (as `Option<&str>`) and returns the normalized
/// extension as a static string slice. Defaults to "bin" for unknown formats.
pub fn normalize_extension(file_name: Option<&str>) -> &'static str {
    let extension = file_name
        .and_then(|name| Path::new(name).extension())
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase());

    match extension.as_deref() {
        // Image
        Some("jpg") | Some("jpeg") => "jpg",
        Some("png") => "png",
        Some("gif") => "gif",
        Some("webp") => "webp",
        Some("bmp") => "bmp",
        Some("tiff") | Some("tif") => "tiff",
        // Video
        Some("mp4") => "mp4",
        Some("mov") => "mov",
        Some("mkv") => "mkv",
        Some("avi") => "avi",
        Some("webm") => "webm",
        Some("m4v") => "m4v",
        Some("wmv") => "wmv",
        Some("flv") => "flv",
        Some("mpeg") | Some("mpg") => "mpg",
        Some("ts") => "ts",
        // Audio
        Some("mp3") => "mp3",
        Some("wav") => "wav",
        Some("m4a") => "m4a",
        Some("flac") => "flac",
        Some("ogg") => "ogg",
        Some("aac") => "aac",
        Some("opus") => "opus",
        Some("wma") => "wma",
        // Document
        Some("pdf") => "pdf",
        _ => "bin",
    }
}

/// Normalize file extension from a Path reference.
///
/// Convenience function for Path-based APIs.
pub fn normalize_extension_from_path(path: &Path) -> String {
    normalize_extension(path.file_name().and_then(|n| n.to_str())).to_string()
}

// ============================================================================
// General Extension Helpers
// ============================================================================

/// Canonical set of video container extensions recognized by the app.
///
/// This is the "is this a video file?" set — used for clipboard filtering,
/// import validation, and MIME inference. It is a superset of
/// [`platform_supported_video_extensions`] because some containers (e.g. mkv
/// on macOS) are recognized but not playable by the platform webview.
pub const CANONICAL_VIDEO_EXTENSIONS: &[&str] = &[
    "mp4", "mov", "m4v", "webm", "mkv", "avi", "wmv", "flv", "mpeg", "mpg", "ts", "3gp", "ogv",
];

/// Video container extensions that the current platform's webview can
/// actually decode and play.
///
/// - macOS WKWebView (AVFoundation): MP4, MOV, M4V only. AVPlayer does not
///   demux Matroska/AVI/FLV/WMV/MPEG-TS.
/// - Windows WebView2 (Chromium): broader support via bundled ffmpeg —
///   includes MP4, MOV, M4V, WebM, MKV, AVI.
///
/// Use this (not `CANONICAL_VIDEO_EXTENSIONS`) when deciding whether to
/// render a `<video>` element vs. fall back to a static thumbnail or
/// "open in system" affordance.
#[cfg(target_os = "macos")]
pub fn platform_supported_video_extensions() -> &'static [&'static str] {
    &["mp4", "mov", "m4v"]
}

#[cfg(target_os = "windows")]
pub fn platform_supported_video_extensions() -> &'static [&'static str] {
    &["mp4", "mov", "m4v", "webm", "mkv", "avi"]
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
pub fn platform_supported_video_extensions() -> &'static [&'static str] {
    &["mp4", "webm"]
}

/// Returns true if the given extension is playable on the current platform.
///
/// `extension` is compared case-insensitively. Accepts `None` (returns false).
pub fn is_platform_playable_video(extension: Option<&str>) -> bool {
    let Some(ext) = extension.map(|e| e.to_ascii_lowercase()) else {
        return false;
    };
    platform_supported_video_extensions().contains(&ext.as_str())
}

/// Check if a file extension is a known media/image/video/audio extension.
pub fn is_known_media_extension(extension: Option<&str>) -> bool {
    matches!(
        extension.map(|e| e.to_ascii_lowercase()).as_deref(),
        Some(
            "png"
                | "jpg"
                | "jpeg"
                | "gif"
                | "webp"
                | "bmp"
                | "tif"
                | "tiff"
                | "mp4"
                | "mov"
                | "mkv"
                | "avi"
                | "webm"
                | "m4v"
                | "wmv"
                | "flv"
                | "mpeg"
                | "mpg"
                | "ts"
                | "3gp"
                | "ogv"
                | "mp3"
                | "wav"
                | "m4a"
                | "flac"
                | "ogg"
                | "aac"
                | "opus"
                | "wma"
        )
    )
}

/// Get file extension as lowercase string from a Path.
///
/// Returns `None` if the path has no extension or the extension is not valid UTF-8.
///
/// # Examples
/// ```ignore
/// use std::path::Path;
/// assert_eq!(get_extension_lowercase(Path::new("file.PNG")), Some("png".to_string()));
/// assert_eq!(get_extension_lowercase(Path::new("noext")), None);
/// ```
pub fn get_extension_lowercase(path: &Path) -> Option<String> {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase())
}

/// Normalize a file path to a canonical key for deduplication.
///
/// This function canonicalizes the path and converts it to lowercase on Windows
/// to handle case-insensitive file systems. Used for identifying duplicate files
/// regardless of path representation.
///
/// # Examples
/// ```ignore
/// use std::path::Path;
/// let key = normalize_path_key(Path::new("/some/path/file.png"));
/// ```
pub fn normalize_path_key(path: &Path) -> String {
    let normalized_path = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let key = normalized_path.to_string_lossy().to_string();

    #[cfg(target_os = "windows")]
    {
        key.to_ascii_lowercase()
    }

    #[cfg(not(target_os = "windows"))]
    {
        key
    }
}

// ============================================================================
// MIME Type Mapping
// ============================================================================

/// Infer MIME type from a file path based on its extension.
///
/// Returns `None` if the extension is unknown.
pub fn infer_mime(path: &str) -> Option<String> {
    let extension = Path::new(path)
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| value.to_lowercase())?;
    Some(
        match extension.as_str() {
            "png" => "image/png",
            "gif" => "image/gif",
            "jpg" | "jpeg" => "image/jpeg",
            "webp" => "image/webp",
            "bmp" => "image/bmp",
            "tiff" | "tif" => "image/tiff",
            "mp4" => "video/mp4",
            "mov" => "video/quicktime",
            "avi" => "video/x-msvideo",
            "mkv" => "video/x-matroska",
            "webm" => "video/webm",
            "m4v" => "video/x-m4v",
            "wmv" => "video/x-ms-wmv",
            "flv" => "video/x-flv",
            "mpeg" | "mpg" => "video/mpeg",
            "ts" => "video/mp2t",
            "mp3" => "audio/mpeg",
            "wav" => "audio/wav",
            "m4a" => "audio/mp4",
            "flac" => "audio/flac",
            "ogg" => "audio/ogg",
            "aac" => "audio/aac",
            "opus" => "audio/opus",
            "wma" => "audio/x-ms-wma",
            "pdf" => "application/pdf",
            _ => return None,
        }
        .to_string(),
    )
}

/// Map a MIME type back to its canonical file extension.
///
/// Returns `"bin"` if the MIME type is unknown.
pub fn ext_from_mime(mime: Option<&str>) -> &'static str {
    match mime.unwrap_or("").to_ascii_lowercase().as_str() {
        "image/png" => "png",
        "image/gif" => "gif",
        "image/jpeg" | "image/jpg" => "jpg",
        "image/webp" => "webp",
        "image/bmp" => "bmp",
        "video/mp4" => "mp4",
        "video/quicktime" => "mov",
        "video/x-msvideo" => "avi",
        "video/x-matroska" => "mkv",
        "video/webm" => "webm",
        "video/x-m4v" => "m4v",
        "video/x-ms-wmv" => "wmv",
        "video/x-flv" => "flv",
        "video/mpeg" => "mpeg",
        "video/mp2t" => "ts",
        "audio/mpeg" => "mp3",
        "audio/wav" | "audio/x-wav" => "wav",
        "audio/mp4" | "audio/x-m4a" => "m4a",
        "audio/flac" | "audio/x-flac" => "flac",
        "audio/ogg" => "ogg",
        "audio/aac" => "aac",
        "audio/opus" => "opus",
        "audio/x-ms-wma" => "wma",
        "application/pdf" => "pdf",
        _ => "bin",
    }
}

// ============================================================================
// Tests
// ============================================================================

#[cfg(test)]
mod tests {
    use super::*;

    // Unified extension tests
    #[test]
    fn normalize_extension_handles_image_formats() {
        assert_eq!(normalize_extension(Some("photo.jpg")), "jpg");
        assert_eq!(normalize_extension(Some("photo.JPG")), "jpg");
        assert_eq!(normalize_extension(Some("image.png")), "png");
    }

    #[test]
    fn normalize_extension_handles_video_formats() {
        assert_eq!(normalize_extension(Some("video.mp4")), "mp4");
        assert_eq!(normalize_extension(Some("video.MP4")), "mp4");
        assert_eq!(normalize_extension(Some("movie.mov")), "mov");
    }

    #[test]
    fn normalize_extension_handles_audio_formats() {
        assert_eq!(normalize_extension(Some("audio.mp3")), "mp3");
        assert_eq!(normalize_extension(Some("audio.MP3")), "mp3");
        assert_eq!(normalize_extension(Some("sound.wav")), "wav");
    }

    #[test]
    fn normalize_extension_handles_pdf() {
        assert_eq!(normalize_extension(Some("document.pdf")), "pdf");
        assert_eq!(normalize_extension(Some("document.PDF")), "pdf");
    }

    #[test]
    fn normalize_extension_defaults_to_bin_for_unknown() {
        assert_eq!(normalize_extension(Some("file.xyz")), "bin");
        assert_eq!(normalize_extension(None), "bin");
    }

    // Helper function tests
    #[test]
    fn get_extension_lowercase_returns_lowercase_extension() {
        use std::path::Path;
        assert_eq!(
            get_extension_lowercase(Path::new("file.PNG")),
            Some("png".to_string())
        );
        assert_eq!(
            get_extension_lowercase(Path::new("file.JpEg")),
            Some("jpeg".to_string())
        );
    }

    #[test]
    fn get_extension_lowercase_returns_none_for_no_extension() {
        use std::path::Path;
        assert_eq!(get_extension_lowercase(Path::new("noext")), None);
        assert_eq!(get_extension_lowercase(Path::new(".hidden")), None);
    }

    // Path-based normalization tests
    #[test]
    fn normalize_extension_from_path_works() {
        use std::path::Path;
        assert_eq!(normalize_extension_from_path(Path::new("video.MP4")), "mp4");
        assert_eq!(normalize_extension_from_path(Path::new("movie.mov")), "mov");
        assert_eq!(normalize_extension_from_path(Path::new("audio.MP3")), "mp3");
    }

    // MIME type mapping tests
    #[test]
    fn infer_mime_handles_common_formats() {
        assert_eq!(infer_mime("image.png"), Some("image/png".to_string()));
        assert_eq!(infer_mime("photo.jpg"), Some("image/jpeg".to_string()));
        assert_eq!(infer_mime("photo.JPEG"), Some("image/jpeg".to_string()));
        assert_eq!(infer_mime("anim.gif"), Some("image/gif".to_string()));
        assert_eq!(infer_mime("img.webp"), Some("image/webp".to_string()));
        assert_eq!(infer_mime("img.bmp"), Some("image/bmp".to_string()));
        assert_eq!(infer_mime("img.tiff"), Some("image/tiff".to_string()));
        assert_eq!(infer_mime("img.TIF"), Some("image/tiff".to_string()));
        assert_eq!(infer_mime("video.mp4"), Some("video/mp4".to_string()));
        assert_eq!(infer_mime("audio.mp3"), Some("audio/mpeg".to_string()));
        assert_eq!(
            infer_mime("document.pdf"),
            Some("application/pdf".to_string())
        );
    }

    #[test]
    fn infer_mime_returns_none_for_unknown_extension() {
        assert_eq!(infer_mime("document.xyz"), None);
        assert_eq!(infer_mime("noext"), None);
    }

    #[test]
    fn ext_from_mime_roundtrips_common_types() {
        assert_eq!(ext_from_mime(infer_mime("image.png").as_deref()), "png");
        assert_eq!(ext_from_mime(infer_mime("photo.jpg").as_deref()), "jpg");
        assert_eq!(ext_from_mime(infer_mime("video.mp4").as_deref()), "mp4");
        assert_eq!(ext_from_mime(infer_mime("audio.mp3").as_deref()), "mp3");
        assert_eq!(ext_from_mime(infer_mime("audio.wav").as_deref()), "wav");
        assert_eq!(ext_from_mime(infer_mime("document.pdf").as_deref()), "pdf");
    }

    #[test]
    fn ext_from_mime_falls_back_to_bin() {
        assert_eq!(ext_from_mime(Some("application/unknown")), "bin");
        assert_eq!(ext_from_mime(None), "bin");
    }

    // Helper for creating test image bytes
    fn create_test_png_bytes(width: u32, height: u32) -> Vec<u8> {
        let img = image::RgbaImage::from_pixel(width, height, image::Rgba([255, 0, 0, 255]));
        let mut bytes = Vec::new();
        img.write_to(
            &mut std::io::Cursor::new(&mut bytes),
            image::ImageFormat::Png,
        )
        .unwrap();
        bytes
    }

    // compress_and_resize_image tests
    #[test]
    fn compress_and_resize_image_within_bounds_produces_valid_jpeg() {
        let png_bytes = create_test_png_bytes(50, 50);
        let result = compress_and_resize_image(&png_bytes, 100, 100, 80);
        assert!(result.is_ok(), "Expected Ok, got Err: {:?}", result);

        let jpeg_bytes = result.unwrap();
        // Verify output is a valid JPEG by decoding it
        let reader = ImageReader::new(Cursor::new(&jpeg_bytes))
            .with_guessed_format()
            .unwrap();
        let img = reader.decode().unwrap();
        assert_eq!(
            img.dimensions(),
            (50, 50),
            "Image within bounds should not be resized"
        );
    }

    #[test]
    fn compress_and_resize_image_exceeding_max_gets_resized() {
        let png_bytes = create_test_png_bytes(200, 300);
        let result = compress_and_resize_image(&png_bytes, 100, 100, 80);
        assert!(result.is_ok(), "Expected Ok, got Err: {:?}", result);

        let jpeg_bytes = result.unwrap();
        let reader = ImageReader::new(Cursor::new(&jpeg_bytes))
            .with_guessed_format()
            .unwrap();
        let img = reader.decode().unwrap();
        let (w, h) = img.dimensions();
        assert!(w <= 100, "Width {} should be <= 100", w);
        assert!(h <= 100, "Height {} should be <= 100", h);
    }

    #[test]
    fn compress_and_resize_image_invalid_bytes_returns_error() {
        let result = compress_and_resize_image(b"not an image", 100, 100, 80);
        assert!(result.is_err(), "Expected Err for invalid bytes");
    }

    #[test]
    fn compress_and_resize_image_quality_affects_output_size() {
        let png_bytes = create_test_png_bytes(100, 100);
        let high_quality = compress_and_resize_image(&png_bytes, 200, 200, 95).unwrap();
        let low_quality = compress_and_resize_image(&png_bytes, 200, 200, 10).unwrap();
        assert!(
            high_quality.len() > low_quality.len(),
            "Higher quality ({}) should produce larger output than lower quality ({})",
            high_quality.len(),
            low_quality.len()
        );
    }

    // compress_png tests
    #[test]
    fn compress_png_valid_input_produces_valid_png() {
        let png_bytes = create_test_png_bytes(64, 64);
        let result = compress_png(&png_bytes, 50);
        assert!(result.is_ok(), "Expected Ok, got Err: {:?}", result);

        let output = result.unwrap();
        // Verify output is a valid PNG by decoding it
        let reader = ImageReader::new(Cursor::new(&output))
            .with_guessed_format()
            .unwrap();
        let img = reader.decode().unwrap();
        assert_eq!(img.dimensions(), (64, 64));
    }

    #[test]
    fn compress_png_invalid_bytes_returns_error() {
        let result = compress_png(b"not an image", 50);
        assert!(result.is_err(), "Expected Err for invalid bytes");
    }

    // normalize_path_key tests
    #[test]
    fn normalize_path_key_existing_file_returns_canonicalized_path() {
        let temp_dir = std::env::temp_dir();
        let temp_file_path = temp_dir.join("file_utils_test_normalize.txt");
        // Create a temp file so canonicalize succeeds
        fs::write(&temp_file_path, "test").unwrap();

        let key = normalize_path_key(&temp_file_path);
        let expected = fs::canonicalize(&temp_file_path)
            .unwrap()
            .to_string_lossy()
            .to_string();

        // Clean up
        let _ = fs::remove_file(&temp_file_path);

        assert_eq!(
            key, expected,
            "Should return canonicalized path for existing file"
        );
    }

    #[test]
    fn normalize_path_key_nonexistent_path_falls_back_to_path_as_is() {
        let nonexistent = Path::new("/this/path/does/not/exist/file.txt");
        let key = normalize_path_key(nonexistent);
        assert_eq!(
            key,
            nonexistent.to_string_lossy().to_string(),
            "Should fall back to path as-is when canonicalize fails"
        );
    }

    // ── Video extension canonical set tests ───────────────────────────────────

    #[test]
    fn canonical_video_extensions_includes_all_recognized_formats() {
        let expected = [
            "mp4", "mov", "m4v", "webm", "mkv", "avi", "wmv", "flv", "mpeg", "mpg", "ts", "3gp",
            "ogv",
        ];
        for ext in &expected {
            assert!(
                super::CANONICAL_VIDEO_EXTENSIONS.contains(ext),
                "missing canonical video extension: {ext}"
            );
        }
    }

    #[test]
    fn is_known_media_extension_covers_canonical_video_set() {
        for ext in super::CANONICAL_VIDEO_EXTENSIONS {
            assert!(
                super::is_known_media_extension(Some(ext)),
                "is_known_media_extension should accept canonical video ext: {ext}"
            );
        }
    }

    #[test]
    fn platform_supported_video_extensions_macos_subset_of_canonical() {
        let macos_supported = super::platform_supported_video_extensions();
        for ext in macos_supported {
            assert!(
                super::CANONICAL_VIDEO_EXTENSIONS.contains(ext),
                "macOS supported set has non-canonical ext: {ext}"
            );
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_supported_video_extensions_excludes_unplayable_containers() {
        let supported = super::platform_supported_video_extensions();
        // MKV/AVI/FLV/WMV/MPEG/TS are not playable in WKWebView (AVPlayer)
        assert!(!supported.contains(&"mkv"));
        assert!(!supported.contains(&"avi"));
        assert!(!supported.contains(&"flv"));
        assert!(!supported.contains(&"wmv"));
        assert!(!supported.contains(&"mpeg"));
        assert!(!supported.contains(&"mpg"));
        assert!(!supported.contains(&"ts"));
        // MP4/MOV/M4V are always playable
        assert!(supported.contains(&"mp4"));
        assert!(supported.contains(&"mov"));
        assert!(supported.contains(&"m4v"));
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn windows_supported_video_extensions_includes_mkv_avi() {
        let supported = super::platform_supported_video_extensions();
        // WebView2 (Chromium) supports MKV/AVI via bundled ffmpeg
        assert!(supported.contains(&"mkv"));
        assert!(supported.contains(&"avi"));
        assert!(supported.contains(&"mp4"));
        assert!(supported.contains(&"mov"));
    }
}

// ============================================================================
// Image Compression and Resizing
// ============================================================================

/// Compresses and resizes an image for thumbnail usage.
///
/// Takes the raw image bytes, resizes it to fit within the specified maximum dimensions,
/// and compresses it as a JPEG with the given quality.
///
/// # Arguments
/// * `bytes` - The raw image bytes
/// * `max_width` - Maximum allowed width (the image will be resized down if larger)
/// * `max_height` - Maximum allowed height (the image will be resized down if larger)
/// * `quality` - JPEG compression quality (0-100, higher is better quality)
///
/// # Returns
/// The compressed JPEG bytes, or an error string
pub fn compress_and_resize_image(
    bytes: &[u8],
    max_width: u32,
    max_height: u32,
    quality: u8,
) -> Result<Vec<u8>, String> {
    let reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .context("Failed to detect image format")?;

    let img = reader.decode().context("Failed to decode image")?;

    let (original_width, original_height) = img.dimensions();

    let resized_img = if original_width > max_width || original_height > max_height {
        img.resize(max_width, max_height, imageops::FilterType::Lanczos3)
    } else {
        img
    };

    let mut buffer = Vec::new();
    let mut cursor = Cursor::new(&mut buffer);
    let encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut cursor, quality);
    resized_img
        .write_with_encoder(encoder)
        .context("Failed to write compressed image")?;

    Ok(buffer)
}

/// Compresses an image as a PNG without resizing.
///
/// # Arguments
/// * `bytes` - The raw image bytes
/// * `quality` - PNG compression level (0-100, higher is better quality but slower)
///
/// # Returns
/// The compressed PNG bytes, or an error string
pub fn compress_png(bytes: &[u8], _quality: u8) -> Result<Vec<u8>, String> {
    let reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .context("Failed to detect image format")?;

    let img = reader.decode().context("Failed to decode image")?;

    let mut buffer = Vec::new();
    let mut cursor = Cursor::new(&mut buffer);

    let encoder = image::codecs::png::PngEncoder::new_with_quality(
        &mut cursor,
        image::codecs::png::CompressionType::Default,
        image::codecs::png::FilterType::Adaptive,
    );

    img.write_with_encoder(encoder)
        .context("Failed to write compressed PNG")?;

    Ok(buffer)
}
