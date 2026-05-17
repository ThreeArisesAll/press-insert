use crate::database::ContentType;
use crate::file_utils::{ext_from_mime, infer_mime};
use ::zip::{write::SimpleFileOptions, CompressionMethod, ZipWriter};
use base64::{engine::general_purpose::STANDARD as BASE64_ENGINE, Engine as _};
use chrono::Utc;
use rusqlite::params;
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io::{BufWriter, Write};
use std::path::Path;
use std::path::PathBuf;
use tauri::AppHandle;

use super::{
    // Submodule functions
    db::open_db_connection,
    events::emit_progress,
    // Utility functions
    hash_hex,
    parse_db_tags,
    // Types
    DbContentRowRefs,
    ExportAppInfo,
    ExportContent,
    ExportCustomLibrariesJsonResult,
    ExportCustomLibrariesToFileResult,
    ExportImage,
    ExportImageResolution,
    ExportLibrary,
    ExportMediaAsset,
    ExportMediaAssetResolution,
    ExportPayload,
    FileHashCache,
    MissingImagePolicy,
    // Constants
    EXPORT_BUNDLE_MANIFEST_FILE,
    EXPORT_BUNDLE_MEDIA_DIR,
    EXPORT_FORMAT,
    EXPORT_VERSION,
    MAX_AUDIO_BYTES,
    MAX_EXPORT_WARNINGS,
    MAX_IMAGE_BYTES,
    MAX_VIDEO_BYTES,
    MISSING_AUDIO_SENTINEL,
    MISSING_IMAGE_SENTINEL,
    MISSING_VIDEO_SENTINEL,
};

pub(super) fn push_export_warning(warnings: &mut Vec<String>, warning: String) {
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

pub(super) fn resolve_export_media_content(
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

pub(super) fn resolve_export_media_asset(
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

pub(super) fn resolve_export_image_content(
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

pub(super) fn resolve_export_video_content(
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

pub(super) fn resolve_export_audio_content(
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

pub(super) fn build_content_fingerprint(content_type: ContentType, payload_key: &str) -> String {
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
pub(super) fn compute_payload_key_from_db_row(
    hash_cache: &mut FileHashCache,
    content_type: ContentType,
    row: DbContentRowRefs<'_>,
) -> String {
    let tags_part = parse_db_tags(row.tags_json).join(",");
    match content_type {
        ContentType::Text => {
            let text_part = row.text_value.unwrap_or_default().trim().to_string();
            format!("{}|{}", text_part, tags_part)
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

pub(super) fn write_json_field<W: Write, T: Serialize>(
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

pub(super) fn ensure_export_parent_dir(path: &Path) -> Result<(), String> {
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

pub(super) fn build_temp_export_path(path: &Path) -> PathBuf {
    let file_name = path
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("press-insert-export.zip");
    path.with_file_name(format!("{}.tmp", file_name))
}

pub(super) fn resolve_export_output_file_name(output_path: &Path) -> String {
    output_path
        .file_name()
        .and_then(|value| value.to_str())
        .map(|value| value.to_string())
        .unwrap_or_else(build_export_file_name)
}

pub(super) fn ensure_zip_output_path(path: &Path) -> PathBuf {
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

pub(super) fn write_export_json_atomic(path: &Path, json_data: &str) -> Result<(), String> {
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

pub(super) fn build_export_file_name() -> String {
    format!(
        "press-insert-custom-libraries-{}.zip",
        Utc::now().format("%Y%m%d-%H%M%S")
    )
}

pub(super) fn build_bundle_media_entry_path(asset: &ExportMediaAsset) -> String {
    let ext = ext_from_mime(asset.mime.as_deref());
    format!("{}/{}.{}", EXPORT_BUNDLE_MEDIA_DIR, asset.sha256, ext)
}

pub(super) fn zip_file_options() -> SimpleFileOptions {
    SimpleFileOptions::default().compression_method(CompressionMethod::Deflated)
}

pub(super) fn write_export_media_asset_to_zip(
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

pub(super) fn export_custom_libraries_to_file_internal(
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
        (usize, usize, usize, usize, usize, usize, usize, Vec<String>),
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
        let mut skipped_image_count = 0usize;
        let mut skipped_video_count = 0usize;
        let mut skipped_audio_count = 0usize;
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
                    "SELECT rapid_id, content_type, text_value, image_path, video_path, audio_path, note_text, tags, is_starred, position, created_at, updated_at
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
                        row.get::<_, i32>(8)? == 1,
                        row.get::<_, i64>(9)?,
                        row.get::<_, i64>(10)?,
                        row.get::<_, i64>(11)?,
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
            exported_content_count,
            skipped_image_count,
            skipped_video_count,
            skipped_audio_count,
            warnings,
        ))
    })();

    let (
        image_count,
        video_count,
        audio_count,
        exported_content_count,
        skipped_image_count,
        skipped_video_count,
        skipped_audio_count,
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
        skipped_image_count,
        skipped_video_count,
        skipped_audio_count,
        warnings,
    })
}

pub(super) fn build_export_payload(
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
    let mut skipped_image_count = 0usize;
    let mut skipped_video_count = 0usize;
    let mut skipped_audio_count = 0usize;
    let mut exported_content_count = 0usize;
    let mut warnings: Vec<String> = Vec::new();
    let mut processed_contents = 0usize;

    for (library_id, library_name, position, created_at, updated_at) in library_rows {
        let mut content_stmt = conn
            .prepare(
                "SELECT rapid_id, content_type, text_value, image_path, video_path, audio_path, note_text, tags, is_starred, position, created_at, updated_at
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
                    row.get::<_, i32>(8)? == 1,
                    row.get::<_, i64>(9)?,
                    row.get::<_, i64>(10)?,
                    row.get::<_, i64>(11)?,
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
        skipped_image_count,
        skipped_video_count,
        skipped_audio_count,
        warnings,
    })
}
