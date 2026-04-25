use crate::database::ContentType;
use crate::file_utils::normalize_path_key;
use base64::{engine::general_purpose::STANDARD as BASE64_ENGINE, Engine as _};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fmt::Write as _;
use std::fs;
use std::io::{BufWriter, Cursor, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::{Mutex, MutexGuard, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use zip::{write::SimpleFileOptions, CompressionMethod, ZipArchive, ZipWriter};

const EXPORT_FORMAT: &str = "press-insert";
const EXPORT_VERSION: u32 = 2;
const MIN_SUPPORTED_EXPORT_VERSION: u32 = 1;
const PROGRESS_EVENT: &str = "data-transfer://progress";
const COMPLETED_EVENT: &str = "data-transfer://completed";
const FAILED_EVENT: &str = "data-transfer://failed";

const MISSING_IMAGE_SENTINEL: &str = "missing-image";
const MISSING_VIDEO_SENTINEL: &str = "missing-video";
const MISSING_AUDIO_SENTINEL: &str = "missing-audio";
const COPYQ_FORMAT: &str = "copyq";
const COPYQ_V4_HEADER: &[u8] = b"CopyQ v4";
const COPYQ_ITEM_VERSION_V2: i32 = -2;
const COPYQ_VARIANT_MAP: u32 = 8;
const COPYQ_VARIANT_STRING: u32 = 10;
const COPYQ_VARIANT_STRING_LIST: u32 = 11;
const COPYQ_VARIANT_BYTE_ARRAY: u32 = 12;
const COPYQ_MIME_NOTES: &str = "application/x-copyq-item-notes";
const COPYQ_FILE_PREFIX: &str = "FILE:";
const EXPORT_BUNDLE_MANIFEST_FILE: &str = "press-insert-custom-libraries.json";
const EXPORT_BUNDLE_MEDIA_DIR: &str = "media";
const IMPORTED_MEDIA_DIR_NAME: &str = "imported_media";
const ZIP_MEMORY_LIMIT_RATIO_NUMERATOR: u64 = 30;
const ZIP_MEMORY_LIMIT_RATIO_DENOMINATOR: u64 = 100;
const FALLBACK_ZIP_MEMORY_LIMIT_BYTES: usize = 256 * 1024 * 1024;
const ZIP_READ_CHUNK_BYTES: usize = 64 * 1024;
const ALLOWED_RESTORE_MEDIA_DIR_NAMES: [&str; 7] = [
    "clipboard_audios",
    "clipboard_images",
    "clipboard_videos",
    "content_audios",
    "content_images",
    "content_videos",
    IMPORTED_MEDIA_DIR_NAME,
];

const MAX_IMPORT_SIZE: usize = 50 * 1024 * 1024;
const MAX_LIBRARY_NAME: usize = 50;
const MAX_TEXT_LENGTH: usize = 200_000;
const MAX_IMAGE_BYTES: usize = 10 * 1024 * 1024;
const MAX_VIDEO_BYTES: usize = 30 * 1024 * 1024;
const MAX_AUDIO_BYTES: usize = 30 * 1024 * 1024;
const MAX_TOTAL_LIBRARIES: usize = 500;
const MAX_TOTAL_CONTENTS: usize = 100_000;
const MAX_EXPORT_WARNINGS: usize = 200;
const IMPORT_IMAGE_FULL_SWEEP_THRESHOLD: usize = 500;
const DATA_TRANSFER_LICENSE_REQUIRED_MESSAGE: &str =
    "Import and export are unavailable on the free plan. Please activate your license, then try again.";

static DATA_TRANSFER_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

/// Cache for file hashes to avoid repeated disk reads and hash computations.
///
/// Maps normalized file paths to their SHA256 hashes. This significantly improves
/// performance when the same file is referenced multiple times during incremental import.
struct FileHashCache {
    path_to_hash: HashMap<String, Option<String>>,
}

impl FileHashCache {
    fn new() -> Self {
        Self {
            path_to_hash: HashMap::new(),
        }
    }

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

impl Default for FileHashCache {
    fn default() -> Self {
        Self::new()
    }
}

#[derive(Clone, Copy)]
struct DbContentRowRefs<'a> {
    text_value: Option<&'a str>,
    image_path: Option<&'a str>,
    video_path: Option<&'a str>,
    audio_path: Option<&'a str>,
    note_text: Option<&'a str>,
    note_image_path: Option<&'a str>,
    tags_json: Option<&'a str>,
}

#[derive(Debug, Clone, Default)]
struct ContentMediaPaths {
    image_path: Option<String>,
    video_path: Option<String>,
    audio_path: Option<String>,
    note_image_path: Option<String>,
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
    pub note_image_count: usize,
    pub skipped_image_count: usize,
    pub skipped_video_count: usize,
    pub skipped_audio_count: usize,
    pub skipped_note_image_count: usize,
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
    pub note_image_count: usize,
    pub skipped_image_count: usize,
    pub skipped_video_count: usize,
    pub skipped_audio_count: usize,
    pub skipped_note_image_count: usize,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SaveExportJsonFileInput {
    pub file_path: String,
    pub json_data: String,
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
    pub note_image_count: usize,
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
    #[serde(skip_serializing_if = "Option::is_none")]
    note_image: Option<ExportImage>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    tags: Vec<String>,
    is_starred: bool,
    position: i64,
    created_at: i64,
    updated_at: i64,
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
    note_image: Option<ExportImage>,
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
    note_text: Option<String>,
    tags: Vec<String>,
    image: Option<NormalizedImage>,
    video: Option<NormalizedImage>,
    audio: Option<NormalizedImage>,
    note_image: Option<NormalizedImage>,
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

#[allow(dead_code)]
#[derive(Debug, Clone)]
enum CopyQVariant {
    String(String),
    StringList(Vec<String>),
    ByteArray(Vec<u8>),
    Map(HashMap<String, CopyQVariant>),
}

#[derive(Debug, Clone, Default)]
struct PayloadStats {
    library_count: usize,
    content_count: usize,
    image_count: usize,
    video_count: usize,
    audio_count: usize,
    note_image_count: usize,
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
    let digest = Sha256::digest(bytes);
    let mut output = String::with_capacity(digest.len() * 2);
    for value in digest {
        let _ = write!(&mut output, "{:02x}", value);
    }
    output
}

fn normalize_tags(raw_tags: &[String]) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut normalized = Vec::new();

    for raw_tag in raw_tags {
        let tag = raw_tag.trim().trim_start_matches('#').to_lowercase();
        if tag.is_empty() {
            continue;
        }
        if seen.insert(tag.clone()) {
            normalized.push(tag);
        }
    }

    normalized
}

fn parse_db_tags(tags_json: Option<&str>) -> Vec<String> {
    let parsed = tags_json
        .and_then(|value| serde_json::from_str::<Vec<String>>(value).ok())
        .unwrap_or_default();
    normalize_tags(&parsed)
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

struct CopyQReader<'a> {
    bytes: &'a [u8],
    offset: usize,
}

impl<'a> CopyQReader<'a> {
    fn new(bytes: &'a [u8]) -> Self {
        Self { bytes, offset: 0 }
    }

    fn remaining(&self) -> usize {
        self.bytes.len().saturating_sub(self.offset)
    }

    fn read_u8(&mut self) -> Result<u8, String> {
        let value = *self
            .bytes
            .get(self.offset)
            .ok_or_else(|| "CopyQ payload ended unexpectedly".to_string())?;
        self.offset += 1;
        Ok(value)
    }

    fn read_u32(&mut self) -> Result<u32, String> {
        let end = self.offset + 4;
        let slice = self
            .bytes
            .get(self.offset..end)
            .ok_or_else(|| "CopyQ payload ended unexpectedly while reading u32".to_string())?;
        self.offset = end;
        Ok(u32::from_be_bytes([slice[0], slice[1], slice[2], slice[3]]))
    }

    fn read_i32(&mut self) -> Result<i32, String> {
        let end = self.offset + 4;
        let slice = self
            .bytes
            .get(self.offset..end)
            .ok_or_else(|| "CopyQ payload ended unexpectedly while reading i32".to_string())?;
        self.offset = end;
        Ok(i32::from_be_bytes([slice[0], slice[1], slice[2], slice[3]]))
    }

    fn read_bytes(&mut self, len: usize) -> Result<Vec<u8>, String> {
        let end = self.offset + len;
        let slice = self
            .bytes
            .get(self.offset..end)
            .ok_or_else(|| "CopyQ payload ended unexpectedly while reading bytes".to_string())?;
        self.offset = end;
        Ok(slice.to_vec())
    }

    fn read_qbyte_array(&mut self) -> Result<Vec<u8>, String> {
        let len = self.read_u32()? as usize;
        self.read_bytes(len)
    }

    fn read_qstring(&mut self) -> Result<String, String> {
        let len = self.read_u32()? as usize;
        if len % 2 != 0 {
            return Err("CopyQ QString length is invalid".to_string());
        }

        let bytes = self.read_bytes(len)?;
        let mut units = Vec::with_capacity(bytes.len() / 2);
        for chunk in bytes.chunks_exact(2) {
            units.push(u16::from_be_bytes([chunk[0], chunk[1]]));
        }

        String::from_utf16(&units).map_err(|e| format!("CopyQ string decoding failed: {}", e))
    }

    fn read_qvariant(&mut self) -> Result<CopyQVariant, String> {
        let variant_type = self.read_u32()?;
        let is_null = self.read_u8()? != 0;
        if is_null {
            return Err("CopyQ import does not support null variant values".to_string());
        }

        match variant_type {
            COPYQ_VARIANT_STRING => Ok(CopyQVariant::String(self.read_qstring()?)),
            COPYQ_VARIANT_STRING_LIST => {
                let count = self.read_u32()? as usize;
                let mut values = Vec::with_capacity(count);
                for _ in 0..count {
                    values.push(self.read_qstring()?);
                }
                Ok(CopyQVariant::StringList(values))
            }
            COPYQ_VARIANT_BYTE_ARRAY => Ok(CopyQVariant::ByteArray(self.read_qbyte_array()?)),
            COPYQ_VARIANT_MAP => Ok(CopyQVariant::Map(self.read_qvariant_map()?)),
            other => Err(format!("Unsupported CopyQ QVariant type {}", other)),
        }
    }

    fn read_qvariant_map(&mut self) -> Result<HashMap<String, CopyQVariant>, String> {
        let count = self.read_u32()? as usize;
        let mut map = HashMap::with_capacity(count);
        for _ in 0..count {
            let key = self.read_qstring()?;
            let value = self.read_qvariant()?;
            map.insert(key, value);
        }
        Ok(map)
    }
}

fn copyq_variant_string(value: Option<&CopyQVariant>, key: &str) -> Result<String, String> {
    match value {
        Some(CopyQVariant::String(value)) => Ok(value.clone()),
        Some(_) => Err(format!("CopyQ field '{}' has unexpected type", key)),
        None => Err(format!("CopyQ field '{}' is missing", key)),
    }
}

fn copyq_variant_string_list(
    value: Option<&CopyQVariant>,
    key: &str,
) -> Result<Vec<String>, String> {
    match value {
        Some(CopyQVariant::StringList(value)) => Ok(value.clone()),
        Some(_) => Err(format!("CopyQ field '{}' has unexpected type", key)),
        None => Err(format!("CopyQ field '{}' is missing", key)),
    }
}

fn copyq_variant_bytes(value: Option<&CopyQVariant>, key: &str) -> Result<Vec<u8>, String> {
    match value {
        Some(CopyQVariant::ByteArray(value)) => Ok(value.clone()),
        Some(_) => Err(format!("CopyQ field '{}' has unexpected type", key)),
        None => Err(format!("CopyQ field '{}' is missing", key)),
    }
}

fn copyq_mime_prefix(id: u32) -> Option<&'static str> {
    match id {
        1 => Some("application/x-copyq-item-window-title"),
        2 => Some(COPYQ_MIME_NOTES),
        3 => Some("application/x-copyq-"),
        4 => Some("text/plain"),
        5 => Some("text/html"),
        6 => Some("text/uri-list"),
        7 => Some("image/"),
        8 => Some("text/"),
        9 => Some("application/"),
        10 => Some("audio/"),
        11 => Some("video/"),
        _ => None,
    }
}

fn copyq_decompress_mime(value: &str) -> Result<String, String> {
    let mut chars = value.chars();
    let prefix = chars
        .next()
        .ok_or_else(|| "CopyQ MIME entry is empty".to_string())?;
    let prefix_id = prefix
        .to_digit(16)
        .ok_or_else(|| format!("CopyQ MIME entry '{}' has invalid prefix", value))?;

    if prefix_id == 0 {
        return Ok(chars.collect());
    }

    let base = copyq_mime_prefix(prefix_id)
        .ok_or_else(|| format!("CopyQ MIME prefix '{}' is not supported", prefix))?;
    Ok(format!("{}{}", base, chars.collect::<String>()))
}

fn decode_copyq_text(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).trim().to_string()
}

fn resolve_copyq_mime_payload(mime: &str, bytes: &[u8]) -> Result<(String, Vec<u8>), String> {
    if !mime.starts_with(COPYQ_FILE_PREFIX) {
        return Ok((mime.to_string(), bytes.to_vec()));
    }

    let normalized_mime = mime.trim_start_matches(COPYQ_FILE_PREFIX).to_string();
    let path = String::from_utf8(bytes.to_vec()).map_err(|e| {
        format!(
            "CopyQ file-backed payload for '{}' has invalid UTF-8 path: {}",
            normalized_mime, e
        )
    })?;
    let resolved_path = PathBuf::from(path.trim());
    let file_bytes = fs::read(&resolved_path).map_err(|e| {
        format!(
            "Failed to read CopyQ file-backed payload '{}': {}",
            resolved_path.display(),
            e
        )
    })?;

    Ok((normalized_mime, file_bytes))
}

fn decode_copyq_text_field(item: &HashMap<String, Vec<u8>>) -> Option<String> {
    let preferred_mimes = [
        "text/plain",
        "text/plain;charset=utf-8",
        "text/plain;charset=UTF-8",
    ];

    for mime in preferred_mimes {
        if let Some(bytes) = item.get(mime) {
            let text = decode_copyq_text(bytes);
            if !text.is_empty() {
                return Some(text);
            }
        }
    }

    for (mime, bytes) in item {
        if mime.starts_with("text/plain;") {
            let text = decode_copyq_text(bytes);
            if !text.is_empty() {
                return Some(text);
            }
        }
    }

    for (mime, bytes) in item {
        if mime.starts_with("text/") && mime != "text/html" && mime != "text/uri-list" {
            let text = decode_copyq_text(bytes);
            if !text.is_empty() {
                return Some(text);
            }
        }
    }

    item.get("text/html").and_then(|bytes| {
        let html = decode_copyq_text(bytes);
        if html.is_empty() {
            None
        } else {
            Some(html)
        }
    })
}

fn decode_copyq_note_text(item: &HashMap<String, Vec<u8>>) -> Option<String> {
    item.get(COPYQ_MIME_NOTES).and_then(|bytes| {
        let text = decode_copyq_text(bytes);
        if text.is_empty() {
            None
        } else {
            Some(text)
        }
    })
}

fn build_copyq_image(bytes: Vec<u8>, mime: &str) -> NormalizedImage {
    NormalizedImage {
        sha256: hash_hex(&bytes),
        bytes,
        mime: Some(mime.to_string()),
        restore_path: None,
    }
}

fn build_copyq_content(
    item: &HashMap<String, Vec<u8>>,
    position: usize,
) -> Result<Option<NormalizedContent>, String> {
    let note_text = decode_copyq_note_text(item);

    for (mime, bytes) in item {
        if mime.starts_with("image/") {
            let image = build_copyq_image(bytes.clone(), mime);
            return Ok(Some(NormalizedContent {
                content_type: ContentType::Image,
                text_value: None,
                note_text,
                tags: Vec::new(),
                image: Some(image),
                video: None,
                audio: None,
                note_image: None,
                is_starred: false,
                position: position as i64,
                created_at: None,
                updated_at: None,
            }));
        }
    }

    for (mime, bytes) in item {
        if mime.starts_with("video/") {
            let video = build_copyq_image(bytes.clone(), mime);
            return Ok(Some(NormalizedContent {
                content_type: ContentType::Video,
                text_value: None,
                note_text,
                tags: Vec::new(),
                image: None,
                video: Some(video),
                audio: None,
                note_image: None,
                is_starred: false,
                position: position as i64,
                created_at: None,
                updated_at: None,
            }));
        }
    }

    for (mime, bytes) in item {
        if mime.starts_with("audio/") {
            let audio = build_copyq_image(bytes.clone(), mime);
            return Ok(Some(NormalizedContent {
                content_type: ContentType::Audio,
                text_value: None,
                note_text,
                tags: Vec::new(),
                image: None,
                video: None,
                audio: Some(audio),
                note_image: None,
                is_starred: false,
                position: position as i64,
                created_at: None,
                updated_at: None,
            }));
        }
    }

    let text_value = decode_copyq_text_field(item);
    let note_image = item
        .iter()
        .find(|(mime, _)| mime.starts_with("image/"))
        .map(|(mime, bytes)| build_copyq_image(bytes.clone(), mime));

    if text_value.is_none() && note_image.is_none() {
        return Ok(None);
    }

    Ok(Some(NormalizedContent {
        content_type: ContentType::Text,
        text_value,
        note_text: None,
        tags: Vec::new(),
        image: None,
        video: None,
        audio: None,
        note_image,
        is_starred: false,
        position: position as i64,
        created_at: None,
        updated_at: None,
    }))
}

fn parse_copyq_tab_model(bytes: &[u8]) -> Result<Vec<NormalizedContent>, String> {
    let mut reader = CopyQReader::new(bytes);
    let item_count = reader.read_i32()?;
    if item_count < 0 {
        return Err("CopyQ tab item count is invalid".to_string());
    }

    let mut contents = Vec::with_capacity(item_count as usize);
    for position in 0..item_count as usize {
        let version = reader.read_i32()?;
        if version != COPYQ_ITEM_VERSION_V2 {
            return Err(format!(
                "Unsupported CopyQ item payload version {}",
                version
            ));
        }

        let mime_count = reader.read_i32()?;
        if mime_count < 0 {
            return Err("CopyQ item MIME count is invalid".to_string());
        }

        let mut item = HashMap::with_capacity(mime_count as usize);
        for _ in 0..mime_count as usize {
            let compressed_mime = reader.read_qstring()?;
            let mime = copyq_decompress_mime(&compressed_mime)?;
            let compressed = reader.read_u8()? != 0;
            if compressed {
                return Err(format!(
                    "Compressed CopyQ MIME entry '{}' is not supported",
                    mime
                ));
            }
            let raw_bytes = reader.read_qbyte_array()?;
            let (resolved_mime, resolved_bytes) = resolve_copyq_mime_payload(&mime, &raw_bytes)?;
            item.insert(resolved_mime, resolved_bytes);
        }

        if let Some(content) = build_copyq_content(&item, position)? {
            contents.push(content);
        }
    }

    if reader.remaining() != 0 {
        return Err("CopyQ tab payload contains unexpected trailing bytes".to_string());
    }

    Ok(contents)
}

fn detect_and_normalize_copyq_payload(bytes: &[u8]) -> Result<NormalizedPayload, String> {
    if bytes.len() > MAX_IMPORT_SIZE {
        return Err(format!(
            "Import file is too large. Maximum supported size is {} MB",
            MAX_IMPORT_SIZE / (1024 * 1024)
        ));
    }

    let mut reader = CopyQReader::new(bytes);
    let header = reader.read_qbyte_array()?;
    if header.as_slice() != COPYQ_V4_HEADER {
        return Err(
            "Unsupported CopyQ export version. Only CopyQ v4 exports are supported.".to_string(),
        );
    }

    let metadata = reader.read_qvariant_map()?;
    let tab_names = copyq_variant_string_list(metadata.get("tabs"), "tabs")?;
    let mut libraries = Vec::with_capacity(tab_names.len());

    for (position, expected_tab_name) in tab_names.iter().enumerate() {
        let tab_map = reader.read_qvariant_map()?;
        let tab_name = copyq_variant_string(tab_map.get("name"), "name")?;
        if &tab_name != expected_tab_name {
            return Err(format!(
                "CopyQ export is inconsistent: expected tab '{}' but found '{}'",
                expected_tab_name, tab_name
            ));
        }

        let contents = parse_copyq_tab_model(&copyq_variant_bytes(tab_map.get("data"), "data")?)?;
        libraries.push(NormalizedLibrary {
            name: tab_name,
            position: position as i64,
            created_at: None,
            updated_at: None,
            contents,
        });
    }

    if reader.remaining() != 0 {
        return Err("CopyQ export contains unexpected trailing data".to_string());
    }

    Ok(NormalizedPayload {
        detected_format: COPYQ_FORMAT.to_string(),
        version: Some(4),
        libraries,
    })
}

fn detect_copyq_header(bytes: &[u8]) -> Option<Vec<u8>> {
    let mut reader = CopyQReader::new(bytes);
    reader.read_qbyte_array().ok()
}

fn looks_like_zip_payload(bytes: &[u8]) -> bool {
    matches!(
        bytes.get(0..4),
        Some([0x50, 0x4B, 0x03, 0x04])
            | Some([0x50, 0x4B, 0x05, 0x06])
            | Some([0x50, 0x4B, 0x07, 0x08])
    )
}

fn has_file_extension(file_name: &str, expected_ext: &str) -> bool {
    Path::new(file_name)
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.eq_ignore_ascii_case(expected_ext))
        .unwrap_or(false)
}

fn ensure_supported_import_file_extension(file_name: Option<&str>) -> Result<(), String> {
    let Some(name) = file_name.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(());
    };

    if has_file_extension(name, "zip") || has_file_extension(name, "cpq") {
        return Ok(());
    }

    Err(format!(
        "Unsupported import file '{}'. Only .zip and .cpq files are supported.",
        name
    ))
}

fn normalize_bundle_entry_key(name: &str) -> Result<String, String> {
    let normalized = name.replace('\\', "/");
    if normalized.trim().is_empty() {
        return Err("ZIP contains an empty entry name".to_string());
    }
    if normalized.starts_with('/') || normalized.contains("..") {
        return Err(format!("ZIP entry '{}' is not allowed", name));
    }
    Ok(normalized)
}

#[cfg(target_os = "windows")]
fn detect_device_memory_bytes() -> Option<u64> {
    use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};

    let mut status = MEMORYSTATUSEX {
        dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    // SAFETY: GlobalMemoryStatusEx requires a valid mutable pointer to MEMORYSTATUSEX.
    // `status` is fully initialized and lives for the duration of the call.
    let ok = unsafe { GlobalMemoryStatusEx(&mut status) }.is_ok();
    if ok {
        Some(status.ullTotalPhys)
    } else {
        None
    }
}

#[cfg(not(target_os = "windows"))]
fn detect_device_memory_bytes() -> Option<u64> {
    None
}

fn zip_total_uncompressed_limit_bytes() -> usize {
    let detected = detect_device_memory_bytes().and_then(|total| {
        total
            .checked_mul(ZIP_MEMORY_LIMIT_RATIO_NUMERATOR)
            .and_then(|value| value.checked_div(ZIP_MEMORY_LIMIT_RATIO_DENOMINATOR))
    });
    detected
        .and_then(|value| usize::try_from(value).ok())
        .unwrap_or(FALLBACK_ZIP_MEMORY_LIMIT_BYTES)
}

fn format_megabytes(bytes: usize) -> String {
    format!("{:.1}", bytes as f64 / (1024.0 * 1024.0))
}

fn read_zip_entry_with_total_limit<R: Read>(
    reader: &mut R,
    entry_name: &str,
    total_uncompressed: &mut usize,
    max_total_uncompressed: usize,
) -> Result<Vec<u8>, String> {
    let mut data = Vec::new();
    let mut chunk = [0u8; ZIP_READ_CHUNK_BYTES];
    loop {
        let read = reader
            .read(&mut chunk)
            .map_err(|e| format!("Failed to read ZIP entry '{}': {}", entry_name, e))?;
        if read == 0 {
            break;
        }

        *total_uncompressed = total_uncompressed.saturating_add(read);
        if *total_uncompressed > max_total_uncompressed {
            return Err(format!(
                "This import ZIP expands to {} MB, which exceeds the safe limit of {} MB for this device. Please reduce the import size and try again.",
                format_megabytes(*total_uncompressed),
                format_megabytes(max_total_uncompressed)
            ));
        }

        data.extend_from_slice(&chunk[..read]);
    }

    Ok(data)
}

fn parse_zip_bundle_payload_with_limit(
    bytes: &[u8],
    max_total_uncompressed: usize,
) -> Result<(String, HashMap<String, Vec<u8>>), String> {
    let cursor = Cursor::new(bytes);
    let mut archive = ZipArchive::new(cursor).map_err(|e| format!("Invalid ZIP archive: {}", e))?;
    let mut manifest_json: Option<String> = None;
    let mut assets: HashMap<String, Vec<u8>> = HashMap::new();
    let mut total_uncompressed = 0usize;

    for index in 0..archive.len() {
        let mut entry = archive
            .by_index(index)
            .map_err(|e| format!("Failed to read ZIP entry {}: {}", index, e))?;
        if entry.is_dir() {
            continue;
        }

        let entry_name = normalize_bundle_entry_key(entry.name())?;
        let data = read_zip_entry_with_total_limit(
            &mut entry,
            &entry_name,
            &mut total_uncompressed,
            max_total_uncompressed,
        )?;

        if entry_name.to_ascii_lowercase().ends_with(".json") {
            if entry_name != EXPORT_BUNDLE_MANIFEST_FILE {
                return Err(format!(
                    "ZIP contains unsupported JSON entry '{}'. Only '{}' is allowed",
                    entry_name, EXPORT_BUNDLE_MANIFEST_FILE
                ));
            }
            if manifest_json.is_some() {
                return Err(format!(
                    "ZIP contains duplicate manifest entry '{}'",
                    EXPORT_BUNDLE_MANIFEST_FILE
                ));
            }
            let json_text = String::from_utf8(data).map_err(|e| {
                format!(
                    "ZIP manifest '{}' is not valid UTF-8 JSON: {}",
                    entry_name, e
                )
            })?;
            if json_text.len() > MAX_IMPORT_SIZE {
                return Err(format!(
                    "Import JSON is too large. Maximum supported size is {} MB",
                    MAX_IMPORT_SIZE / (1024 * 1024)
                ));
            }
            manifest_json = Some(json_text);
            continue;
        }

        if assets.insert(entry_name.clone(), data).is_some() {
            return Err(format!("ZIP contains duplicate entry '{}'", entry_name));
        }
    }

    let json_data = manifest_json.ok_or_else(|| {
        "ZIP import missing manifest JSON file. Expected a Press Insert export manifest."
            .to_string()
    })?;
    Ok((json_data, assets))
}

fn parse_zip_bundle_payload(bytes: &[u8]) -> Result<(String, HashMap<String, Vec<u8>>), String> {
    parse_zip_bundle_payload_with_limit(bytes, zip_total_uncompressed_limit_bytes())
}

fn detect_and_normalize_import_input(
    json_data: Option<&str>,
    file_name: Option<&str>,
    file_data_base64: Option<&str>,
) -> Result<NormalizedPayload, String> {
    if json_data
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .is_some()
    {
        return Err(
            "JSON import is no longer supported. Please import a .zip or .cpq file.".to_string(),
        );
    }

    if let Some(encoded) = file_data_base64 {
        ensure_supported_import_file_extension(file_name)?;

        let trimmed = encoded.trim();
        if trimmed.is_empty() {
            return Err("Import file data cannot be empty".to_string());
        }

        let bytes = BASE64_ENGINE
            .decode(trimmed.as_bytes())
            .map_err(|e| format!("Invalid import file base64 content: {}", e))?;

        if let Some(header) = detect_copyq_header(&bytes) {
            if header.as_slice() == COPYQ_V4_HEADER {
                return detect_and_normalize_copyq_payload(&bytes);
            }
            if header.starts_with(b"CopyQ v") {
                return Err(
                    "Unsupported CopyQ export version. Only CopyQ v4 exports are supported."
                        .to_string(),
                );
            }
        }

        if looks_like_zip_payload(&bytes) {
            let (json_text, assets) = parse_zip_bundle_payload(&bytes)?;
            return detect_and_normalize_payload_with_assets(&json_text, Some(&assets));
        }

        return Err(
            "Unsupported import file content. Please import a Press Insert .zip bundle or a CopyQ .cpq export."
                .to_string(),
        );
    }

    Err(format!(
        "Import file content is required{}. Please choose a .zip or .cpq file.",
        file_name
            .map(|name| format!(" for '{}'", name))
            .unwrap_or_default()
    ))
}

fn push_export_warning(warnings: &mut Vec<String>, warning: String) {
    if warnings.len() < MAX_EXPORT_WARNINGS {
        warnings.push(warning);
        if warnings.len() == MAX_EXPORT_WARNINGS {
            warnings.push(format!(
                "Warning list was truncated at {} items",
                MAX_EXPORT_WARNINGS
            ));
        }
    }
}

fn resolve_export_media_content(
    library_name: &str,
    rapid_id: i64,
    media_kind: &str,
    media_path: Option<&str>,
    max_bytes: usize,
    policy: MissingImagePolicy,
) -> Result<ExportImageResolution, String> {
    let path = match media_path {
        Some(value) if !value.trim().is_empty() => value,
        _ => {
            let warning = format!(
                "Skipped {} content {} in library '{}': {} path is missing",
                media_kind, rapid_id, library_name, media_kind
            );
            return match policy {
                MissingImagePolicy::Strict => Err(warning),
                MissingImagePolicy::BestEffort => Ok(ExportImageResolution::Skip(warning)),
            };
        }
    };

    let bytes = match fs::read(path) {
        Ok(value) => value,
        Err(error) => {
            let warning = format!(
                "Skipped {} content {} in library '{}': failed to read '{}': {}",
                media_kind, rapid_id, library_name, path, error
            );
            return match policy {
                MissingImagePolicy::Strict => Err(warning),
                MissingImagePolicy::BestEffort => Ok(ExportImageResolution::Skip(warning)),
            };
        }
    };

    if bytes.len() > max_bytes {
        let warning = format!(
            "Skipped {} content {} in library '{}': '{}' exceeds max size ({} bytes)",
            media_kind, rapid_id, library_name, path, max_bytes
        );
        return match policy {
            MissingImagePolicy::Strict => Err(warning),
            MissingImagePolicy::BestEffort => Ok(ExportImageResolution::Skip(warning)),
        };
    }

    Ok(ExportImageResolution::Include(ExportImage {
        base64: Some(BASE64_ENGINE.encode(bytes.as_slice())),
        file: None,
        mime: infer_mime(path),
        sha256: Some(hash_hex(&bytes)),
        original_path: Some(path.to_string()),
    }))
}

fn resolve_export_media_asset(
    library_name: &str,
    rapid_id: i64,
    media_kind: &str,
    media_path: Option<&str>,
    max_bytes: usize,
    policy: MissingImagePolicy,
) -> Result<ExportMediaAssetResolution, String> {
    let path = match media_path {
        Some(value) if !value.trim().is_empty() => value,
        _ => {
            let warning = format!(
                "Skipped {} content {} in library '{}': {} path is missing",
                media_kind, rapid_id, library_name, media_kind
            );
            return match policy {
                MissingImagePolicy::Strict => Err(warning),
                MissingImagePolicy::BestEffort => Ok(ExportMediaAssetResolution::Skip(warning)),
            };
        }
    };

    let bytes = match fs::read(path) {
        Ok(value) => value,
        Err(error) => {
            let warning = format!(
                "Skipped {} content {} in library '{}': failed to read '{}': {}",
                media_kind, rapid_id, library_name, path, error
            );
            return match policy {
                MissingImagePolicy::Strict => Err(warning),
                MissingImagePolicy::BestEffort => Ok(ExportMediaAssetResolution::Skip(warning)),
            };
        }
    };

    if bytes.len() > max_bytes {
        let warning = format!(
            "Skipped {} content {} in library '{}': '{}' exceeds max size ({} bytes)",
            media_kind, rapid_id, library_name, path, max_bytes
        );
        return match policy {
            MissingImagePolicy::Strict => Err(warning),
            MissingImagePolicy::BestEffort => Ok(ExportMediaAssetResolution::Skip(warning)),
        };
    }

    Ok(ExportMediaAssetResolution::Include(ExportMediaAsset {
        sha256: hash_hex(&bytes),
        bytes,
        mime: infer_mime(path),
        original_path: path.to_string(),
    }))
}

fn resolve_export_image_content(
    library_name: &str,
    rapid_id: i64,
    image_path: Option<&str>,
    policy: MissingImagePolicy,
) -> Result<ExportImageResolution, String> {
    resolve_export_media_content(
        library_name,
        rapid_id,
        "image",
        image_path,
        MAX_IMAGE_BYTES,
        policy,
    )
}

fn resolve_export_video_content(
    library_name: &str,
    rapid_id: i64,
    video_path: Option<&str>,
    policy: MissingImagePolicy,
) -> Result<ExportImageResolution, String> {
    resolve_export_media_content(
        library_name,
        rapid_id,
        "video",
        video_path,
        MAX_VIDEO_BYTES,
        policy,
    )
}

fn resolve_export_audio_content(
    library_name: &str,
    rapid_id: i64,
    audio_path: Option<&str>,
    policy: MissingImagePolicy,
) -> Result<ExportImageResolution, String> {
    resolve_export_media_content(
        library_name,
        rapid_id,
        "audio",
        audio_path,
        MAX_AUDIO_BYTES,
        policy,
    )
}

fn build_content_fingerprint(content_type: ContentType, payload_key: &str) -> String {
    let seed = format!("{}|{}", content_type.as_str(), payload_key);
    hash_hex(seed.as_bytes())
}

/// Compute payload key from database row data for fingerprint generation.
///
/// This function reads files from disk to compute hashes for media files,
/// which is used during incremental import to build content fingerprints.
///
/// The `hash_cache` parameter allows reusing previously computed file hashes
/// across multiple calls, significantly improving performance when the same
/// files are referenced multiple times.
fn compute_payload_key_from_db_row(
    hash_cache: &mut FileHashCache,
    content_type: ContentType,
    row: DbContentRowRefs<'_>,
) -> String {
    let tags_part = parse_db_tags(row.tags_json).join(",");
    match content_type {
        ContentType::Text => {
            let text_part = row.text_value.unwrap_or_default().trim().to_string();
            let note_image_part = match row.note_image_path {
                Some(path) => hash_cache
                    .get_or_compute(path)
                    .unwrap_or_else(|| hash_hex(path.as_bytes())),
                None => String::new(),
            };
            format!("{}|{}|{}", text_part, note_image_part, tags_part)
        }
        ContentType::Image => {
            let image_part = match row.image_path {
                Some(path) => hash_cache
                    .get_or_compute(path)
                    .unwrap_or_else(|| hash_hex(path.as_bytes())),
                None => MISSING_IMAGE_SENTINEL.to_string(),
            };
            let note_text_part = row.note_text.unwrap_or_default().trim().to_string();
            format!("{}|{}|{}", image_part, note_text_part, tags_part)
        }
        ContentType::Video => {
            let video_part = match row.video_path {
                Some(path) => hash_cache
                    .get_or_compute(path)
                    .unwrap_or_else(|| hash_hex(path.as_bytes())),
                None => MISSING_VIDEO_SENTINEL.to_string(),
            };
            let note_text_part = row.note_text.unwrap_or_default().trim().to_string();
            format!("{}|{}|{}", video_part, note_text_part, tags_part)
        }
        ContentType::Audio => {
            let audio_part = match row.audio_path {
                Some(path) => hash_cache
                    .get_or_compute(path)
                    .unwrap_or_else(|| hash_hex(path.as_bytes())),
                None => MISSING_AUDIO_SENTINEL.to_string(),
            };
            let note_text_part = row.note_text.unwrap_or_default().trim().to_string();
            format!("{}|{}|{}", audio_part, note_text_part, tags_part)
        }
    }
}

fn emit_progress(
    app_handle: &AppHandle,
    operation: &str,
    phase: &str,
    current: usize,
    total: usize,
    message: impl Into<String>,
) {
    let max_total = total.max(1);
    let percent = ((current.min(max_total) as f64 / max_total as f64) * 100.0).clamp(0.0, 100.0);
    let payload = DataTransferProgressEvent {
        operation: operation.to_string(),
        phase: phase.to_string(),
        current,
        total,
        percent,
        message: message.into(),
    };
    let _ = app_handle.emit(PROGRESS_EVENT, payload);
}

fn emit_completed(app_handle: &AppHandle, operation: &str, message: impl Into<String>) {
    let _ = app_handle.emit(
        COMPLETED_EVENT,
        DataTransferCompletedEvent {
            operation: operation.to_string(),
            message: message.into(),
        },
    );
}

fn emit_failed(app_handle: &AppHandle, operation: &str, code: &str, message: impl Into<String>) {
    let _ = app_handle.emit(
        FAILED_EVENT,
        DataTransferFailedEvent {
            operation: operation.to_string(),
            code: code.to_string(),
            message: message.into(),
        },
    );
}

fn open_db_connection(app_handle: &AppHandle) -> Result<Connection, String> {
    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data directory: {}", e))?;
    fs::create_dir_all(&app_data_dir)
        .map_err(|e| format!("Failed to create app data directory: {}", e))?;

    let db_path = app_data_dir.join("press_insert.db");
    let conn = Connection::open(&db_path)
        .map_err(|e| format!("Failed to open database ({}): {}", db_path.display(), e))?;
    configure_data_exchange_connection(&conn)?;
    Ok(conn)
}

fn is_license_activated_for_data_transfer(conn: &Connection) -> Result<bool, String> {
    conn.execute("INSERT OR IGNORE INTO license (id) VALUES (1)", [])
        .map_err(|e| format!("Failed to initialize license state: {}", e))?;

    let is_active: i64 = conn
        .query_row("SELECT is_active FROM license WHERE id = 1", [], |row| {
            row.get(0)
        })
        .map_err(|e| format!("Failed to read license state: {}", e))?;

    Ok(is_active == 1)
}

fn ensure_data_transfer_license_active(
    app_handle: &AppHandle,
    operation: &str,
) -> Result<(), String> {
    let conn = match open_db_connection(app_handle) {
        Ok(conn) => conn,
        Err(error) => {
            emit_failed(app_handle, operation, "LICENSE_CHECK_FAILED", &error);
            return Err(error);
        }
    };

    let is_active = match is_license_activated_for_data_transfer(&conn) {
        Ok(value) => value,
        Err(error) => {
            emit_failed(app_handle, operation, "LICENSE_CHECK_FAILED", &error);
            return Err(error);
        }
    };

    if !is_active {
        let error = DATA_TRANSFER_LICENSE_REQUIRED_MESSAGE.to_string();
        emit_failed(app_handle, operation, "LICENSE_REQUIRED", &error);
        return Err(error);
    }

    Ok(())
}

fn configure_data_exchange_connection(conn: &Connection) -> Result<(), String> {
    conn.execute("PRAGMA foreign_keys = ON", [])
        .map_err(|e| format!("Failed to enable foreign keys: {}", e))?;
    conn.busy_timeout(Duration::from_secs(5))
        .map_err(|e| format!("Failed to configure database busy timeout: {}", e))?;

    match conn.query_row("PRAGMA journal_mode = WAL", [], |row| {
        row.get::<_, String>(0)
    }) {
        Ok(mode) => {
            if !mode.eq_ignore_ascii_case("wal") {
                eprintln!(
                    "[data_exchange] WAL mode not active, current journal_mode={}",
                    mode
                );
            }
        }
        Err(error) => {
            eprintln!("[data_exchange] Failed to enable WAL mode: {}", error);
        }
    }
    if let Err(error) = conn.execute("PRAGMA synchronous = NORMAL", []) {
        eprintln!(
            "[data_exchange] Failed to set synchronous NORMAL: {}",
            error
        );
    }

    Ok(())
}

fn infer_mime(path: &str) -> Option<String> {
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

fn ext_from_mime(mime: Option<&str>) -> &'static str {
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
fn decode_binary_bytes(
    bytes: Vec<u8>,
    expected_sha: Option<&str>,
    mime: Option<String>,
    max_bytes: usize,
    kind: &str,
    restore_path: Option<String>,
) -> Result<NormalizedImage, String> {
    if bytes.is_empty() {
        return Err(format!("{} data cannot be empty", kind));
    }
    if bytes.len() > max_bytes {
        return Err(format!(
            "{} too large. Maximum supported {} size is {} bytes",
            kind, kind, max_bytes
        ));
    }

    let sha = hash_hex(&bytes);
    if let Some(value) = expected_sha {
        if !value.trim().is_empty() && value.trim().to_lowercase() != sha {
            return Err(format!(
                "{} SHA256 does not match the provided checksum",
                kind
            ));
        }
    }

    Ok(NormalizedImage {
        bytes,
        mime,
        sha256: sha,
        restore_path,
    })
}

fn decode_binary_payload(
    base64_data: &str,
    expected_sha: Option<&str>,
    mime: Option<String>,
    max_bytes: usize,
    kind: &str,
    restore_path: Option<String>,
) -> Result<NormalizedImage, String> {
    if base64_data.trim().is_empty() {
        return Err(format!("{} base64 data cannot be empty", kind));
    }

    let approx_size = (base64_data.len() / 4) * 3;
    if approx_size > max_bytes {
        return Err(format!(
            "{} too large. Maximum supported {} size is {} bytes",
            kind, kind, max_bytes
        ));
    }

    let bytes = BASE64_ENGINE
        .decode(base64_data.as_bytes())
        .map_err(|e| format!("Invalid {} base64 content: {}", kind, e))?;

    decode_binary_bytes(bytes, expected_sha, mime, max_bytes, kind, restore_path)
}

fn decode_binary_bundle_file(
    file_path: &str,
    expected_sha: Option<&str>,
    mime: Option<String>,
    max_bytes: usize,
    kind: &str,
    restore_path: Option<String>,
    bundle_assets: Option<&HashMap<String, Vec<u8>>>,
) -> Result<NormalizedImage, String> {
    let assets = bundle_assets.ok_or_else(|| {
        format!(
            "{} payload references external file '{}', but no ZIP bundle was provided",
            kind, file_path
        )
    })?;
    let normalized_path = normalize_bundle_entry_key(file_path)?;
    let bytes = assets.get(&normalized_path).cloned().ok_or_else(|| {
        format!(
            "{} payload references missing ZIP entry '{}'",
            kind, normalized_path
        )
    })?;
    decode_binary_bytes(bytes, expected_sha, mime, max_bytes, kind, restore_path)
}

fn decode_media_payload(
    media: ExportImage,
    max_bytes: usize,
    kind: &str,
    bundle_assets: Option<&HashMap<String, Vec<u8>>>,
) -> Result<NormalizedImage, String> {
    let restore_path = media
        .original_path
        .as_deref()
        .map(str::trim)
        .filter(|path| !path.is_empty())
        .map(|path| path.to_string());

    if let Some(base64_data) = media.base64 {
        return decode_binary_payload(
            &base64_data,
            media.sha256.as_deref(),
            media.mime,
            max_bytes,
            kind,
            restore_path,
        );
    }

    if let Some(file_path) = media.file {
        return decode_binary_bundle_file(
            &file_path,
            media.sha256.as_deref(),
            media.mime,
            max_bytes,
            kind,
            restore_path,
            bundle_assets,
        );
    }

    Err(format!(
        "{} payload is invalid: expected 'base64' or 'file'",
        kind
    ))
}

fn decode_image_payload(
    media: ExportImage,
    bundle_assets: Option<&HashMap<String, Vec<u8>>>,
) -> Result<NormalizedImage, String> {
    decode_media_payload(media, MAX_IMAGE_BYTES, "Image", bundle_assets)
}

fn decode_video_payload(
    media: ExportImage,
    bundle_assets: Option<&HashMap<String, Vec<u8>>>,
) -> Result<NormalizedImage, String> {
    decode_media_payload(media, MAX_VIDEO_BYTES, "Video", bundle_assets)
}

fn decode_audio_payload(
    media: ExportImage,
    bundle_assets: Option<&HashMap<String, Vec<u8>>>,
) -> Result<NormalizedImage, String> {
    decode_media_payload(media, MAX_AUDIO_BYTES, "Audio", bundle_assets)
}

fn detect_and_normalize_payload_with_assets(
    json_data: &str,
    bundle_assets: Option<&HashMap<String, Vec<u8>>>,
) -> Result<NormalizedPayload, String> {
    if bundle_assets.is_none() && json_data.len() > MAX_IMPORT_SIZE {
        return Err(format!(
            "Import file is too large. Maximum supported size is {} MB",
            MAX_IMPORT_SIZE / (1024 * 1024)
        ));
    }

    let value: Value = serde_json::from_str(json_data)
        .map_err(|e| format!("Invalid JSON file. Parse error: {}", e))?;
    let object = value
        .as_object()
        .ok_or_else(|| "Invalid JSON format: expected top-level object".to_string())?;

    let format = object
        .get("format")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let version = object
        .get("version")
        .and_then(Value::as_u64)
        .map(|v| v as u32);

    if format == EXPORT_FORMAT {
        let parsed: ExportPayload = serde_json::from_value(value)
            .map_err(|e| format!("Invalid {} payload: {}", EXPORT_FORMAT, e))?;
        if parsed.version < MIN_SUPPORTED_EXPORT_VERSION || parsed.version > EXPORT_VERSION {
            return Err(format!(
                "Unsupported JSON version: {}. Supported versions are {}-{}",
                parsed.version, MIN_SUPPORTED_EXPORT_VERSION, EXPORT_VERSION
            ));
        }

        let mut libraries = Vec::with_capacity(parsed.libraries.len());
        for (lib_idx, library) in parsed.libraries.into_iter().enumerate() {
            if library.library_type != "custom" {
                return Err(format!(
                    "Unsupported library type '{}' at index {}",
                    library.library_type, lib_idx
                ));
            }

            let mut contents = Vec::with_capacity(library.contents.len());
            for (content_idx, content) in library.contents.into_iter().enumerate() {
                match content.content_type.as_str() {
                    "text" => contents.push(NormalizedContent {
                        content_type: ContentType::Text,
                        text_value: content.text_value,
                        note_text: None,
                        tags: normalize_tags(&content.tags),
                        image: None,
                        video: None,
                        audio: None,
                        note_image: match content.note_image {
                            Some(image) => Some(decode_image_payload(image, bundle_assets)?),
                            None => None,
                        },
                        is_starred: content.is_starred,
                        position: content.position,
                        created_at: Some(content.created_at),
                        updated_at: Some(content.updated_at),
                    }),
                    "image" => {
                        let image = content.image.ok_or_else(|| {
                            format!(
                                "Missing image payload at library {}, content {}",
                                lib_idx, content_idx
                            )
                        })?;
                        let decoded = decode_image_payload(image, bundle_assets)?;
                        contents.push(NormalizedContent {
                            content_type: ContentType::Image,
                            text_value: None,
                            note_text: content.note_text,
                            tags: normalize_tags(&content.tags),
                            image: Some(decoded),
                            video: None,
                            audio: None,
                            note_image: None,
                            is_starred: content.is_starred,
                            position: content.position,
                            created_at: Some(content.created_at),
                            updated_at: Some(content.updated_at),
                        });
                    }
                    "video" => {
                        let video = content.video.ok_or_else(|| {
                            format!(
                                "Missing video payload at library {}, content {}",
                                lib_idx, content_idx
                            )
                        })?;
                        let decoded = decode_video_payload(video, bundle_assets)?;
                        contents.push(NormalizedContent {
                            content_type: ContentType::Video,
                            text_value: None,
                            note_text: content.note_text,
                            tags: normalize_tags(&content.tags),
                            image: None,
                            video: Some(decoded),
                            audio: None,
                            note_image: None,
                            is_starred: content.is_starred,
                            position: content.position,
                            created_at: Some(content.created_at),
                            updated_at: Some(content.updated_at),
                        });
                    }
                    "audio" => {
                        let audio = content.audio.ok_or_else(|| {
                            format!(
                                "Missing audio payload at library {}, content {}",
                                lib_idx, content_idx
                            )
                        })?;
                        let decoded = decode_audio_payload(audio, bundle_assets)?;
                        contents.push(NormalizedContent {
                            content_type: ContentType::Audio,
                            text_value: None,
                            note_text: content.note_text,
                            tags: normalize_tags(&content.tags),
                            image: None,
                            video: None,
                            audio: Some(decoded),
                            note_image: None,
                            is_starred: content.is_starred,
                            position: content.position,
                            created_at: Some(content.created_at),
                            updated_at: Some(content.updated_at),
                        });
                    }
                    other => {
                        return Err(format!(
                            "Unsupported content type '{}' at library {}, content {}",
                            other, lib_idx, content_idx
                        ));
                    }
                }
            }

            libraries.push(NormalizedLibrary {
                name: library.name,
                position: library.position,
                created_at: Some(library.created_at),
                updated_at: Some(library.updated_at),
                contents,
            });
        }

        return Ok(NormalizedPayload {
            detected_format: EXPORT_FORMAT.to_string(),
            version,
            libraries,
        });
    }

    if object.contains_key("libraries") {
        let parsed: LegacyPayload = serde_json::from_value(value)
            .map_err(|e| format!("Unsupported legacy import structure: {}", e))?;

        let mut libraries = Vec::with_capacity(parsed.libraries.len());
        for (lib_idx, library) in parsed.libraries.into_iter().enumerate() {
            if let Some(kind) = library.library_type.as_deref() {
                if kind != "custom" {
                    return Err(format!(
                        "Unsupported library type '{}' at index {}",
                        kind, lib_idx
                    ));
                }
            }

            let mut contents = Vec::with_capacity(library.contents.len());
            for (content_idx, content) in library.contents.into_iter().enumerate() {
                match content.content_type.as_str() {
                    "text" => contents.push(NormalizedContent {
                        content_type: ContentType::Text,
                        text_value: content.text_value,
                        note_text: None,
                        tags: normalize_tags(&content.tags),
                        image: None,
                        video: None,
                        audio: None,
                        note_image: match content.note_image {
                            Some(image) => Some(decode_image_payload(image, bundle_assets)?),
                            None => None,
                        },
                        is_starred: content.is_starred.unwrap_or(false),
                        position: content.position.unwrap_or(content_idx as i64),
                        created_at: content.created_at,
                        updated_at: content.updated_at,
                    }),
                    "image" => {
                        let image = if let Some(image) = content.image {
                            image
                        } else {
                            ExportImage {
                                base64: Some(content.image_base64.ok_or_else(|| {
                                    format!(
                                        "Missing image payload at library {}, content {}",
                                        lib_idx, content_idx
                                    )
                                })?),
                                file: None,
                                mime: content.image_mime,
                                sha256: content.image_sha256,
                                original_path: None,
                            }
                        };
                        let decoded = decode_image_payload(image, bundle_assets)?;
                        contents.push(NormalizedContent {
                            content_type: ContentType::Image,
                            text_value: None,
                            note_text: content.note_text,
                            tags: normalize_tags(&content.tags),
                            image: Some(decoded),
                            video: None,
                            audio: None,
                            note_image: None,
                            is_starred: content.is_starred.unwrap_or(false),
                            position: content.position.unwrap_or(content_idx as i64),
                            created_at: content.created_at,
                            updated_at: content.updated_at,
                        });
                    }
                    "video" => {
                        let video = if let Some(video) = content.video {
                            video
                        } else {
                            ExportImage {
                                base64: Some(content.video_base64.ok_or_else(|| {
                                    format!(
                                        "Missing video payload at library {}, content {}",
                                        lib_idx, content_idx
                                    )
                                })?),
                                file: None,
                                mime: content.video_mime,
                                sha256: content.video_sha256,
                                original_path: None,
                            }
                        };
                        let decoded = decode_video_payload(video, bundle_assets)?;
                        contents.push(NormalizedContent {
                            content_type: ContentType::Video,
                            text_value: None,
                            note_text: content.note_text,
                            tags: normalize_tags(&content.tags),
                            image: None,
                            video: Some(decoded),
                            audio: None,
                            note_image: None,
                            is_starred: content.is_starred.unwrap_or(false),
                            position: content.position.unwrap_or(content_idx as i64),
                            created_at: content.created_at,
                            updated_at: content.updated_at,
                        });
                    }
                    "audio" => {
                        let audio = if let Some(audio) = content.audio {
                            audio
                        } else {
                            ExportImage {
                                base64: Some(content.audio_base64.ok_or_else(|| {
                                    format!(
                                        "Missing audio payload at library {}, content {}",
                                        lib_idx, content_idx
                                    )
                                })?),
                                file: None,
                                mime: content.audio_mime,
                                sha256: content.audio_sha256,
                                original_path: None,
                            }
                        };
                        let decoded = decode_audio_payload(audio, bundle_assets)?;
                        contents.push(NormalizedContent {
                            content_type: ContentType::Audio,
                            text_value: None,
                            note_text: content.note_text,
                            tags: normalize_tags(&content.tags),
                            image: None,
                            video: None,
                            audio: Some(decoded),
                            note_image: None,
                            is_starred: content.is_starred.unwrap_or(false),
                            position: content.position.unwrap_or(content_idx as i64),
                            created_at: content.created_at,
                            updated_at: content.updated_at,
                        });
                    }
                    other => {
                        return Err(format!(
                            "Unsupported content type '{}' at library {}, content {}",
                            other, lib_idx, content_idx
                        ));
                    }
                }
            }

            libraries.push(NormalizedLibrary {
                name: library.name,
                position: library.position.unwrap_or(lib_idx as i64),
                created_at: library.created_at,
                updated_at: library.updated_at,
                contents,
            });
        }

        return Ok(NormalizedPayload {
            detected_format: "legacy".to_string(),
            version: None,
            libraries,
        });
    }

    Err(
        "Unsupported import format. Expected Press Insert ZIP manifest or CopyQ .cpq export"
            .to_string(),
    )
}

#[cfg(test)]
fn detect_and_normalize_payload(json_data: &str) -> Result<NormalizedPayload, String> {
    detect_and_normalize_payload_with_assets(json_data, None)
}

fn validate_payload(payload: &NormalizedPayload) -> Result<PayloadStats, String> {
    if payload.libraries.len() > MAX_TOTAL_LIBRARIES {
        return Err(format!(
            "Too many libraries in import file. Maximum is {}",
            MAX_TOTAL_LIBRARIES
        ));
    }

    let mut stats = PayloadStats::default();
    let mut unique_names = HashSet::new();

    for (lib_idx, library) in payload.libraries.iter().enumerate() {
        let name = library.name.trim();
        if name.is_empty() {
            return Err(format!("Library name cannot be empty at index {}", lib_idx));
        }
        if name.len() > MAX_LIBRARY_NAME {
            return Err(format!(
                "Library name too long at index {}. Maximum length is {}",
                lib_idx, MAX_LIBRARY_NAME
            ));
        }
        if !unique_names.insert(name.to_lowercase()) {
            return Err(format!(
                "Duplicate library name found in import file: {}",
                name
            ));
        }

        stats.library_count += 1;

        for (content_idx, content) in library.contents.iter().enumerate() {
            stats.content_count += 1;
            if stats.content_count > MAX_TOTAL_CONTENTS {
                return Err(format!(
                    "Too many contents in import file. Maximum is {}",
                    MAX_TOTAL_CONTENTS
                ));
            }

            match content.content_type.as_str() {
                "text" => {
                    let text = content.text_value.as_deref().ok_or_else(|| {
                        format!(
                            "Text content missing text_value at library '{}', content {}",
                            name, content_idx
                        )
                    })?;
                    if text.len() > MAX_TEXT_LENGTH {
                        return Err(format!(
                            "Text content too long at library '{}', content {}",
                            name, content_idx
                        ));
                    }
                    if let Some(note_image) = content.note_image.as_ref() {
                        if note_image.bytes.len() > MAX_IMAGE_BYTES {
                            return Err(format!(
                                "Text note image too large at library '{}', content {}",
                                name, content_idx
                            ));
                        }
                        stats.note_image_count += 1;
                    }
                }
                "image" => {
                    let image = content.image.as_ref().ok_or_else(|| {
                        format!(
                            "Image content missing image payload at library '{}', content {}",
                            name, content_idx
                        )
                    })?;
                    if image.bytes.len() > MAX_IMAGE_BYTES {
                        return Err(format!(
                            "Image content too large at library '{}', content {}",
                            name, content_idx
                        ));
                    }
                    if let Some(note_text) = content.note_text.as_deref() {
                        if note_text.len() > MAX_TEXT_LENGTH {
                            return Err(format!(
                                "Image note text too long at library '{}', content {}",
                                name, content_idx
                            ));
                        }
                    }
                    stats.image_count += 1;
                }
                "video" => {
                    let video = content.video.as_ref().ok_or_else(|| {
                        format!(
                            "Video content missing video payload at library '{}', content {}",
                            name, content_idx
                        )
                    })?;
                    if video.bytes.len() > MAX_VIDEO_BYTES {
                        return Err(format!(
                            "Video content too large at library '{}', content {}",
                            name, content_idx
                        ));
                    }
                    stats.video_count += 1;
                }
                "audio" => {
                    let audio = content.audio.as_ref().ok_or_else(|| {
                        format!(
                            "Audio content missing audio payload at library '{}', content {}",
                            name, content_idx
                        )
                    })?;
                    if audio.bytes.len() > MAX_AUDIO_BYTES {
                        return Err(format!(
                            "Audio content too large at library '{}', content {}",
                            name, content_idx
                        ));
                    }
                    if let Some(note_text) = content.note_text.as_deref() {
                        if note_text.len() > MAX_TEXT_LENGTH {
                            return Err(format!(
                                "Audio note text too long at library '{}', content {}",
                                name, content_idx
                            ));
                        }
                    }
                    stats.audio_count += 1;
                }
                other => {
                    return Err(format!(
                        "Unsupported content type '{}' at library '{}', content {}",
                        other, name, content_idx
                    ));
                }
            }
        }
    }

    Ok(stats)
}

fn cleanup_written_files(paths: &[PathBuf]) {
    for path in paths {
        let _ = fs::remove_file(path);
    }
}

fn resolve_import_image_dir(app_handle: &AppHandle) -> Result<PathBuf, String> {
    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data directory: {}", e))?;
    Ok(app_data_dir.join(IMPORTED_MEDIA_DIR_NAME))
}

fn ensure_import_image_dir(app_handle: &AppHandle) -> Result<PathBuf, String> {
    let image_dir = resolve_import_image_dir(app_handle)?;
    fs::create_dir_all(&image_dir)
        .map_err(|e| format!("Failed to create import image directory: {}", e))?;
    Ok(image_dir)
}

fn build_allowed_restore_media_dirs(app_data_dir: &Path) -> Vec<PathBuf> {
    ALLOWED_RESTORE_MEDIA_DIR_NAMES
        .iter()
        .map(|dir_name| app_data_dir.join(dir_name))
        .collect()
}

fn has_unsafe_path_components(path: &Path) -> bool {
    path.components()
        .any(|component| matches!(component, Component::ParentDir | Component::CurDir))
}

fn resolve_allowed_restore_path(restore_path: &str, fallback_dir: &Path) -> Option<PathBuf> {
    let trimmed = restore_path.trim();
    if trimmed.is_empty() {
        return None;
    }

    let candidate = PathBuf::from(trimmed);
    if !candidate.is_absolute() || has_unsafe_path_components(&candidate) {
        return None;
    }

    let parent = candidate.parent()?;
    let file_name = candidate.file_name().and_then(|value| value.to_str())?;
    if file_name.trim().is_empty() {
        return None;
    }

    let app_data_dir = fallback_dir.parent()?;
    let allowed_dirs = build_allowed_restore_media_dirs(app_data_dir);
    let parent_key = normalize_path_key(parent);
    if allowed_dirs
        .iter()
        .any(|allowed| normalize_path_key(allowed) == parent_key)
    {
        return Some(parent.join(file_name));
    }

    None
}

fn collect_referenced_image_paths(conn: &Connection) -> Result<HashSet<String>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT image_path, video_path, audio_path, note_image_path
             FROM contents
             WHERE image_path IS NOT NULL OR video_path IS NOT NULL OR audio_path IS NOT NULL OR note_image_path IS NOT NULL",
        )
        .map_err(|e| format!("Failed to prepare image path query: {}", e))?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, Option<String>>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?,
            ))
        })
        .map_err(|e| format!("Failed to query image paths: {}", e))?;

    let mut referenced = HashSet::new();
    for row in rows {
        let (image_path, video_path, audio_path, note_image_path) =
            row.map_err(|e| format!("Failed to read image path row: {}", e))?;
        if let Some(path) = image_path {
            referenced.insert(normalize_path_key(Path::new(&path)));
        }
        if let Some(path) = video_path {
            referenced.insert(normalize_path_key(Path::new(&path)));
        }
        if let Some(path) = audio_path {
            referenced.insert(normalize_path_key(Path::new(&path)));
        }
        if let Some(path) = note_image_path {
            referenced.insert(normalize_path_key(Path::new(&path)));
        }
    }

    Ok(referenced)
}

fn collect_custom_library_image_paths(tx: &Transaction<'_>) -> Result<HashSet<String>, String> {
    let mut stmt = tx
        .prepare(
            "SELECT c.image_path, c.video_path, c.audio_path, c.note_image_path
             FROM contents c
             JOIN libraries l ON c.library_id = l.id
             WHERE l.library_type = 'custom'
               AND (c.image_path IS NOT NULL OR c.video_path IS NOT NULL OR c.audio_path IS NOT NULL OR c.note_image_path IS NOT NULL)",
        )
        .map_err(|e| format!("Failed to prepare custom image path query: {}", e))?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, Option<String>>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?,
            ))
        })
        .map_err(|e| format!("Failed to query custom image paths: {}", e))?;

    let mut paths = HashSet::new();
    for row in rows {
        let (image_path, video_path, audio_path, note_image_path) =
            row.map_err(|e| format!("Failed to read custom image path row: {}", e))?;
        if let Some(path) = image_path {
            paths.insert(path);
        }
        if let Some(path) = video_path {
            paths.insert(path);
        }
        if let Some(path) = audio_path {
            paths.insert(path);
        }
        if let Some(path) = note_image_path {
            paths.insert(path);
        }
    }

    Ok(paths)
}

fn remove_unreferenced_files(
    image_dir: &Path,
    referenced_paths: &HashSet<String>,
) -> Result<(), String> {
    if !image_dir.exists() {
        return Ok(());
    }

    let entries = fs::read_dir(image_dir)
        .map_err(|e| format!("Failed to read import image directory: {}", e))?;
    for entry in entries {
        let entry =
            entry.map_err(|e| format!("Failed to enumerate import image directory: {}", e))?;
        let path = entry.path();
        if !path.is_file() {
            continue;
        }

        let key = normalize_path_key(&path);
        if referenced_paths.contains(&key) {
            continue;
        }

        fs::remove_file(&path).map_err(|e| {
            format!(
                "Failed to remove orphaned imported image '{}': {}",
                path.display(),
                e
            )
        })?;
    }

    Ok(())
}

fn cleanup_unreferenced_imported_images(
    app_handle: &AppHandle,
    conn: &Connection,
) -> Result<(), String> {
    let image_dir = resolve_import_image_dir(app_handle)?;
    let referenced_paths = collect_referenced_image_paths(conn)?;
    remove_unreferenced_files(&image_dir, &referenced_paths)
}

fn cleanup_candidate_imported_images(
    app_handle: &AppHandle,
    conn: &Connection,
    candidate_paths: &HashSet<String>,
) -> Result<(), String> {
    if candidate_paths.is_empty() {
        return Ok(());
    }

    let image_dir = resolve_import_image_dir(app_handle)?;
    let image_dir_normalized = normalize_path_key(&image_dir);
    let image_dir_prefix = if image_dir_normalized.ends_with(std::path::MAIN_SEPARATOR) {
        image_dir_normalized.clone()
    } else {
        format!("{}{}", image_dir_normalized, std::path::MAIN_SEPARATOR)
    };
    let referenced_paths = collect_referenced_image_paths(conn)?;

    for candidate_path in candidate_paths {
        let path = Path::new(candidate_path);
        let normalized = normalize_path_key(path);
        if normalized != image_dir_normalized && !normalized.starts_with(&image_dir_prefix) {
            continue;
        }
        if referenced_paths.contains(&normalized) {
            continue;
        }
        if !path.exists() || !path.is_file() {
            continue;
        }

        fs::remove_file(path).map_err(|e| {
            format!(
                "Failed to remove stale imported image '{}': {}",
                path.display(),
                e
            )
        })?;
    }

    Ok(())
}

fn should_reuse_existing_image_path(
    hash_cache: &mut FileHashCache,
    path: &str,
    expected_sha256: &str,
) -> bool {
    match hash_cache.get_or_compute(path) {
        Some(hash) => hash == expected_sha256,
        None => false,
    }
}

fn should_reuse_existing_path_for_import_media(
    hash_cache: &mut FileHashCache,
    existing_path: &str,
    media: &NormalizedImage,
    fallback_dir: &Path,
) -> bool {
    if let Some(restore_path) = media
        .restore_path
        .as_deref()
        .map(str::trim)
        .filter(|path| !path.is_empty())
    {
        let Some(allowed_restore_path) = resolve_allowed_restore_path(restore_path, fallback_dir)
        else {
            return false;
        };
        let existing_normalized = normalize_path_key(Path::new(existing_path));
        let restore_normalized = normalize_path_key(&allowed_restore_path);
        if existing_normalized != restore_normalized {
            return false;
        }
    }
    should_reuse_existing_image_path(hash_cache, existing_path, &media.sha256)
}

fn write_import_image(
    image_dir: &Path,
    image: &NormalizedImage,
    cached_paths: &mut HashMap<String, String>,
    written_files: &mut Vec<PathBuf>,
) -> Result<String, String> {
    if let Some(cached) = cached_paths.get(&image.sha256) {
        return Ok(cached.clone());
    }

    let mut target_path: Option<PathBuf> = None;
    if let Some(restore_path) = image
        .restore_path
        .as_deref()
        .map(str::trim)
        .filter(|path| !path.is_empty())
    {
        if let Some(resolved) = resolve_allowed_restore_path(restore_path, image_dir) {
            target_path = Some(resolved);
        } else {
            eprintln!(
                "[data_exchange] Unsafe original_path '{}' is outside allowed media directories; falling back to '{}'",
                restore_path,
                image_dir.display()
            );
        }
    }

    let target_path = if let Some(path) = target_path {
        path
    } else {
        let short_hash = &image.sha256[..16.min(image.sha256.len())];
        let file_name = format!(
            "imported_{}_{}.{}",
            Utc::now().timestamp_millis(),
            short_hash,
            ext_from_mime(image.mime.as_deref())
        );
        image_dir.join(file_name)
    };

    if let Some(parent) = target_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| {
                format!(
                    "Failed to create restore directory '{}' for imported media: {}",
                    parent.display(),
                    e
                )
            })?;
        }
    }

    fs::write(&target_path, &image.bytes).map_err(|e| {
        format!(
            "Failed to write imported media file '{}': {}",
            target_path.display(),
            e
        )
    })?;
    written_files.push(target_path.clone());

    let final_path = target_path.to_string_lossy().to_string();
    cached_paths.insert(image.sha256.clone(), final_path.clone());
    Ok(final_path)
}

fn payload_key_for_content(content: &NormalizedContent) -> String {
    let tags_part = content.tags.join(",");
    match content.content_type.as_str() {
        "text" => {
            let text_part = content
                .text_value
                .as_deref()
                .unwrap_or_default()
                .trim()
                .to_string();
            let note_image_part = content
                .note_image
                .as_ref()
                .map(|value| value.sha256.clone())
                .unwrap_or_default();
            format!("{}|{}|{}", text_part, note_image_part, tags_part)
        }
        "image" => {
            let image_part = content
                .image
                .as_ref()
                .map(|value| value.sha256.clone())
                .unwrap_or_else(|| MISSING_IMAGE_SENTINEL.to_string());
            let note_text_part = content
                .note_text
                .as_deref()
                .unwrap_or_default()
                .trim()
                .to_string();
            format!("{}|{}|{}", image_part, note_text_part, tags_part)
        }
        "video" => {
            let video_part = content
                .video
                .as_ref()
                .map(|value| value.sha256.clone())
                .unwrap_or_else(|| MISSING_VIDEO_SENTINEL.to_string());
            let note_text_part = content
                .note_text
                .as_deref()
                .unwrap_or_default()
                .trim()
                .to_string();
            format!("{}|{}|{}", video_part, note_text_part, tags_part)
        }
        "audio" => {
            let audio_part = content
                .audio
                .as_ref()
                .map(|value| value.sha256.clone())
                .unwrap_or_else(|| MISSING_AUDIO_SENTINEL.to_string());
            let note_text_part = content
                .note_text
                .as_deref()
                .unwrap_or_default()
                .trim()
                .to_string();
            format!("{}|{}|{}", audio_part, note_text_part, tags_part)
        }
        _ => String::new(),
    }
}
fn insert_content_row(
    tx: &Transaction<'_>,
    library_id: i64,
    content: &NormalizedContent,
    meta: InsertContentRowMeta<'_>,
    paths: ContentMediaPaths,
) -> Result<(), String> {
    let tags_json = serde_json::to_string(&content.tags)
        .map_err(|e| format!("Failed to serialize content tags: {}", e))?;
    tx.execute(
        "INSERT INTO contents (
            rapid_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, note_image_path, tags, content_fingerprint,
            is_starred, position, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
        params![
            meta.rapid_id,
            library_id,
            content.content_type,
            if content.content_type == ContentType::Text {
                content.text_value.clone()
            } else {
                None
            },
            if content.content_type == ContentType::Image {
                paths.image_path
            } else {
                None
            },
            if content.content_type == ContentType::Video {
                paths.video_path
            } else {
                None
            },
            if content.content_type == ContentType::Audio {
                paths.audio_path
            } else {
                None
            },
            if content.content_type == ContentType::Image
                || content.content_type == ContentType::Video
                || content.content_type == ContentType::Audio
            {
                content.note_text.clone()
            } else {
                None
            },
            if content.content_type == ContentType::Text {
                paths.note_image_path
            } else {
                None
            },
            tags_json,
            meta.content_fingerprint,
            if content.is_starred { 1 } else { 0 },
            meta.position,
            content.created_at.unwrap_or(meta.now),
            content.updated_at.unwrap_or(meta.now),
        ],
    )
    .map_err(|e| format!("Failed to insert imported content: {}", e))?;

    Ok(())
}

fn run_import(
    app_handle: &AppHandle,
    payload: &NormalizedPayload,
    mode: ImportMode,
    stats: &PayloadStats,
) -> Result<ImportCounters, String> {
    let conn = open_db_connection(app_handle)?;
    let tx = conn
        .unchecked_transaction()
        .map_err(|e| format!("Failed to start import transaction: {}", e))?;

    let mut counters = ImportCounters::default();
    let mut processed_contents = 0usize;
    let mut written_files: Vec<PathBuf> = Vec::new();
    let mut image_path_cache: HashMap<String, String> = HashMap::new();
    let mut file_hash_cache = FileHashCache::new();
    let mut stale_image_candidates: HashSet<String> = HashSet::new();
    let import_image_dir = if stats.image_count > 0
        || stats.video_count > 0
        || stats.audio_count > 0
        || stats.note_image_count > 0
    {
        Some(ensure_import_image_dir(app_handle)?)
    } else {
        None
    };

    let mut libraries = payload.libraries.clone();
    libraries.sort_by_key(|library| library.position);

    let import_result: Result<(), String> = (|| {
        if matches!(mode, ImportMode::Overwrite) {
            stale_image_candidates.extend(collect_custom_library_image_paths(&tx)?);
            tx.execute(
                "DELETE FROM contents WHERE library_id IN (
                    SELECT id FROM libraries WHERE library_type = 'custom'
                )",
                [],
            )
            .map_err(|e| format!("Failed to clear custom contents: {}", e))?;

            tx.execute("DELETE FROM libraries WHERE library_type = 'custom'", [])
                .map_err(|e| format!("Failed to clear custom libraries: {}", e))?;
        }

        let total_libraries = libraries.len().max(1);
        for (library_index, library) in libraries.iter().enumerate() {
            let now = Utc::now().timestamp();
            let library_name = library.name.trim();
            emit_progress(
                app_handle,
                "import",
                "library",
                library_index + 1,
                total_libraries,
                format!(
                    "Preparing library {} of {}: {}",
                    library_index + 1,
                    total_libraries,
                    library_name
                ),
            );

            let library_id = if matches!(mode, ImportMode::Overwrite) {
                tx.execute(
                    "INSERT INTO libraries (name, library_type, position, created_at, updated_at)
                     VALUES (?1, 'custom', ?2, ?3, ?4)",
                    params![
                        library_name,
                        library_index as i64,
                        library.created_at.unwrap_or(now),
                        library.updated_at.unwrap_or(now),
                    ],
                )
                .map_err(|e| {
                    format!(
                        "Failed to insert imported library '{}': {}",
                        library_name, e
                    )
                })?;
                tx.last_insert_rowid()
            } else {
                let existing_id: Option<i64> = tx
                    .query_row(
                        "SELECT id FROM libraries WHERE library_type = 'custom' AND name = ?1 LIMIT 1",
                        params![library_name],
                        |row| row.get(0),
                    )
                    .optional()
                    .map_err(|e| format!("Failed to query custom library '{}': {}", library_name, e))?;

                if let Some(value) = existing_id {
                    value
                } else {
                    let next_position: i64 = tx
                        .query_row(
                            "SELECT COALESCE(MAX(position), -1) + 1 FROM libraries",
                            [],
                            |row| row.get(0),
                        )
                        .map_err(|e| format!("Failed to determine next library position: {}", e))?;

                    tx.execute(
                        "INSERT INTO libraries (name, library_type, position, created_at, updated_at)
                         VALUES (?1, 'custom', ?2, ?3, ?4)",
                        params![library_name, next_position, now, now],
                    )
                    .map_err(|e| format!("Failed to create custom library '{}': {}", library_name, e))?;

                    tx.last_insert_rowid()
                }
            };

            counters.libraries_processed += 1;

            let mut next_rapid_id: i64 = tx
                .query_row(
                    "SELECT COALESCE(MAX(rapid_id), 0) + 1 FROM contents",
                    [],
                    |row| row.get(0),
                )
                .map_err(|e| format!("Failed to get next rapid_id: {}", e))?;

            let mut next_position: i64 = tx
                .query_row(
                    "SELECT COALESCE(MAX(position), -1) + 1 FROM contents WHERE library_id = ?1",
                    params![library_id],
                    |row| row.get(0),
                )
                .map_err(|e| format!("Failed to get next content position: {}", e))?;

            let mut fingerprints: HashMap<String, ExistingFingerprintRecord> = HashMap::new();
            if matches!(mode, ImportMode::Incremental) {
                let mut stmt = tx
                    .prepare(
                        "SELECT id, content_type, text_value, image_path, video_path, audio_path, note_text, note_image_path, tags, content_fingerprint
                         FROM contents
                         WHERE library_id = ?1",
                    )
                    .map_err(|e| format!("Failed to prepare existing content query: {}", e))?;

                let rows = stmt
                    .query_map(params![library_id], |row| {
                        Ok((
                            row.get::<_, i64>(0)?,
                            row.get::<_, String>(1)?,
                            row.get::<_, Option<String>>(2)?,
                            row.get::<_, Option<String>>(3)?,
                            row.get::<_, Option<String>>(4)?,
                            row.get::<_, Option<String>>(5)?,
                            row.get::<_, Option<String>>(6)?,
                            row.get::<_, Option<String>>(7)?,
                            row.get::<_, Option<String>>(8)?,
                            row.get::<_, Option<String>>(9)?,
                        ))
                    })
                    .map_err(|e| format!("Failed to query existing contents: {}", e))?
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(|e| format!("Failed to load existing contents: {}", e))?;

                for (
                    id,
                    content_type,
                    text_value,
                    image_path,
                    video_path,
                    audio_path,
                    note_text,
                    note_image_path,
                    tags,
                    content_fingerprint,
                ) in rows
                {
                    let ct = ContentType::from_str(&content_type)
                        .map_err(|e| format!("Invalid content_type in database: {}", e))?;
                    let fingerprint = if let Some(value) = content_fingerprint {
                        let trimmed = value.trim();
                        if trimmed.is_empty() {
                            let payload_key = compute_payload_key_from_db_row(
                                &mut file_hash_cache,
                                ct,
                                DbContentRowRefs {
                                    text_value: text_value.as_deref(),
                                    image_path: image_path.as_deref(),
                                    video_path: video_path.as_deref(),
                                    audio_path: audio_path.as_deref(),
                                    note_text: note_text.as_deref(),
                                    note_image_path: note_image_path.as_deref(),
                                    tags_json: tags.as_deref(),
                                },
                            );
                            let computed = build_content_fingerprint(ct, &payload_key);
                            tx.execute(
                                "UPDATE contents SET content_fingerprint = ?1 WHERE id = ?2",
                                params![computed, id],
                            )
                            .map_err(|e| {
                                format!("Failed to persist missing content fingerprint: {}", e)
                            })?;
                            computed
                        } else {
                            trimmed.to_string()
                        }
                    } else {
                        let payload_key = compute_payload_key_from_db_row(
                            &mut file_hash_cache,
                            ct,
                            DbContentRowRefs {
                                text_value: text_value.as_deref(),
                                image_path: image_path.as_deref(),
                                video_path: video_path.as_deref(),
                                audio_path: audio_path.as_deref(),
                                note_text: note_text.as_deref(),
                                note_image_path: note_image_path.as_deref(),
                                tags_json: tags.as_deref(),
                            },
                        );
                        let computed = build_content_fingerprint(ct, &payload_key);
                        tx.execute(
                            "UPDATE contents SET content_fingerprint = ?1 WHERE id = ?2",
                            params![computed, id],
                        )
                        .map_err(|e| format!("Failed to persist content fingerprint: {}", e))?;
                        computed
                    };
                    fingerprints
                        .entry(fingerprint)
                        .or_insert(ExistingFingerprintRecord {
                            id,
                            paths: ContentMediaPaths {
                                image_path,
                                video_path,
                                audio_path,
                                note_image_path,
                            },
                        });
                }
            }

            let mut library_contents = library.contents.clone();
            library_contents.sort_by_key(|content| content.position);
            let mut seen_payload_fingerprints = HashSet::new();

            for content in &library_contents {
                let payload_key = payload_key_for_content(content);
                let fingerprint = build_content_fingerprint(content.content_type, &payload_key);

                if matches!(mode, ImportMode::Incremental)
                    && !seen_payload_fingerprints.insert(fingerprint.clone())
                {
                    counters.contents_skipped += 1;
                    processed_contents += 1;
                    emit_progress(
                        app_handle,
                        "import",
                        "apply",
                        processed_contents,
                        stats.content_count.max(1),
                        format!(
                            "Skipping duplicate content {} of {}",
                            processed_contents,
                            stats.content_count.max(1)
                        ),
                    );
                    continue;
                }

                if matches!(mode, ImportMode::Incremental) {
                    if let Some(existing) = fingerprints.get(&fingerprint).cloned() {
                        let existing_id = existing.id;
                        let existing_image_path = existing.paths.image_path;
                        let existing_video_path = existing.paths.video_path;
                        let existing_audio_path = existing.paths.audio_path;
                        let existing_note_image_path = existing.paths.note_image_path;
                        let image_path = if content.content_type == ContentType::Image {
                            let image = content.image.as_ref().ok_or_else(|| {
                                "Image payload missing for import content".to_string()
                            })?;
                            if let Some(path) = existing_image_path {
                                if should_reuse_existing_path_for_import_media(
                                    &mut file_hash_cache,
                                    &path,
                                    image,
                                    import_image_dir.as_ref().ok_or_else(|| {
                                        "Import image directory is unavailable".to_string()
                                    })?,
                                ) {
                                    Some(path)
                                } else {
                                    let image_dir = import_image_dir.as_ref().ok_or_else(|| {
                                        "Import image directory is unavailable".to_string()
                                    })?;
                                    stale_image_candidates.insert(path);
                                    Some(write_import_image(
                                        image_dir,
                                        image,
                                        &mut image_path_cache,
                                        &mut written_files,
                                    )?)
                                }
                            } else {
                                let image_dir = import_image_dir.as_ref().ok_or_else(|| {
                                    "Import image directory is unavailable".to_string()
                                })?;
                                Some(write_import_image(
                                    image_dir,
                                    image,
                                    &mut image_path_cache,
                                    &mut written_files,
                                )?)
                            }
                        } else {
                            None
                        };
                        let video_path = if content.content_type == ContentType::Video {
                            let video = content.video.as_ref().ok_or_else(|| {
                                "Video payload missing for import content".to_string()
                            })?;
                            if let Some(path) = existing_video_path {
                                if should_reuse_existing_path_for_import_media(
                                    &mut file_hash_cache,
                                    &path,
                                    video,
                                    import_image_dir.as_ref().ok_or_else(|| {
                                        "Import image directory is unavailable".to_string()
                                    })?,
                                ) {
                                    Some(path)
                                } else {
                                    let image_dir = import_image_dir.as_ref().ok_or_else(|| {
                                        "Import image directory is unavailable".to_string()
                                    })?;
                                    stale_image_candidates.insert(path);
                                    Some(write_import_image(
                                        image_dir,
                                        video,
                                        &mut image_path_cache,
                                        &mut written_files,
                                    )?)
                                }
                            } else {
                                let image_dir = import_image_dir.as_ref().ok_or_else(|| {
                                    "Import image directory is unavailable".to_string()
                                })?;
                                Some(write_import_image(
                                    image_dir,
                                    video,
                                    &mut image_path_cache,
                                    &mut written_files,
                                )?)
                            }
                        } else {
                            None
                        };
                        let audio_path = if content.content_type == ContentType::Audio {
                            let audio = content.audio.as_ref().ok_or_else(|| {
                                "Audio payload missing for import content".to_string()
                            })?;
                            if let Some(path) = existing_audio_path {
                                if should_reuse_existing_path_for_import_media(
                                    &mut file_hash_cache,
                                    &path,
                                    audio,
                                    import_image_dir.as_ref().ok_or_else(|| {
                                        "Import image directory is unavailable".to_string()
                                    })?,
                                ) {
                                    Some(path)
                                } else {
                                    let image_dir = import_image_dir.as_ref().ok_or_else(|| {
                                        "Import image directory is unavailable".to_string()
                                    })?;
                                    stale_image_candidates.insert(path);
                                    Some(write_import_image(
                                        image_dir,
                                        audio,
                                        &mut image_path_cache,
                                        &mut written_files,
                                    )?)
                                }
                            } else {
                                let image_dir = import_image_dir.as_ref().ok_or_else(|| {
                                    "Import image directory is unavailable".to_string()
                                })?;
                                Some(write_import_image(
                                    image_dir,
                                    audio,
                                    &mut image_path_cache,
                                    &mut written_files,
                                )?)
                            }
                        } else {
                            None
                        };
                        let note_image_path = if content.content_type == ContentType::Text {
                            if let Some(note_image) = content.note_image.as_ref() {
                                if let Some(path) = existing_note_image_path {
                                    if should_reuse_existing_path_for_import_media(
                                        &mut file_hash_cache,
                                        &path,
                                        note_image,
                                        import_image_dir.as_ref().ok_or_else(|| {
                                            "Import image directory is unavailable".to_string()
                                        })?,
                                    ) {
                                        Some(path)
                                    } else {
                                        let image_dir =
                                            import_image_dir.as_ref().ok_or_else(|| {
                                                "Import image directory is unavailable".to_string()
                                            })?;
                                        stale_image_candidates.insert(path);
                                        Some(write_import_image(
                                            image_dir,
                                            note_image,
                                            &mut image_path_cache,
                                            &mut written_files,
                                        )?)
                                    }
                                } else {
                                    let image_dir = import_image_dir.as_ref().ok_or_else(|| {
                                        "Import image directory is unavailable".to_string()
                                    })?;
                                    Some(write_import_image(
                                        image_dir,
                                        note_image,
                                        &mut image_path_cache,
                                        &mut written_files,
                                    )?)
                                }
                            } else {
                                None
                            }
                        } else {
                            None
                        };

                        tx.execute(
                            "UPDATE contents
                                 SET content_type = ?1,
                                     text_value = ?2,
                                     image_path = ?3,
                                     video_path = ?4,
                                     audio_path = ?5,
                                     note_text = ?6,
                                     note_image_path = ?7,
                                     tags = ?8,
                                     content_fingerprint = ?9,
                                     is_starred = ?10,
                                     updated_at = ?11
                             WHERE id = ?12",
                            params![
                                content.content_type,
                                if content.content_type == ContentType::Text {
                                    content.text_value.clone()
                                } else {
                                    None
                                },
                                if content.content_type == ContentType::Image {
                                    image_path
                                } else {
                                    None
                                },
                                if content.content_type == ContentType::Video {
                                    video_path
                                } else {
                                    None
                                },
                                if content.content_type == ContentType::Audio {
                                    audio_path
                                } else {
                                    None
                                },
                                if content.content_type == ContentType::Image
                                    || content.content_type == ContentType::Video
                                    || content.content_type == ContentType::Audio
                                {
                                    content.note_text.clone()
                                } else {
                                    None
                                },
                                if content.content_type == ContentType::Text {
                                    note_image_path
                                } else {
                                    None
                                },
                                serde_json::to_string(&content.tags).map_err(|e| format!(
                                    "Failed to serialize content tags: {}",
                                    e
                                ))?,
                                fingerprint,
                                if content.is_starred { 1 } else { 0 },
                                now,
                                existing_id,
                            ],
                        )
                        .map_err(|e| format!("Failed to update existing content: {}", e))?;

                        counters.contents_updated += 1;
                    } else {
                        let image_path = if content.content_type == ContentType::Image {
                            let image = content.image.as_ref().ok_or_else(|| {
                                "Image payload missing for import content".to_string()
                            })?;
                            let image_dir = import_image_dir.as_ref().ok_or_else(|| {
                                "Import image directory is unavailable".to_string()
                            })?;
                            Some(write_import_image(
                                image_dir,
                                image,
                                &mut image_path_cache,
                                &mut written_files,
                            )?)
                        } else {
                            None
                        };
                        let video_path = if content.content_type == ContentType::Video {
                            let video = content.video.as_ref().ok_or_else(|| {
                                "Video payload missing for import content".to_string()
                            })?;
                            let image_dir = import_image_dir.as_ref().ok_or_else(|| {
                                "Import image directory is unavailable".to_string()
                            })?;
                            Some(write_import_image(
                                image_dir,
                                video,
                                &mut image_path_cache,
                                &mut written_files,
                            )?)
                        } else {
                            None
                        };
                        let audio_path = if content.content_type == ContentType::Audio {
                            let audio = content.audio.as_ref().ok_or_else(|| {
                                "Audio payload missing for import content".to_string()
                            })?;
                            let image_dir = import_image_dir.as_ref().ok_or_else(|| {
                                "Import image directory is unavailable".to_string()
                            })?;
                            Some(write_import_image(
                                image_dir,
                                audio,
                                &mut image_path_cache,
                                &mut written_files,
                            )?)
                        } else {
                            None
                        };
                        let note_image_path = if content.content_type == ContentType::Text {
                            if let Some(note_image) = content.note_image.as_ref() {
                                let image_dir = import_image_dir.as_ref().ok_or_else(|| {
                                    "Import image directory is unavailable".to_string()
                                })?;
                                Some(write_import_image(
                                    image_dir,
                                    note_image,
                                    &mut image_path_cache,
                                    &mut written_files,
                                )?)
                            } else {
                                None
                            }
                        } else {
                            None
                        };

                        insert_content_row(
                            &tx,
                            library_id,
                            content,
                            InsertContentRowMeta {
                                content_fingerprint: &fingerprint,
                                rapid_id: next_rapid_id,
                                position: next_position,
                                now,
                            },
                            ContentMediaPaths {
                                image_path,
                                video_path,
                                audio_path,
                                note_image_path,
                            },
                        )?;

                        next_rapid_id += 1;
                        next_position += 1;
                        counters.contents_added += 1;
                    }
                } else {
                    let image_path = if content.content_type == ContentType::Image {
                        let image = content.image.as_ref().ok_or_else(|| {
                            "Image payload missing for import content".to_string()
                        })?;
                        let image_dir = import_image_dir
                            .as_ref()
                            .ok_or_else(|| "Import image directory is unavailable".to_string())?;
                        Some(write_import_image(
                            image_dir,
                            image,
                            &mut image_path_cache,
                            &mut written_files,
                        )?)
                    } else {
                        None
                    };
                    let video_path = if content.content_type == ContentType::Video {
                        let video = content.video.as_ref().ok_or_else(|| {
                            "Video payload missing for import content".to_string()
                        })?;
                        let image_dir = import_image_dir
                            .as_ref()
                            .ok_or_else(|| "Import image directory is unavailable".to_string())?;
                        Some(write_import_image(
                            image_dir,
                            video,
                            &mut image_path_cache,
                            &mut written_files,
                        )?)
                    } else {
                        None
                    };
                    let audio_path = if content.content_type == ContentType::Audio {
                        let audio = content.audio.as_ref().ok_or_else(|| {
                            "Audio payload missing for import content".to_string()
                        })?;
                        let image_dir = import_image_dir
                            .as_ref()
                            .ok_or_else(|| "Import image directory is unavailable".to_string())?;
                        Some(write_import_image(
                            image_dir,
                            audio,
                            &mut image_path_cache,
                            &mut written_files,
                        )?)
                    } else {
                        None
                    };
                    let note_image_path = if content.content_type == ContentType::Text {
                        if let Some(note_image) = content.note_image.as_ref() {
                            let image_dir = import_image_dir.as_ref().ok_or_else(|| {
                                "Import image directory is unavailable".to_string()
                            })?;
                            Some(write_import_image(
                                image_dir,
                                note_image,
                                &mut image_path_cache,
                                &mut written_files,
                            )?)
                        } else {
                            None
                        }
                    } else {
                        None
                    };

                    let payload_key = payload_key_for_content(content);
                    let fingerprint = build_content_fingerprint(content.content_type, &payload_key);
                    insert_content_row(
                        &tx,
                        library_id,
                        content,
                        InsertContentRowMeta {
                            content_fingerprint: &fingerprint,
                            rapid_id: next_rapid_id,
                            position: next_position,
                            now,
                        },
                        ContentMediaPaths {
                            image_path,
                            video_path,
                            audio_path,
                            note_image_path,
                        },
                    )?;

                    next_rapid_id += 1;
                    next_position += 1;
                    counters.contents_added += 1;
                }

                processed_contents += 1;
                emit_progress(
                    app_handle,
                    "import",
                    "apply",
                    processed_contents,
                    stats.content_count.max(1),
                    format!(
                        "Processing content {} of {}",
                        processed_contents,
                        stats.content_count.max(1)
                    ),
                );
            }
        }

        emit_progress(
            app_handle,
            "import",
            "commit",
            1,
            1,
            "Finalizing import transaction",
        );
        Ok(())
    })();

    if let Err(error) = import_result {
        let _ = tx.rollback();
        cleanup_written_files(&written_files);
        return Err(error);
    }

    tx.commit()
        .map_err(|e| format!("Failed to commit import transaction: {}", e))?;

    let should_full_sweep = matches!(mode, ImportMode::Overwrite)
        || stale_image_candidates.len() > IMPORT_IMAGE_FULL_SWEEP_THRESHOLD;
    let cleanup_result = if should_full_sweep {
        cleanup_unreferenced_imported_images(app_handle, &conn)
    } else {
        cleanup_candidate_imported_images(app_handle, &conn, &stale_image_candidates)
    };
    if let Err(error) = cleanup_result {
        eprintln!(
            "[data_exchange] Failed to clean up unreferenced imported images: {}",
            error
        );
    }

    Ok(counters)
}

fn write_json_field<W: Write, T: Serialize>(
    writer: &mut W,
    first_field: &mut bool,
    key: &str,
    value: &T,
) -> Result<(), String> {
    if !*first_field {
        writer
            .write_all(b",")
            .map_err(|e| format!("Failed to write export JSON: {}", e))?;
    }
    *first_field = false;
    serde_json::to_writer(&mut *writer, key)
        .map_err(|e| format!("Failed to serialize export JSON key: {}", e))?;
    writer
        .write_all(b":")
        .map_err(|e| format!("Failed to write export JSON: {}", e))?;
    serde_json::to_writer(&mut *writer, value)
        .map_err(|e| format!("Failed to serialize export JSON value: {}", e))?;
    Ok(())
}

fn ensure_export_parent_dir(path: &Path) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| {
                format!(
                    "Failed to create export directory '{}': {}",
                    parent.display(),
                    e
                )
            })?;
        }
    }
    Ok(())
}

fn build_temp_export_path(path: &Path) -> PathBuf {
    let file_name = path
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("press-insert-export.zip");
    path.with_file_name(format!("{}.tmp", file_name))
}

fn resolve_export_output_file_name(output_path: &Path) -> String {
    output_path
        .file_name()
        .and_then(|value| value.to_str())
        .map(|value| value.to_string())
        .unwrap_or_else(build_export_file_name)
}

fn ensure_zip_output_path(path: &Path) -> PathBuf {
    let is_zip = path
        .extension()
        .and_then(|value| value.to_str())
        .map(|ext| ext.eq_ignore_ascii_case("zip"))
        .unwrap_or(false);
    if is_zip {
        return path.to_path_buf();
    }

    let mut normalized = path.to_path_buf();
    normalized.set_extension("zip");
    normalized
}

fn write_export_json_atomic(path: &Path, json_data: &str) -> Result<(), String> {
    ensure_export_parent_dir(path)?;
    let temp_path = build_temp_export_path(path);
    fs::write(&temp_path, json_data.as_bytes()).map_err(|e| {
        format!(
            "Failed to write temporary export file '{}': {}",
            temp_path.display(),
            e
        )
    })?;
    if path.exists() {
        fs::remove_file(path).map_err(|e| {
            format!(
                "Failed to replace existing export file '{}': {}",
                path.display(),
                e
            )
        })?;
    }
    fs::rename(&temp_path, path).map_err(|e| {
        format!(
            "Failed to finalize export file '{}' -> '{}': {}",
            temp_path.display(),
            path.display(),
            e
        )
    })?;
    Ok(())
}

fn build_export_file_name() -> String {
    format!(
        "press-insert-custom-libraries-{}.zip",
        Utc::now().format("%Y%m%d-%H%M%S")
    )
}

fn build_bundle_media_entry_path(asset: &ExportMediaAsset) -> String {
    let ext = ext_from_mime(asset.mime.as_deref());
    format!("{}/{}.{}", EXPORT_BUNDLE_MEDIA_DIR, asset.sha256, ext)
}

fn zip_file_options() -> SimpleFileOptions {
    SimpleFileOptions::default().compression_method(CompressionMethod::Deflated)
}

fn write_export_media_asset_to_zip(
    zip_writer: &mut ZipWriter<BufWriter<fs::File>>,
    asset: &ExportMediaAsset,
    cached_entries: &mut HashMap<String, String>,
) -> Result<ExportImage, String> {
    let cache_key = format!("{}:{}", asset.sha256, ext_from_mime(asset.mime.as_deref()));
    let entry_path = if let Some(existing) = cached_entries.get(&cache_key) {
        existing.clone()
    } else {
        let next_entry = build_bundle_media_entry_path(asset);
        zip_writer
            .start_file(next_entry.clone(), zip_file_options())
            .map_err(|e| format!("Failed to create ZIP entry '{}': {}", next_entry, e))?;
        zip_writer
            .write_all(&asset.bytes)
            .map_err(|e| format!("Failed to write ZIP entry '{}': {}", next_entry, e))?;
        cached_entries.insert(cache_key, next_entry.clone());
        next_entry
    };

    Ok(ExportImage {
        base64: None,
        file: Some(entry_path),
        mime: asset.mime.clone(),
        sha256: Some(asset.sha256.clone()),
        original_path: Some(asset.original_path.clone()),
    })
}

fn export_custom_libraries_to_file_internal(
    app_handle: &AppHandle,
    output_path: &Path,
    missing_image_policy: MissingImagePolicy,
) -> Result<ExportCustomLibrariesToFileResult, String> {
    let conn = open_db_connection(app_handle)?;

    let library_count: usize = conn
        .query_row(
            "SELECT COUNT(*) FROM libraries WHERE library_type = 'custom'",
            [],
            |row| row.get(0),
        )
        .map_err(|e| format!("Failed to count custom libraries: {}", e))?;

    let total_content_count: usize = conn
        .query_row(
            "SELECT COUNT(*)
             FROM contents c
             JOIN libraries l ON c.library_id = l.id
             WHERE l.library_type = 'custom'",
            [],
            |row| row.get(0),
        )
        .map_err(|e| format!("Failed to count custom contents: {}", e))?;

    let mut library_stmt = conn
        .prepare(
            "SELECT id, name, position, created_at, updated_at
             FROM libraries
             WHERE library_type = 'custom'
             ORDER BY position ASC, id ASC",
        )
        .map_err(|e| format!("Failed to prepare custom library query: {}", e))?;

    let library_rows = library_stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, i64>(4)?,
            ))
        })
        .map_err(|e| format!("Failed to query custom libraries: {}", e))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed to load custom libraries: {}", e))?;

    ensure_export_parent_dir(output_path)?;
    let temp_path = build_temp_export_path(output_path);
    let export_file_name = resolve_export_output_file_name(output_path);

    let export_result: Result<
        (
            usize,
            usize,
            usize,
            usize,
            usize,
            usize,
            usize,
            usize,
            usize,
            Vec<String>,
        ),
        String,
    > = (|| {
        let file = fs::File::create(&temp_path).map_err(|e| {
            format!(
                "Failed to create export file '{}': {}",
                temp_path.display(),
                e
            )
        })?;
        let mut zip_writer = ZipWriter::new(BufWriter::new(file));
        let mut image_count = 0usize;
        let mut video_count = 0usize;
        let mut audio_count = 0usize;
        let mut note_image_count = 0usize;
        let mut skipped_image_count = 0usize;
        let mut skipped_video_count = 0usize;
        let mut skipped_audio_count = 0usize;
        let mut skipped_note_image_count = 0usize;
        let mut exported_content_count = 0usize;
        let mut warnings: Vec<String> = Vec::new();
        let mut processed_contents = 0usize;
        let exported_at = Utc::now().timestamp();
        let mut media_entry_cache: HashMap<String, String> = HashMap::new();
        let mut manifest = Vec::<u8>::new();

        manifest
            .write_all(b"{")
            .map_err(|e| format!("Failed to write export JSON: {}", e))?;
        let mut root_first = true;
        write_json_field(&mut manifest, &mut root_first, "format", &EXPORT_FORMAT)?;
        write_json_field(&mut manifest, &mut root_first, "version", &EXPORT_VERSION)?;
        write_json_field(&mut manifest, &mut root_first, "exported_at", &exported_at)?;

        manifest
            .write_all(b",\"app\":{")
            .map_err(|e| format!("Failed to write export JSON: {}", e))?;
        let mut app_first = true;
        let app_name = "Press Insert";
        let app_version = env!("CARGO_PKG_VERSION");
        write_json_field(&mut manifest, &mut app_first, "name", &app_name)?;
        write_json_field(&mut manifest, &mut app_first, "version", &app_version)?;
        manifest
            .write_all(b"}")
            .map_err(|e| format!("Failed to write export JSON: {}", e))?;

        manifest
            .write_all(b",\"libraries\":[")
            .map_err(|e| format!("Failed to write export JSON: {}", e))?;

        for (library_index, (library_id, library_name, position, created_at, updated_at)) in
            library_rows.iter().enumerate()
        {
            if library_index > 0 {
                manifest
                    .write_all(b",")
                    .map_err(|e| format!("Failed to write export JSON: {}", e))?;
            }

            manifest
                .write_all(b"{")
                .map_err(|e| format!("Failed to write export JSON: {}", e))?;
            let mut library_first = true;
            write_json_field(&mut manifest, &mut library_first, "name", library_name)?;
            write_json_field(&mut manifest, &mut library_first, "library_type", &"custom")?;
            write_json_field(&mut manifest, &mut library_first, "position", position)?;
            write_json_field(&mut manifest, &mut library_first, "created_at", created_at)?;
            write_json_field(&mut manifest, &mut library_first, "updated_at", updated_at)?;

            manifest
                .write_all(b",\"contents\":[")
                .map_err(|e| format!("Failed to write export JSON: {}", e))?;

            let mut content_stmt = conn
                .prepare(
                    "SELECT rapid_id, content_type, text_value, image_path, video_path, audio_path, note_text, note_image_path, tags, is_starred, position, created_at, updated_at
                     FROM contents
                     WHERE library_id = ?1
                     ORDER BY position ASC, id ASC",
                )
                .map_err(|e| format!("Failed to prepare content query: {}", e))?;

            let rows = content_stmt
                .query_map(params![library_id], |row| {
                    Ok((
                        row.get::<_, i64>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, Option<String>>(2)?,
                        row.get::<_, Option<String>>(3)?,
                        row.get::<_, Option<String>>(4)?,
                        row.get::<_, Option<String>>(5)?,
                        row.get::<_, Option<String>>(6)?,
                        row.get::<_, Option<String>>(7)?,
                        row.get::<_, Option<String>>(8)?,
                        row.get::<_, i32>(9)? == 1,
                        row.get::<_, i64>(10)?,
                        row.get::<_, i64>(11)?,
                        row.get::<_, i64>(12)?,
                    ))
                })
                .map_err(|e| format!("Failed to query contents for '{}': {}", library_name, e))?;

            let mut content_index = 0usize;
            for row in rows {
                let (
                    rapid_id,
                    content_type,
                    text_value,
                    image_path,
                    video_path,
                    audio_path,
                    note_text,
                    note_image_path,
                    tags_json,
                    is_starred,
                    content_position,
                    content_created,
                    content_updated,
                ) = row.map_err(|e| format!("Failed to load content row: {}", e))?;
                let tags = parse_db_tags(tags_json.as_deref());

                let resolved_image = if content_type == "image" {
                    Some(resolve_export_media_asset(
                        library_name,
                        rapid_id,
                        "image",
                        image_path.as_deref(),
                        MAX_IMAGE_BYTES,
                        missing_image_policy,
                    )?)
                } else {
                    None
                };
                let resolved_video = if content_type == "video" {
                    Some(resolve_export_media_asset(
                        library_name,
                        rapid_id,
                        "video",
                        video_path.as_deref(),
                        MAX_VIDEO_BYTES,
                        missing_image_policy,
                    )?)
                } else {
                    None
                };
                let resolved_audio = if content_type == "audio" {
                    Some(resolve_export_media_asset(
                        library_name,
                        rapid_id,
                        "audio",
                        audio_path.as_deref(),
                        MAX_AUDIO_BYTES,
                        missing_image_policy,
                    )?)
                } else {
                    None
                };

                if let Some(ExportMediaAssetResolution::Skip(warning)) = resolved_image.as_ref() {
                    skipped_image_count += 1;
                    push_export_warning(&mut warnings, warning.clone());
                    processed_contents += 1;
                    emit_progress(
                        app_handle,
                        "export",
                        "bundle-write",
                        processed_contents,
                        total_content_count.max(1),
                        format!(
                            "Skipping content {} of {}",
                            processed_contents,
                            total_content_count.max(1)
                        ),
                    );
                    continue;
                }
                if let Some(ExportMediaAssetResolution::Skip(warning)) = resolved_video.as_ref() {
                    skipped_video_count += 1;
                    push_export_warning(&mut warnings, warning.clone());
                    processed_contents += 1;
                    emit_progress(
                        app_handle,
                        "export",
                        "bundle-write",
                        processed_contents,
                        total_content_count.max(1),
                        format!(
                            "Skipping content {} of {}",
                            processed_contents,
                            total_content_count.max(1)
                        ),
                    );
                    continue;
                }
                if let Some(ExportMediaAssetResolution::Skip(warning)) = resolved_audio.as_ref() {
                    skipped_audio_count += 1;
                    push_export_warning(&mut warnings, warning.clone());
                    processed_contents += 1;
                    emit_progress(
                        app_handle,
                        "export",
                        "bundle-write",
                        processed_contents,
                        total_content_count.max(1),
                        format!(
                            "Skipping content {} of {}",
                            processed_contents,
                            total_content_count.max(1)
                        ),
                    );
                    continue;
                }
                let resolved_note_image = if content_type == "text" {
                    if let Some(note_path) = note_image_path
                        .as_deref()
                        .filter(|path| !path.trim().is_empty())
                    {
                        Some(resolve_export_media_asset(
                            library_name,
                            rapid_id,
                            "image",
                            Some(note_path),
                            MAX_IMAGE_BYTES,
                            missing_image_policy,
                        )?)
                    } else {
                        None
                    }
                } else {
                    None
                };
                if let Some(ExportMediaAssetResolution::Skip(warning)) =
                    resolved_note_image.as_ref()
                {
                    skipped_note_image_count += 1;
                    push_export_warning(&mut warnings, warning.clone());
                    processed_contents += 1;
                    emit_progress(
                        app_handle,
                        "export",
                        "bundle-write",
                        processed_contents,
                        total_content_count.max(1),
                        format!(
                            "Skipping content {} of {}",
                            processed_contents,
                            total_content_count.max(1)
                        ),
                    );
                    continue;
                }

                if content_index > 0 {
                    manifest
                        .write_all(b",")
                        .map_err(|e| format!("Failed to write export JSON: {}", e))?;
                }
                content_index += 1;

                manifest
                    .write_all(b"{")
                    .map_err(|e| format!("Failed to write export JSON: {}", e))?;
                let mut content_first = true;
                write_json_field(&mut manifest, &mut content_first, "rapid_id", &rapid_id)?;
                write_json_field(
                    &mut manifest,
                    &mut content_first,
                    "content_type",
                    &content_type,
                )?;
                if !tags.is_empty() {
                    write_json_field(&mut manifest, &mut content_first, "tags", &tags)?;
                }

                if content_type == "text" {
                    write_json_field(&mut manifest, &mut content_first, "text_value", &text_value)?;
                    if let Some(value) = note_text.as_ref() {
                        write_json_field(&mut manifest, &mut content_first, "note_text", value)?;
                    }
                    if let Some(ExportMediaAssetResolution::Include(image)) = resolved_note_image {
                        note_image_count += 1;
                        let exported = write_export_media_asset_to_zip(
                            &mut zip_writer,
                            &image,
                            &mut media_entry_cache,
                        )?;
                        write_json_field(
                            &mut manifest,
                            &mut content_first,
                            "note_image",
                            &exported,
                        )?;
                    }
                } else if let Some(ExportMediaAssetResolution::Include(image)) = resolved_image {
                    image_count += 1;
                    let exported = write_export_media_asset_to_zip(
                        &mut zip_writer,
                        &image,
                        &mut media_entry_cache,
                    )?;
                    write_json_field(&mut manifest, &mut content_first, "image", &exported)?;
                    if let Some(value) = note_text.as_ref() {
                        write_json_field(&mut manifest, &mut content_first, "note_text", value)?;
                    }
                } else if let Some(ExportMediaAssetResolution::Include(video)) = resolved_video {
                    video_count += 1;
                    let exported = write_export_media_asset_to_zip(
                        &mut zip_writer,
                        &video,
                        &mut media_entry_cache,
                    )?;
                    write_json_field(&mut manifest, &mut content_first, "video", &exported)?;
                    if let Some(value) = note_text.as_ref() {
                        write_json_field(&mut manifest, &mut content_first, "note_text", value)?;
                    }
                } else if let Some(ExportMediaAssetResolution::Include(audio)) = resolved_audio {
                    audio_count += 1;
                    let exported = write_export_media_asset_to_zip(
                        &mut zip_writer,
                        &audio,
                        &mut media_entry_cache,
                    )?;
                    write_json_field(&mut manifest, &mut content_first, "audio", &exported)?;
                    if let Some(value) = note_text.as_ref() {
                        write_json_field(&mut manifest, &mut content_first, "note_text", value)?;
                    }
                }

                write_json_field(&mut manifest, &mut content_first, "is_starred", &is_starred)?;
                write_json_field(
                    &mut manifest,
                    &mut content_first,
                    "position",
                    &content_position,
                )?;
                write_json_field(
                    &mut manifest,
                    &mut content_first,
                    "created_at",
                    &content_created,
                )?;
                write_json_field(
                    &mut manifest,
                    &mut content_first,
                    "updated_at",
                    &content_updated,
                )?;
                manifest
                    .write_all(b"}")
                    .map_err(|e| format!("Failed to write export JSON: {}", e))?;

                exported_content_count += 1;
                processed_contents += 1;
                emit_progress(
                    app_handle,
                    "export",
                    "bundle-write",
                    processed_contents,
                    total_content_count.max(1),
                    format!(
                        "Writing content {} of {}",
                        processed_contents,
                        total_content_count.max(1)
                    ),
                );
            }

            manifest
                .write_all(b"]}")
                .map_err(|e| format!("Failed to write export JSON: {}", e))?;
        }

        manifest
            .write_all(b"]}")
            .map_err(|e| format!("Failed to write export JSON: {}", e))?;

        zip_writer
            .start_file(EXPORT_BUNDLE_MANIFEST_FILE, zip_file_options())
            .map_err(|e| format!("Failed to create ZIP manifest entry: {}", e))?;
        zip_writer
            .write_all(&manifest)
            .map_err(|e| format!("Failed to write ZIP manifest entry: {}", e))?;

        let mut writer = zip_writer
            .finish()
            .map_err(|e| format!("Failed to finalize ZIP archive: {}", e))?;
        writer
            .flush()
            .map_err(|e| format!("Failed to flush ZIP export file: {}", e))?;
        let file = writer
            .into_inner()
            .map_err(|e| format!("Failed to finalize ZIP export file: {}", e))?;
        file.sync_all()
            .map_err(|e| format!("Failed to sync ZIP export file: {}", e))?;

        Ok((
            image_count,
            video_count,
            audio_count,
            note_image_count,
            exported_content_count,
            skipped_image_count,
            skipped_video_count,
            skipped_audio_count,
            skipped_note_image_count,
            warnings,
        ))
    })();

    let (
        image_count,
        video_count,
        audio_count,
        note_image_count,
        exported_content_count,
        skipped_image_count,
        skipped_video_count,
        skipped_audio_count,
        skipped_note_image_count,
        warnings,
    ) = match export_result {
        Ok(value) => value,
        Err(error) => {
            let _ = fs::remove_file(&temp_path);
            return Err(error);
        }
    };

    if output_path.exists() {
        fs::remove_file(output_path).map_err(|e| {
            format!(
                "Failed to replace existing export file '{}': {}",
                output_path.display(),
                e
            )
        })?;
    }
    fs::rename(&temp_path, output_path).map_err(|e| {
        format!(
            "Failed to finalize export file '{}' -> '{}': {}",
            temp_path.display(),
            output_path.display(),
            e
        )
    })?;

    Ok(ExportCustomLibrariesToFileResult {
        file_path: output_path.to_string_lossy().to_string(),
        file_name: export_file_name,
        used_fallback: false,
        library_count,
        content_count: exported_content_count,
        image_count,
        video_count,
        audio_count,
        note_image_count,
        skipped_image_count,
        skipped_video_count,
        skipped_audio_count,
        skipped_note_image_count,
        warnings,
    })
}

fn build_export_payload(
    app_handle: &AppHandle,
    pretty: bool,
    missing_image_policy: MissingImagePolicy,
) -> Result<ExportCustomLibrariesJsonResult, String> {
    let conn = open_db_connection(app_handle)?;

    let library_count: usize = conn
        .query_row(
            "SELECT COUNT(*) FROM libraries WHERE library_type = 'custom'",
            [],
            |row| row.get(0),
        )
        .map_err(|e| format!("Failed to count custom libraries: {}", e))?;

    let total_content_count: usize = conn
        .query_row(
            "SELECT COUNT(*)
             FROM contents c
             JOIN libraries l ON c.library_id = l.id
             WHERE l.library_type = 'custom'",
            [],
            |row| row.get(0),
        )
        .map_err(|e| format!("Failed to count custom contents: {}", e))?;

    let mut library_stmt = conn
        .prepare(
            "SELECT id, name, position, created_at, updated_at
             FROM libraries
             WHERE library_type = 'custom'
             ORDER BY position ASC, id ASC",
        )
        .map_err(|e| format!("Failed to prepare custom library query: {}", e))?;

    let library_rows = library_stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, i64>(4)?,
            ))
        })
        .map_err(|e| format!("Failed to query custom libraries: {}", e))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed to load custom libraries: {}", e))?;

    let mut libraries = Vec::with_capacity(library_rows.len());
    let mut image_count = 0usize;
    let mut video_count = 0usize;
    let mut audio_count = 0usize;
    let mut note_image_count = 0usize;
    let mut skipped_image_count = 0usize;
    let mut skipped_video_count = 0usize;
    let mut skipped_audio_count = 0usize;
    let mut skipped_note_image_count = 0usize;
    let mut exported_content_count = 0usize;
    let mut warnings: Vec<String> = Vec::new();
    let mut processed_contents = 0usize;

    for (library_id, library_name, position, created_at, updated_at) in library_rows {
        let mut content_stmt = conn
            .prepare(
                "SELECT rapid_id, content_type, text_value, image_path, video_path, audio_path, note_text, note_image_path, tags, is_starred, position, created_at, updated_at
                 FROM contents
                 WHERE library_id = ?1
                 ORDER BY position ASC, id ASC",
            )
            .map_err(|e| format!("Failed to prepare content query: {}", e))?;

        let rows = content_stmt
            .query_map(params![library_id], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, Option<String>>(3)?,
                    row.get::<_, Option<String>>(4)?,
                    row.get::<_, Option<String>>(5)?,
                    row.get::<_, Option<String>>(6)?,
                    row.get::<_, Option<String>>(7)?,
                    row.get::<_, Option<String>>(8)?,
                    row.get::<_, i32>(9)? == 1,
                    row.get::<_, i64>(10)?,
                    row.get::<_, i64>(11)?,
                    row.get::<_, i64>(12)?,
                ))
            })
            .map_err(|e| format!("Failed to query contents for '{}': {}", library_name, e))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed to load contents for '{}': {}", library_name, e))?;

        let mut contents = Vec::with_capacity(rows.len());
        for (
            rapid_id,
            content_type,
            text_value,
            image_path,
            video_path,
            audio_path,
            note_text,
            note_image_path,
            tags_json,
            is_starred,
            c_position,
            c_created,
            c_updated,
        ) in rows
        {
            let tags = parse_db_tags(tags_json.as_deref());
            let image = if content_type == "image" {
                match resolve_export_image_content(
                    &library_name,
                    rapid_id,
                    image_path.as_deref(),
                    missing_image_policy,
                )? {
                    ExportImageResolution::Include(value) => {
                        image_count += 1;
                        Some(value)
                    }
                    ExportImageResolution::Skip(warning) => {
                        skipped_image_count += 1;
                        push_export_warning(&mut warnings, warning);
                        processed_contents += 1;
                        emit_progress(
                            app_handle,
                            "export",
                            "encode",
                            processed_contents,
                            total_content_count.max(1),
                            format!(
                                "Skipping content {} of {}",
                                processed_contents,
                                total_content_count.max(1)
                            ),
                        );
                        continue;
                    }
                }
            } else {
                None
            };
            let video = if content_type == "video" {
                match resolve_export_video_content(
                    &library_name,
                    rapid_id,
                    video_path.as_deref(),
                    missing_image_policy,
                )? {
                    ExportImageResolution::Include(value) => {
                        video_count += 1;
                        Some(value)
                    }
                    ExportImageResolution::Skip(warning) => {
                        skipped_video_count += 1;
                        push_export_warning(&mut warnings, warning);
                        processed_contents += 1;
                        emit_progress(
                            app_handle,
                            "export",
                            "encode",
                            processed_contents,
                            total_content_count.max(1),
                            format!(
                                "Skipping content {} of {}",
                                processed_contents,
                                total_content_count.max(1)
                            ),
                        );
                        continue;
                    }
                }
            } else {
                None
            };
            let audio = if content_type == "audio" {
                match resolve_export_audio_content(
                    &library_name,
                    rapid_id,
                    audio_path.as_deref(),
                    missing_image_policy,
                )? {
                    ExportImageResolution::Include(value) => {
                        audio_count += 1;
                        Some(value)
                    }
                    ExportImageResolution::Skip(warning) => {
                        skipped_audio_count += 1;
                        push_export_warning(&mut warnings, warning);
                        processed_contents += 1;
                        emit_progress(
                            app_handle,
                            "export",
                            "encode",
                            processed_contents,
                            total_content_count.max(1),
                            format!(
                                "Skipping content {} of {}",
                                processed_contents,
                                total_content_count.max(1)
                            ),
                        );
                        continue;
                    }
                }
            } else {
                None
            };
            let note_image = if content_type == "text" {
                if let Some(note_path) = note_image_path
                    .as_deref()
                    .filter(|path| !path.trim().is_empty())
                {
                    match resolve_export_image_content(
                        &library_name,
                        rapid_id,
                        Some(note_path),
                        missing_image_policy,
                    )? {
                        ExportImageResolution::Include(value) => {
                            note_image_count += 1;
                            Some(value)
                        }
                        ExportImageResolution::Skip(warning) => {
                            skipped_note_image_count += 1;
                            push_export_warning(&mut warnings, warning);
                            processed_contents += 1;
                            emit_progress(
                                app_handle,
                                "export",
                                "encode",
                                processed_contents,
                                total_content_count.max(1),
                                format!(
                                    "Skipping content {} of {}",
                                    processed_contents,
                                    total_content_count.max(1)
                                ),
                            );
                            continue;
                        }
                    }
                } else {
                    None
                }
            } else {
                None
            };

            exported_content_count += 1;
            processed_contents += 1;
            emit_progress(
                app_handle,
                "export",
                "encode",
                processed_contents,
                total_content_count.max(1),
                format!(
                    "Encoding content {} of {}",
                    processed_contents,
                    total_content_count.max(1)
                ),
            );

            contents.push(ExportContent {
                rapid_id,
                content_type,
                text_value,
                image,
                video,
                audio,
                note_text,
                note_image,
                tags,
                is_starred,
                position: c_position,
                created_at: c_created,
                updated_at: c_updated,
            });
        }

        libraries.push(ExportLibrary {
            name: library_name,
            library_type: "custom".to_string(),
            position,
            created_at,
            updated_at,
            contents,
        });
    }

    let payload = ExportPayload {
        format: EXPORT_FORMAT.to_string(),
        version: EXPORT_VERSION,
        exported_at: Utc::now().timestamp(),
        app: ExportAppInfo {
            name: "Press Insert".to_string(),
            version: env!("CARGO_PKG_VERSION").to_string(),
        },
        libraries,
    };

    let json_data = if pretty {
        serde_json::to_string_pretty(&payload)
    } else {
        serde_json::to_string(&payload)
    }
    .map_err(|e| format!("Failed to serialize export JSON: {}", e))?;

    Ok(ExportCustomLibrariesJsonResult {
        json_data,
        file_name: format!(
            "press-insert-custom-libraries-{}.json",
            Utc::now().format("%Y%m%d-%H%M%S")
        ),
        library_count,
        content_count: exported_content_count,
        image_count,
        video_count,
        audio_count,
        note_image_count,
        skipped_image_count,
        skipped_video_count,
        skipped_audio_count,
        skipped_note_image_count,
        warnings,
    })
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

    emit_progress(
        &app_handle,
        "export",
        "prepare",
        0,
        1,
        "Preparing ZIP export",
    );
    let output_path = ensure_zip_output_path(&PathBuf::from(trimmed_path));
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
/// Internal debug/migration command.
/// Production UI flows should call `export_custom_libraries_to_file`.
pub async fn save_export_json_file(input: SaveExportJsonFileInput) -> Result<(), String> {
    let trimmed_path = input.file_path.trim();
    if trimmed_path.is_empty() {
        return Err("Export file path cannot be empty".to_string());
    }

    let path = PathBuf::from(trimmed_path);
    write_export_json_atomic(&path, &input.json_data)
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
        note_image_count: stats.note_image_count,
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
        assert_eq!(stats.note_image_count, 0);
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
            note_text: None,
            tags: vec!["work".to_string()],
            image: None,
            video: None,
            audio: None,
            note_image: None,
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
    fn detect_and_normalize_import_input_rejects_non_zip_cpq_extension() {
        let encoded = BASE64_ENGINE.encode(b"hello");
        let error = detect_and_normalize_import_input(None, Some("legacy.json"), Some(&encoded))
            .expect_err("non zip/cpq extension should fail");
        assert!(error.contains("Only .zip and .cpq files are supported"));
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
        let mut hash_cache = FileHashCache::new();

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
        let mut hash_cache = FileHashCache::new();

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

    #[derive(Clone)]
    enum TestCopyQVariant {
        String(String),
        StringList(Vec<String>),
        ByteArray(Vec<u8>),
    }

    fn copyq_test_write_u8(output: &mut Vec<u8>, value: u8) {
        output.push(value);
    }

    fn copyq_test_write_u32(output: &mut Vec<u8>, value: u32) {
        output.extend_from_slice(&value.to_be_bytes());
    }

    fn copyq_test_write_i32(output: &mut Vec<u8>, value: i32) {
        output.extend_from_slice(&value.to_be_bytes());
    }

    fn copyq_test_write_qbyte_array(output: &mut Vec<u8>, bytes: &[u8]) {
        copyq_test_write_u32(output, bytes.len() as u32);
        output.extend_from_slice(bytes);
    }

    fn copyq_test_write_qstring(output: &mut Vec<u8>, value: &str) {
        let utf16: Vec<u16> = value.encode_utf16().collect();
        copyq_test_write_u32(output, (utf16.len() * 2) as u32);
        for unit in utf16 {
            output.extend_from_slice(&unit.to_be_bytes());
        }
    }

    fn copyq_test_compress_mime(mime: &str) -> String {
        let mappings = [
            ("application/x-copyq-item-window-title", 1),
            (COPYQ_MIME_NOTES, 2),
            ("application/x-copyq-", 3),
            ("text/plain", 4),
            ("text/html", 5),
            ("text/uri-list", 6),
            ("image/", 7),
            ("text/", 8),
            ("application/", 9),
            ("audio/", 10),
            ("video/", 11),
        ];

        for (prefix, id) in mappings {
            if let Some(suffix) = mime.strip_prefix(prefix) {
                return format!("{:x}{}", id, suffix);
            }
        }

        format!("0{}", mime)
    }

    fn copyq_test_write_qvariant(output: &mut Vec<u8>, value: &TestCopyQVariant) {
        match value {
            TestCopyQVariant::String(value) => {
                copyq_test_write_u32(output, COPYQ_VARIANT_STRING);
                copyq_test_write_u8(output, 0);
                copyq_test_write_qstring(output, value);
            }
            TestCopyQVariant::StringList(values) => {
                copyq_test_write_u32(output, COPYQ_VARIANT_STRING_LIST);
                copyq_test_write_u8(output, 0);
                copyq_test_write_u32(output, values.len() as u32);
                for value in values {
                    copyq_test_write_qstring(output, value);
                }
            }
            TestCopyQVariant::ByteArray(bytes) => {
                copyq_test_write_u32(output, COPYQ_VARIANT_BYTE_ARRAY);
                copyq_test_write_u8(output, 0);
                copyq_test_write_qbyte_array(output, bytes);
            }
        }
    }

    fn copyq_test_write_qvariant_map(output: &mut Vec<u8>, entries: &[(String, TestCopyQVariant)]) {
        copyq_test_write_u32(output, entries.len() as u32);
        for (key, value) in entries {
            copyq_test_write_qstring(output, key);
            copyq_test_write_qvariant(output, value);
        }
    }

    fn build_copyq_test_model(items: &[Vec<(String, Vec<u8>)>]) -> Vec<u8> {
        let mut output = Vec::new();
        copyq_test_write_i32(&mut output, items.len() as i32);

        for item in items {
            copyq_test_write_i32(&mut output, COPYQ_ITEM_VERSION_V2);
            copyq_test_write_i32(&mut output, item.len() as i32);
            for (mime, bytes) in item {
                copyq_test_write_qstring(&mut output, &copyq_test_compress_mime(mime));
                copyq_test_write_u8(&mut output, 0);
                copyq_test_write_qbyte_array(&mut output, bytes);
            }
        }

        output
    }

    fn build_copyq_test_payload(tabs: &[(String, Vec<Vec<(String, Vec<u8>)>>)]) -> Vec<u8> {
        let mut output = Vec::new();
        copyq_test_write_qbyte_array(&mut output, COPYQ_V4_HEADER);
        copyq_test_write_qvariant_map(
            &mut output,
            &[(
                "tabs".to_string(),
                TestCopyQVariant::StringList(tabs.iter().map(|(name, _)| name.clone()).collect()),
            )],
        );

        for (tab_name, items) in tabs {
            let tab_model = build_copyq_test_model(items);
            copyq_test_write_qvariant_map(
                &mut output,
                &[
                    (
                        "data".to_string(),
                        TestCopyQVariant::ByteArray(tab_model.clone()),
                    ),
                    (
                        "name".to_string(),
                        TestCopyQVariant::String(tab_name.clone()),
                    ),
                ],
            );
        }

        output
    }

    #[test]
    fn detect_and_normalize_copyq_v4_payload() {
        let payload = build_copyq_test_payload(&[
            (
                "Snippets".to_string(),
                vec![
                    vec![
                        ("text/plain".to_string(), b"hello from copyq".to_vec()),
                        ("text/html".to_string(), b"<b>hello</b>".to_vec()),
                    ],
                    vec![
                        ("image/png".to_string(), b"\x89PNG\r\n\x1a\nimage".to_vec()),
                        (COPYQ_MIME_NOTES.to_string(), b"copied note".to_vec()),
                    ],
                ],
            ),
            (
                "Links".to_string(),
                vec![vec![(
                    "text/plain;charset=utf-8".to_string(),
                    "https://example.com".as_bytes().to_vec(),
                )]],
            ),
        ]);

        let normalized =
            detect_and_normalize_copyq_payload(&payload).expect("CopyQ payload should parse");

        assert_eq!(normalized.detected_format, COPYQ_FORMAT);
        assert_eq!(normalized.version, Some(4));
        assert_eq!(normalized.libraries.len(), 2);
        assert_eq!(normalized.libraries[0].name, "Snippets");
        assert_eq!(normalized.libraries[1].name, "Links");
        assert_eq!(normalized.libraries[0].contents.len(), 2);
        assert_eq!(normalized.libraries[1].contents.len(), 1);

        let text_item = &normalized.libraries[0].contents[0];
        assert_eq!(text_item.content_type, ContentType::Text);
        assert_eq!(text_item.text_value.as_deref(), Some("hello from copyq"));

        let image_item = &normalized.libraries[0].contents[1];
        assert_eq!(image_item.content_type, ContentType::Image);
        assert_eq!(image_item.note_text.as_deref(), Some("copied note"));
        assert_eq!(
            image_item
                .image
                .as_ref()
                .and_then(|value| value.mime.as_deref()),
            Some("image/png")
        );

        let link_item = &normalized.libraries[1].contents[0];
        assert_eq!(link_item.content_type, ContentType::Text);
        assert_eq!(link_item.text_value.as_deref(), Some("https://example.com"));
    }

    #[test]
    fn detect_and_normalize_import_input_accepts_copyq_base64() {
        let payload = build_copyq_test_payload(&[(
            "Clipboard".to_string(),
            vec![vec![("text/plain".to_string(), b"copied".to_vec())]],
        )]);
        let encoded = BASE64_ENGINE.encode(payload);

        let normalized =
            detect_and_normalize_import_input(None, Some("export.cpq"), Some(&encoded))
                .expect("CopyQ base64 input should parse");

        assert_eq!(normalized.detected_format, COPYQ_FORMAT);
        assert_eq!(normalized.libraries.len(), 1);
        assert_eq!(
            normalized.libraries[0].contents[0].text_value.as_deref(),
            Some("copied")
        );
    }
}
