use super::*;
use crate::error::PressInsertError;
use crate::file_utils;
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine as _;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::Manager;

/// Monotonic counter guaranteeing filename uniqueness even when two calls
/// share the same nanosecond timestamp (possible under parallel test
/// execution or concurrent thumbnail operations).
static FILENAME_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Build a unique filename for content media files. Combines a
/// nanosecond-precision timestamp with a monotonic counter tiebreaker so
/// that rapid or concurrent calls never collide.
pub(crate) fn build_content_media_filename(kind: &str, extension: &str) -> String {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let seq = FILENAME_COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("{}{}_{}.{}", kind, nanos, seq, extension)
}

/// Trim and reject empty file paths. Shared by commands that take a path input.
fn require_non_empty_path(raw: &str) -> Result<&str, PressInsertError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(PressInsertError::Validation {
            message: "File path is empty".to_string(),
        });
    }
    Ok(trimmed)
}

/// Canonicalize, verify it's a non-empty file. Shared by `save_content_file_path`
/// and `save_page_thumbnail_from_path`.
fn canonicalize_and_validate_file(raw_path: &str) -> Result<PathBuf, PressInsertError> {
    let canonical_path = fs::canonicalize(raw_path).map_err(|e| PressInsertError::Validation {
        message: format!("File does not exist or cannot be accessed: {}", e),
    })?;
    let metadata = fs::metadata(&canonical_path)?;
    if !metadata.is_file() {
        return Err(PressInsertError::Validation {
            message: "Path is not a file".to_string(),
        });
    }
    if metadata.len() == 0 {
        return Err(PressInsertError::Validation {
            message: "File is empty".to_string(),
        });
    }
    Ok(canonical_path)
}

pub fn read_content_file_data_url(
    app_handle: AppHandle,
    input: ReadContentFileDataUrlInput,
) -> Result<String, PressInsertError> {
    let raw_path = require_non_empty_path(&input.file_path)?;
    let canonical_file_path =
        crate::media_protocol::authorized_media_path(&app_handle, Path::new(raw_path))?;

    let metadata = fs::metadata(&canonical_file_path)?;
    if metadata.len() > MAX_IMAGE_DATA_URL_FILE_BYTES {
        return Err(PressInsertError::Validation {
            message: format!(
                "File is too large for data URL fallback ({} bytes > {} bytes)",
                metadata.len(),
                MAX_IMAGE_DATA_URL_FILE_BYTES
            ),
        });
    }

    let bytes = file_utils::read_file_bounded(&canonical_file_path, MAX_IMAGE_DATA_URL_FILE_BYTES)?;
    let mime_type = file_utils::infer_mime(canonical_file_path.to_string_lossy().as_ref())
        .unwrap_or_else(|| "application/octet-stream".to_string());
    let encoded = BASE64_STANDARD.encode(bytes);

    Ok(format!("data:{};base64,{}", mime_type, encoded))
}

/// Check whether a file exists at the given path.
/// Returns `true` if the path points to an existing file (not a directory).
pub fn check_file_exists(
    app_handle: AppHandle,
    input: super::SaveContentFilePathInput,
) -> Result<bool, PressInsertError> {
    let raw_path = input.file_path.trim();
    if raw_path.is_empty() {
        return Ok(false);
    }
    match crate::media_protocol::authorized_media_path(&app_handle, Path::new(raw_path)) {
        Ok(path) => Ok(path.is_file()),
        Err(PressInsertError::Io(error)) if error.kind() == std::io::ErrorKind::NotFound => {
            Ok(false)
        }
        Err(error) => Err(error),
    }
}

/// Return basic metadata for a file at the given path.
pub fn get_file_info(
    app_handle: AppHandle,
    input: super::SaveContentFilePathInput,
) -> Result<super::FileInfo, PressInsertError> {
    let raw_path = require_non_empty_path(&input.file_path)?;
    let authorized =
        crate::media_protocol::authorized_media_path(&app_handle, Path::new(raw_path))?;
    let metadata = fs::metadata(authorized)?;
    Ok(super::FileInfo {
        size: metadata.len(),
    })
}

/// Open a file with the operating system's default associated application.
///
/// The shell plugin's `open` is scoped for URLs and rejects absolute file
/// paths, so this command invokes the platform's native file opener directly.
pub fn open_in_system(
    app_handle: AppHandle,
    input: super::SaveContentFilePathInput,
) -> Result<(), PressInsertError> {
    let raw_path = require_non_empty_path(&input.file_path)?;
    let authorized =
        crate::media_protocol::authorized_media_path(&app_handle, Path::new(raw_path))?;
    if !authorized.exists() {
        return Err(PressInsertError::Validation {
            message: format!("File does not exist: {}", raw_path),
        });
    }
    open_path_with_system_default(authorized.to_str().ok_or_else(|| {
        PressInsertError::Validation {
            message: "Invalid file path".into(),
        }
    })?)
    .map_err(|e| PressInsertError::Internal(format!("Failed to open file: {}", e)))?;
    Ok(())
}

#[cfg(target_os = "macos")]
fn open_path_with_system_default(path: &str) -> std::io::Result<()> {
    let status = std::process::Command::new("open").arg(path).status()?;
    if status.success() {
        Ok(())
    } else {
        // `open` exits non-zero when no default application is bound to the
        // file type (or the launch is rejected). macOS does not surface a
        // picker in this case, so report the failure to the caller.
        Err(std::io::Error::other(
            "macOS `open` failed — no default application is bound to this file type, or the launch was rejected",
        ))
    }
}

#[cfg(windows)]
fn open_path_with_system_default(path: &str) -> std::io::Result<()> {
    use std::os::windows::process::CommandExt;
    // CREATE_NO_WINDOW prevents a console window from flashing on screen.
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    // `start "" <path>` — the empty title is required so the path is not
    // treated as the window title when it contains spaces. When no app is
    // bound to the file type, Windows itself surfaces the "How do you want
    // to open this file?" picker, so no extra handling is needed here.
    std::process::Command::new("cmd")
        .args(["/C", "start", "", path])
        .creation_flags(CREATE_NO_WINDOW)
        .status()
        .map(|_| ())
}

#[cfg(not(any(target_os = "macos", windows)))]
fn open_path_with_system_default(_path: &str) -> std::io::Result<()> {
    Err(std::io::Error::new(
        std::io::ErrorKind::Unsupported,
        "Opening files is only supported on macOS and Windows",
    ))
}

/// Validate and save a file path reference without copying the file.
/// This is used when the user selects an existing file from their filesystem.
/// The function validates that the file exists and returns its canonical absolute path.
pub fn save_content_file_path(
    app_handle: AppHandle,
    input: super::SaveContentFilePathInput,
) -> Result<String, PressInsertError> {
    let raw_path = require_non_empty_path(&input.file_path)?;
    let authorized =
        crate::media_protocol::authorized_media_path(&app_handle, Path::new(raw_path))?;
    let canonical_path = canonicalize_and_validate_file(authorized.to_str().ok_or_else(|| {
        PressInsertError::Validation {
            message: "Invalid file path".into(),
        }
    })?)?;
    Ok(canonical_path.to_string_lossy().to_string())
}

/// Save a page thumbnail from a filesystem path. The file is read and
/// compressed on the backend, avoiding IPC binary transfer of the raw image
/// bytes (which causes 6-8x JSON payload bloat when sent as `number[]`).
pub fn save_page_thumbnail_from_path(
    app_handle: AppHandle,
    input: super::SaveContentFilePathInput,
) -> Result<String, PressInsertError> {
    let raw_path = require_non_empty_path(&input.file_path)?;
    let authorized =
        crate::media_protocol::authorized_media_path(&app_handle, Path::new(raw_path))?;
    let canonical_path = canonicalize_and_validate_file(authorized.to_str().ok_or_else(|| {
        PressInsertError::Validation {
            message: "Invalid file path".into(),
        }
    })?)?;
    let bytes = file_utils::read_file_bounded(&canonical_path, MAX_IMAGE_DATA_URL_FILE_BYTES)?;
    compress_and_save_thumbnail_bytes(&app_handle, &bytes)
}

pub(crate) fn compress_and_save_thumbnail_bytes(
    app_handle: &AppHandle,
    bytes: &[u8],
) -> Result<String, PressInsertError> {
    if bytes.is_empty() {
        return Err(PressInsertError::Validation {
            message: "Thumbnail data is empty".to_string(),
        });
    }
    let compressed_bytes = file_utils::compress_and_resize_image(
        bytes,
        THUMBNAIL_MAX_WIDTH,
        THUMBNAIL_MAX_HEIGHT,
        THUMBNAIL_JPEG_QUALITY,
    )
    .map_err(|error| {
        PressInsertError::Internal(format!("Failed to compress thumbnail: {error}"))
    })?;

    if compressed_bytes.len() as u64 > MAX_THUMBNAIL_FILE_BYTES {
        return Err(PressInsertError::Validation {
            message: format!(
                "Compressed thumbnail data still too large ({} bytes > {} bytes)",
                compressed_bytes.len(),
                MAX_THUMBNAIL_FILE_BYTES
            ),
        });
    }

    let app_data_dir = crate::database::app_data_dir(app_handle)?;
    let thumbnails_dir = app_data_dir.join(PAGE_THUMBNAILS_DIR_NAME);

    fs::create_dir_all(&thumbnails_dir)?;

    let extension = "jpg"; // Always use JPEG for compressed thumbnails
    let file_name = build_content_media_filename("page_thumbnail_", extension);
    let file_path = thumbnails_dir.join(file_name);

    fs::write(&file_path, &compressed_bytes)?;

    app_handle
        .asset_protocol_scope()
        .allow_file(&file_path)
        .map_err(|error| {
            PressInsertError::Internal(format!("Media authorization failed: {error}"))
        })?;
    Ok(file_path.to_string_lossy().to_string())
}

/// Probe a video file for codec compatibility warnings. Non-fatal: returns
/// an empty list for non-video files, unreadable files, or parse failures.
pub fn probe_video_codec(
    app_handle: AppHandle,
    input: super::SaveContentFilePathInput,
) -> Result<super::VideoProbeWarnings, PressInsertError> {
    let path = crate::media_protocol::authorized_media_path(
        &app_handle,
        Path::new(input.file_path.trim()),
    )?;
    if !path.is_file() {
        return Ok(super::VideoProbeWarnings { warnings: vec![] });
    }
    let Some(result) = crate::video_codec::probe_video(&path) else {
        return Ok(super::VideoProbeWarnings { warnings: vec![] });
    };
    Ok(super::VideoProbeWarnings {
        warnings: build_video_warnings(result.codec, result.faststart),
    })
}

/// Generate a first-frame JPEG thumbnail for a video file (macOS `qlmanage`
/// / Windows `IShellItemImageFactory`). Returns the absolute path to the
/// JPEG, or an empty string when generation is unavailable or the codec is
/// unsupported. Returns `Validation` error only when the input path does not
/// point to a file.
pub fn generate_video_thumbnail(
    app_handle: AppHandle,
    input: super::GenerateVideoThumbnailInput,
) -> Result<String, PressInsertError> {
    let video_path = crate::media_protocol::authorized_media_path(
        &app_handle,
        Path::new(input.video_path.trim()),
    )?;
    if !video_path.is_file() {
        return Err(PressInsertError::Validation {
            message: "Video file does not exist".to_string(),
        });
    }

    let app_data_dir = crate::database::app_data_dir(&app_handle)?;
    let thumb_dir = app_data_dir.join(VIDEO_THUMBNAILS_DIR_NAME);

    let result = crate::video_thumb::generate_video_thumbnail(&video_path, &thumb_dir);

    match result {
        Some(path) => {
            app_handle
                .asset_protocol_scope()
                .allow_file(&path)
                .map_err(|error| {
                    PressInsertError::Internal(format!("Media authorization failed: {error}"))
                })?;
            Ok(path.to_string_lossy().to_string())
        }
        None => Ok(String::new()),
    }
}

/// Pure mapping from probe result to user-facing warnings. Extracted for
/// unit testing without an `AppHandle` or filesystem.
fn build_video_warnings(
    codec: crate::video_codec::VideoCodec,
    faststart: bool,
) -> Vec<super::VideoProbeWarning> {
    use super::constants::*;
    use crate::video_codec::VideoCodec;
    let mut warnings = Vec::new();
    match codec {
        VideoCodec::H265 => {
            #[cfg(target_os = "windows")]
            warnings.push(super::VideoProbeWarning {
                code: "hevc_on_windows".into(),
                message: VIDEO_WARN_HEVC_ON_WINDOWS.into(),
            });
        }
        VideoCodec::Av1 => warnings.push(super::VideoProbeWarning {
            code: "av1".into(),
            message: VIDEO_WARN_AV1.into(),
        }),
        VideoCodec::Unknown => warnings.push(super::VideoProbeWarning {
            code: "unknown_codec".into(),
            message: VIDEO_WARN_UNKNOWN_CODEC.into(),
        }),
        _ => {}
    }
    if !faststart {
        warnings.push(super::VideoProbeWarning {
            code: "no_faststart".into(),
            message: VIDEO_WARN_NO_FASTSTART.into(),
        });
    }
    warnings
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::video_codec::VideoCodec;

    #[test]
    fn build_video_warnings_h264_faststart_is_empty() {
        assert!(build_video_warnings(VideoCodec::H264, true).is_empty());
    }

    #[test]
    fn build_video_warnings_av1_emits_av1_warning() {
        let w = build_video_warnings(VideoCodec::Av1, true);
        assert_eq!(w.len(), 1);
        assert_eq!(w[0].code, "av1");
    }

    #[test]
    fn build_video_warnings_unknown_emits_unknown_warning() {
        let w = build_video_warnings(VideoCodec::Unknown, true);
        assert_eq!(w.len(), 1);
        assert_eq!(w[0].code, "unknown_codec");
    }

    #[test]
    fn build_video_warnings_no_faststart_appends_warning() {
        let w = build_video_warnings(VideoCodec::H264, false);
        assert_eq!(w.len(), 1);
        assert_eq!(w[0].code, "no_faststart");
    }

    #[test]
    fn build_video_warnings_combines_codec_and_faststart() {
        let w = build_video_warnings(VideoCodec::Av1, false);
        assert_eq!(w.len(), 2);
        assert_eq!(w[0].code, "av1");
        assert_eq!(w[1].code, "no_faststart");
    }

    #[test]
    #[cfg(target_os = "windows")]
    fn build_video_warnings_h265_on_windows_emits_hevc_warning() {
        let w = build_video_warnings(VideoCodec::H265, true);
        assert_eq!(w.len(), 1);
        assert_eq!(w[0].code, "hevc_on_windows");
    }

    #[test]
    #[cfg(not(target_os = "windows"))]
    fn build_video_warnings_h265_off_windows_is_empty() {
        assert!(build_video_warnings(VideoCodec::H265, true).is_empty());
    }
}
