//! Shared file utility functions for extension handling across modules.
//!
//! This module provides common functionality for normalizing and validating
//! file extensions, used by both clipboard and database modules.

use image::{imageops, GenericImageView, ImageReader};
use std::fs;
use std::io::Cursor;
use std::path::Path;

// ============================================================================
// Image Extension Handling
// ============================================================================

/// Normalize image file extension to a standard format.
///
/// Takes an optional file name (as `Option<&str>`) and returns the normalized
/// extension as a static string slice. Defaults to "png" for unknown formats.
///
/// # Examples
/// ```ignore
/// assert_eq!(normalize_image_extension(Some("photo.JPG")), "jpg");
/// assert_eq!(normalize_image_extension(Some("image.png")), "png");
/// assert_eq!(normalize_image_extension(Some("doc.pdf")), "png"); // default
/// assert_eq!(normalize_image_extension(None), "png");
/// ```
pub fn normalize_image_extension(file_name: Option<&str>) -> &'static str {
    let extension = file_name
        .and_then(|name| Path::new(name).extension())
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase());

    match extension.as_deref() {
        Some("jpg") | Some("jpeg") => "jpg",
        Some("png") => "png",
        Some("gif") => "gif",
        Some("webp") => "webp",
        Some("bmp") => "bmp",
        Some("tiff") | Some("tif") => "tiff",
        _ => "png",
    }
}

/// Check if a file has a supported image extension (case-insensitive).
///
/// # Examples
/// ```ignore
/// assert!(is_supported_image_extension("png"));
/// assert!(!is_supported_image_extension("xyz"));
/// ```
pub fn is_supported_image_extension(extension: Option<&str>) -> bool {
    matches!(
        extension.map(|e| e.to_ascii_lowercase()).as_deref(),
        Some("png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "tif" | "tiff")
    )
}

// ============================================================================
// Video Extension Handling
// ============================================================================

/// Normalize video file extension to a standard format.
///
/// Takes an optional file name (as `Option<&str>`) and returns the normalized
/// extension as a static string slice.
///
/// # Examples
/// ```ignore
/// assert_eq!(normalize_video_extension(Some("movie.MOV")), "mov");
/// assert_eq!(normalize_video_extension(Some("video.MPEG")), "mpg");
/// ```
pub fn normalize_video_extension(file_name: Option<&str>) -> &'static str {
    let extension = file_name
        .and_then(|name| Path::new(name).extension())
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase());

    match extension.as_deref() {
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
        _ => "mp4", // default for unknown formats
    }
}

/// Normalize video file extension from a Path reference.
///
/// Convenience function for Path-based APIs.
pub fn normalize_video_extension_from_path(path: &Path) -> String {
    let extension = path
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase());

    match extension.as_deref() {
        Some("mp4") => "mp4".to_string(),
        Some("mov") => "mov".to_string(),
        Some("mkv") => "mkv".to_string(),
        Some("avi") => "avi".to_string(),
        Some("webm") => "webm".to_string(),
        Some("m4v") => "m4v".to_string(),
        Some("wmv") => "wmv".to_string(),
        Some("flv") => "flv".to_string(),
        Some("mpeg") | Some("mpg") => "mpg".to_string(),
        Some("ts") => "ts".to_string(),
        _ => "mp4".to_string(),
    }
}

/// Check if a file has a supported video extension (case-insensitive).
pub fn is_supported_video_extension(extension: Option<&str>) -> bool {
    matches!(
        extension.map(|e| e.to_ascii_lowercase()).as_deref(),
        Some(
            "mp4" | "mov" | "mkv" | "avi" | "webm" | "m4v" | "wmv" | "flv" | "mpeg" | "mpg" | "ts"
        )
    )
}

// ============================================================================
// Audio Extension Handling
// ============================================================================

/// Normalize audio file extension to a standard format.
///
/// Takes an optional file name (as `Option<&str>`) and returns the normalized
/// extension as a static string slice.
pub fn normalize_audio_extension(file_name: Option<&str>) -> &'static str {
    let extension = file_name
        .and_then(|name| Path::new(name).extension())
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase());

    match extension.as_deref() {
        Some("mp3") => "mp3",
        Some("wav") => "wav",
        Some("m4a") => "m4a",
        Some("flac") => "flac",
        Some("ogg") => "ogg",
        Some("aac") => "aac",
        Some("opus") => "opus",
        Some("wma") => "wma",
        _ => "mp3", // default for unknown formats
    }
}

/// Normalize audio file extension from a Path reference.
///
/// Convenience function for Path-based APIs.
pub fn normalize_audio_extension_from_path(path: &Path) -> String {
    let extension = path
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase());

    match extension.as_deref() {
        Some("mp3") => "mp3".to_string(),
        Some("wav") => "wav".to_string(),
        Some("m4a") => "m4a".to_string(),
        Some("flac") => "flac".to_string(),
        Some("ogg") => "ogg".to_string(),
        Some("aac") => "aac".to_string(),
        Some("opus") => "opus".to_string(),
        Some("wma") => "wma".to_string(),
        _ => "mp3".to_string(),
    }
}

/// Check if a file has a supported audio extension (case-insensitive).
pub fn is_supported_audio_extension(extension: Option<&str>) -> bool {
    matches!(
        extension.map(|e| e.to_ascii_lowercase()).as_deref(),
        Some("mp3" | "wav" | "m4a" | "flac" | "ogg" | "aac" | "opus" | "wma")
    )
}

// ============================================================================
// General Extension Helpers
// ============================================================================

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
        _ => "bin",
    }
}

// ============================================================================
// Tests
// ============================================================================

#[cfg(test)]
mod tests {
    use super::*;

    // Image extension tests
    #[test]
    fn normalize_image_extension_handles_common_formats() {
        assert_eq!(normalize_image_extension(Some("photo.jpg")), "jpg");
        assert_eq!(normalize_image_extension(Some("photo.jpeg")), "jpg");
        assert_eq!(normalize_image_extension(Some("photo.JPG")), "jpg");
        assert_eq!(normalize_image_extension(Some("image.png")), "png");
        assert_eq!(normalize_image_extension(Some("image.PNG")), "png");
        assert_eq!(normalize_image_extension(Some("anim.gif")), "gif");
        assert_eq!(normalize_image_extension(Some("photo.webp")), "webp");
        assert_eq!(normalize_image_extension(Some("photo.bmp")), "bmp");
        assert_eq!(normalize_image_extension(Some("photo.tiff")), "tiff");
        assert_eq!(normalize_image_extension(Some("photo.tif")), "tiff");
    }

    #[test]
    fn normalize_image_extension_defaults_to_png_for_unknown() {
        assert_eq!(normalize_image_extension(Some("document.pdf")), "png");
        assert_eq!(normalize_image_extension(None), "png");
    }

    // Video extension tests
    #[test]
    fn normalize_video_extension_handles_common_formats() {
        assert_eq!(normalize_video_extension(Some("video.mp4")), "mp4");
        assert_eq!(normalize_video_extension(Some("video.MP4")), "mp4");
        assert_eq!(normalize_video_extension(Some("movie.mov")), "mov");
        assert_eq!(normalize_video_extension(Some("movie.MOV")), "mov");
        assert_eq!(normalize_video_extension(Some("video.mkv")), "mkv");
        assert_eq!(normalize_video_extension(Some("video.avi")), "avi");
        assert_eq!(normalize_video_extension(Some("video.webm")), "webm");
        assert_eq!(normalize_video_extension(Some("video.m4v")), "m4v");
        assert_eq!(normalize_video_extension(Some("video.wmv")), "wmv");
        assert_eq!(normalize_video_extension(Some("video.flv")), "flv");
        assert_eq!(normalize_video_extension(Some("video.ts")), "ts");
    }

    #[test]
    fn normalize_video_extension_converts_mpeg_to_mpg() {
        assert_eq!(normalize_video_extension(Some("video.mpeg")), "mpg");
        assert_eq!(normalize_video_extension(Some("video.mpg")), "mpg");
    }

    #[test]
    fn normalize_video_extension_defaults_to_mp4_for_unknown() {
        assert_eq!(normalize_video_extension(Some("document.pdf")), "mp4");
        assert_eq!(normalize_video_extension(None), "mp4");
    }

    // Audio extension tests
    #[test]
    fn normalize_audio_extension_handles_common_formats() {
        assert_eq!(normalize_audio_extension(Some("audio.mp3")), "mp3");
        assert_eq!(normalize_audio_extension(Some("audio.MP3")), "mp3");
        assert_eq!(normalize_audio_extension(Some("sound.wav")), "wav");
        assert_eq!(normalize_audio_extension(Some("sound.m4a")), "m4a");
        assert_eq!(normalize_audio_extension(Some("sound.flac")), "flac");
        assert_eq!(normalize_audio_extension(Some("sound.ogg")), "ogg");
        assert_eq!(normalize_audio_extension(Some("sound.aac")), "aac");
        assert_eq!(normalize_audio_extension(Some("sound.opus")), "opus");
        assert_eq!(normalize_audio_extension(Some("sound.wma")), "wma");
    }

    #[test]
    fn normalize_audio_extension_defaults_to_mp3_for_unknown() {
        assert_eq!(normalize_audio_extension(Some("document.pdf")), "mp3");
        assert_eq!(normalize_audio_extension(None), "mp3");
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
    fn normalize_video_extension_from_path_works() {
        use std::path::Path;
        assert_eq!(
            normalize_video_extension_from_path(Path::new("video.MP4")),
            "mp4"
        );
        assert_eq!(
            normalize_video_extension_from_path(Path::new("movie.mov")),
            "mov"
        );
    }

    #[test]
    fn normalize_audio_extension_from_path_works() {
        use std::path::Path;
        assert_eq!(
            normalize_audio_extension_from_path(Path::new("audio.MP3")),
            "mp3"
        );
        assert_eq!(
            normalize_audio_extension_from_path(Path::new("sound.wav")),
            "wav"
        );
    }

    // Supported extension check tests
    #[test]
    fn is_supported_image_extension_works() {
        assert!(is_supported_image_extension(Some("png")));
        assert!(is_supported_image_extension(Some("PNG")));
        assert!(is_supported_image_extension(Some("jpg")));
        assert!(is_supported_image_extension(Some("gif")));
        assert!(!is_supported_image_extension(Some("pdf")));
        assert!(!is_supported_image_extension(None));
    }

    #[test]
    fn is_supported_video_extension_works() {
        assert!(is_supported_video_extension(Some("mp4")));
        assert!(is_supported_video_extension(Some("MP4")));
        assert!(is_supported_video_extension(Some("mov")));
        assert!(!is_supported_video_extension(Some("pdf")));
    }

    #[test]
    fn is_supported_audio_extension_works() {
        assert!(is_supported_audio_extension(Some("mp3")));
        assert!(is_supported_audio_extension(Some("MP3")));
        assert!(is_supported_audio_extension(Some("wav")));
        assert!(!is_supported_audio_extension(Some("pdf")));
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
    }

    #[test]
    fn infer_mime_returns_none_for_unknown_extension() {
        assert_eq!(infer_mime("document.pdf"), None);
        assert_eq!(infer_mime("noext"), None);
    }

    #[test]
    fn ext_from_mime_roundtrips_common_types() {
        assert_eq!(ext_from_mime(infer_mime("image.png").as_deref()), "png");
        assert_eq!(ext_from_mime(infer_mime("photo.jpg").as_deref()), "jpg");
        assert_eq!(ext_from_mime(infer_mime("video.mp4").as_deref()), "mp4");
        assert_eq!(ext_from_mime(infer_mime("audio.mp3").as_deref()), "mp3");
        assert_eq!(ext_from_mime(infer_mime("audio.wav").as_deref()), "wav");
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
        assert_eq!(img.dimensions(), (50, 50), "Image within bounds should not be resized");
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

        assert_eq!(key, expected, "Should return canonicalized path for existing file");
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
        .map_err(|e| format!("Failed to detect image format: {}", e))?;

    let img = reader
        .decode()
        .map_err(|e| format!("Failed to decode image: {}", e))?;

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
        .map_err(|e| format!("Failed to write compressed image: {}", e))?;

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
        .map_err(|e| format!("Failed to detect image format: {}", e))?;

    let img = reader
        .decode()
        .map_err(|e| format!("Failed to decode image: {}", e))?;

    let mut buffer = Vec::new();
    let mut cursor = Cursor::new(&mut buffer);

    let encoder = image::codecs::png::PngEncoder::new_with_quality(
        &mut cursor,
        image::codecs::png::CompressionType::Default,
        image::codecs::png::FilterType::Adaptive,
    );

    img.write_with_encoder(encoder)
        .map_err(|e| format!("Failed to write compressed PNG: {}", e))?;

    Ok(buffer)
}
