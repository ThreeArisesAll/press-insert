pub(super) const EXPORT_FORMAT: &str = "press-insert";
pub(super) const EXPORT_VERSION: u32 = 2;

pub(super) const MISSING_FILE_SENTINEL: &str = "missing-file";
pub(super) const EXPORT_BUNDLE_MANIFEST_FILE: &str = "press-insert.json";
pub(super) const EXPORT_BUNDLE_MEDIA_DIR: &str = "media";
pub(super) const IMPORTED_MEDIA_FILES_DIR_NAME: &str = "imported_media_files";
pub(super) const FALLBACK_ZIP_MEMORY_LIMIT_BYTES: usize = 2 * 1024 * 1024 * 1024;
pub(super) const ZIP_READ_CHUNK_BYTES: usize = 64 * 1024;

pub(super) const MAX_IMPORT_SIZE: usize = 64 * 1024 * 1024;
pub(super) const MAX_LIBRARY_NAME: usize = crate::database::MAX_LIBRARY_NAME;
pub(super) const MAX_TEXT_LENGTH: usize = crate::database::MAX_TEXT_LENGTH;
pub(super) const MAX_NOTE_LENGTH: usize = crate::database::MAX_NOTE_LENGTH;
pub(super) const MAX_FILE_BYTES: usize = crate::database::MAX_FILE_DATA_BYTES as usize;
pub(super) const MAX_TOTAL_LIBRARIES: usize = 1000;
pub(super) const MAX_TOTAL_CONTENTS: usize = 1_000_000;
pub(super) const MAX_THUMBNAIL_BYTES: usize = crate::database::MAX_THUMBNAIL_FILE_BYTES as usize;
pub(super) const MAX_EXPORT_WARNINGS: usize = 100;
pub(super) const IMPORT_MEDIA_FULL_SWEEP_THRESHOLD: usize = 512;
pub(super) const DATA_TRANSFER_LICENSE_REQUIRED_MESSAGE: &str =
    "Import and export are unavailable on the free plan. Please activate your license, then try again.";
