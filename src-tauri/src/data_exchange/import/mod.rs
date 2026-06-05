use chrono::Utc;
use rusqlite::{params, OptionalExtension};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use tauri::AppHandle;

use crate::database::ContentType;

use super::{
    db::open_db_connection, events::emit_progress, export::build_content_fingerprint,
    ContentMediaPaths, ExistingFingerprintRecord, FileHashCache, ImportCounters, ImportMode,
    InsertContentRowMeta, NormalizedContent, NormalizedImage, NormalizedPayload, PayloadStats,
    IMPORT_IMAGE_FULL_SWEEP_THRESHOLD,
};

mod db_ops;
mod decode;
mod media_fs;
mod normalize;
mod validate;

pub(in crate::data_exchange) use db_ops::*;
pub(in crate::data_exchange) use media_fs::*;
pub(in crate::data_exchange) use normalize::*;
pub(in crate::data_exchange) use validate::*;

fn resolve_media_path_for_type(
    media: &NormalizedImage,
    existing_path: Option<&str>,
    import_image_dir: &Path,
    hash_cache: &mut FileHashCache,
    image_path_cache: &mut HashMap<String, String>,
    written_files: &mut Vec<PathBuf>,
    stale_candidates: &mut HashSet<String>,
) -> Result<String, String> {
    if let Some(path) = existing_path {
        if should_reuse_existing_path_for_import_media(hash_cache, path, media, import_image_dir) {
            return Ok(path.to_string());
        }
        stale_candidates.insert(path.to_string());
    }
    write_import_image(import_image_dir, media, image_path_cache, written_files)
}

fn resolve_content_media_paths(
    content: &NormalizedContent,
    existing_paths: Option<&ContentMediaPaths>,
    import_image_dir: Option<&Path>,
    hash_cache: &mut FileHashCache,
    image_path_cache: &mut HashMap<String, String>,
    written_files: &mut Vec<PathBuf>,
    stale_candidates: &mut HashSet<String>,
) -> Result<ContentMediaPaths, String> {
    let image_dir =
        || import_image_dir.ok_or_else(|| "Import image directory is unavailable".to_string());

    let image_path = if content.content_type == ContentType::Image {
        let image = content
            .image
            .as_ref()
            .ok_or_else(|| "Image payload missing for import content".to_string())?;
        Some(resolve_media_path_for_type(
            image,
            existing_paths.and_then(|p| p.image_path.as_deref()),
            image_dir()?,
            hash_cache,
            image_path_cache,
            written_files,
            stale_candidates,
        )?)
    } else {
        None
    };

    let video_path = if content.content_type == ContentType::Video {
        let video = content
            .video
            .as_ref()
            .ok_or_else(|| "Video payload missing for import content".to_string())?;
        Some(resolve_media_path_for_type(
            video,
            existing_paths.and_then(|p| p.video_path.as_deref()),
            image_dir()?,
            hash_cache,
            image_path_cache,
            written_files,
            stale_candidates,
        )?)
    } else {
        None
    };

    let audio_path = if content.content_type == ContentType::Audio {
        let audio = content
            .audio
            .as_ref()
            .ok_or_else(|| "Audio payload missing for import content".to_string())?;
        Some(resolve_media_path_for_type(
            audio,
            existing_paths.and_then(|p| p.audio_path.as_deref()),
            image_dir()?,
            hash_cache,
            image_path_cache,
            written_files,
            stale_candidates,
        )?)
    } else {
        None
    };

    let thumbnail_path = if content.content_type == ContentType::Url {
        content.thumbnail_path.as_deref().and_then(|path| {
            import_image_dir
                .and_then(|dir| resolve_allowed_restore_path(path, dir))
                .filter(|resolved| resolved.exists())
                .map(|resolved| resolved.to_string_lossy().to_string())
        })
    } else {
        None
    };

    Ok(ContentMediaPaths {
        image_path,
        video_path,
        audio_path,
        thumbnail_path,
    })
}

pub(in crate::data_exchange) fn run_import(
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
    let import_image_dir = if stats.image_count > 0
        || stats.video_count > 0
        || stats.audio_count > 0
        || stats.content_count > 0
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
                fingerprints = load_existing_fingerprints(&tx, library_id, &mut file_hash_cache)?;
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
                        let media_paths = resolve_content_media_paths(
                            content,
                            Some(&existing.paths),
                            import_image_dir.as_deref(),
                            &mut file_hash_cache,
                            &mut image_path_cache,
                            &mut written_files,
                            &mut stale_image_candidates,
                        )?;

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
                                    media_paths.image_path
                                } else {
                                    None
                                },
                                if content.content_type == ContentType::Video {
                                    media_paths.video_path
                                } else {
                                    None
                                },
                                if content.content_type == ContentType::Audio {
                                    media_paths.audio_path
                                } else {
                                    None
                                },
                                if content.content_type.is_text() || content.content_type.is_media()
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
                                existing.id,
                            ],
                        )
                        .map_err(|e| format!("Failed to update existing content: {}", e))?;

                        counters.contents_updated += 1;
                    } else {
                        let media_paths = resolve_content_media_paths(
                            content,
                            None,
                            import_image_dir.as_deref(),
                            &mut file_hash_cache,
                            &mut image_path_cache,
                            &mut written_files,
                            &mut stale_image_candidates,
                        )?;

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
                            media_paths,
                        )?;

                        next_rapid_id += 1;
                        next_position += 1;
                        counters.contents_added += 1;
                    }
                } else {
                    let media_paths = resolve_content_media_paths(
                        content,
                        None,
                        import_image_dir.as_deref(),
                        &mut file_hash_cache,
                        &mut image_path_cache,
                        &mut written_files,
                        &mut stale_image_candidates,
                    )?;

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
                        media_paths,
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
