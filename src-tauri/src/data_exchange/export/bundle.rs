use ::zip::{write::SimpleFileOptions, CompressionMethod, ZipWriter};
use chrono::Utc;
use rusqlite::params;
use std::collections::HashMap;
use std::fs;
use std::io::{BufWriter, Write};
use std::path::Path;
use tauri::AppHandle;
use tauri::Manager;

use crate::file_utils::ext_from_mime;

use super::super::{
    db::open_db_connection, events::emit_progress, parse_db_tags,
    ExportAppInfo, ExportContent, ExportCustomLibrariesToFileResult, ExportImage,
    ExportLibrary, ExportMediaAsset, ExportMediaAssetResolution, ExportPayload,
    MissingImagePolicy, EXPORT_BUNDLE_MANIFEST_FILE, EXPORT_BUNDLE_MEDIA_DIR, EXPORT_FORMAT,
    EXPORT_VERSION, MAX_AUDIO_BYTES, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES,
};
use super::io::{
    build_temp_export_path, ensure_export_parent_dir, resolve_export_output_file_name,
};
use super::media::{push_export_warning, resolve_export_media_asset};

pub(in crate::data_exchange) fn build_bundle_media_entry_path(asset: &ExportMediaAsset) -> String {
    let ext = ext_from_mime(asset.mime.as_deref());
    format!("{}/{}.{}", EXPORT_BUNDLE_MEDIA_DIR, asset.sha256, ext)
}

pub(in crate::data_exchange) fn zip_file_options() -> SimpleFileOptions {
    SimpleFileOptions::default().compression_method(CompressionMethod::Deflated)
}

pub(in crate::data_exchange) fn write_export_media_asset_to_zip(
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

pub(in crate::data_exchange) fn export_custom_libraries_to_file_internal(
    app_handle: &AppHandle,
    output_path: &Path,
    missing_image_policy: MissingImagePolicy,
) -> Result<ExportCustomLibrariesToFileResult, String> {
    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to get app data directory: {}", e))?;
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
        let mut media_entry_cache: HashMap<String, String> = HashMap::new();
        let mut libraries = Vec::with_capacity(library_rows.len());

        for (library_id, library_name, position, created_at, updated_at) in
            library_rows.iter()
        {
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

            let mut contents = Vec::new();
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
                        &app_data_dir,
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
                        &app_data_dir,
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
                        &app_data_dir,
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

                let image = match resolved_image {
                    Some(ExportMediaAssetResolution::Include(asset)) => {
                        image_count += 1;
                        Some(write_export_media_asset_to_zip(
                            &mut zip_writer,
                            &asset,
                            &mut media_entry_cache,
                        )?)
                    }
                    _ => None,
                };
                let video = match resolved_video {
                    Some(ExportMediaAssetResolution::Include(asset)) => {
                        video_count += 1;
                        Some(write_export_media_asset_to_zip(
                            &mut zip_writer,
                            &asset,
                            &mut media_entry_cache,
                        )?)
                    }
                    _ => None,
                };
                let audio = match resolved_audio {
                    Some(ExportMediaAssetResolution::Include(asset)) => {
                        audio_count += 1;
                        Some(write_export_media_asset_to_zip(
                            &mut zip_writer,
                            &asset,
                            &mut media_entry_cache,
                        )?)
                    }
                    _ => None,
                };

                contents.push(ExportContent {
                    rapid_id,
                    content_type,
                    text_value,
                    note_text,
                    image,
                    video,
                    audio,
                    tags,
                    is_starred,
                    position: content_position,
                    created_at: content_created,
                    updated_at: content_updated,
                    url_value: None,
                    thumbnail_path: None,
                });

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

            libraries.push(ExportLibrary {
                name: library_name.clone(),
                library_type: "custom".to_string(),
                position: *position,
                created_at: *created_at,
                updated_at: *updated_at,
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

        let manifest = serde_json::to_string(&payload)
            .map_err(|e| format!("Failed to serialize export JSON: {}", e))?;

        zip_writer
            .start_file(EXPORT_BUNDLE_MANIFEST_FILE, zip_file_options())
            .map_err(|e| format!("Failed to create ZIP manifest entry: {}", e))?;
        zip_writer
            .write_all(manifest.as_bytes())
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
