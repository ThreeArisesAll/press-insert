pub(super) const EXPORT_FORMAT: &str = "press-insert";
pub(super) const EXPORT_VERSION: u32 = 2;
pub(super) const MIN_SUPPORTED_EXPORT_VERSION: u32 = 1;
pub(super) const PROGRESS_EVENT: &str = "data-transfer://progress";
pub(super) const COMPLETED_EVENT: &str = "data-transfer://completed";
pub(super) const FAILED_EVENT: &str = "data-transfer://failed";

pub(super) const MISSING_IMAGE_SENTINEL: &str = "missing-image";
pub(super) const MISSING_VIDEO_SENTINEL: &str = "missing-video";
pub(super) const MISSING_AUDIO_SENTINEL: &str = "missing-audio";
pub(super) const EXPORT_BUNDLE_MANIFEST_FILE: &str = "press-insert.json";
pub(super) const EXPORT_BUNDLE_MEDIA_DIR: &str = "media";
pub(super) const IMPORTED_MEDIA_DIR_NAME: &str = "imported_media";
pub(super) const ZIP_MEMORY_LIMIT_RATIO_NUMERATOR: u64 = 25;
pub(super) const ZIP_MEMORY_LIMIT_RATIO_DENOMINATOR: u64 = 100;
pub(super) const FALLBACK_ZIP_MEMORY_LIMIT_BYTES: usize = 2 * 1024_usize * 1024 * 1024;
pub(super) const ZIP_READ_CHUNK_BYTES: usize = 64 * 1024;
pub(super) const ALLOWED_RESTORE_MEDIA_DIR_NAMES: [&str; 8] = [
    "clipboard_audios",
    "clipboard_images",
    "clipboard_videos",
    "content_audios",
    "content_images",
    "content_videos",
    "page_thumbnails",
    IMPORTED_MEDIA_DIR_NAME,
];

pub(super) const MAX_IMPORT_SIZE: usize = 64 * 1024 * 1024;
pub(super) const MAX_LIBRARY_NAME: usize = crate::database::MAX_LIBRARY_NAME;
pub(super) const MAX_TEXT_LENGTH: usize = crate::database::MAX_TEXT_LENGTH;
pub(super) const MAX_IMAGE_BYTES: usize = 64 * 1024 * 1024;
pub(super) const MAX_VIDEO_BYTES: usize = 1024 * 1024 * 1024;
pub(super) const MAX_AUDIO_BYTES: usize = 256 * 1024 * 1024;
pub(super) const MAX_TOTAL_LIBRARIES: usize = 1000;
pub(super) const MAX_TOTAL_CONTENTS: usize = 1_000_000;
pub(super) const MAX_EXPORT_WARNINGS: usize = 100;
pub(super) const IMPORT_IMAGE_FULL_SWEEP_THRESHOLD: usize = 512;
pub(super) const DATA_TRANSFER_LICENSE_REQUIRED_MESSAGE: &str =
    "Import and export are unavailable on the free plan. Please activate your license, then try again.";
