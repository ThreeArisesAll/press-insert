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
    events::emit_progress, parse_db_tags, ExportAppInfo, ExportContent,
    ExportCustomLibrariesToFileResult, ExportImage, ExportLibrary, ExportMediaAsset,
    ExportMediaAssetResolution, ExportPayload, MissingImagePolicy, EXPORT_BUNDLE_MANIFEST_FILE,
    EXPORT_BUNDLE_MEDIA_DIR, EXPORT_FORMAT, EXPORT_VERSION, MAX_AUDIO_BYTES, MAX_IMAGE_BYTES,
    MAX_VIDEO_BYTES,
};
use crate::database::LibraryType;
use super::io::{
    build_temp_export_path, ensure_export_parent_dir, resolve_export_output_file_name,
};
use super::media::{push_export_warning, resolve_export_media_asset};
use crate::ErrorContext;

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
            .context(format!("Failed to create ZIP entry '{}'", next_entry))?;
        zip_writer
            .write_all(&asset.bytes)
            .context(format!("Failed to write ZIP entry '{}'", next_entry))?;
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

// ---------------------------------------------------------------------------
// Intermediate data structures for the two-phase export (collect → write ZIP)
// ---------------------------------------------------------------------------

/// Holds the result of the collect phase: the full export payload plus a
/// deduplicated map of media entries (ZIP entry path → media asset bytes)
/// for the subsequent ZIP write phase.
struct ExportCollection {
    payload: ExportPayload,
    media_map: HashMap<String, ExportMediaAsset>,
    image_count: usize,
    video_count: usize,
    audio_count: usize,
    skipped_image_count: usize,
    skipped_video_count: usize,
    skipped_audio_count: usize,
    exported_content_count: usize,
    warnings: Vec<String>,
}

/// Resolves an optional media resolution into an `ExportImage` for the content
/// payload, recording the media entry in the deduplicated map for later ZIP writing.
/// Returns `Ok(None)` when the resolution is `None` or `Skip`.
fn resolve_media_for_collection(
    resolution: Option<ExportMediaAssetResolution>,
    count: &mut usize,
    media_map: &mut HashMap<String, ExportMediaAsset>,
) -> Result<Option<ExportImage>, String> {
    match resolution {
        Some(ExportMediaAssetResolution::Include(asset)) => {
            *count += 1;
            let entry_path = build_bundle_media_entry_path(&asset);
            media_map.entry(entry_path.clone()).or_insert(asset);
            Ok(Some(ExportImage {
                base64: None,
                file: Some(entry_path),
                mime: None,
                sha256: None,
                original_path: None,
            }))
        }
        _ => Ok(None),
    }
}

/// Phase 1: Query the database, resolve all media assets, build the export
/// payload (libraries + contents with ExportImage references), and collect
/// the deduplicated media byte entries for ZIP writing.
///
/// This function performs all I/O-heavy work (DB queries, file reads for media)
/// but does NOT write any ZIP data.
fn collect_export_items(
    conn: &rusqlite::Connection,
    library_rows: &[(i64, String, i64, i64, i64)],
    missing_image_policy: MissingImagePolicy,
    app_data_dir: &Path,
    app_handle: &AppHandle,
    total_content_count: usize,
) -> Result<ExportCollection, String> {
    let mut image_count = 0usize;
    let mut video_count = 0usize;
    let mut audio_count = 0usize;
    let mut skipped_image_count = 0usize;
    let mut skipped_video_count = 0usize;
    let mut skipped_audio_count = 0usize;
    let mut exported_content_count = 0usize;
    let mut warnings: Vec<String> = Vec::new();
    let mut processed_contents = 0usize;
    let mut media_map: HashMap<String, ExportMediaAsset> = HashMap::new();
    let mut libraries = Vec::with_capacity(library_rows.len());

    for (library_id, library_name, position, created_at, updated_at) in library_rows.iter() {
        let mut content_stmt = conn
            .prepare(
                "SELECT rapid_id, content_type, text_value, image_path, video_path, audio_path, note_text, tags, is_starred, position, created_at, updated_at
                 FROM contents
                 WHERE library_id = ?1
                 ORDER BY position ASC, id ASC",
            )
            .context(format!("Failed to prepare content query for '{}'", library_name))?;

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
            .context(format!("Failed to query contents for '{}'", library_name))?;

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
            ) = row.context("Failed to load content row")?;
            let tags = parse_db_tags(tags_json.as_deref());

            let resolved_image = if content_type == "image" {
                Some(resolve_export_media_asset(
                    library_name,
                    rapid_id,
                    "image",
                    image_path.as_deref(),
                    MAX_IMAGE_BYTES,
                    missing_image_policy,
                    app_data_dir,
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
                    app_data_dir,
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
                    app_data_dir,
                )?)
            } else {
                None
            };

            if handle_media_skip(
                &resolved_image,
                &mut skipped_image_count,
                &mut warnings,
                &mut processed_contents,
                app_handle,
                total_content_count,
            ) {
                continue;
            }
            if handle_media_skip(
                &resolved_video,
                &mut skipped_video_count,
                &mut warnings,
                &mut processed_contents,
                app_handle,
                total_content_count,
            ) {
                continue;
            }
            if handle_media_skip(
                &resolved_audio,
                &mut skipped_audio_count,
                &mut warnings,
                &mut processed_contents,
                app_handle,
                total_content_count,
            ) {
                continue;
            }

            let image =
                resolve_media_for_collection(resolved_image, &mut image_count, &mut media_map)?;
            let video =
                resolve_media_for_collection(resolved_video, &mut video_count, &mut media_map)?;
            let audio =
                resolve_media_for_collection(resolved_audio, &mut audio_count, &mut media_map)?;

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
            library_type: LibraryType::Custom,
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

    Ok(ExportCollection {
        payload,
        media_map,
        image_count,
        video_count,
        audio_count,
        skipped_image_count,
        skipped_video_count,
        skipped_audio_count,
        exported_content_count,
        warnings,
    })
}

/// Phase 2: Write the collected media entries and manifest into a ZIP archive
/// at the given temporary path.
///
/// This function performs no DB queries or media resolution — it purely
/// serializes the pre-collected data into a ZIP file.
fn write_zip_archive(
    media_map: &HashMap<String, ExportMediaAsset>,
    payload: &ExportPayload,
    temp_path: &Path,
) -> Result<(), String> {
    let file = fs::File::create(temp_path).map_err(|e| {
        format!(
            "Failed to create export file '{}': {}",
            temp_path.display(),
            e
        )
    })?;
    let mut zip_writer = ZipWriter::new(BufWriter::new(file));
    let mut cached_entries: HashMap<String, String> = HashMap::new();

    for (_entry_path, asset) in media_map {
        write_export_media_asset_to_zip(&mut zip_writer, asset, &mut cached_entries)?;
    }

    let manifest = serde_json::to_string(&payload).context("Failed to serialize export JSON")?;

    zip_writer
        .start_file(EXPORT_BUNDLE_MANIFEST_FILE, zip_file_options())
        .context("Failed to create ZIP manifest entry")?;
    zip_writer
        .write_all(manifest.as_bytes())
        .context("Failed to write ZIP manifest entry")?;

    let mut writer = zip_writer
        .finish()
        .context("Failed to finalize ZIP archive")?;
    writer.flush().context("Failed to flush ZIP export file")?;
    writer
        .into_inner()
        .context("Failed to finalize ZIP export file")?
        .sync_all()
        .context("Failed to sync ZIP export file")?;

    Ok(())
}

/// Orchestrates the full export flow:
///   1. Open DB and query metadata (library/content counts, library rows)
///   2. Phase 1: collect_export_items — resolve media and build payload
///   3. Phase 2: write_zip_archive — serialize to ZIP
///   4. Rename temp file to final output path
///   5. Build the result struct
pub(in crate::data_exchange) fn export_custom_libraries_to_file_internal(
    app_handle: &AppHandle,
    output_path: &Path,
    missing_image_policy: MissingImagePolicy,
) -> Result<ExportCustomLibrariesToFileResult, String> {
    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .context("Failed to get app data directory")?;

    ensure_export_parent_dir(output_path)?;
    let temp_path = build_temp_export_path(output_path);
    let export_file_name = resolve_export_output_file_name(output_path);

    // Phase 1: collect export data via the shared database connection
    let (library_count, collection) = crate::database::with_database(
        app_handle,
        |db| -> Result<_, crate::error::PressInsertError> {
            let conn = db.conn();

            let library_count: usize = conn
                .query_row(
                    "SELECT COUNT(*) FROM libraries WHERE library_type = 'custom'",
                    [],
                    |row| row.get(0),
                )
                .context("Failed to count custom libraries")?;

            let total_content_count: usize = conn
                .query_row(
                    "SELECT COUNT(*)
                     FROM contents c
                     JOIN libraries l ON c.library_id = l.id
                     WHERE l.library_type = 'custom'",
                    [],
                    |row| row.get(0),
                )
                .context("Failed to count custom contents")?;

            let mut library_stmt = conn
                .prepare(
                    "SELECT id, name, position, created_at, updated_at
                     FROM libraries
                     WHERE library_type = 'custom'
                     ORDER BY position ASC, id ASC",
                )
                .context("Failed to prepare custom library query")?;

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
                .context("Failed to query custom libraries")?
                .collect::<Result<Vec<_>, _>>()
                .context("Failed to load custom libraries")?;

            let collection = collect_export_items(
                conn,
                &library_rows,
                missing_image_policy,
                &app_data_dir,
                app_handle,
                total_content_count,
            )
            .map_err(|error| {
                let _ = fs::remove_file(&temp_path);
                error
            })?;

            Ok((library_count, collection))
        },
    )
    .map_err(|e| e.to_string())?;

    // Phase 2: write ZIP archive
    if let Err(error) = write_zip_archive(&collection.media_map, &collection.payload, &temp_path) {
        let _ = fs::remove_file(&temp_path);
        return Err(error);
    }

    // Phase 3: replace output file with temp file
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
        content_count: collection.exported_content_count,
        image_count: collection.image_count,
        video_count: collection.video_count,
        audio_count: collection.audio_count,
        skipped_image_count: collection.skipped_image_count,
        skipped_video_count: collection.skipped_video_count,
        skipped_audio_count: collection.skipped_audio_count,
        warnings: collection.warnings,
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

    // --- should_skip_media tests ---

    #[test]
    fn should_skip_media_returns_true_for_skip_resolution() {
        let resolution = Some(ExportMediaAssetResolution::Skip("missing file".to_string()));
        let mut skipped_count = 0usize;
        let mut warnings = Vec::new();
        let mut processed = 0usize;

        let result = should_skip_media(
            &resolution,
            &mut skipped_count,
            &mut warnings,
            &mut processed,
        );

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

        let result = should_skip_media(
            &resolution,
            &mut skipped_count,
            &mut warnings,
            &mut processed,
        );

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

        let result = should_skip_media(
            &resolution,
            &mut skipped_count,
            &mut warnings,
            &mut processed,
        );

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

        assert!(should_skip_media(
            &skip1,
            &mut skipped_count,
            &mut warnings,
            &mut processed
        ));
        assert!(should_skip_media(
            &skip2,
            &mut skipped_count,
            &mut warnings,
            &mut processed
        ));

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

    // --- resolve_media_for_collection tests ---

    #[test]
    fn resolve_media_for_collection_returns_some_for_include_resolution() {
        let asset = make_test_asset();
        let resolution = Some(ExportMediaAssetResolution::Include(asset));
        let mut count = 0usize;
        let mut media_map = HashMap::new();

        let result = resolve_media_for_collection(resolution, &mut count, &mut media_map);

        assert!(result.is_ok(), "should not error for Include resolution");
        let image = result.unwrap();
        assert!(image.is_some(), "should return Some for Include resolution");
        assert_eq!(count, 1);
        let img = image.unwrap();
        assert!(img.file.is_some(), "should have ZIP entry path");
        assert!(
            img.file.as_deref().unwrap().starts_with("media/"),
            "entry path should start with media/"
        );
        // resolve_media_for_collection sets mime/sha256/original_path to None
        assert_eq!(img.mime, None);
        assert_eq!(img.sha256, None);
        // media_map should contain exactly one entry
        assert_eq!(media_map.len(), 1);
    }

    #[test]
    fn resolve_media_for_collection_returns_none_for_none_resolution() {
        let resolution: Option<ExportMediaAssetResolution> = None;
        let mut count = 0usize;
        let mut media_map = HashMap::new();

        let result = resolve_media_for_collection(resolution, &mut count, &mut media_map);

        assert!(result.is_ok());
        assert!(
            result.unwrap().is_none(),
            "should return None for None resolution"
        );
        assert_eq!(count, 0);
        assert!(media_map.is_empty());
    }

    #[test]
    fn resolve_media_for_collection_returns_none_for_skip_resolution() {
        let resolution = Some(ExportMediaAssetResolution::Skip("skipped".to_string()));
        let mut count = 0usize;
        let mut media_map = HashMap::new();

        let result = resolve_media_for_collection(resolution, &mut count, &mut media_map);

        assert!(result.is_ok());
        assert!(
            result.unwrap().is_none(),
            "should return None for Skip resolution"
        );
        assert_eq!(count, 0);
        assert!(media_map.is_empty());
    }

    #[test]
    fn resolve_media_for_collection_deduplicates_identical_assets() {
        let asset = make_test_asset();
        let resolution1 = Some(ExportMediaAssetResolution::Include(asset.clone()));
        let resolution2 = Some(ExportMediaAssetResolution::Include(asset));
        let mut count = 0usize;
        let mut media_map = HashMap::new();

        let img1 = resolve_media_for_collection(resolution1, &mut count, &mut media_map)
            .unwrap()
            .unwrap();
        let img2 = resolve_media_for_collection(resolution2, &mut count, &mut media_map)
            .unwrap()
            .unwrap();

        assert_eq!(count, 2);
        // Same sha256 + ext → same entry path → deduplicated in media_map
        assert_eq!(
            img1.file, img2.file,
            "identical assets should share the same ZIP entry"
        );
        assert_eq!(
            media_map.len(),
            1,
            "identical assets should be deduplicated in media_map"
        );
    }

    #[test]
    fn resolve_media_for_collection_increments_counter_per_unique_asset() {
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
        let mut count = 0usize;
        let mut media_map = HashMap::new();

        resolve_media_for_collection(
            Some(ExportMediaAssetResolution::Include(asset1)),
            &mut count,
            &mut media_map,
        )
        .unwrap();
        resolve_media_for_collection(
            Some(ExportMediaAssetResolution::Include(asset2)),
            &mut count,
            &mut media_map,
        )
        .unwrap();

        assert_eq!(count, 2);
        assert_eq!(
            media_map.len(),
            2,
            "different assets should have separate media_map entries"
        );
    }

    #[test]
    fn resolve_media_for_collection_counter_independent_of_dedup() {
        // Counter increments per call, even if assets are identical (dedup is only on media_map)
        let asset = make_test_asset();
        let mut count = 0usize;
        let mut media_map = HashMap::new();

        resolve_media_for_collection(
            Some(ExportMediaAssetResolution::Include(asset.clone())),
            &mut count,
            &mut media_map,
        )
        .unwrap();
        resolve_media_for_collection(
            Some(ExportMediaAssetResolution::Include(asset)),
            &mut count,
            &mut media_map,
        )
        .unwrap();

        assert_eq!(
            count, 2,
            "counter should increment per call regardless of dedup"
        );
        assert_eq!(
            media_map.len(),
            1,
            "media_map should deduplicate by entry path"
        );
    }
}
