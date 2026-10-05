//! Media file path management for content records.
//!
//! This module handles collecting, validating, and cleaning up
//! media file paths (file_path, thumbnails) associated with content.

use crate::database::*;
use crate::error::PressInsertError;

// One desktop process owns media publication and reclamation. Nested repository
// operations share this guard. Production lock order: lifecycle -> pool -> SQL.
// Never carry the guard across await; export releases it before compression.
static MEDIA_LIFECYCLE: parking_lot::ReentrantMutex<()> = parking_lot::const_reentrant_mutex(());
pub(crate) fn lock_media_lifecycle() -> parking_lot::ReentrantMutexGuard<'static, ()> {
    MEDIA_LIFECYCLE.lock()
}

pub(super) fn insert_non_empty_path(set: &mut HashSet<String>, path: &Option<String>) {
    if let Some(p) = path {
        if !p.trim().is_empty() {
            set.insert(p.clone());
        }
    }
}

pub(super) fn collect_content_file_paths(content: &Content) -> HashSet<String> {
    let mut paths = HashSet::new();
    insert_non_empty_path(&mut paths, &content.file_path);
    insert_non_empty_path(&mut paths, &content.thumbnail_path);

    paths
}

// ponytail: was pub(super) + _app_data_dir param (never used) + returned canonical path (callers discarded it)
pub(super) fn validate_media_path(path: &str) -> Result<(), PressInsertError> {
    let path = path.trim();
    if path.is_empty() {
        return Err(PressInsertError::Validation {
            message: "Media path is empty".to_string(),
        });
    }

    let canonical_path = fs::canonicalize(path)?;
    if !fs::metadata(&canonical_path)?.is_file() {
        return Err(PressInsertError::Validation {
            message: "Path is not a file".to_string(),
        });
    }
    Ok(())
}

/// Validate media paths (file_path / thumbnail_path) for a content type.
/// Shared by create (via `validate_content_media_paths`) and update (via
/// `update_content_with_file_cleanup`).
pub(super) fn validate_media_paths_for_type(
    content_type: ContentType,
    file_path: &Option<String>,
    thumbnail_path: &Option<String>,
) -> Result<(), PressInsertError> {
    let path = match content_type {
        ContentType::File => file_path,
        ContentType::Url => thumbnail_path,
        _ => return Ok(()),
    };
    if let Some(path) = path {
        validate_media_path(path)?;
    }
    Ok(())
}

pub(super) fn validate_content_media_paths(
    input: &CreateContentInput,
) -> Result<(), PressInsertError> {
    match ContentType::parse(&input.content_type) {
        Ok(ct) => validate_media_paths_for_type(ct, &input.file_path, &input.thumbnail_path),
        // Invalid type caught later by create_content
        Err(_) => Ok(()),
    }
}

pub(in crate::database) fn remove_content_file_if_unreferenced(
    db: &Database,
    file_path: &str,
    app_data_dir: &Path,
) -> Result<(), String> {
    let _media = lock_media_lifecycle();
    let raw_path = file_path.trim();
    if raw_path.is_empty() {
        return Ok(());
    }

    let canonical_file_path = match fs::canonicalize(raw_path) {
        Ok(path) => path,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(err) => {
            return Err(format!(
                "Failed to resolve file path '{}': {}",
                raw_path, err
            ));
        }
    };

    // Only delete files materialized by the app (e.g. clipboard-pasted
    // screenshots in clipboard_media_files/). User's original files are outside
    // app_data_dir and are never touched.
    let canonical_app_data_dir =
        fs::canonicalize(app_data_dir).unwrap_or_else(|_| app_data_dir.to_path_buf());
    if !canonical_file_path.starts_with(&canonical_app_data_dir) {
        // File is outside app data directory, don't delete it
        return Ok(());
    }

    if db
        .has_references_to_file_path_except_content(&canonical_file_path, None)
        .map_err(|e| e.to_string())?
    {
        return Ok(());
    }

    #[cfg(test)]
    BEFORE_MEDIA_UNLINK.with(|hook| {
        if let Some(hook) = hook.borrow_mut().take() {
            hook();
        }
    });

    #[cfg(test)]
    if FAIL_MEDIA_UNLINK.with(|flag| flag.get()) {
        return Err("Injected media cleanup failure".into());
    }
    match fs::remove_file(&canonical_file_path) {
        Ok(_) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(format!(
            "Failed to remove unreferenced content file '{}': {}",
            canonical_file_path.display(),
            err
        )),
    }
}

pub(crate) fn queue_media_cleanup(
    conn: &Connection,
    paths: impl IntoIterator<Item = String>,
) -> SqliteResult<()> {
    for path in paths {
        conn.execute(
            "INSERT OR IGNORE INTO pending_media_cleanup (path) VALUES (?1)",
            params![path],
        )?;
    }
    Ok(())
}

impl Database {
    pub(crate) fn retry_pending_media_cleanup(
        &self,
        app_data_dir: &Path,
    ) -> Result<(), PressInsertError> {
        let _media = lock_media_lifecycle();
        let paths = self
            .conn
            .prepare("SELECT path FROM pending_media_cleanup")?
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<SqliteResult<Vec<_>>>()?;
        for path in paths {
            match remove_content_file_if_unreferenced(self, &path, app_data_dir) {
                Ok(()) => {
                    self.conn.execute(
                        "DELETE FROM pending_media_cleanup WHERE path = ?1",
                        params![path],
                    )?;
                }
                Err(error) => tracing::warn!(error = %error, "Media cleanup remains pending"),
            }
        }
        Ok(())
    }

    pub(super) fn has_references_to_file_path_except_content(
        &self,
        target_path: &Path,
        excluded_content_id: Option<i64>,
    ) -> SqliteResult<bool> {
        let target_key = crate::file_utils::normalize_path_key(target_path);

        let mut stmt = self.conn.prepare(
            "SELECT id, file_path, thumbnail_path
             FROM contents
             WHERE file_path IS NOT NULL OR thumbnail_path IS NOT NULL",
        )?;

        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, Option<String>>(2)?,
            ))
        })?;

        for row in rows {
            let (content_id, file_path, thumbnail_path) = row?;
            if excluded_content_id.is_some_and(|id| id == content_id) {
                continue;
            }
            if Self::path_matches(&target_key, &file_path)
                || Self::path_matches(&target_key, &thumbnail_path)
            {
                return Ok(true);
            }
        }

        Ok(false)
    }

    fn path_matches(target_key: &str, path_option: &Option<String>) -> bool {
        path_option.as_deref().is_some_and(|value| {
            crate::file_utils::normalize_path_key(Path::new(value)) == target_key
        })
    }

    pub(in crate::database) fn collect_library_file_paths(
        &self,
        library_id: i64,
    ) -> SqliteResult<HashSet<String>> {
        let mut paths = HashSet::new();
        let mut stmt = self.conn.prepare(
            "SELECT file_path, thumbnail_path
             FROM contents
             WHERE library_id = ?1
               AND (file_path IS NOT NULL OR thumbnail_path IS NOT NULL)",
        )?;
        let rows = stmt.query_map(params![library_id], |row| {
            Ok((
                row.get::<_, Option<String>>(0)?,
                row.get::<_, Option<String>>(1)?,
            ))
        })?;

        for row in rows {
            let (file_path, thumbnail_path) = row?;
            insert_non_empty_path(&mut paths, &file_path);
            insert_non_empty_path(&mut paths, &thumbnail_path);
        }

        Ok(paths)
    }

    pub(in crate::database) fn cleanup_candidate_file_paths(
        &self,
        target_id: i64,
        operation: &str,
        candidate_paths: HashSet<String>,
        app_data_dir: &Path,
    ) {
        if let Err(error) = queue_media_cleanup(&self.conn, candidate_paths) {
            tracing::error!(operation, content_id = target_id, error = %error, "Failed to retain media cleanup candidates");
            return;
        }
        if let Err(error) = self.retry_pending_media_cleanup(app_data_dir) {
            tracing::error!(operation, content_id = target_id, error = %error, "Failed to retry media cleanup");
        }
    }

    /// Remove a file if no content record references it.
    ///
    /// Intended for service-layer callers that need to clean up an orphaned
    /// file (e.g. a clipboard media file written to disk before a dedup check
    /// discovered an existing record with a different path).
    pub(crate) fn cleanup_unreferenced_file(&self, file_path: &str, app_data_dir: &Path) {
        self.cleanup_candidate_file_paths(
            0,
            "cleanup_unreferenced_file",
            HashSet::from([file_path.to_string()]),
            app_data_dir,
        );
    }
}

#[cfg(test)]
thread_local! { static FAIL_MEDIA_UNLINK: std::cell::Cell<bool> = const { std::cell::Cell::new(false) }; static BEFORE_MEDIA_UNLINK: std::cell::RefCell<Option<Box<dyn FnOnce()>>> = const { std::cell::RefCell::new(None) }; }

#[cfg(test)]
mod lifecycle_tests {
    use super::*;
    use std::sync::{mpsc, Arc, Barrier};
    use std::time::Duration;

    #[test]
    fn concurrent_last_reference_cleanup_and_new_publication_never_dangle() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("owned.png");
        fs::write(&path, b"owned-media").unwrap();
        let mut databases =
            crate::database::db::test_file_databases(&dir.path().join("db.sqlite"), 2);
        let cleaner = databases.remove(0);
        let creator = databases.remove(0);
        let library = creator
            .create_library(
                CreateLibraryInput {
                    name: "Files".into(),
                    library_type: LibraryType::Custom,
                },
                false,
            )
            .unwrap();
        let barrier = Arc::new(Barrier::new(2));
        let cleanup_barrier = barrier.clone();
        let (release_tx, release_rx) = mpsc::channel();
        let root = dir.path().to_path_buf();
        let cleanup_path = path.clone();
        let cleanup = std::thread::spawn(move || {
            BEFORE_MEDIA_UNLINK.with(|hook| {
                *hook.borrow_mut() = Some(Box::new(move || {
                    cleanup_barrier.wait();
                    release_rx.recv().unwrap();
                }))
            });
            remove_content_file_if_unreferenced(&cleaner, cleanup_path.to_str().unwrap(), &root)
                .unwrap();
        });
        barrier.wait();
        let (published_tx, published_rx) = mpsc::channel();
        let publish_path = path.clone();
        let publish = std::thread::spawn(move || {
            let result = creator.create_content(CreateContentInput {
                library_id: library.id,
                content_type: "file".into(),
                text_value: None,
                file_path: Some(publish_path.to_string_lossy().into_owned()),
                note_text: None,
                url_value: None,
                thumbnail_path: None,
                rapid_alias: None,
            });
            let succeeded = result.is_ok();
            published_tx.send(succeeded).unwrap();
            succeeded
        });
        // Without lifecycle ownership the INSERT completes while unlink is paused.
        // With ownership publication waits, then rejects the removed file.
        let early = published_rx.recv_timeout(Duration::from_millis(100)).ok();
        release_tx.send(()).unwrap();
        cleanup.join().unwrap();
        let succeeded = publish.join().unwrap();
        assert!(
            !succeeded || path.exists(),
            "a committed media reference must remain readable; early={early:?}"
        );
    }
    #[test]
    fn failed_cleanup_survives_restart_and_retries_without_deleting_published_or_original_files() {
        let root = tempfile::tempdir().unwrap();
        let external = tempfile::tempdir().unwrap();
        let owned = root.path().join("owned.png");
        let original = external.path().join("original.png");
        fs::write(&owned, b"owned").unwrap();
        fs::write(&original, b"original").unwrap();
        let db_path = root.path().join("db.sqlite");
        let mut dbs = crate::database::db::test_file_databases(&db_path, 2);
        let db = dbs.remove(0);
        FAIL_MEDIA_UNLINK.with(|flag| flag.set(true));
        db.cleanup_candidate_file_paths(
            0,
            "test",
            HashSet::from([
                owned.to_string_lossy().into_owned(),
                original.to_string_lossy().into_owned(),
            ]),
            root.path(),
        );
        FAIL_MEDIA_UNLINK.with(|flag| flag.set(false));
        assert!(owned.exists());
        assert!(original.exists());
        drop(db);
        drop(dbs);
        let db = crate::database::db::test_file_databases(&db_path, 2).remove(0);
        db.retry_pending_media_cleanup(root.path()).unwrap();
        assert!(!owned.exists());
        assert!(original.exists());
        assert_eq!(
            db.conn
                .query_row("SELECT COUNT(*) FROM pending_media_cleanup", [], |row| row
                    .get::<_, i64>(
                    0
                ))
                .unwrap(),
            0
        );
        fs::write(&owned, b"published").unwrap();
        let library = db
            .create_library(
                CreateLibraryInput {
                    name: "Files".into(),
                    library_type: LibraryType::Custom,
                },
                false,
            )
            .unwrap();
        let content = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "file".into(),
                text_value: None,
                file_path: Some(owned.to_string_lossy().into_owned()),
                note_text: None,
                url_value: None,
                thumbnail_path: None,
                rapid_alias: None,
            })
            .unwrap();
        queue_media_cleanup(&db.conn, [owned.to_string_lossy().into_owned()]).unwrap();
        db.retry_pending_media_cleanup(root.path()).unwrap();
        assert!(owned.exists());
        db.conn.execute_batch("CREATE TRIGGER reject_delete BEFORE DELETE ON contents BEGIN SELECT RAISE(ABORT, 'test transaction failure'); END;").unwrap();
        assert!(db
            .delete_content_with_file_cleanup(content.id, root.path())
            .is_err());
        assert!(owned.exists());
        assert!(db.get_content(content.id).is_ok());
        db.conn.execute_batch("DROP TRIGGER reject_delete").unwrap();
        db.delete_content_with_file_cleanup(content.id, root.path())
            .unwrap();
        assert!(!owned.exists());
    }

    #[test]
    fn committed_export_snapshot_keeps_owned_media_readable_during_concurrent_deletion() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("owned.png");
        fs::write(&path, b"exported-media").unwrap();
        let mut dbs =
            crate::database::db::test_file_databases(&root.path().join("export.sqlite"), 2);
        let reader = dbs.remove(0);
        let writer = dbs.remove(0);
        let library = reader
            .create_library(
                CreateLibraryInput {
                    name: "Export".into(),
                    library_type: LibraryType::Custom,
                },
                false,
            )
            .unwrap();
        let content = reader
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "file".into(),
                text_value: None,
                file_path: Some(path.to_string_lossy().into_owned()),
                note_text: None,
                url_value: None,
                thumbnail_path: None,
                rapid_alias: None,
            })
            .unwrap();
        let barrier = Arc::new(Barrier::new(2));
        let capture_barrier = barrier.clone();
        let captured = std::thread::spawn(move || {
            let guard = lock_media_lifecycle();
            let metadata = reader.custom_export_snapshot().unwrap();
            capture_barrier.wait();
            std::thread::sleep(Duration::from_millis(100));
            let bytes = crate::file_utils::read_file_bounded(
                Path::new(metadata[0].1[0].file_path.as_ref().unwrap()),
                1024,
            )
            .unwrap();
            drop(guard);
            (metadata, bytes)
        });
        barrier.wait();
        let dir = root.path().to_path_buf();
        let deleted = std::thread::spawn(move || {
            writer
                .delete_content_with_file_cleanup(content.id, &dir)
                .unwrap()
        });
        let (metadata, bytes) = captured.join().unwrap();
        deleted.join().unwrap();
        assert_eq!(metadata[0].1.len(), 1);
        assert_eq!(bytes, b"exported-media");
        assert!(!path.exists());
    }
}
