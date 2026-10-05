use chrono::Utc;
use rusqlite::{params, OptionalExtension};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use tauri::AppHandle;

use crate::database::ContentType;

use super::{
    events::emit_progress, export::build_content_fingerprint, ContentMediaPaths, FileHashCache,
    ImportCounters, ImportMode, InsertContentRowMeta, NormalizedContent, NormalizedPayload,
    PayloadStats, IMPORT_MEDIA_FULL_SWEEP_THRESHOLD,
};

mod db_ops;
mod decode;
#[cfg(test)]
pub(in crate::data_exchange) use decode::*;

mod media_fs;
mod normalize;
mod validate;

use crate::ErrorContext;
pub(in crate::data_exchange) use db_ops::*;
pub(in crate::data_exchange) use media_fs::*;
pub(in crate::data_exchange) use normalize::*;
pub(in crate::data_exchange) use validate::*;

fn resolve_content_media_paths(
    content: &NormalizedContent,
    import_media_dir: Option<&Path>,
    media_path_cache: &mut HashMap<String, String>,
    written_files: &mut Vec<PathBuf>,
) -> Result<ContentMediaPaths, String> {
    let media_dir =
        || import_media_dir.ok_or_else(|| "Import media directory is unavailable".to_string());

    let file_path = if content.content_type == ContentType::File {
        let file = content
            .file
            .as_ref()
            .ok_or_else(|| "File payload missing for import content".to_string())?;
        Some(write_import_media(
            media_dir()?,
            file,
            media_path_cache,
            written_files,
        )?)
    } else {
        None
    };

    // ponytail: thumbnail_path serves both URL (page screenshot) and file/video (first-frame JPEG)
    let (thumbnail_path, thumbnail_fingerprint) =
        if matches!(content.content_type, ContentType::Url | ContentType::File) {
            if let Some(thumb) = content.thumbnail.as_ref() {
                // NormalizedMedia already carries sha256 of the thumbnail bytes —
                // reuse it as thumbnail_fingerprint (no re-hash needed).
                let path =
                    write_import_media(media_dir()?, thumb, media_path_cache, written_files)?;
                (Some(path), Some(thumb.sha256.clone()))
            } else {
                // Restore-path import: thumbnail file already on disk, no bytes
                // to hash. Leave fingerprint NULL — user can refresh to backfill.
                let path = content.thumbnail_path.as_deref().and_then(|path| {
                    resolve_allowed_restore_path(path)
                        .filter(|resolved| resolved.exists())
                        .map(|resolved| resolved.to_string_lossy().to_string())
                });
                (path, None)
            }
        } else {
            (None, None)
        };

    Ok(ContentMediaPaths {
        file_path,
        thumbnail_path,
        thumbnail_fingerprint,
    })
}

pub(in crate::data_exchange) fn run_import(
    app_handle: &AppHandle,
    payload: &NormalizedPayload,
    mode: ImportMode,
    stats: &PayloadStats,
) -> Result<ImportCounters, String> {
    crate::services::execute_import(app_handle, |conn| {
    let tx = conn
        .unchecked_transaction()
        .context("Failed to start import transaction")?;

    let mut counters = ImportCounters::default();
    let mut processed_contents = 0usize;
    let mut written_files: Vec<PathBuf> = Vec::new();
    let mut media_path_cache: HashMap<String, String> = HashMap::new();
    let mut file_hash_cache = FileHashCache::default();
    let mut stale_media_candidates: HashSet<String> = HashSet::new();
    let import_media_dir = if stats.content_count > 0 {
        Some(ensure_import_media_dir(app_handle)?)
    } else {
        None
    };

    let mut libraries = payload.libraries.clone();
    libraries.sort_by_key(|library| library.position);

    let import_result: Result<(), String> = (|| {
        if matches!(mode, ImportMode::Overwrite) {
            stale_media_candidates.extend(collect_custom_library_file_paths(&tx)?);
            tx.execute(
                "DELETE FROM contents WHERE library_id IN (
                    SELECT id FROM libraries WHERE library_type = 'custom'
                )",
                [],
            )
            .context("Failed to clear custom contents")?;

            tx.execute("DELETE FROM libraries WHERE library_type = 'custom'", [])
                .context("Failed to clear custom libraries")?;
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
                    .context(format!("Failed to query custom library '{}'", library_name))?;

                if let Some(value) = existing_id {
                    value
                } else {
                    let next_position: i64 = tx
                        .query_row(
                            "SELECT COALESCE(MAX(position), -1) + 1 FROM libraries",
                            [],
                            |row| row.get(0),
                        )
                        .context("Failed to determine next library position")?;

                    tx.execute(
                        "INSERT INTO libraries (name, library_type, position, created_at, updated_at)
                         VALUES (?1, 'custom', ?2, ?3, ?4)",
                        params![library_name, next_position, now, now],
                    )
                    .context(format!("Failed to create custom library '{}'", library_name))?;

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
                .context("Failed to get next rapid_id")?;

            let mut next_position: i64 = tx
                .query_row(
                    "SELECT COALESCE(MAX(position), -1) + 1 FROM contents WHERE library_id = ?1",
                    params![library_id],
                    |row| row.get(0),
                )
                .context("Failed to get next content position")?;

            let mut fingerprints: HashSet<String> = HashSet::new();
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

                if matches!(mode, ImportMode::Incremental) && fingerprints.contains(&fingerprint) {
                    // fingerprint 匹配意味着核心字段（text/file/url + note + tags）
                    // 已与本地一致；按设计不覆盖本地 is_starred 与 position。
                    counters.contents_skipped += 1;
                    processed_contents += 1;
                    emit_progress(
                        app_handle,
                        "import",
                        "apply",
                        processed_contents,
                        stats.content_count.max(1),
                        format!(
                            "Skipping existing content {} of {}",
                            processed_contents,
                            stats.content_count.max(1)
                        ),
                    );
                    continue;
                }

                let media_paths = resolve_content_media_paths(
                    content,
                    import_media_dir.as_deref(),
                    &mut media_path_cache,
                    &mut written_files,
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
        cleanup_written_files(conn, &written_files);
        return Err(error);
    }

    if let Err(error) = tx.commit() {
        cleanup_written_files(conn, &written_files);
        return Err(format!("Failed to commit import transaction: {error}"));
    }

    let should_full_sweep = matches!(mode, ImportMode::Overwrite)
        || stale_media_candidates.len() > IMPORT_MEDIA_FULL_SWEEP_THRESHOLD;
    let cleanup_result = if should_full_sweep {
        cleanup_unreferenced_imported_media_files(app_handle, conn)
    } else {
        cleanup_candidate_imported_media_files(app_handle, conn, &stale_media_candidates)
    };
    if let Err(error) = cleanup_result {
        tracing::error!(error = %error, "Failed to clean up unreferenced imported media");
    }

    Ok(counters)
    })
    .map_err(|e| e.to_string())
}
