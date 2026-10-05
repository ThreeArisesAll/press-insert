use ::zip::{write::SimpleFileOptions, CompressionMethod, ZipWriter};
use chrono::Utc;
use std::collections::HashMap;
use std::fs;
use std::io::{BufWriter, Write};
use std::path::Path;
use tauri::AppHandle;

use crate::file_utils::ext_from_mime;

use super::super::{
    events::emit_progress, ExportAppInfo, ExportContent, ExportCustomLibrariesToFileResult,
    ExportLibrary, ExportMedia, ExportMediaAsset, ExportMediaAssetResolution, ExportPayload,
    MissingMediaPolicy, EXPORT_BUNDLE_MANIFEST_FILE, EXPORT_BUNDLE_MEDIA_DIR, EXPORT_FORMAT,
    EXPORT_VERSION, MAX_FILE_BYTES, MAX_THUMBNAIL_BYTES,
};
use super::io::{
    cleanup_export_after_failure, create_export_file, publish_export_file,
    resolve_export_output_file_name,
};
use super::media::{push_export_warning, resolve_export_media_asset};
use crate::database::LibraryType;
use crate::ErrorContext;

pub(in crate::data_exchange) fn build_bundle_media_entry_path(asset: &ExportMediaAsset) -> String {
    let ext = ext_from_mime(asset.mime.as_deref());
    format!("{}/{}.{}", EXPORT_BUNDLE_MEDIA_DIR, asset.sha256, ext)
}

pub(in crate::data_exchange) fn zip_file_options() -> SimpleFileOptions {
    SimpleFileOptions::default().compression_method(CompressionMethod::Deflated)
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

// ---------------------------------------------------------------------------
// Intermediate data structures for the two-phase export (collect → write ZIP)
// ---------------------------------------------------------------------------

/// Holds the result of the collect phase: the full export payload plus a
/// deduplicated map of media entries (ZIP entry path → media asset bytes)
/// for the subsequent ZIP write phase.
struct ExportCollection {
    payload: ExportPayload,
    media_map: HashMap<String, ExportMediaAsset>,
    file_count: usize,
    skipped_file_count: usize,
    exported_content_count: usize,
    warnings: Vec<String>,
}

/// Resolves an optional media resolution into an `ExportMedia` for the content
/// payload, recording the media entry in the deduplicated map for later ZIP writing.
/// Returns `Ok(None)` when the resolution is `None` or `Skip`.
fn resolve_media_for_collection(
    resolution: Option<ExportMediaAssetResolution>,
    count: &mut usize,
    media_map: &mut HashMap<String, ExportMediaAsset>,
) -> Result<Option<ExportMedia>, String> {
    match resolution {
        Some(ExportMediaAssetResolution::Include(asset)) => {
            *count += 1;
            let entry_path = build_bundle_media_entry_path(&asset);
            let mime = asset.mime.clone();
            media_map.entry(entry_path.clone()).or_insert(asset);
            Ok(Some(ExportMedia {
                file: Some(entry_path),
                mime,
                sha256: None,
            }))
        }
        _ => Ok(None),
    }
}

/// Phase 1: Query the database, resolve all media assets, build the export
/// payload (libraries + contents with ExportMedia references), and collect
/// the deduplicated media byte entries for ZIP writing.
///
/// This function performs all I/O-heavy work (DB queries, file reads for media)
/// but does NOT write any ZIP data.
fn collect_export_items(
    snapshot: &[(crate::database::Library, Vec<crate::database::Content>)],
    missing_media_policy: MissingMediaPolicy,
    app_handle: &AppHandle,
    total_content_count: usize,
) -> Result<ExportCollection, String> {
    let mut file_count = 0usize;
    let mut skipped_file_count = 0usize;
    let mut exported_content_count = 0usize;
    let mut warnings: Vec<String> = Vec::new();
    let mut processed_contents = 0usize;
    let mut media_map: HashMap<String, ExportMediaAsset> = HashMap::new();
    let mut libraries = Vec::with_capacity(snapshot.len());

    for (library, rows) in snapshot {
        let (library_name, position, created_at, updated_at) = (
            &library.name,
            &library.position,
            &library.created_at,
            &library.updated_at,
        );
        let mut contents = Vec::new();
        for row in rows {
            let rapid_id = row.rapid_id;
            let content_type = row.content_type.as_str().to_string();
            let text_value = row.text_value.clone();
            let file_path = row.file_path.clone();
            let note_text = row.note_text.clone();
            let tags = row.tags.clone();
            let is_starred = row.is_starred;
            let content_position = row.position;
            let content_created = row.created_at;
            let content_updated = row.updated_at;
            let url_value = row.url_value.clone();
            let thumbnail_path = row.thumbnail_path.clone();
            let rapid_alias = row.rapid_alias.clone();

            let resolved_file = if content_type == "file" {
                Some(resolve_export_media_asset(
                    library_name,
                    rapid_id,
                    "file",
                    file_path.as_deref(),
                    MAX_FILE_BYTES,
                    missing_media_policy,
                )?)
            } else {
                None
            };

            if should_skip_media(
                &resolved_file,
                &mut skipped_file_count,
                &mut warnings,
                &mut processed_contents,
            ) {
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

            let file =
                resolve_media_for_collection(resolved_file, &mut file_count, &mut media_map)?;

            // ponytail: thumbnail_path now serves both URL (page screenshot) and
            // file (first-frame JPEG for video files) — resolve regardless of content_type
            let resolved_thumbnail = if thumbnail_path
                .as_deref()
                .is_some_and(|p| !p.trim().is_empty())
            {
                Some(resolve_export_media_asset(
                    library_name,
                    rapid_id,
                    "thumbnail",
                    thumbnail_path.as_deref(),
                    MAX_THUMBNAIL_BYTES,
                    missing_media_policy,
                )?)
            } else {
                None
            };

            let thumbnail =
                resolve_media_for_collection(resolved_thumbnail, &mut file_count, &mut media_map)?;

            contents.push(ExportContent {
                rapid_id,
                content_type,
                text_value,
                note_text,
                file,
                tags,
                is_starred,
                position: content_position,
                created_at: content_created,
                updated_at: content_updated,
                url_value,
                thumbnail_path,
                thumbnail,
                rapid_alias,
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
            name: "PressInsert".to_string(),
            version: env!("CARGO_PKG_VERSION").to_string(),
        },
        libraries,
    };

    Ok(ExportCollection {
        payload,
        media_map,
        file_count,
        skipped_file_count,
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
    file: &mut fs::File,
) -> Result<(), String> {
    let mut zip_writer = ZipWriter::new(BufWriter::new(file));

    // media_map is already deduplicated by entry_path during the collect phase
    for (entry_path, asset) in media_map {
        zip_writer
            .start_file(entry_path.clone(), zip_file_options())
            .context(format!("Failed to create ZIP entry '{}'", entry_path))?;
        zip_writer
            .write_all(&asset.bytes)
            .context(format!("Failed to write ZIP entry '{}'", entry_path))?;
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
    missing_media_policy: MissingMediaPolicy,
) -> Result<ExportCustomLibrariesToFileResult, String> {
    let export_file_name = resolve_export_output_file_name(output_path);

    // Keep application-owned media alive from snapshot capture until byte
    // collection completes; the DB connection is already returned during I/O.
    let media_guard = crate::database::content_repository::media::lock_media_lifecycle();
    let snapshot = crate::services::custom_export_snapshot(app_handle)?;
    let library_count = snapshot.len();
    let total_content_count = snapshot.iter().map(|(_, contents)| contents.len()).sum();

    let collection = collect_export_items(
        &snapshot,
        missing_media_policy,
        app_handle,
        total_content_count,
    )?;

    drop(media_guard);
    let mut staged = create_export_file(output_path)?;
    if let Err(error) = write_zip_archive(
        &collection.media_map,
        &collection.payload,
        staged.as_file_mut(),
    ) {
        return Err(cleanup_export_after_failure(staged, error));
    }
    publish_export_file(staged, output_path)?;

    Ok(ExportCustomLibrariesToFileResult {
        file_path: output_path.to_string_lossy().to_string(),
        file_name: export_file_name,
        used_fallback: false,
        library_count,
        content_count: collection.exported_content_count,
        file_count: collection.file_count,
        skipped_file_count: collection.skipped_file_count,
        warnings: collection.warnings,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zip_replacement_failure_preserves_old_bytes_and_cleans_staging() {
        let dir = tempfile::tempdir().unwrap();
        let output = dir.path().join("backup.zip");
        fs::write(&output, b"previous-backup").unwrap();
        let payload = ExportPayload {
            format: EXPORT_FORMAT.into(),
            version: EXPORT_VERSION,
            exported_at: 0,
            app: ExportAppInfo {
                name: "PressInsert".into(),
                version: "test".into(),
            },
            libraries: vec![],
        };
        let mut staged = create_export_file(&output).unwrap();
        write_zip_archive(&HashMap::new(), &payload, staged.as_file_mut()).unwrap();
        let staged_path = staged.path().to_path_buf();
        super::super::io::FAIL_EXPORT_PUBLISH.with(|fault| fault.set(true));
        let result = publish_export_file(staged, &output);
        super::super::io::FAIL_EXPORT_PUBLISH.with(|fault| fault.set(false));
        assert!(result.is_err());
        assert_eq!(fs::read(&output).unwrap(), b"previous-backup");
        assert!(!staged_path.exists());
        let mut staged = create_export_file(&output).unwrap();
        write_zip_archive(&HashMap::new(), &payload, staged.as_file_mut()).unwrap();
        publish_export_file(staged, &output).unwrap();
        let mut zip = ::zip::ZipArchive::new(fs::File::open(&output).unwrap()).unwrap();
        let mut json = String::new();
        std::io::Read::read_to_string(
            &mut zip.by_name(EXPORT_BUNDLE_MANIFEST_FILE).unwrap(),
            &mut json,
        )
        .unwrap();
        let roundtrip: ExportPayload = serde_json::from_str(&json).unwrap();
        assert_eq!(roundtrip.format, EXPORT_FORMAT);
    }

    fn make_test_asset() -> ExportMediaAsset {
        ExportMediaAsset {
            bytes: b"test-image-data".to_vec(),
            mime: Some("image/png".to_string()),
            sha256: "abc123".to_string(),
        }
    }

    // --- should_skip_media tests ---

    #[test]
    fn should_skip_media_handles_skip_resolution() {
        let resolution = Some(ExportMediaAssetResolution::Skip("missing file".to_string()));
        let mut skipped_count = 0usize;
        let mut warnings = Vec::new();
        let mut processed = 0usize;

        assert!(should_skip_media(
            &resolution,
            &mut skipped_count,
            &mut warnings,
            &mut processed
        ));
        assert_eq!(skipped_count, 1);
        assert_eq!(warnings, vec!["missing file".to_string()]);
        assert_eq!(processed, 1);
    }

    #[test]
    fn should_skip_media_returns_false_for_non_skip_resolutions() {
        let mut skipped_count = 0usize;
        let mut warnings = Vec::new();
        let mut processed = 0usize;

        // None resolution
        assert!(!should_skip_media(
            &None,
            &mut skipped_count,
            &mut warnings,
            &mut processed
        ));
        // Include resolution
        let include = Some(ExportMediaAssetResolution::Include(make_test_asset()));
        assert!(!should_skip_media(
            &include,
            &mut skipped_count,
            &mut warnings,
            &mut processed
        ));

        assert_eq!(skipped_count, 0);
        assert!(warnings.is_empty());
        assert_eq!(processed, 0);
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
        assert_eq!(img.mime.as_deref(), Some("image/png"));
        assert_eq!(img.sha256, None);
        // media_map should contain exactly one entry
        assert_eq!(media_map.len(), 1);
    }

    #[test]
    fn resolve_media_for_collection_returns_none_for_non_include_resolutions() {
        let mut count = 0usize;
        let mut media_map = HashMap::new();

        // None resolution
        let result = resolve_media_for_collection(None, &mut count, &mut media_map);
        assert!(result.is_ok());
        assert!(result.unwrap().is_none());

        // Skip resolution
        let skip = Some(ExportMediaAssetResolution::Skip("skipped".to_string()));
        let result = resolve_media_for_collection(skip, &mut count, &mut media_map);
        assert!(result.is_ok());
        assert!(result.unwrap().is_none());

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

#[cfg(test)]
mod media_roundtrip_regression_tests {
    use super::*;
    #[test]
    fn exported_png_retains_extension_after_import() {
        let temp = tempfile::tempdir().unwrap();
        let mut png = std::io::Cursor::new(Vec::new());
        image::DynamicImage::new_rgba8(1, 1)
            .write_to(&mut png, image::ImageFormat::Png)
            .unwrap();
        let bytes = png.into_inner();
        let mut assets = HashMap::new();
        let exported = resolve_media_for_collection(
            Some(ExportMediaAssetResolution::Include(ExportMediaAsset {
                sha256: crate::data_exchange::hash_hex(&bytes),
                bytes: bytes.clone(),
                mime: Some("image/png".into()),
            })),
            &mut 0,
            &mut assets,
        )
        .unwrap()
        .unwrap();
        let manifest = serde_json::to_string(&exported).unwrap();
        let exported: ExportMedia = serde_json::from_str(&manifest).unwrap();
        let payload = serde_json::json!({
            "format":"press-insert", "version":2, "exported_at":1700000000,
            "app":{"name":"PressInsert","version":"0.2.29"},
            "libraries":[{"name":"Images","library_type":"custom","position":0,
                "created_at":1700000000,"updated_at":1700000000,
                "contents":[{"rapid_id":1,"content_type":"file","file":exported,
                    "is_starred":false,"position":0,"created_at":1700000000,"updated_at":1700000000}]}]
        }).to_string();
        let mut zip = ZipWriter::new(std::io::Cursor::new(Vec::new()));
        for (key, asset) in assets {
            zip.start_file(key, zip_file_options()).unwrap();
            zip.write_all(&asset.bytes).unwrap();
        }
        zip.start_file(EXPORT_BUNDLE_MANIFEST_FILE, zip_file_options())
            .unwrap();
        zip.write_all(payload.as_bytes()).unwrap();
        let zip_bytes = zip.finish().unwrap().into_inner();
        let encoded = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, zip_bytes);
        let normalized = crate::data_exchange::import::detect_and_normalize_import_input(
            None,
            Some("roundtrip.zip"),
            Some(&encoded),
        )
        .unwrap();
        crate::data_exchange::import::validate_payload(&normalized).unwrap();
        let decoded = normalized.libraries[0].contents[0].file.as_ref().unwrap();
        let path = crate::data_exchange::import::write_import_media(
            temp.path(),
            &decoded,
            &mut HashMap::new(),
            &mut Vec::new(),
        )
        .unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), bytes);
        eprintln!(
            "manifest={manifest}; imported_path={path}; mime={:?}",
            decoded.mime
        );
        assert_eq!(
            std::path::Path::new(&path).extension().unwrap(),
            "png",
            "A PNG exported by the app must remain a PNG on import"
        );
    }
}
