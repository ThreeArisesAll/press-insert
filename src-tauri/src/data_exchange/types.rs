use crate::database::{ContentType, LibraryType};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy)]
pub(super) struct DbContentRowRefs<'a> {
    pub text_value: Option<&'a str>,
    pub image_path: Option<&'a str>,
    pub video_path: Option<&'a str>,
    pub audio_path: Option<&'a str>,
    pub note_text: Option<&'a str>,
    pub tags_json: Option<&'a str>,
    pub url_value: Option<&'a str>,
    pub file_path: Option<&'a str>,
}

#[derive(Debug, Clone, Default)]
pub(super) struct ContentMediaPaths {
    pub image_path: Option<String>,
    pub video_path: Option<String>,
    pub audio_path: Option<String>,
    pub thumbnail_path: Option<String>,
}

#[derive(Debug, Clone)]
pub(super) struct ExistingFingerprintRecord {
    pub id: i64,
    pub paths: ContentMediaPaths,
}

#[derive(Clone, Copy)]
pub(super) struct InsertContentRowMeta<'a> {
    pub content_fingerprint: &'a str,
    pub rapid_id: i64,
    pub position: i64,
    pub now: i64,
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
pub(super) struct DataTransferCompletedEvent {
    pub operation: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
pub(super) struct DataTransferFailedEvent {
    pub operation: String,
    pub code: String,
    pub message: String,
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
pub(super) struct ExportPayload {
    pub format: String,
    pub version: u32,
    pub exported_at: i64,
    pub app: ExportAppInfo,
    pub libraries: Vec<ExportLibrary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(super) struct ExportAppInfo {
    pub name: String,
    pub version: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(super) struct ExportLibrary {
    pub name: String,
    pub library_type: LibraryType,
    pub position: i64,
    pub created_at: i64,
    pub updated_at: i64,
    pub contents: Vec<ExportContent>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(super) struct ExportContent {
    pub rapid_id: i64,
    pub content_type: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text_value: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note_text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image: Option<ExportImage>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub video: Option<ExportImage>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub audio: Option<ExportImage>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
    pub is_starred: bool,
    pub position: i64,
    pub created_at: i64,
    pub updated_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url_value: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thumbnail_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(super) struct ExportImage {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base64: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mime: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sha256: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub original_path: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub(super) struct LegacyPayload {
    pub libraries: Vec<LegacyLibrary>,
}

#[derive(Debug, Clone, Deserialize)]
pub(super) struct LegacyLibrary {
    pub name: String,
    #[serde(default)]
    pub library_type: Option<LibraryType>,
    #[serde(default)]
    pub position: Option<i64>,
    #[serde(default)]
    pub created_at: Option<i64>,
    #[serde(default)]
    pub updated_at: Option<i64>,
    #[serde(default)]
    pub contents: Vec<LegacyContent>,
}

#[derive(Debug, Clone, Deserialize)]
pub(super) struct LegacyContent {
    pub content_type: String,
    #[serde(default)]
    pub text_value: Option<String>,
    #[serde(default)]
    pub note_text: Option<String>,
    #[serde(default)]
    pub image: Option<ExportImage>,
    #[serde(default)]
    pub video: Option<ExportImage>,
    #[serde(default)]
    pub audio: Option<ExportImage>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub image_base64: Option<String>,
    #[serde(default)]
    pub image_mime: Option<String>,
    #[serde(default)]
    pub image_sha256: Option<String>,
    #[serde(default)]
    pub video_base64: Option<String>,
    #[serde(default)]
    pub video_mime: Option<String>,
    #[serde(default)]
    pub video_sha256: Option<String>,
    #[serde(default)]
    pub audio_base64: Option<String>,
    #[serde(default)]
    pub audio_mime: Option<String>,
    #[serde(default)]
    pub audio_sha256: Option<String>,
    #[serde(default)]
    pub is_starred: Option<bool>,
    #[serde(default)]
    pub position: Option<i64>,
    #[serde(default)]
    pub created_at: Option<i64>,
    #[serde(default)]
    pub updated_at: Option<i64>,
}

#[derive(Debug, Clone)]
pub(super) struct NormalizedPayload {
    pub detected_format: String,
    pub version: Option<u32>,
    pub libraries: Vec<NormalizedLibrary>,
}

#[derive(Debug, Clone)]
pub(super) struct NormalizedLibrary {
    pub name: String,
    pub position: i64,
    pub created_at: Option<i64>,
    pub updated_at: Option<i64>,
    pub contents: Vec<NormalizedContent>,
}

#[derive(Debug, Clone)]
pub(super) struct NormalizedContent {
    pub content_type: ContentType,
    pub text_value: Option<String>,
    pub url_value: Option<String>,
    pub note_text: Option<String>,
    pub tags: Vec<String>,
    pub image: Option<NormalizedImage>,
    pub video: Option<NormalizedImage>,
    pub audio: Option<NormalizedImage>,
    pub file_path: Option<String>,
    pub thumbnail_path: Option<String>,
    pub is_starred: bool,
    pub position: i64,
    pub created_at: Option<i64>,
    pub updated_at: Option<i64>,
}

#[derive(Debug, Clone)]
pub(super) struct NormalizedImage {
    pub bytes: Vec<u8>,
    pub mime: Option<String>,
    pub sha256: String,
    pub restore_path: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub(super) struct PayloadStats {
    pub library_count: usize,
    pub content_count: usize,
    pub image_count: usize,
    pub video_count: usize,
    pub audio_count: usize,
}

#[derive(Debug, Clone, Default)]
pub(super) struct ImportCounters {
    pub libraries_processed: usize,
    pub contents_added: usize,
    pub contents_updated: usize,
    pub contents_skipped: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum MissingImagePolicy {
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
pub(super) enum ExportImageResolution {
    Include(ExportImage),
    Skip(String),
}

#[derive(Debug, Clone)]
pub(super) struct ExportMediaAsset {
    pub bytes: Vec<u8>,
    pub mime: Option<String>,
    pub sha256: String,
    pub original_path: String,
}

#[derive(Debug, Clone)]
pub(super) enum ExportMediaAssetResolution {
    Include(ExportMediaAsset),
    Skip(String),
}
