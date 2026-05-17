use base64::{engine::general_purpose::STANDARD as BASE64_ENGINE, Engine as _};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Component, Path, PathBuf};
use tauri::{AppHandle, Manager};

use crate::database::ContentType;
use crate::file_utils::{ext_from_mime, normalize_path_key};

use super::{
    // Submodule items
    copyq::{detect_and_normalize_copyq_payload, detect_copyq_header},
    db::open_db_connection,
    events::emit_progress,
    export::{build_content_fingerprint, compute_payload_key_from_db_row},
    // Utility functions
    hash_hex,
    zip::{
        ensure_supported_import_file_extension, looks_like_zip_payload, normalize_bundle_entry_key,
        parse_zip_bundle_payload,
    },
    // Types
    ContentMediaPaths,
    DbContentRowRefs,
    ExistingFingerprintRecord,
    ExportImage,
    ExportPayload,
    FileHashCache,
    ImportCounters,
    ImportMode,
    InsertContentRowMeta,
    LegacyPayload,
    NormalizedContent,
    NormalizedImage,
    NormalizedLibrary,
    NormalizedPayload,
    PayloadStats,
    // Constants
    ALLOWED_RESTORE_MEDIA_DIR_NAMES,
    COPYQ_V4_HEADER,
    EXPORT_FORMAT,
    EXPORT_VERSION,
    IMPORTED_MEDIA_DIR_NAME,
    IMPORT_IMAGE_FULL_SWEEP_THRESHOLD,
    MAX_AUDIO_BYTES,
    MAX_IMAGE_BYTES,
    MAX_IMPORT_SIZE,
    MAX_LIBRARY_NAME,
    MAX_TEXT_LENGTH,
    MAX_TOTAL_CONTENTS,
    MAX_TOTAL_LIBRARIES,
    MAX_VIDEO_BYTES,
    MIN_SUPPORTED_EXPORT_VERSION,
    MISSING_AUDIO_SENTINEL,
    MISSING_IMAGE_SENTINEL,
    MISSING_VIDEO_SENTINEL,
};

pub(super) fn detect_and_normalize_import_input(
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

pub(super) fn decode_binary_bytes(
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

pub(super) fn decode_binary_payload(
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

pub(super) fn decode_binary_bundle_file(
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

pub(super) fn decode_media_payload(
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

pub(super) fn decode_image_payload(
    media: ExportImage,
    bundle_assets: Option<&HashMap<String, Vec<u8>>>,
) -> Result<NormalizedImage, String> {
    decode_media_payload(media, MAX_IMAGE_BYTES, "Image", bundle_assets)
}

pub(super) fn decode_video_payload(
    media: ExportImage,
    bundle_assets: Option<&HashMap<String, Vec<u8>>>,
) -> Result<NormalizedImage, String> {
    decode_media_payload(media, MAX_VIDEO_BYTES, "Video", bundle_assets)
}

pub(super) fn decode_audio_payload(
    media: ExportImage,
    bundle_assets: Option<&HashMap<String, Vec<u8>>>,
) -> Result<NormalizedImage, String> {
    decode_media_payload(media, MAX_AUDIO_BYTES, "Audio", bundle_assets)
}

pub(super) fn detect_and_normalize_payload_with_assets(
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
                        tags: crate::database::normalize_tags(&content.tags),
                        image: None,
                        video: None,
                        audio: None,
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
                            tags: crate::database::normalize_tags(&content.tags),
                            image: Some(decoded),
                            video: None,
                            audio: None,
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
                            tags: crate::database::normalize_tags(&content.tags),
                            image: None,
                            video: Some(decoded),
                            audio: None,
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
                            tags: crate::database::normalize_tags(&content.tags),
                            image: None,
                            video: None,
                            audio: Some(decoded),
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
                        tags: crate::database::normalize_tags(&content.tags),
                        image: None,
                        video: None,
                        audio: None,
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
                            tags: crate::database::normalize_tags(&content.tags),
                            image: Some(decoded),
                            video: None,
                            audio: None,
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
                            tags: crate::database::normalize_tags(&content.tags),
                            image: None,
                            video: Some(decoded),
                            audio: None,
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
                            tags: crate::database::normalize_tags(&content.tags),
                            image: None,
                            video: None,
                            audio: Some(decoded),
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

pub(super) fn validate_payload(payload: &NormalizedPayload) -> Result<PayloadStats, String> {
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
            if content.tags.len() > crate::database::MAX_TAGS_PER_CONTENT {
                return Err(format!(
                    "Too many tags at library '{}', content {}. Maximum is {}",
                    name,
                    content_idx,
                    crate::database::MAX_TAGS_PER_CONTENT
                ));
            }
            for tag in &content.tags {
                if tag.len() > crate::database::MAX_TAG_LENGTH {
                    return Err(format!(
                        "Tag too long at library '{}', content {}. Maximum length is {} characters",
                        name,
                        content_idx,
                        crate::database::MAX_TAG_LENGTH
                    ));
                }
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
                    if let Some(note_text) = content.note_text.as_deref() {
                        if note_text.len() > MAX_TEXT_LENGTH {
                            return Err(format!(
                                "Video note text too long at library '{}', content {}",
                                name, content_idx
                            ));
                        }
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

pub(super) fn cleanup_written_files(paths: &[PathBuf]) {
    for path in paths {
        let _ = fs::remove_file(path);
    }
}

pub(super) fn resolve_import_image_dir(app_handle: &AppHandle) -> Result<PathBuf, String> {
    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data directory: {}", e))?;
    Ok(app_data_dir.join(IMPORTED_MEDIA_DIR_NAME))
}

pub(super) fn ensure_import_image_dir(app_handle: &AppHandle) -> Result<PathBuf, String> {
    let image_dir = resolve_import_image_dir(app_handle)?;
    fs::create_dir_all(&image_dir)
        .map_err(|e| format!("Failed to create import image directory: {}", e))?;
    Ok(image_dir)
}

pub(super) fn build_allowed_restore_media_dirs(app_data_dir: &Path) -> Vec<PathBuf> {
    ALLOWED_RESTORE_MEDIA_DIR_NAMES
        .iter()
        .map(|dir_name| app_data_dir.join(dir_name))
        .collect()
}

pub(super) fn has_unsafe_path_components(path: &Path) -> bool {
    path.components()
        .any(|component| matches!(component, Component::ParentDir | Component::CurDir))
}

pub(super) fn resolve_allowed_restore_path(
    restore_path: &str,
    fallback_dir: &Path,
) -> Option<PathBuf> {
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

pub(super) fn collect_referenced_image_paths(conn: &Connection) -> Result<HashSet<String>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT image_path, video_path, audio_path
             FROM contents
             WHERE image_path IS NOT NULL OR video_path IS NOT NULL OR audio_path IS NOT NULL",
        )
        .map_err(|e| format!("Failed to prepare image path query: {}", e))?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, Option<String>>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, Option<String>>(2)?,
            ))
        })
        .map_err(|e| format!("Failed to query image paths: {}", e))?;

    let mut referenced = HashSet::new();
    for row in rows {
        let (image_path, video_path, audio_path) =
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
    }

    Ok(referenced)
}

pub(super) fn collect_custom_library_image_paths(
    tx: &Transaction<'_>,
) -> Result<HashSet<String>, String> {
    let mut stmt = tx
        .prepare(
            "SELECT c.image_path, c.video_path, c.audio_path
             FROM contents c
             JOIN libraries l ON c.library_id = l.id
             WHERE l.library_type = 'custom'
               AND (c.image_path IS NOT NULL OR c.video_path IS NOT NULL OR c.audio_path IS NOT NULL)",
        )
        .map_err(|e| format!("Failed to prepare custom image path query: {}", e))?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, Option<String>>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, Option<String>>(2)?,
            ))
        })
        .map_err(|e| format!("Failed to query custom image paths: {}", e))?;

    let mut paths = HashSet::new();
    for row in rows {
        let (image_path, video_path, audio_path) =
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
    }

    Ok(paths)
}

pub(super) fn remove_unreferenced_files(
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

pub(super) fn cleanup_unreferenced_imported_images(
    app_handle: &AppHandle,
    conn: &Connection,
) -> Result<(), String> {
    let image_dir = resolve_import_image_dir(app_handle)?;
    let referenced_paths = collect_referenced_image_paths(conn)?;
    remove_unreferenced_files(&image_dir, &referenced_paths)
}

pub(super) fn cleanup_candidate_imported_images(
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

pub(super) fn should_reuse_existing_image_path(
    hash_cache: &mut FileHashCache,
    path: &str,
    expected_sha256: &str,
) -> bool {
    match hash_cache.get_or_compute(path) {
        Some(hash) => hash == expected_sha256,
        None => false,
    }
}

pub(super) fn should_reuse_existing_path_for_import_media(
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

pub(super) fn write_import_image(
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

pub(super) fn payload_key_for_content(content: &NormalizedContent) -> String {
    let tags_part = content.tags.join(",");
    match content.content_type.as_str() {
        "text" => {
            let text_part = content
                .text_value
                .as_deref()
                .unwrap_or_default()
                .trim()
                .to_string();
            format!("{}|{}", text_part, tags_part)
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

pub(super) fn insert_content_row(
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
            rapid_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, tags, content_fingerprint,
            is_starred, position, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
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

pub(super) fn run_import(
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
    let mut file_hash_cache = FileHashCache::default();
    let mut stale_image_candidates: HashSet<String> = HashSet::new();
    let import_image_dir =
        if stats.image_count > 0 || stats.video_count > 0 || stats.audio_count > 0 {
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
                        "SELECT id, content_type, text_value, image_path, video_path, audio_path, note_text, tags, content_fingerprint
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

                        tx.execute(
                            "UPDATE contents
                                 SET content_type = ?1,
                                     text_value = ?2,
                                     image_path = ?3,
                                     video_path = ?4,
                                     audio_path = ?5,
                                     note_text = ?6,
                                     tags = ?7,
                                     content_fingerprint = ?8,
                                     is_starred = ?9,
                                     updated_at = ?10
                             WHERE id = ?11",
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
