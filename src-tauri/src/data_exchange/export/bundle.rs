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

/// Core logic for handling a skipped media resolution.
/// Returns `true` if the content should be skipped (resolution is Skip),
/// incrementing the skip counter, pushing the warning, and advancing processed count.
fn should_skip_media(
    resolution: &Option<ExportMediaAssetResolution>,
    skipped_count: &mut usize,
    warnings: &mut Vec<String>,
    processed_contents: &mut usize,
) -> bool {
    if let Some(ExportMediaAssetResolution::Skip(warning)) = resolution.as_ref() {
        *skipped_count += 1;
        push_export_warning(warnings, warning.clone());
        *processed_contents += 1;
        true
    } else {
        false
    }
}

/// Checks if a media resolution is a Skip. If so, increments the skip counter,
/// pushes the warning, emits progress, and returns `true` so the caller can `continue`.
fn handle_media_skip(
    resolution: &Option<ExportMediaAssetResolution>,
    skipped_count: &mut usize,
    warnings: &mut Vec<String>,
    processed_contents: &mut usize,
    app_handle: &AppHandle,
    total_content_count: usize,
) -> bool {
    if should_skip_media(resolution, skipped_count, warnings, processed_contents) {
        emit_progress(
            app_handle,
            "export",
            "bundle-write",
            *processed_contents,
            total_content_count.max(1),
            format!(
                "Skipping content {} of {}",
                *processed_contents,
                total_content_count.max(1)
            ),
        );
        true
    } else {
        false
    }
}

/// Extracts an included media asset from a resolution, writes it to the ZIP archive,
/// and increments the included counter. Returns `None` if the resolution is not Include.
fn write_included_media_to_zip(
    resolution: Option<ExportMediaAssetResolution>,
    included_count: &mut usize,
    zip_writer: &mut ZipWriter<BufWriter<fs::File>>,
    media_entry_cache: &mut HashMap<String, String>,
) -> Result<Option<ExportImage>, String> {
    match resolution {
        Some(ExportMediaAssetResolution::Include(asset)) => {
            *included_count += 1;
            let image = write_export_media_asset_to_zip(zip_writer, &asset, media_entry_cache)?;
            Ok(Some(image))
        }
        _ => Ok(None),
    }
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

                if handle_media_skip(&resolved_image, &mut skipped_image_count, &mut warnings, &mut processed_contents, app_handle, total_content_count) {
                    continue;
                }
                if handle_media_skip(&resolved_video, &mut skipped_video_count, &mut warnings, &mut processed_contents, app_handle, total_content_count) {
                    continue;
                }
                if handle_media_skip(&resolved_audio, &mut skipped_audio_count, &mut warnings, &mut processed_contents, app_handle, total_content_count) {
                    continue;
                }

                let image = write_included_media_to_zip(resolved_image, &mut image_count, &mut zip_writer, &mut media_entry_cache)?;
                let video = write_included_media_to_zip(resolved_video, &mut video_count, &mut zip_writer, &mut media_entry_cache)?;
                let audio = write_included_media_to_zip(resolved_audio, &mut audio_count, &mut zip_writer, &mut media_entry_cache)?;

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

#[cfg(test)]
mod tests {
    use super::*;

    fn make_test_asset() -> ExportMediaAsset {
        ExportMediaAsset {
            bytes: b"test-image-data".to_vec(),
            mime: Some("image/png".to_string()),
            sha256: "abc123".to_string(),
            original_path: "/path/to/image.png".to_string(),
        }
    }

    struct TestZipContext {
        dir: tempfile::TempDir,
    }

    impl TestZipContext {
        fn new() -> (Self, ZipWriter<BufWriter<fs::File>>) {
            let dir = tempfile::tempdir().expect("create temp dir");
            let file_path = dir.path().join("test.zip");
            let file = fs::File::create(&file_path).expect("create test zip file");
            let zip_writer = ZipWriter::new(BufWriter::new(file));
            (Self { dir }, zip_writer)
        }
    }

    // --- should_skip_media tests ---

    #[test]
    fn should_skip_media_returns_true_for_skip_resolution() {
        let resolution = Some(ExportMediaAssetResolution::Skip("missing file".to_string()));
        let mut skipped_count = 0usize;
        let mut warnings = Vec::new();
        let mut processed = 0usize;

        let result = should_skip_media(&resolution, &mut skipped_count, &mut warnings, &mut processed);

        assert!(result, "should return true for Skip resolution");
        assert_eq!(skipped_count, 1);
        assert_eq!(warnings, vec!["missing file".to_string()]);
        assert_eq!(processed, 1);
    }

    #[test]
    fn should_skip_media_returns_false_for_none_resolution() {
        let resolution: Option<ExportMediaAssetResolution> = None;
        let mut skipped_count = 0usize;
        let mut warnings = Vec::new();
        let mut processed = 0usize;

        let result = should_skip_media(&resolution, &mut skipped_count, &mut warnings, &mut processed);

        assert!(!result, "should return false for None resolution");
        assert_eq!(skipped_count, 0);
        assert!(warnings.is_empty());
        assert_eq!(processed, 0);
    }

    #[test]
    fn should_skip_media_returns_false_for_include_resolution() {
        let resolution = Some(ExportMediaAssetResolution::Include(make_test_asset()));
        let mut skipped_count = 0usize;
        let mut warnings = Vec::new();
        let mut processed = 0usize;

        let result = should_skip_media(&resolution, &mut skipped_count, &mut warnings, &mut processed);

        assert!(!result, "should return false for Include resolution");
        assert_eq!(skipped_count, 0);
        assert!(warnings.is_empty());
        assert_eq!(processed, 0);
    }

    #[test]
    fn should_skip_media_increments_counters_accumulatively() {
        let skip1 = Some(ExportMediaAssetResolution::Skip("warning 1".to_string()));
        let skip2 = Some(ExportMediaAssetResolution::Skip("warning 2".to_string()));
        let mut skipped_count = 0usize;
        let mut warnings = Vec::new();
        let mut processed = 0usize;

        assert!(should_skip_media(&skip1, &mut skipped_count, &mut warnings, &mut processed));
        assert!(should_skip_media(&skip2, &mut skipped_count, &mut warnings, &mut processed));

        assert_eq!(skipped_count, 2);
        assert_eq!(warnings.len(), 2);
        assert_eq!(processed, 2);
    }

    #[test]
    fn should_skip_media_respects_max_export_warnings() {
        let mut skipped_count = 0usize;
        let mut warnings = Vec::new();
        let mut processed = 0usize;

        // Push more than MAX_EXPORT_WARNINGS skips
        for i in 0..=super::super::super::MAX_EXPORT_WARNINGS + 1 {
            let skip = Some(ExportMediaAssetResolution::Skip(format!("warning {}", i)));
            should_skip_media(&skip, &mut skipped_count, &mut warnings, &mut processed);
        }

        // Warnings should be capped (with truncation notice)
        assert!(warnings.len() <= super::super::super::MAX_EXPORT_WARNINGS + 1);
        // But skipped_count and processed should track all items
        assert_eq!(skipped_count, super::super::super::MAX_EXPORT_WARNINGS + 2);
        assert_eq!(processed, super::super::super::MAX_EXPORT_WARNINGS + 2);
    }

    // --- write_included_media_to_zip tests ---

    #[test]
    fn write_included_media_to_zip_returns_some_for_include_resolution() {
        let asset = make_test_asset();
        let resolution = Some(ExportMediaAssetResolution::Include(asset));
        let mut included_count = 0usize;
        let (_ctx, mut zip_writer) = TestZipContext::new();
        let mut cache = HashMap::new();

        let result = write_included_media_to_zip(resolution, &mut included_count, &mut zip_writer, &mut cache);

        assert!(result.is_ok(), "should not error for Include resolution");
        let image = result.unwrap();
        assert!(image.is_some(), "should return Some for Include resolution");
        assert_eq!(included_count, 1);
        let img = image.unwrap();
        assert!(img.file.is_some(), "should have file path in ZIP bundle mode");
        assert_eq!(img.sha256.as_deref(), Some("abc123"));
    }

    #[test]
    fn write_included_media_to_zip_returns_none_for_none_resolution() {
        let resolution: Option<ExportMediaAssetResolution> = None;
        let mut included_count = 0usize;
        let (_ctx, mut zip_writer) = TestZipContext::new();
        let mut cache = HashMap::new();

        let result = write_included_media_to_zip(resolution, &mut included_count, &mut zip_writer, &mut cache);

        assert!(result.is_ok());
        assert!(result.unwrap().is_none(), "should return None for None resolution");
        assert_eq!(included_count, 0);
    }

    #[test]
    fn write_included_media_to_zip_returns_none_for_skip_resolution() {
        let resolution = Some(ExportMediaAssetResolution::Skip("skipped".to_string()));
        let mut included_count = 0usize;
        let (_ctx, mut zip_writer) = TestZipContext::new();
        let mut cache = HashMap::new();

        let result = write_included_media_to_zip(resolution, &mut included_count, &mut zip_writer, &mut cache);

        assert!(result.is_ok());
        assert!(result.unwrap().is_none(), "should return None for Skip resolution");
        assert_eq!(included_count, 0);
    }

    #[test]
    fn write_included_media_to_zip_deduplicates_identical_assets() {
        let asset = make_test_asset();
        let resolution1 = Some(ExportMediaAssetResolution::Include(asset.clone()));
        let resolution2 = Some(ExportMediaAssetResolution::Include(asset));
        let mut included_count = 0usize;
        let (ctx, mut zip_writer) = TestZipContext::new();
        let mut cache = HashMap::new();

        let img1 = write_included_media_to_zip(resolution1, &mut included_count, &mut zip_writer, &mut cache)
            .unwrap().unwrap();
        let img2 = write_included_media_to_zip(resolution2, &mut included_count, &mut zip_writer, &mut cache)
            .unwrap().unwrap();

        assert_eq!(included_count, 2);
        // Same sha256 + ext → same cache key → same entry path
        assert_eq!(img1.file, img2.file, "identical assets should share the same ZIP entry");

        // Verify ZIP contents
        zip_writer.finish().expect("finalize zip").flush().expect("flush");
        let zip_path = ctx.dir.path().join("test.zip");
        let file = fs::File::open(&zip_path).expect("open zip");
        let archive = ::zip::ZipArchive::new(file).expect("read zip archive");
        let media_entries: Vec<_> = archive.file_names().filter(|n| n.starts_with("media/")).collect();
        assert_eq!(media_entries.len(), 1, "identical assets should produce one ZIP entry");
    }

    #[test]
    fn write_included_media_to_zip_increments_counter_per_call() {
        let asset1 = ExportMediaAsset {
            bytes: b"data-1".to_vec(),
            mime: Some("image/png".to_string()),
            sha256: "hash1".to_string(),
            original_path: "/path/1.png".to_string(),
        };
        let asset2 = ExportMediaAsset {
            bytes: b"data-2".to_vec(),
            mime: Some("image/jpeg".to_string()),
            sha256: "hash2".to_string(),
            original_path: "/path/2.jpg".to_string(),
        };
        let mut included_count = 0usize;
        let (ctx, mut zip_writer) = TestZipContext::new();
        let mut cache = HashMap::new();

        write_included_media_to_zip(
            Some(ExportMediaAssetResolution::Include(asset1)),
            &mut included_count, &mut zip_writer, &mut cache,
        ).unwrap();
        write_included_media_to_zip(
            Some(ExportMediaAssetResolution::Include(asset2)),
            &mut included_count, &mut zip_writer, &mut cache,
        ).unwrap();

        assert_eq!(included_count, 2);

        // Verify ZIP contents
        zip_writer.finish().expect("finalize zip").flush().expect("flush");
        let zip_path = ctx.dir.path().join("test.zip");
        let file = fs::File::open(&zip_path).expect("open zip");
        let archive = ::zip::ZipArchive::new(file).expect("read zip archive");
        let media_entries: Vec<_> = archive.file_names().filter(|n| n.starts_with("media/")).collect();
        assert_eq!(media_entries.len(), 2, "different assets should produce separate ZIP entries");
    }
}
