pub(crate) const FREE_CUSTOM_LIBRARY_LIMIT: i64 = 1;
pub(crate) const CONTENT_FILES_DIR_NAME: &str = "content_files";
pub(crate) const CLIPBOARD_FILES_DIR_NAME: &str = "clipboard_files";
pub(crate) const PAGE_THUMBNAILS_DIR_NAME: &str = "page_thumbnails";
pub(crate) const VIDEO_THUMBNAILS_DIR_NAME: &str = "video_thumbnails";
pub(crate) const DEFAULT_CLIPBOARD_LIBRARY_NAME: &str = "Clipboard History";
pub(crate) const MAX_LIBRARY_CONTENT_ITEMS: usize = 1000;
pub(crate) const SQLITE_BUSY_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(5);
pub(crate) const CURRENT_SCHEMA_VERSION: i64 = 12;
pub(crate) const SCHEMA_META_KEY_VERSION: &str = "schema_version";
pub(crate) const MAX_FILE_DATA_BYTES: u64 = 1024 * 1024 * 1024; // 1 GiB
pub(crate) const MAX_IMAGE_DATA_URL_FILE_BYTES: u64 = 64 * 1024 * 1024;
pub(crate) const MAX_THUMBNAIL_FILE_BYTES: u64 = 4 * 1024 * 1024; // 4MB max for thumbnails
pub(crate) const THUMBNAIL_MAX_WIDTH: u32 = 640;
pub(crate) const THUMBNAIL_MAX_HEIGHT: u32 = 400;
pub(crate) const THUMBNAIL_JPEG_QUALITY: u8 = 80;
pub(crate) const MAX_LIBRARY_NAME: usize = 100;
pub(crate) const MAX_TEXT_LENGTH: usize = 256 * 1024;
pub(crate) const MAX_TAGS_PER_CONTENT: usize = 24;
pub(crate) const MAX_TAG_LENGTH: usize = 1024;
pub(crate) const MAX_RAPID_ALIAS_LENGTH: usize = 64;

/// User-facing warning messages for video codec compatibility probes.
/// Sent verbatim to the frontend; probing is advisory and non-fatal.
#[cfg(target_os = "windows")]
pub(crate) const VIDEO_WARN_HEVC_ON_WINDOWS: &str =
    "This video uses H.265/HEVC. Windows requires the paid HEVC Video Extensions from the Microsoft Store to play it; playback may fail.";
pub(crate) const VIDEO_WARN_AV1: &str =
    "This video uses AV1. Older macOS and Windows builds lack hardware AV1 decoding; playback may stutter or fail.";
pub(crate) const VIDEO_WARN_UNKNOWN_CODEC: &str =
    "Could not identify this video's codec. Playback may fail; if so, open it with the system player.";
pub(crate) const VIDEO_WARN_NO_FASTSTART: &str =
    "This video's metadata is at the end of the file. Initial playback may be slow for large files.";
