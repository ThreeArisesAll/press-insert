use super::*;
use crate::file_utils;
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine as _;
use crate::ErrorContext;

pub(super) fn is_allowed_content_image_path(canonical_path: &Path, app_data_dir: &Path) -> bool {
    let allowed_dirs = [
        app_data_dir.join(CONTENT_IMAGE_DIR_NAME),
        app_data_dir.join(CONTENT_VIDEO_DIR_NAME),
        app_data_dir.join(CONTENT_AUDIO_DIR_NAME),
        app_data_dir.join(PAGE_THUMBNAILS_DIR_NAME),
        app_data_dir.join("clipboard_images"),
        app_data_dir.join("clipboard_videos"),
        app_data_dir.join("clipboard_audios"),
        app_data_dir.join("imported_media"),
    ];

    allowed_dirs
        .iter()
        .any(|allowed_dir| canonical_path.starts_with(allowed_dir))
}

/// Build a unique filename for content media files using nanosecond-precision
/// timestamps. No atomic counter needed since we only create one file at a time
/// within a single synchronous code path (monotonic SystemTime is sufficient).
pub(super) fn build_content_media_filename(kind: &str, extension: &str) -> String {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    format!("{}{}.{}", kind, nanos, extension)
}

fn infer_image_mime_type(path: &Path) -> String {
    crate::file_utils::infer_mime(path.to_string_lossy().as_ref())
        .unwrap_or_else(|| "application/octet-stream".to_string())
}

pub async fn save_content_image(
    app_handle: AppHandle,
    input: SaveContentImageInput,
) -> Result<String, String> {
    if input.bytes.is_empty() {
        return Err("Image data is empty".to_string());
    }

    if input.bytes.len() as u64 > MAX_IMAGE_DATA_URL_FILE_BYTES {
        return Err(format!(
            "Image data too large ({} bytes > {} bytes)",
            input.bytes.len(),
            MAX_IMAGE_DATA_URL_FILE_BYTES
        ));
    }

    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .context("Failed to get app data directory")?;
    let images_dir = app_data_dir.join(CONTENT_IMAGE_DIR_NAME);

    fs::create_dir_all(&images_dir)
        .context("Failed to create content image directory")?;

    let extension = file_utils::normalize_image_extension(input.file_name.as_deref());
    let file_name = build_content_media_filename("content_", extension);
    let file_path = images_dir.join(file_name);

    fs::write(&file_path, &input.bytes)
        .context("Failed to write content image file")?;

    Ok(file_path.to_string_lossy().to_string())
}

pub async fn save_content_video(
    app_handle: AppHandle,
    input: SaveContentVideoInput,
) -> Result<String, String> {
    if input.bytes.is_empty() {
        return Err("Video data is empty".to_string());
    }

    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .context("Failed to get app data directory")?;
    let videos_dir = app_data_dir.join(CONTENT_VIDEO_DIR_NAME);

    fs::create_dir_all(&videos_dir)
        .context("Failed to create content video directory")?;

    let extension = file_utils::normalize_video_extension(input.file_name.as_deref());
    let file_name = build_content_media_filename("content_video_", extension);
    let file_path = videos_dir.join(file_name);

    fs::write(&file_path, &input.bytes)
        .context("Failed to write content video file")?;

    let metadata = fs::metadata(&file_path)
        .context("Failed to read persisted video metadata")?;
    if metadata.len() > MAX_VIDEO_FILE_BYTES {
        let _ = fs::remove_file(&file_path);
        return Err(format!(
            "Video file too large ({} bytes > {} bytes)",
            metadata.len(),
            MAX_VIDEO_FILE_BYTES
        ));
    }

    Ok(file_path.to_string_lossy().to_string())
}

pub async fn save_content_audio(
    app_handle: AppHandle,
    input: SaveContentAudioInput,
) -> Result<String, String> {
    if input.bytes.is_empty() {
        return Err("Audio data is empty".to_string());
    }

    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .context("Failed to get app data directory")?;
    let audios_dir = app_data_dir.join(CONTENT_AUDIO_DIR_NAME);

    fs::create_dir_all(&audios_dir)
        .context("Failed to create content audio directory")?;

    let extension = file_utils::normalize_audio_extension(input.file_name.as_deref());
    let file_name = build_content_media_filename("content_audio_", extension);
    let file_path = audios_dir.join(file_name);

    fs::write(&file_path, &input.bytes)
        .context("Failed to write content audio file")?;

    let metadata = fs::metadata(&file_path)
        .context("Failed to read persisted audio metadata")?;
    if metadata.len() > MAX_AUDIO_FILE_BYTES {
        let _ = fs::remove_file(&file_path);
        return Err(format!(
            "Audio file too large ({} bytes > {} bytes)",
            metadata.len(),
            MAX_AUDIO_FILE_BYTES
        ));
    }

    Ok(file_path.to_string_lossy().to_string())
}

pub async fn read_content_image_data_url(
    app_handle: AppHandle,
    input: ReadContentImageDataUrlInput,
) -> Result<String, String> {
    let raw_path = input.image_path.trim();
    if raw_path.is_empty() {
        return Err("Image path is empty".to_string());
    }

    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .context("Failed to get app data directory")?;
    let canonical_app_data_dir = fs::canonicalize(&app_data_dir).unwrap_or(app_data_dir);

    let canonical_image_path =
        fs::canonicalize(raw_path).context("Failed to resolve image path")?;

    if !is_allowed_content_image_path(&canonical_image_path, &canonical_app_data_dir) {
        return Err("Image path is outside allowed directories".to_string());
    }

    let metadata = fs::metadata(&canonical_image_path)
        .context("Failed to read image metadata")?;
    if metadata.len() > MAX_IMAGE_DATA_URL_FILE_BYTES {
        return Err(format!(
            "Image is too large for data URL fallback ({} bytes > {} bytes)",
            metadata.len(),
            MAX_IMAGE_DATA_URL_FILE_BYTES
        ));
    }

    let bytes =
        fs::read(&canonical_image_path).context("Failed to read image file")?;
    let mime_type = infer_image_mime_type(&canonical_image_path);
    let encoded = BASE64_STANDARD.encode(bytes);

    Ok(format!("data:{};base64,{}", mime_type, encoded))
}

pub async fn save_page_thumbnail(
    app_handle: AppHandle,
    input: super::SavePageThumbnailInput,
) -> Result<String, String> {
    if input.bytes.is_empty() {
        return Err("Thumbnail data is empty".to_string());
    }

    let compressed_bytes = file_utils::compress_and_resize_image(
        &input.bytes,
        THUMBNAIL_MAX_WIDTH,
        THUMBNAIL_MAX_HEIGHT,
        THUMBNAIL_JPEG_QUALITY,
    )
    .context("Failed to compress thumbnail")?;

    if compressed_bytes.len() as u64 > MAX_THUMBNAIL_FILE_BYTES {
        return Err(format!(
            "Compressed thumbnail data still too large ({} bytes > {} bytes)",
            compressed_bytes.len(),
            MAX_THUMBNAIL_FILE_BYTES
        ));
    }

    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .context("Failed to get app data directory")?;
    let thumbnails_dir = app_data_dir.join(PAGE_THUMBNAILS_DIR_NAME);

    fs::create_dir_all(&thumbnails_dir)
        .context("Failed to create page thumbnails directory")?;

    let extension = "jpg"; // Always use JPEG for compressed thumbnails
    let file_name = build_content_media_filename("page_thumb_", extension);
    let file_path = thumbnails_dir.join(file_name);

    fs::write(&file_path, &compressed_bytes)
        .context("Failed to write page thumbnail file")?;

    Ok(file_path.to_string_lossy().to_string())
}
