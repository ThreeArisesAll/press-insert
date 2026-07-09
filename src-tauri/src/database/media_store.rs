use super::*;
use crate::error::PressInsertError;
use crate::file_utils;
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine as _;
use std::sync::atomic::{AtomicU64, Ordering};

#[cfg(test)]
pub(super) fn is_allowed_content_file_path(canonical_path: &Path, app_data_dir: &Path) -> bool {
    let allowed_dirs = [
        app_data_dir.join(CONTENT_FILES_DIR_NAME),
        app_data_dir.join(PAGE_THUMBNAILS_DIR_NAME),
        app_data_dir.join("clipboard_files"),
        app_data_dir.join("imported_media"),
    ];

    allowed_dirs
        .iter()
        .any(|allowed_dir| canonical_path.starts_with(allowed_dir))
}

/// Monotonic counter guaranteeing filename uniqueness even when two calls
/// share the same nanosecond timestamp (possible under parallel test
/// execution or concurrent thumbnail operations).
static FILENAME_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Build a unique filename for content media files. Combines a
/// nanosecond-precision timestamp with a monotonic counter tiebreaker so
/// that rapid or concurrent calls never collide.
pub(super) fn build_content_media_filename(kind: &str, extension: &str) -> String {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let seq = FILENAME_COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("{}{}_{}.{}", kind, nanos, seq, extension)
}

fn infer_file_mime_type(path: &Path) -> String {
    crate::file_utils::infer_mime(path.to_string_lossy().as_ref())
        .unwrap_or_else(|| "application/octet-stream".to_string())
}

pub async fn save_content_file(
    app_handle: AppHandle,
    input: SaveContentFileInput,
) -> Result<String, PressInsertError> {
    if input.bytes.is_empty() {
        return Err(PressInsertError::Validation {
            message: "File data is empty".to_string(),
        });
    }

    if input.bytes.len() as u64 > MAX_FILE_DATA_BYTES {
        return Err(PressInsertError::Validation {
            message: format!(
                "File data too large ({} bytes > {} bytes)",
                input.bytes.len(),
                MAX_FILE_DATA_BYTES
            ),
        });
    }

    let app_data_dir = app_handle.path().app_data_dir().map_err(|e| {
        PressInsertError::Internal(format!("Failed to get app data directory: {}", e))
    })?;
    let files_dir = app_data_dir.join(CONTENT_FILES_DIR_NAME);

    fs::create_dir_all(&files_dir)?;

    let extension = file_utils::normalize_extension(input.file_name.as_deref());
    let file_name = build_content_media_filename("content_file_", extension);
    let file_path = files_dir.join(file_name);

    fs::write(&file_path, &input.bytes)?;

    Ok(file_path.to_string_lossy().to_string())
}

pub async fn read_content_file_data_url(
    _app_handle: AppHandle,
    input: ReadContentFileDataUrlInput,
) -> Result<String, PressInsertError> {
    let raw_path = input.file_path.trim();
    if raw_path.is_empty() {
        return Err(PressInsertError::Validation {
            message: "File path is empty".to_string(),
        });
    }

    let canonical_file_path = fs::canonicalize(raw_path)?;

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

    let bytes = fs::read(&canonical_file_path)?;
    let mime_type = infer_file_mime_type(&canonical_file_path);
    let encoded = BASE64_STANDARD.encode(bytes);

    Ok(format!("data:{};base64,{}", mime_type, encoded))
}

/// Check whether a file exists at the given path.
/// Returns `true` if the path points to an existing file (not a directory).
pub async fn check_file_exists(
    _app_handle: AppHandle,
    input: super::SaveContentFilePathInput,
) -> Result<bool, PressInsertError> {
    let raw_path = input.file_path.trim();
    if raw_path.is_empty() {
        return Ok(false);
    }
    let path = std::path::Path::new(raw_path);
    Ok(path.is_file())
}

/// Return basic metadata for a file at the given path.
pub async fn get_file_info(
    _app_handle: AppHandle,
    input: super::SaveContentFilePathInput,
) -> Result<super::FileInfo, PressInsertError> {
    let raw_path = input.file_path.trim();
    if raw_path.is_empty() {
        return Err(PressInsertError::Validation {
            message: "File path is empty".to_string(),
        });
    }
    let metadata = fs::metadata(raw_path)?;
    Ok(super::FileInfo {
        size: metadata.len(),
    })
}

/// Open a file with the operating system's default associated application.
///
/// The shell plugin's `open` is scoped for URLs and rejects absolute file
/// paths, so this command invokes the platform's native file opener directly.
pub async fn open_in_system(
    _app_handle: AppHandle,
    input: super::SaveContentFilePathInput,
) -> Result<(), PressInsertError> {
    let raw_path = input.file_path.trim();
    if raw_path.is_empty() {
        return Err(PressInsertError::Validation {
            message: "File path is empty".to_string(),
        });
    }
    if !Path::new(raw_path).exists() {
        return Err(PressInsertError::Validation {
            message: format!("File does not exist: {}", raw_path),
        });
    }
    open_path_with_system_default(raw_path)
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
        Err(std::io::Error::new(
            std::io::ErrorKind::Other,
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
pub async fn save_content_file_path(
    _app_handle: AppHandle,
    input: super::SaveContentFilePathInput,
) -> Result<String, PressInsertError> {
    let raw_path = input.file_path.trim();
    if raw_path.is_empty() {
        return Err(PressInsertError::Validation {
            message: "File path is empty".to_string(),
        });
    }

    // Canonicalize the path to resolve symlinks and normalize
    let canonical_path = fs::canonicalize(raw_path).map_err(|e| PressInsertError::Validation {
        message: format!("File does not exist or cannot be accessed: {}", e),
    })?;

    // Verify it's a file (not a directory)
    let metadata = fs::metadata(&canonical_path)?;
    if !metadata.is_file() {
        return Err(PressInsertError::Validation {
            message: "Path is not a file".to_string(),
        });
    }

    // Verify file is not empty
    if metadata.len() == 0 {
        return Err(PressInsertError::Validation {
            message: "File is empty".to_string(),
        });
    }

    Ok(canonical_path.to_string_lossy().to_string())
}

pub async fn save_page_thumbnail(
    app_handle: AppHandle,
    input: super::SavePageThumbnailInput,
) -> Result<String, PressInsertError> {
    if input.bytes.is_empty() {
        return Err(PressInsertError::Validation {
            message: "Thumbnail data is empty".to_string(),
        });
    }

    compress_and_save_thumbnail_bytes(&app_handle, &input.bytes).await
}

/// Save a page thumbnail from a filesystem path. The file is read and
/// compressed on the backend, avoiding IPC binary transfer of the raw image
/// bytes (which causes 6-8x JSON payload bloat when sent as `number[]`).
pub async fn save_page_thumbnail_from_path(
    app_handle: AppHandle,
    input: super::SaveContentFilePathInput,
) -> Result<String, PressInsertError> {
    let raw_path = input.file_path.trim();
    if raw_path.is_empty() {
        return Err(PressInsertError::Validation {
            message: "File path is empty".to_string(),
        });
    }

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

    let bytes = fs::read(&canonical_path)?;
    compress_and_save_thumbnail_bytes(&app_handle, &bytes).await
}

async fn compress_and_save_thumbnail_bytes(
    app_handle: &AppHandle,
    bytes: &[u8],
) -> Result<String, PressInsertError> {
    if bytes.is_empty() {
        return Err(PressInsertError::Validation {
            message: "Thumbnail data is empty".to_string(),
        });
    }

    // Image decode + resize is CPU-heavy (Lanczos/Bilinear convolution, JPEG
    // IDCT). Run it on a blocking thread to avoid stalling Tauri's async
    // worker pool — especially important when several thumbnails land at once.
    let bytes_owned: Vec<u8> = bytes.to_vec();
    let compressed_bytes = tokio::task::spawn_blocking(move || {
        file_utils::compress_and_resize_image(
            &bytes_owned,
            THUMBNAIL_MAX_WIDTH,
            THUMBNAIL_MAX_HEIGHT,
            THUMBNAIL_JPEG_QUALITY,
        )
    })
    .await
    .map_err(|e| PressInsertError::Internal(format!("Thumbnail compression task panicked: {}", e)))?
    .map_err(|e| PressInsertError::Internal(format!("Failed to compress thumbnail: {}", e)))?;

    if compressed_bytes.len() as u64 > MAX_THUMBNAIL_FILE_BYTES {
        return Err(PressInsertError::Validation {
            message: format!(
                "Compressed thumbnail data still too large ({} bytes > {} bytes)",
                compressed_bytes.len(),
                MAX_THUMBNAIL_FILE_BYTES
            ),
        });
    }

    let app_data_dir = app_handle.path().app_data_dir().map_err(|e| {
        PressInsertError::Internal(format!("Failed to get app data directory: {}", e))
    })?;
    let thumbnails_dir = app_data_dir.join(PAGE_THUMBNAILS_DIR_NAME);

    fs::create_dir_all(&thumbnails_dir)?;

    let extension = "jpg"; // Always use JPEG for compressed thumbnails
    let file_name = build_content_media_filename("page_thumb_", extension);
    let file_path = thumbnails_dir.join(file_name);

    fs::write(&file_path, &compressed_bytes)?;

    Ok(file_path.to_string_lossy().to_string())
}

/// Probe a video file for codec compatibility warnings. Non-fatal: returns
/// an empty list for non-video files, unreadable files, or parse failures.
pub async fn probe_video_codec(
    _app_handle: AppHandle,
    input: super::SaveContentFilePathInput,
) -> Result<super::VideoProbeWarnings, PressInsertError> {
    let path = std::path::Path::new(input.file_path.trim());
    if !path.is_file() {
        return Ok(super::VideoProbeWarnings { warnings: vec![] });
    }
    let Some(result) = crate::video_codec::probe_video(path) else {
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
pub async fn generate_video_thumbnail(
    app_handle: AppHandle,
    input: super::GenerateVideoThumbnailInput,
) -> Result<String, PressInsertError> {
    let video_path = std::path::PathBuf::from(input.video_path.trim());
    if !video_path.is_file() {
        return Err(PressInsertError::Validation {
            message: "Video file does not exist".to_string(),
        });
    }

    let app_data_dir = app_handle.path().app_data_dir().map_err(|e| {
        PressInsertError::Internal(format!("Failed to get app data directory: {}", e))
    })?;
    let thumb_dir = app_data_dir.join(PAGE_THUMBNAILS_DIR_NAME);

    // qlmanage spawns a subprocess and polls (up to 30s); run off the async
    // executor so it cannot stall other commands.
    let result = tauri::async_runtime::spawn_blocking(move || {
        crate::video_thumb::generate_video_thumbnail(&video_path, &thumb_dir)
    })
    .await
    .map_err(|e| PressInsertError::Internal(format!("Thumbnail task panicked: {}", e)))?;

    match result {
        Some(path) => Ok(path.to_string_lossy().to_string()),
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
            #[cfg(not(target_os = "windows"))]
            let _ = VIDEO_WARN_HEVC_ON_WINDOWS; // suppress unused const on non-Windows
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
