use crate::database::ContentType;
use crate::file_utils::normalize_path_key;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, OnceLock};
use tauri::AppHandle;

mod events;
use self::events::*;
mod db;
use self::db::*;
mod import;
mod zip;
use import::*;
mod export;
use export::*;

#[cfg(test)]
fn detect_and_normalize_payload(json_data: &str) -> Result<NormalizedPayload, String> {
    import::detect_and_normalize_payload_with_assets(json_data, None)
}

// Test-only re-exports: items only referenced by the tests module via super::*
#[cfg(test)]
use ::zip::ZipWriter;
#[cfg(test)]
use base64::{engine::general_purpose::STANDARD as BASE64_ENGINE, Engine as _};
#[cfg(test)]
use rusqlite::Connection;
#[cfg(test)]
use zip::*;

const EXPORT_FORMAT: &str = "press-insert";
const EXPORT_VERSION: u32 = 2;
const MIN_SUPPORTED_EXPORT_VERSION: u32 = 1;
const PROGRESS_EVENT: &str = "data-transfer://progress";
const COMPLETED_EVENT: &str = "data-transfer://completed";
const FAILED_EVENT: &str = "data-transfer://failed";

const MISSING_IMAGE_SENTINEL: &str = "missing-image";
const MISSING_VIDEO_SENTINEL: &str = "missing-video";
const MISSING_AUDIO_SENTINEL: &str = "missing-audio";
const EXPORT_BUNDLE_MANIFEST_FILE: &str = "press-insert.json";
const EXPORT_BUNDLE_MEDIA_DIR: &str = "media";
const IMPORTED_MEDIA_DIR_NAME: &str = "imported_media";
const ZIP_MEMORY_LIMIT_RATIO_NUMERATOR: u64 = 25;
const ZIP_MEMORY_LIMIT_RATIO_DENOMINATOR: u64 = 100;
const FALLBACK_ZIP_MEMORY_LIMIT_BYTES: usize = 2 * 1024_usize * 1024 * 1024;
const ZIP_READ_CHUNK_BYTES: usize = 64 * 1024;
const ALLOWED_RESTORE_MEDIA_DIR_NAMES: [&str; 8] = [
    "clipboard_audios",
    "clipboard_images",
    "clipboard_videos",
    "content_audios",
    "content_images",
    "content_videos",
    "page_thumbnails",
    IMPORTED_MEDIA_DIR_NAME,
];

const MAX_IMPORT_SIZE: usize = 64 * 1024 * 1024;
const MAX_LIBRARY_NAME: usize = crate::database::MAX_LIBRARY_NAME;
const MAX_TEXT_LENGTH: usize = crate::database::MAX_TEXT_LENGTH;
const MAX_IMAGE_BYTES: usize = 64 * 1024 * 1024;
const MAX_VIDEO_BYTES: usize = 1024 * 1024 * 1024;
const MAX_AUDIO_BYTES: usize = 256 * 1024 * 1024;
const MAX_TOTAL_LIBRARIES: usize = 1000;
const MAX_TOTAL_CONTENTS: usize = 1_000_000;
const MAX_EXPORT_WARNINGS: usize = 100;
const IMPORT_IMAGE_FULL_SWEEP_THRESHOLD: usize = 512;
const DATA_TRANSFER_LICENSE_REQUIRED_MESSAGE: &str =
    "Import and export are unavailable on the free plan. Please activate your license, then try again.";

static DATA_TRANSFER_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

/// Cache for file hashes to avoid repeated disk reads and hash computations.
///
/// Maps normalized file paths to their SHA256 hashes. This significantly improves
/// performance when the same file is referenced multiple times during incremental import.
#[derive(Default)]
struct FileHashCache {
    path_to_hash: HashMap<String, Option<String>>,
}

impl FileHashCache {
    /// Get the cached hash for a file path, or compute it if not cached.
    ///
    /// Returns `None` if the file cannot be read (cached as negative result).
    fn get_or_compute(&mut self, path: &str) -> Option<String> {
        let normalized = normalize_path_key(Path::new(path));
        if !self.path_to_hash.contains_key(&normalized) {
            let hash = fs::read(path).ok().map(|bytes| hash_hex(&bytes));
            self.path_to_hash.insert(normalized.clone(), hash);
        }
        self.path_to_hash.get(&normalized).cloned().flatten()
    }
}

#[derive(Clone, Copy)]
struct DbContentRowRefs<'a> {
    text_value: Option<&'a str>,
    image_path: Option<&'a str>,
    video_path: Option<&'a str>,
    audio_path: Option<&'a str>,
    note_text: Option<&'a str>,
    tags_json: Option<&'a str>,
    url_value: Option<&'a str>,
}

#[derive(Debug, Clone, Default)]
struct ContentMediaPaths {
    image_path: Option<String>,
    video_path: Option<String>,
    audio_path: Option<String>,
    thumbnail_path: Option<String>,
}

#[derive(Debug, Clone)]
struct ExistingFingerprintRecord {
    id: i64,
    paths: ContentMediaPaths,
}

#[derive(Clone, Copy)]
struct InsertContentRowMeta<'a> {
    content_fingerprint: &'a str,
    rapid_id: i64,
    position: i64,
    now: i64,
}

fn data_transfer_lock() -> &'static Mutex<()> {
    DATA_TRANSFER_LOCK.get_or_init(|| Mutex::new(()))
}

fn acquire_data_transfer_lock() -> Result<MutexGuard<'static, ()>, String> {
    data_transfer_lock()
        .lock()
        .map_err(|_| "Data transfer is temporarily unavailable. Please try again.".to_string())
}

#[derive(Debug, Clone, Serialize)]
pub struct DataTransferProgressEvent {
    pub operation: String,
    pub phase: String,
    pub current: usize,
    pub total: usize,
    pub percent: f64,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
struct DataTransferCompletedEvent {
    operation: String,
    message: String,
}

#[derive(Debug, Clone, Serialize)]
struct DataTransferFailedEvent {
    operation: String,
    code: String,
    message: String,
}

#[derive(Debug, Clone, Deserialize, Default)]
pub struct ExportCustomLibrariesJsonInput {
    #[serde(default = "default_pretty")]
    pub pretty: bool,
    #[serde(default)]
    pub missing_image_policy: Option<String>,
}

fn default_pretty() -> bool {
    true
}

#[derive(Debug, Clone, Serialize)]
pub struct ExportCustomLibrariesJsonResult {
    pub json_data: String,
    pub file_name: String,
    pub library_count: usize,
    pub content_count: usize,
    pub image_count: usize,
    pub video_count: usize,
    pub audio_count: usize,
    pub skipped_image_count: usize,
    pub skipped_video_count: usize,
    pub skipped_audio_count: usize,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Deserialize, Default)]
pub struct ExportCustomLibrariesToFileInput {
    pub file_path: String,
    #[serde(default)]
    pub missing_image_policy: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ExportCustomLibrariesToFileResult {
    pub file_path: String,
    pub file_name: String,
    pub used_fallback: bool,
    pub library_count: usize,
    pub content_count: usize,
    pub image_count: usize,
    pub video_count: usize,
    pub audio_count: usize,
    pub skipped_image_count: usize,
    pub skipped_video_count: usize,
    pub skipped_audio_count: usize,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Deserialize, Default)]
pub struct DetectImportJsonFormatInput {
    #[serde(default)]
    pub json_data: Option<String>,
    #[serde(default)]
    pub file_name: Option<String>,
    #[serde(default)]
    pub file_data_base64: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DetectImportJsonFormatResult {
    pub is_supported: bool,
    pub detected_format: String,
    pub version: Option<u32>,
    pub library_count: usize,
    pub content_count: usize,
    pub image_count: usize,
    pub video_count: usize,
    pub audio_count: usize,
    pub message: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ImportCustomLibrariesJsonInput {
    #[serde(default)]
    pub json_data: Option<String>,
    #[serde(default)]
    pub file_name: Option<String>,
    #[serde(default)]
    pub file_data_base64: Option<String>,
    pub mode: ImportMode,
}

#[derive(Debug, Clone, Serialize)]
pub struct ImportCustomLibrariesJsonResult {
    pub detected_format: String,
    pub version: Option<u32>,
    pub mode: ImportMode,
    pub libraries_processed: usize,
    pub contents_added: usize,
    pub contents_updated: usize,
    pub contents_skipped: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ExportPayload {
    format: String,
    version: u32,
    exported_at: i64,
    app: ExportAppInfo,
    libraries: Vec<ExportLibrary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ExportAppInfo {
    name: String,
    version: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ExportLibrary {
    name: String,
    library_type: String,
    position: i64,
    created_at: i64,
    updated_at: i64,
    contents: Vec<ExportContent>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ExportContent {
    rapid_id: i64,
    content_type: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    text_value: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    note_text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    image: Option<ExportImage>,
    #[serde(skip_serializing_if = "Option::is_none")]
    video: Option<ExportImage>,
    #[serde(skip_serializing_if = "Option::is_none")]
    audio: Option<ExportImage>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    tags: Vec<String>,
    is_starred: bool,
    position: i64,
    created_at: i64,
    updated_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    url_value: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    thumbnail_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ExportImage {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    base64: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    file: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    mime: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    sha256: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    original_path: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct LegacyPayload {
    libraries: Vec<LegacyLibrary>,
}

#[derive(Debug, Clone, Deserialize)]
struct LegacyLibrary {
    name: String,
    #[serde(default)]
    library_type: Option<String>,
    #[serde(default)]
    position: Option<i64>,
    #[serde(default)]
    created_at: Option<i64>,
    #[serde(default)]
    updated_at: Option<i64>,
    #[serde(default)]
    contents: Vec<LegacyContent>,
}

#[derive(Debug, Clone, Deserialize)]
struct LegacyContent {
    content_type: String,
    #[serde(default)]
    text_value: Option<String>,
    #[serde(default)]
    note_text: Option<String>,
    #[serde(default)]
    image: Option<ExportImage>,
    #[serde(default)]
    video: Option<ExportImage>,
    #[serde(default)]
    audio: Option<ExportImage>,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default)]
    image_base64: Option<String>,
    #[serde(default)]
    image_mime: Option<String>,
    #[serde(default)]
    image_sha256: Option<String>,
    #[serde(default)]
    video_base64: Option<String>,
    #[serde(default)]
    video_mime: Option<String>,
    #[serde(default)]
    video_sha256: Option<String>,
    #[serde(default)]
    audio_base64: Option<String>,
    #[serde(default)]
    audio_mime: Option<String>,
    #[serde(default)]
    audio_sha256: Option<String>,
    #[serde(default)]
    is_starred: Option<bool>,
    #[serde(default)]
    position: Option<i64>,
    #[serde(default)]
    created_at: Option<i64>,
    #[serde(default)]
    updated_at: Option<i64>,
}

#[derive(Debug, Clone)]
struct NormalizedPayload {
    detected_format: String,
    version: Option<u32>,
    libraries: Vec<NormalizedLibrary>,
}

#[derive(Debug, Clone)]
struct NormalizedLibrary {
    name: String,
    position: i64,
    created_at: Option<i64>,
    updated_at: Option<i64>,
    contents: Vec<NormalizedContent>,
}

#[derive(Debug, Clone)]
struct NormalizedContent {
    content_type: ContentType,
    text_value: Option<String>,
    url_value: Option<String>,
    note_text: Option<String>,
    tags: Vec<String>,
    image: Option<NormalizedImage>,
    video: Option<NormalizedImage>,
    audio: Option<NormalizedImage>,
    thumbnail_path: Option<String>,
    is_starred: bool,
    position: i64,
    created_at: Option<i64>,
    updated_at: Option<i64>,
}

#[derive(Debug, Clone)]
struct NormalizedImage {
    bytes: Vec<u8>,
    mime: Option<String>,
    sha256: String,
    restore_path: Option<String>,
}

#[derive(Debug, Clone, Default)]
struct PayloadStats {
    library_count: usize,
    content_count: usize,
    image_count: usize,
    video_count: usize,
    audio_count: usize,
}

#[derive(Debug, Clone, Default)]
struct ImportCounters {
    libraries_processed: usize,
    contents_added: usize,
    contents_updated: usize,
    contents_skipped: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum MissingImagePolicy {
    Strict,
    BestEffort,
}

/// Import mode for library data
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ImportMode {
    /// Incremental mode: merge with existing data, update matching items
    Incremental,
    /// Overwrite mode: clear all custom libraries and contents before import
    Overwrite,
}

#[derive(Debug, Clone)]
enum ExportImageResolution {
    Include(ExportImage),
    Skip(String),
}

#[derive(Debug, Clone)]
struct ExportMediaAsset {
    bytes: Vec<u8>,
    mime: Option<String>,
    sha256: String,
    original_path: String,
}

#[derive(Debug, Clone)]
enum ExportMediaAssetResolution {
    Include(ExportMediaAsset),
    Skip(String),
}

fn hash_hex(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn parse_db_tags(tags_json: Option<&str>) -> Vec<String> {
    let parsed = tags_json
        .and_then(|value| serde_json::from_str::<Vec<String>>(value).ok())
        .unwrap_or_default();
    crate::database::normalize_tags(&parsed).tags
}

fn normalize_missing_image_policy(value: Option<&str>) -> Result<MissingImagePolicy, String> {
    let normalized = value.unwrap_or("strict").trim().to_ascii_lowercase();
    if normalized.is_empty() || normalized == "strict" {
        return Ok(MissingImagePolicy::Strict);
    }
    if normalized == "best-effort" || normalized == "best_effort" {
        return Ok(MissingImagePolicy::BestEffort);
    }
    Err(format!(
        "Invalid missing_image_policy '{}'. Supported values: strict, best-effort",
        normalized
    ))
}

#[tauri::command]
/// Internal debug/migration command.
/// Production UI flows should call `export_custom_libraries_to_file`.
pub async fn export_custom_libraries_json(
    app_handle: AppHandle,
    input: Option<ExportCustomLibrariesJsonInput>,
) -> Result<ExportCustomLibrariesJsonResult, String> {
    let _lock_guard = acquire_data_transfer_lock()?;
    ensure_data_transfer_license_active(&app_handle, "export")?;
    let resolved_input = input.unwrap_or_default();
    let pretty = resolved_input.pretty;
    let missing_image_policy =
        match normalize_missing_image_policy(resolved_input.missing_image_policy.as_deref()) {
            Ok(value) => value,
            Err(error) => {
                emit_failed(&app_handle, "export", "INVALID_POLICY", &error);
                return Err(error);
            }
        };
    match build_export_payload(&app_handle, pretty, missing_image_policy) {
        Ok(result) => {
            emit_completed(
                &app_handle,
                "export",
                format!(
                    "Export completed: {} libraries, {} contents",
                    result.library_count, result.content_count
                ),
            );
            Ok(result)
        }
        Err(error) => {
            emit_failed(&app_handle, "export", "EXPORT_FAILED", &error);
            Err(error)
        }
    }
}

#[tauri::command]
pub async fn export_custom_libraries_to_file(
    app_handle: AppHandle,
    input: ExportCustomLibrariesToFileInput,
) -> Result<ExportCustomLibrariesToFileResult, String> {
    let _lock_guard = acquire_data_transfer_lock()?;
    ensure_data_transfer_license_active(&app_handle, "export")?;
    let missing_image_policy =
        match normalize_missing_image_policy(input.missing_image_policy.as_deref()) {
            Ok(value) => value,
            Err(error) => {
                emit_failed(&app_handle, "export", "INVALID_POLICY", &error);
                return Err(error);
            }
        };
    let trimmed_path = input.file_path.trim();
    if trimmed_path.is_empty() {
        let error = "Export file path cannot be empty".to_string();
        emit_failed(&app_handle, "export", "INVALID_PATH", &error);
        return Err(error);
    }

    let raw_output_path = ensure_zip_output_path(&PathBuf::from(trimmed_path));
    let output_path = match export::validate_export_path(&raw_output_path) {
        Ok(path) => path,
        Err(error) => {
            emit_failed(&app_handle, "export", "INVALID_PATH", &error);
            return Err(error);
        }
    };

    emit_progress(
        &app_handle,
        "export",
        "prepare",
        0,
        1,
        "Preparing ZIP export",
    );
    match export_custom_libraries_to_file_internal(&app_handle, &output_path, missing_image_policy)
    {
        Ok(result) => {
            emit_progress(
                &app_handle,
                "export",
                "finalize",
                1,
                1,
                "Finalizing export file",
            );
            emit_completed(
                &app_handle,
                "export",
                format!(
                    "Export completed: {} libraries, {} contents",
                    result.library_count, result.content_count
                ),
            );
            Ok(result)
        }
        Err(error) => {
            emit_failed(&app_handle, "export", "EXPORT_FAILED", &error);
            Err(error)
        }
    }
}

#[tauri::command]
pub async fn detect_import_json_format(
    app_handle: AppHandle,
    input: DetectImportJsonFormatInput,
) -> Result<DetectImportJsonFormatResult, String> {
    let _lock_guard = acquire_data_transfer_lock()?;
    ensure_data_transfer_license_active(&app_handle, "import")?;
    emit_progress(
        &app_handle,
        "import",
        "detect",
        0,
        1,
        "Detecting import format",
    );
    let normalized = detect_and_normalize_import_input(
        input.json_data.as_deref(),
        input.file_name.as_deref(),
        input.file_data_base64.as_deref(),
    )?;
    let stats = validate_payload(&normalized)?;
    emit_progress(
        &app_handle,
        "import",
        "detect",
        1,
        1,
        "Import format detected",
    );

    Ok(DetectImportJsonFormatResult {
        is_supported: true,
        detected_format: normalized.detected_format,
        version: normalized.version,
        library_count: stats.library_count,
        content_count: stats.content_count,
        image_count: stats.image_count,
        video_count: stats.video_count,
        audio_count: stats.audio_count,
        message: "Import format is supported".to_string(),
    })
}

#[tauri::command]
pub async fn import_custom_libraries_json(
    app_handle: AppHandle,
    input: ImportCustomLibrariesJsonInput,
) -> Result<ImportCustomLibrariesJsonResult, String> {
    let _lock_guard = acquire_data_transfer_lock()?;
    ensure_data_transfer_license_active(&app_handle, "import")?;
    let mode = input.mode;

    emit_progress(&app_handle, "import", "parse", 0, 1, "Parsing import file");
    let normalized = match detect_and_normalize_import_input(
        input.json_data.as_deref(),
        input.file_name.as_deref(),
        input.file_data_base64.as_deref(),
    ) {
        Ok(value) => value,
        Err(error) => {
            emit_failed(&app_handle, "import", "DETECT_FAILED", &error);
            return Err(error);
        }
    };

    let stats = match validate_payload(&normalized) {
        Ok(value) => value,
        Err(error) => {
            emit_failed(&app_handle, "import", "VALIDATION_FAILED", &error);
            return Err(error);
        }
    };

    emit_progress(
        &app_handle,
        "import",
        "validate",
        1,
        1,
        format!(
            "Validated {} libraries and {} contents",
            stats.library_count, stats.content_count
        ),
    );

    match run_import(&app_handle, &normalized, mode, &stats) {
        Ok(counters) => {
            emit_completed(
                &app_handle,
                "import",
                format!(
                    "Import completed: +{} added, {} updated, {} skipped",
                    counters.contents_added, counters.contents_updated, counters.contents_skipped
                ),
            );
            Ok(ImportCustomLibrariesJsonResult {
                detected_format: normalized.detected_format,
                version: normalized.version,
                mode,
                libraries_processed: counters.libraries_processed,
                contents_added: counters.contents_added,
                contents_updated: counters.contents_updated,
                contents_skipped: counters.contents_skipped,
            })
        }
        Err(error) => {
            emit_failed(&app_handle, "import", "IMPORT_FAILED", &error);
            Err(error)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;
    use std::fs;
    use std::io::Cursor;
    use std::io::Write;

    fn sample_v1_json() -> String {
        serde_json::json!({
            "format": "press-insert",
            "version": 1,
            "exported_at": 1700000000,
            "app": { "name": "Press Insert", "version": "0.1.0" },
            "libraries": [
                {
                    "name": "Snippets",
                    "library_type": "custom",
                    "position": 0,
                    "created_at": 1700000000,
                    "updated_at": 1700000000,
                    "contents": [
                        {
                            "rapid_id": 1,
                            "content_type": "text",
                            "text_value": "hello",
                            "is_starred": false,
                            "position": 0,
                            "created_at": 1700000000,
                            "updated_at": 1700000000
                        }
                    ]
                }
            ]
        })
        .to_string()
    }

    fn sample_v2_json() -> String {
        serde_json::json!({
            "format": "press-insert",
            "version": 2,
            "exported_at": 1700000000,
            "app": { "name": "Press Insert", "version": "0.2.0" },
            "libraries": [
                {
                    "name": "Snippets",
                    "library_type": "custom",
                    "position": 0,
                    "created_at": 1700000000,
                    "updated_at": 1700000000,
                    "contents": [
                        {
                            "rapid_id": 1,
                            "content_type": "text",
                            "text_value": "hello-v2",
                            "is_starred": false,
                            "position": 0,
                            "created_at": 1700000000,
                            "updated_at": 1700000000
                        }
                    ]
                }
            ]
        })
        .to_string()
    }

    #[test]
    fn detect_and_validate_v1_payload() {
        let normalized =
            detect_and_normalize_payload(&sample_v1_json()).expect("v1 payload should be detected");
        let stats = validate_payload(&normalized).expect("payload should be valid");

        assert_eq!(normalized.detected_format, "press-insert");
        assert_eq!(normalized.version, Some(1));
        assert_eq!(stats.library_count, 1);
        assert_eq!(stats.content_count, 1);
        assert_eq!(stats.image_count, 0);
        assert_eq!(stats.video_count, 0);
        assert_eq!(stats.audio_count, 0);
    }

    #[test]
    fn detect_and_validate_v2_payload() {
        let normalized =
            detect_and_normalize_payload(&sample_v2_json()).expect("v2 payload should be detected");
        let stats = validate_payload(&normalized).expect("payload should be valid");

        assert_eq!(normalized.detected_format, "press-insert");
        assert_eq!(normalized.version, Some(2));
        assert_eq!(stats.library_count, 1);
        assert_eq!(stats.content_count, 1);
    }

    #[test]
    fn reject_unsupported_press_insert_version() {
        let json = serde_json::json!({
            "format": "press-insert",
            "version": 3,
            "exported_at": 1700000000,
            "app": { "name": "Press Insert", "version": "0.3.0" },
            "libraries": []
        })
        .to_string();

        let error =
            detect_and_normalize_payload(&json).expect_err("unsupported version should fail");
        assert!(error.contains("Unsupported JSON version"));
        assert!(error.contains("1-2"));
    }

    #[test]
    fn detect_and_normalize_v1_tags() {
        let json = serde_json::json!({
            "format": "press-insert",
            "version": 1,
            "exported_at": 1700000000,
            "app": { "name": "Press Insert", "version": "0.1.0" },
            "libraries": [
                {
                    "name": "Snippets",
                    "library_type": "custom",
                    "position": 0,
                    "created_at": 1700000000,
                    "updated_at": 1700000000,
                    "contents": [
                        {
                            "rapid_id": 1,
                            "content_type": "text",
                            "text_value": "hello",
                            "tags": [" Work ", "#urgent", "work"],
                            "is_starred": false,
                            "position": 0,
                            "created_at": 1700000000,
                            "updated_at": 1700000000
                        }
                    ]
                }
            ]
        })
        .to_string();

        let normalized = detect_and_normalize_payload(&json).expect("payload should parse");
        assert_eq!(
            normalized.libraries[0].contents[0].tags,
            vec!["work".to_string(), "urgent".to_string()]
        );
    }

    #[test]
    fn payload_key_changes_when_tags_change() {
        let base = NormalizedContent {
            content_type: ContentType::Text,
            text_value: Some("hello".to_string()),
            url_value: None,
            note_text: None,
            tags: vec!["work".to_string()],
            image: None,
            video: None,
            audio: None,
            thumbnail_path: None,
            is_starred: false,
            position: 0,
            created_at: Some(1),
            updated_at: Some(1),
        };
        let with_other_tags = NormalizedContent {
            tags: vec!["personal".to_string()],
            ..base.clone()
        };

        assert_ne!(
            payload_key_for_content(&base),
            payload_key_for_content(&with_other_tags)
        );
    }

    #[test]
    fn payload_key_changes_when_note_text_changes_for_text_content() {
        let base = NormalizedContent {
            content_type: ContentType::Text,
            text_value: Some("hello".to_string()),
            url_value: None,
            note_text: None,
            tags: vec!["work".to_string()],
            image: None,
            video: None,
            audio: None,
            thumbnail_path: None,
            is_starred: false,
            position: 0,
            created_at: Some(1),
            updated_at: Some(1),
        };
        let with_note = NormalizedContent {
            note_text: Some("important note".to_string()),
            ..base.clone()
        };

        assert_ne!(
            payload_key_for_content(&base),
            payload_key_for_content(&with_note)
        );
    }

    #[test]
    fn detect_and_normalize_v2_preserves_text_note_text() {
        let json = serde_json::json!({
            "format": "press-insert",
            "version": 2,
            "exported_at": 1700000000,
            "app": { "name": "Press Insert", "version": "0.2.0" },
            "libraries": [
                {
                    "name": "Snippets",
                    "library_type": "custom",
                    "position": 0,
                    "created_at": 1700000000,
                    "updated_at": 1700000000,
                    "contents": [
                        {
                            "rapid_id": 1,
                            "content_type": "text",
                            "text_value": "hello",
                            "note_text": "this is a note",
                            "tags": ["work"],
                            "is_starred": false,
                            "position": 0,
                            "created_at": 1700000000,
                            "updated_at": 1700000000
                        }
                    ]
                }
            ]
        })
        .to_string();

        let normalized = detect_and_normalize_payload(&json).expect("payload should parse");
        let content = &normalized.libraries[0].contents[0];
        assert_eq!(content.text_value.as_deref(), Some("hello"));
        assert_eq!(content.note_text.as_deref(), Some("this is a note"));
        assert_eq!(content.tags, vec!["work".to_string()]);
    }

    #[test]
    fn detect_and_normalize_legacy_preserves_text_note_text() {
        let json = serde_json::json!({
            "libraries": [
                {
                    "name": "Snippets",
                    "contents": [
                        {
                            "content_type": "text",
                            "text_value": "hello",
                            "note_text": "legacy note",
                            "tags": ["work"],
                            "is_starred": false,
                            "position": 0
                        }
                    ]
                }
            ]
        })
        .to_string();

        let normalized = detect_and_normalize_payload(&json).expect("payload should parse");
        let content = &normalized.libraries[0].contents[0];
        assert_eq!(content.text_value.as_deref(), Some("hello"));
        assert_eq!(content.note_text.as_deref(), Some("legacy note"));
        assert_eq!(content.tags, vec!["work".to_string()]);
    }

    #[test]
    fn validate_payload_rejects_text_note_text_exceeding_max_length() {
        let oversized_note: String = "a".repeat(MAX_TEXT_LENGTH + 1);
        let payload = NormalizedPayload {
            detected_format: EXPORT_FORMAT.to_string(),
            version: Some(2),
            libraries: vec![NormalizedLibrary {
                name: "Test".to_string(),
                position: 0,
                created_at: Some(1),
                updated_at: Some(1),
                contents: vec![NormalizedContent {
                    content_type: ContentType::Text,
                    text_value: Some("hello".to_string()),
                    url_value: None,
                    note_text: Some(oversized_note),
                    tags: vec![],
                    image: None,
                    video: None,
                    audio: None,
                    thumbnail_path: None,
                    is_starred: false,
                    position: 0,
                    created_at: Some(1),
                    updated_at: Some(1),
                }],
            }],
        };

        let error = validate_payload(&payload).expect_err("oversized note_text should fail");
        assert!(error.contains("Text note text too long"));
    }

    #[test]
    fn reject_duplicate_library_names() {
        let json = serde_json::json!({
            "libraries": [
                { "name": "Dup", "contents": [] },
                { "name": "dup", "contents": [] }
            ]
        })
        .to_string();

        let normalized = detect_and_normalize_payload(&json).expect("legacy payload should parse");
        let error = validate_payload(&normalized).expect_err("duplicate names should fail");
        assert!(error.contains("Duplicate library name"));
    }

    #[test]
    fn import_mode_serialization_works() {
        // Test that serde correctly deserializes import modes
        assert_eq!(
            serde_json::from_str::<ImportMode>("\"incremental\"").expect("valid"),
            ImportMode::Incremental
        );
        assert_eq!(
            serde_json::from_str::<ImportMode>("\"overwrite\"").expect("valid"),
            ImportMode::Overwrite
        );
        // Test serialization
        assert_eq!(
            serde_json::to_string(&ImportMode::Incremental).expect("serialize"),
            "\"incremental\""
        );
        assert_eq!(
            serde_json::to_string(&ImportMode::Overwrite).expect("serialize"),
            "\"overwrite\""
        );
    }

    #[test]
    fn normalize_missing_image_policy_accepts_supported_values() {
        assert_eq!(
            normalize_missing_image_policy(None).expect("default strict"),
            MissingImagePolicy::Strict
        );
        assert_eq!(
            normalize_missing_image_policy(Some("best-effort")).expect("best-effort"),
            MissingImagePolicy::BestEffort
        );
        assert_eq!(
            normalize_missing_image_policy(Some(" best_effort ")).expect("best_effort"),
            MissingImagePolicy::BestEffort
        );
        let error = normalize_missing_image_policy(Some("unknown")).expect_err("invalid policy");
        assert!(error.contains("missing_image_policy"));
    }

    #[test]
    fn reject_image_checksum_mismatch() {
        let json = serde_json::json!({
            "libraries": [
                {
                    "name": "Images",
                    "contents": [
                        {
                            "content_type": "image",
                            "image": {
                                "base64": BASE64_ENGINE.encode(b"hello"),
                                "sha256": "deadbeef"
                            }
                        }
                    ]
                }
            ]
        })
        .to_string();

        let error =
            detect_and_normalize_payload(&json).expect_err("checksum mismatch should be rejected");
        assert!(error.contains("SHA256"));
    }

    #[test]
    fn reject_video_checksum_mismatch() {
        let json = serde_json::json!({
            "format": "press-insert",
            "version": 1,
            "exported_at": 1700000000,
            "app": { "name": "Press Insert", "version": "0.1.0" },
            "libraries": [
                {
                    "name": "Videos",
                    "library_type": "custom",
                    "position": 0,
                    "created_at": 1700000000,
                    "updated_at": 1700000000,
                    "contents": [
                        {
                            "rapid_id": 1,
                            "content_type": "video",
                            "video": {
                                "base64": BASE64_ENGINE.encode(b"hello-video"),
                                "sha256": "deadbeef"
                            },
                            "is_starred": false,
                            "position": 0,
                            "created_at": 1700000000,
                            "updated_at": 1700000000
                        }
                    ]
                }
            ]
        })
        .to_string();

        let error =
            detect_and_normalize_payload(&json).expect_err("checksum mismatch should be rejected");
        assert!(error.contains("SHA256"));
    }

    #[test]
    fn reject_text_content_without_text_value() {
        let json = serde_json::json!({
            "libraries": [
                {
                    "name": "Text",
                    "contents": [
                        {
                            "content_type": "text"
                        }
                    ]
                }
            ]
        })
        .to_string();

        let normalized = detect_and_normalize_payload(&json).expect("legacy payload should parse");
        let error = validate_payload(&normalized).expect_err("missing text should fail validation");
        assert!(error.contains("text_value"));
    }

    fn build_test_zip_bundle(manifest_json: &str, assets: &[(&str, &[u8])]) -> Vec<u8> {
        let cursor = Cursor::new(Vec::<u8>::new());
        let mut writer = ZipWriter::new(cursor);
        for (name, bytes) in assets {
            writer
                .start_file(*name, zip_file_options())
                .expect("start ZIP asset entry");
            writer.write_all(bytes).expect("write ZIP asset entry");
        }
        writer
            .start_file(EXPORT_BUNDLE_MANIFEST_FILE, zip_file_options())
            .expect("start ZIP manifest entry");
        writer
            .write_all(manifest_json.as_bytes())
            .expect("write ZIP manifest entry");
        writer.finish().expect("finalize ZIP bundle").into_inner()
    }

    fn build_test_zip_entries(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let cursor = Cursor::new(Vec::<u8>::new());
        let mut writer = ZipWriter::new(cursor);
        for (name, bytes) in entries {
            writer
                .start_file(*name, zip_file_options())
                .expect("start ZIP entry");
            writer.write_all(bytes).expect("write ZIP entry");
        }
        writer.finish().expect("finalize ZIP bundle").into_inner()
    }

    #[test]
    fn detect_and_normalize_import_input_accepts_zip_bundle_media_references() {
        let image_bytes = b"zip-image-content".to_vec();
        let image_sha = hash_hex(&image_bytes);
        let manifest = serde_json::json!({
            "format": "press-insert",
            "version": 1,
            "exported_at": 1700000000,
            "app": { "name": "Press Insert", "version": "0.1.0" },
            "libraries": [
                {
                    "name": "Media",
                    "library_type": "custom",
                    "position": 0,
                    "created_at": 1700000000,
                    "updated_at": 1700000000,
                    "contents": [
                        {
                            "rapid_id": 1,
                            "content_type": "image",
                            "image": {
                                "file": "media/custom/image-1.png",
                                "sha256": image_sha,
                                "mime": "image/png",
                                "original_path": "C:\\restore\\image-1.png"
                            },
                            "is_starred": false,
                            "position": 0,
                            "created_at": 1700000000,
                            "updated_at": 1700000000
                        }
                    ]
                }
            ]
        })
        .to_string();
        let zip_bytes =
            build_test_zip_bundle(&manifest, &[("media/custom/image-1.png", &image_bytes)]);
        let encoded = BASE64_ENGINE.encode(zip_bytes);

        let normalized =
            detect_and_normalize_import_input(None, Some("bundle.zip"), Some(&encoded))
                .expect("ZIP payload should parse");

        assert_eq!(normalized.detected_format, EXPORT_FORMAT);
        let image = normalized.libraries[0].contents[0]
            .image
            .as_ref()
            .expect("image payload should exist");
        assert_eq!(image.bytes, image_bytes);
        assert_eq!(
            image.restore_path.as_deref(),
            Some("C:\\restore\\image-1.png")
        );
    }

    #[test]
    fn detect_and_normalize_import_input_rejects_zip_when_media_file_is_missing() {
        let manifest = serde_json::json!({
            "format": "press-insert",
            "version": 1,
            "exported_at": 1700000000,
            "app": { "name": "Press Insert", "version": "0.1.0" },
            "libraries": [
                {
                    "name": "Media",
                    "library_type": "custom",
                    "position": 0,
                    "created_at": 1700000000,
                    "updated_at": 1700000000,
                    "contents": [
                        {
                            "rapid_id": 1,
                            "content_type": "image",
                            "image": {
                                "file": "media/missing.png",
                                "sha256": hash_hex(b"missing")
                            },
                            "is_starred": false,
                            "position": 0,
                            "created_at": 1700000000,
                            "updated_at": 1700000000
                        }
                    ]
                }
            ]
        })
        .to_string();
        let zip_bytes = build_test_zip_bundle(&manifest, &[]);
        let encoded = BASE64_ENGINE.encode(zip_bytes);

        let error = detect_and_normalize_import_input(None, Some("bundle.zip"), Some(&encoded))
            .expect_err("missing asset should fail");
        assert!(error.contains("missing ZIP entry"));
    }

    #[test]
    fn detect_and_normalize_import_input_rejects_zip_with_non_manifest_json_entry() {
        let zip_bytes = build_test_zip_bundle(&sample_v1_json(), &[("other.json", b"{}")]);
        let encoded = BASE64_ENGINE.encode(zip_bytes);

        let error = detect_and_normalize_import_input(None, Some("bundle.zip"), Some(&encoded))
            .expect_err("unexpected JSON entry should fail");
        assert!(error.contains("unsupported JSON entry"));
    }

    #[test]
    fn detect_and_normalize_import_input_rejects_zip_without_manifest_entry() {
        let zip_bytes = build_test_zip_entries(&[("media/asset.bin", b"payload")]);
        let encoded = BASE64_ENGINE.encode(zip_bytes);

        let error = detect_and_normalize_import_input(None, Some("bundle.zip"), Some(&encoded))
            .expect_err("missing manifest should fail");
        assert!(error.contains("missing manifest JSON"));
    }

    #[test]
    fn detect_and_normalize_import_input_rejects_legacy_json_text_import() {
        let error =
            detect_and_normalize_import_input(Some(&sample_v1_json()), Some("legacy.json"), None)
                .expect_err("legacy JSON text import should fail");
        assert!(error.contains("JSON import is no longer supported"));
    }

    #[test]
    fn detect_and_normalize_import_input_rejects_non_zip_extension() {
        let encoded = BASE64_ENGINE.encode(b"hello");
        let error = detect_and_normalize_import_input(None, Some("legacy.json"), Some(&encoded))
            .expect_err("non zip extension should fail");
        assert!(error.contains("Only .zip files are supported"));
    }

    #[test]
    fn is_license_activated_for_data_transfer_requires_active_license() {
        let conn = Connection::open_in_memory().expect("open in-memory db");
        conn.execute(
            "CREATE TABLE license (
                id INTEGER PRIMARY KEY,
                is_active INTEGER NOT NULL DEFAULT 0
            )",
            [],
        )
        .expect("create license table");

        assert!(!is_license_activated_for_data_transfer(&conn)
            .expect("inactive license should be readable"));

        conn.execute("UPDATE license SET is_active = 1 WHERE id = 1", [])
            .expect("activate license row");

        assert!(is_license_activated_for_data_transfer(&conn)
            .expect("active license should be readable"));
    }

    #[test]
    fn ensure_zip_output_path_adds_zip_extension() {
        assert_eq!(
            ensure_zip_output_path(Path::new("C:\\exports\\bundle")).as_path(),
            Path::new("C:\\exports\\bundle.zip")
        );
        assert_eq!(
            ensure_zip_output_path(Path::new("C:\\exports\\bundle.json")).as_path(),
            Path::new("C:\\exports\\bundle.zip")
        );
        assert_eq!(
            ensure_zip_output_path(Path::new("C:\\exports\\bundle.zip")).as_path(),
            Path::new("C:\\exports\\bundle.zip")
        );
    }

    #[test]
    fn parse_zip_bundle_payload_with_limit_rejects_when_uncompressed_bytes_exceed_limit() {
        let zip_bytes =
            build_test_zip_bundle(&sample_v1_json(), &[("media/asset.bin", b"1234567890")]);
        let error = parse_zip_bundle_payload_with_limit(&zip_bytes, 8)
            .expect_err("ZIP over configured limit should fail");
        assert!(error.contains("exceeds the safe limit"));
    }

    #[test]
    fn resolve_allowed_restore_path_only_accepts_whitelist_dirs() {
        let dir = tempfile::tempdir().expect("create temp dir");
        let app_data_dir = dir.path().join("app-data");
        let fallback_dir = app_data_dir.join(IMPORTED_MEDIA_DIR_NAME);
        fs::create_dir_all(&fallback_dir).expect("create fallback dir");

        let allowed_path = app_data_dir.join("content_images").join("image.png");
        let resolved = resolve_allowed_restore_path(&allowed_path.to_string_lossy(), &fallback_dir)
            .expect("allowed path should pass whitelist");
        assert_eq!(resolved, allowed_path);

        let outside_path = dir.path().join("outside").join("image.png");
        assert!(
            resolve_allowed_restore_path(&outside_path.to_string_lossy(), &fallback_dir).is_none(),
            "outside path should be rejected"
        );
    }

    #[test]
    fn write_import_image_falls_back_when_restore_path_is_not_whitelisted() {
        let dir = tempfile::tempdir().expect("create temp dir");
        let fallback_dir = dir.path().join("app-data").join(IMPORTED_MEDIA_DIR_NAME);
        fs::create_dir_all(&fallback_dir).expect("create fallback dir");
        let unsafe_restore = dir.path().join("outside").join("unsafe.png");

        let image = NormalizedImage {
            bytes: b"abc".to_vec(),
            mime: Some("image/png".to_string()),
            sha256: hash_hex(b"abc"),
            restore_path: Some(unsafe_restore.to_string_lossy().to_string()),
        };

        let mut cache = HashMap::new();
        let mut written_files = Vec::new();
        let path = write_import_image(&fallback_dir, &image, &mut cache, &mut written_files)
            .expect("fallback write should succeed");

        assert!(
            Path::new(&path).starts_with(&fallback_dir),
            "unsafe restore path should fall back to imported media dir"
        );
        assert!(
            !unsafe_restore.exists(),
            "unsafe restore target should not be written"
        );
    }

    #[test]
    fn remove_unreferenced_files_keeps_referenced_and_deletes_orphans() {
        let dir = tempfile::tempdir().expect("create temp dir");
        let keep_path = dir.path().join("keep.png");
        let stale_path = dir.path().join("stale.png");
        let nested_dir = dir.path().join("nested");
        let nested_file = nested_dir.join("nested.png");

        fs::write(&keep_path, b"keep").expect("write keep file");
        fs::write(&stale_path, b"stale").expect("write stale file");
        fs::create_dir_all(&nested_dir).expect("create nested dir");
        fs::write(&nested_file, b"nested").expect("write nested file");

        let mut referenced = HashSet::new();
        referenced.insert(normalize_path_key(&keep_path));

        remove_unreferenced_files(dir.path(), &referenced).expect("cleanup should succeed");

        assert!(keep_path.exists(), "referenced file should be kept");
        assert!(!stale_path.exists(), "orphan file should be removed");
        assert!(
            nested_file.exists(),
            "files in nested directories should be untouched"
        );
    }

    #[test]
    fn should_reuse_existing_image_path_requires_hash_match() {
        let dir = tempfile::tempdir().expect("create temp dir");
        let image_path = dir.path().join("image.bin");
        fs::write(&image_path, b"abc").expect("write image file");
        let image_path_string = image_path.to_string_lossy().to_string();
        let mut hash_cache = FileHashCache::default();

        assert!(
            should_reuse_existing_image_path(
                &mut hash_cache,
                &image_path_string,
                &hash_hex(b"abc")
            ),
            "matching hash should reuse existing file"
        );
        assert!(
            !should_reuse_existing_image_path(
                &mut hash_cache,
                &image_path_string,
                &hash_hex(b"xyz")
            ),
            "mismatched hash should force rewrite"
        );
        assert!(
            !should_reuse_existing_image_path(
                &mut hash_cache,
                "missing-file.bin",
                &hash_hex(b"abc")
            ),
            "missing file should force rewrite"
        );
    }

    #[test]
    fn should_reuse_existing_path_for_import_media_respects_restore_path() {
        let dir = tempfile::tempdir().expect("create temp dir");
        let app_data_dir = dir.path().join("app-data");
        let fallback_dir = app_data_dir.join(IMPORTED_MEDIA_DIR_NAME);
        fs::create_dir_all(&fallback_dir).expect("create fallback dir");
        let image_path = app_data_dir.join("content_images").join("image.bin");
        fs::create_dir_all(image_path.parent().expect("image parent"))
            .expect("create allowed media dir");
        fs::write(&image_path, b"abc").expect("write image file");
        let image_path_string = image_path.to_string_lossy().to_string();
        let mut hash_cache = FileHashCache::default();

        let matching_restore = NormalizedImage {
            bytes: b"abc".to_vec(),
            mime: Some("image/png".to_string()),
            sha256: hash_hex(b"abc"),
            restore_path: Some(image_path_string.clone()),
        };
        assert!(should_reuse_existing_path_for_import_media(
            &mut hash_cache,
            &image_path_string,
            &matching_restore,
            &fallback_dir
        ));

        let different_restore = NormalizedImage {
            bytes: b"abc".to_vec(),
            mime: Some("image/png".to_string()),
            sha256: hash_hex(b"abc"),
            restore_path: Some(dir.path().join("other.bin").to_string_lossy().to_string()),
        };
        assert!(
            !should_reuse_existing_path_for_import_media(
                &mut hash_cache,
                &image_path_string,
                &different_restore,
                &fallback_dir
            ),
            "different restore path should force rewrite"
        );
    }

    mod validate_export_path_tests {
        use super::export::validate_export_path;
        use std::path::Path;
        use tempfile;

        #[test]
        fn validate_export_path_rejects_path_with_parent_dir() {
            #[cfg(target_os = "windows")]
            let path = Path::new(r"C:\tmp\..\etc\passwd");
            #[cfg(not(target_os = "windows"))]
            let path = Path::new("/tmp/../etc/passwd");
            let result = validate_export_path(path);
            assert!(result.is_err());
            let err = result.unwrap_err();
            assert!(
                err.contains("unsafe path components"),
                "expected unsafe path components error, got: {}",
                err
            );
        }

        #[cfg(not(target_os = "windows"))]
        #[test]
        fn validate_export_path_rejects_path_with_current_dir() {
            let path = Path::new("/tmp/./file.txt");
            let result = validate_export_path(path);
            assert!(result.is_err());
            let err = result.unwrap_err();
            assert!(
                err.contains("unsafe path components"),
                "expected unsafe path components error, got: {}",
                err
            );
        }

        #[test]
        fn validate_export_path_rejects_relative_path() {
            let path = Path::new("relative/path.txt");
            let result = validate_export_path(path);
            assert!(result.is_err());
            let err = result.unwrap_err();
            assert!(
                err.contains("must be absolute"),
                "expected must be absolute error, got: {}",
                err
            );
        }

        #[test]
        fn validate_export_path_accepts_valid_absolute_path() {
            let dir = tempfile::tempdir().expect("failed to create temp dir");
            let file_path = dir.path().join("export.json");
            let result = validate_export_path(&file_path);
            assert!(result.is_ok(), "expected Ok, got Err: {:?}", result);
            assert_eq!(result.unwrap(), file_path);
        }

        #[test]
        fn validate_export_path_rejects_path_inside_system_directory() {
            #[cfg(target_os = "windows")]
            {
                let sys_root =
                    std::env::var("SystemRoot").expect("SystemRoot should be set on Windows");
                let path = Path::new(&sys_root).join("export.json");
                let result = validate_export_path(&path);
                assert!(result.is_err());
                let err = result.unwrap_err();
                assert!(
                    err.contains("system directory"),
                    "expected system directory error, got: {}",
                    err
                );
            }
            #[cfg(target_os = "macos")]
            {
                let path = Path::new("/System/export.json");
                let result = validate_export_path(path);
                assert!(result.is_err());
                let err = result.unwrap_err();
                assert!(
                    err.contains("system directory"),
                    "expected system directory error, got: {}",
                    err
                );
            }
            #[cfg(not(any(target_os = "windows", target_os = "macos")))]
            {
                let path = Path::new("/usr/export.json");
                let result = validate_export_path(path);
                assert!(result.is_err());
                let err = result.unwrap_err();
                assert!(
                    err.contains("system directory"),
                    "expected system directory error, got: {}",
                    err
                );
            }
        }

        #[test]
        fn validate_export_path_accepts_path_when_parent_does_not_exist() {
            let dir = tempfile::tempdir().expect("failed to create temp dir");
            let nonexistent = dir.path().join("does_not_exist_at_all");
            let file_path = nonexistent.join("export.json");
            let result = validate_export_path(&file_path);
            assert!(result.is_ok(), "expected Ok, got Err: {:?}", result);
            assert_eq!(result.unwrap(), file_path);
        }

        #[test]
        fn validate_export_path_skips_system_dir_check_when_parent_cannot_be_canonicalized() {
            let dir = tempfile::tempdir().expect("failed to create temp dir");
            let nonexistent = dir.path().join("nonexistent_deep_dir");
            let file_path = nonexistent.join("export.json");
            let result = validate_export_path(&file_path);
            assert!(
                result.is_ok(),
                "path with non-canonicalizable parent should still be accepted"
            );
        }

        #[cfg(not(target_os = "windows"))]
        #[test]
        fn validate_export_path_rejects_path_with_empty_normal_component() {
            let path = Path::new("/tmp//export.json");
            let result = validate_export_path(path);
            assert!(
                result.is_err(),
                "path with empty normal component should be rejected"
            );
            let err = result.unwrap_err();
            assert!(
                err.contains("unsafe path components"),
                "expected unsafe path components error, got: {}",
                err
            );
        }
    }
}
