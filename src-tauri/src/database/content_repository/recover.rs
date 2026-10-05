//! Find-lost-files recovery: relink content records whose on-disk file no longer
//! exists by scanning directories and matching a stored fingerprint + extension.
//!
//! Two loss kinds are covered:
//! - **`file_path`** (`content_type = 'file'`): matched by `content_fingerprint`.
//! - **`thumbnail_path`** (`content_type = 'url'`): matched by `thumbnail_fingerprint`
//!   (sha256 of the thumbnail bytes, populated by `update_content_thumbnail`).
//!
//! A file is "lost" when its stored path doesn't exist on disk (file was
//! moved, renamed, or deleted externally). Recovery scans candidate directories
//! for files whose sha256 hash + extension both match a lost content record,
//! then updates the path column to point at the rediscovered file. The
//! fingerprint is preserved (file content hasn't changed).
//!
//! Two fingerprint formats are supported:
//! - **Raw file hash** (clipboard captures and new imports): `sha256(raw_bytes)`.
//! - **Legacy import**: `sha256("file|{sha256(bytes)}|{note}|{tags}")`
//!   — a composite recovery hash retained for compatibility with existing rows.
//!   The `note` and `tags` parts are pre-extracted from the DB row so the
//!   composite can be reconstructed during matching.
//!
//! User-created file contents and FilePath clipboard references also store
//! `sha256(raw_bytes)` (backfilled by `mutations::create_content` and
//! `persistence::save_content_static` respectively).

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::AppHandle;

use crate::database::{with_database, ContentId, Database};
use crate::error::PressInsertError;

/// A file content record whose `file_path` no longer exists on disk.
///
/// `note_trimmed` and `tags_joined` are pre-computed for import-format
/// fingerprint reconstruction (see module docs).
#[derive(Debug, Clone)]
struct LostFileContent {
    id: ContentId,
    fingerprint: String,
    /// Extension extracted from the stored `file_path` (lowercase, no dot).
    extension: String,
    /// `note_text` trimmed (empty string if NULL) — used for import fingerprint.
    note_trimmed: String,
    /// Tags normalized + joined by "," (empty string if no tags) — used for import fingerprint.
    tags_joined: String,
    /// Which column to relink when a match is found.
    target: LostTarget,
}

/// Which path column of a content row is lost and needs relinking.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum LostTarget {
    /// `file_path` for `content_type = 'file'` — relink via `file_path`.
    FilePath,
    /// `thumbnail_path` for `content_type = 'url'` — relink via `thumbnail_path`.
    ThumbnailPath,
}

/// Input for the find-lost-files command.
#[derive(Debug, Deserialize)]
pub struct FindLostFilesInput {
    /// Directories to scan. When `None` or empty, platform-default directories
    /// (~/Downloads, ~/Desktop, ~/Documents, ~/Pictures) plus the app's internal
    /// media dirs (`page_thumbnails`, `clipboard_media_files`, `imported_media_files`)
    /// are used. Max 5.
    #[serde(default)]
    pub scan_directories: Option<Vec<String>>,
}

/// Result of a find-lost-files scan.
#[derive(Debug, Serialize)]
pub struct FindLostFilesResult {
    /// Total lost file contents found before scanning.
    pub lost_count: usize,
    /// How many were successfully relinked.
    pub found_count: usize,
    /// Directories that were actually scanned (resolved, existing dirs only).
    pub scanned_directories: Vec<String>,
}

impl Database {
    /// Return all file-type contents that have a `content_fingerprint` but whose
    /// `file_path` no longer exists on disk, plus URL-type contents whose
    /// `thumbnail_path` no longer exists on disk (matched by `thumbnail_fingerprint`).
    ///
    /// `note_text` and `tags` are also fetched so the import-format fingerprint
    /// (`sha256("file|{sha256(bytes)}|{note}|{tags}")`) can be reconstructed
    /// during matching.
    fn get_lost_file_contents(&self) -> rusqlite::Result<Vec<LostFileContent>> {
        let mut lost = Vec::new();

        // 1. file_path losses (content_type = 'file')
        let mut stmt = self.conn.prepare(
            "SELECT id, content_fingerprint, file_path, note_text, tags
             FROM contents
             WHERE content_type = 'file'
               AND content_fingerprint IS NOT NULL
               AND file_path IS NOT NULL",
        )?;

        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, Option<String>>(4)?,
            ))
        })?;

        for row in rows {
            let (id, fingerprint, file_path, note_text, tags_json) = row?;
            // ponytail: filesystem check in Rust — SQLite can't probe disk
            if !Path::new(&file_path).exists() {
                let extension = Path::new(&file_path)
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|s| s.to_lowercase())
                    .unwrap_or_default();
                // Pre-compute note + tags parts for import-format fingerprint
                let note_trimmed = note_text.unwrap_or_default();
                let tags_joined = parse_tags_for_fingerprint(tags_json.as_deref());
                lost.push(LostFileContent {
                    id,
                    fingerprint,
                    extension,
                    note_trimmed,
                    tags_joined,
                    target: LostTarget::FilePath,
                });
            }
        }

        // 2. thumbnail_path losses (any content_type with a thumbnail) —
        // matched by thumbnail_fingerprint (sha256 of thumbnail bytes).
        // Covers URL page screenshots AND File/video first-frame JPEGs.
        let mut stmt = self.conn.prepare(
            "SELECT id, thumbnail_fingerprint, thumbnail_path
             FROM contents
             WHERE thumbnail_fingerprint IS NOT NULL
               AND thumbnail_path IS NOT NULL",
        )?;

        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })?;

        for row in rows {
            let (id, fingerprint, thumbnail_path) = row?;
            if !Path::new(&thumbnail_path).exists() {
                let extension = Path::new(&thumbnail_path)
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|s| s.to_lowercase())
                    .unwrap_or_default();
                // Thumbnails use Format 1 (raw sha256) — no note/tags composite.
                lost.push(LostFileContent {
                    id,
                    fingerprint,
                    extension,
                    note_trimmed: String::new(),
                    tags_joined: String::new(),
                    target: LostTarget::ThumbnailPath,
                });
            }
        }

        Ok(lost)
    }

    /// Update `file_path` or `thumbnail_path` for a content record without
    /// clearing `content_fingerprint` / `thumbnail_fingerprint`. Used by recovery
    /// — the file content hasn't changed, only its location.
    fn relink_content_path(
        &self,
        id: ContentId,
        target: LostTarget,
        new_path: &str,
    ) -> rusqlite::Result<()> {
        let _media = super::media::lock_media_lifecycle();
        super::media::validate_media_path(new_path)
            .map_err(|error| rusqlite::Error::InvalidParameterName(error.to_string()))?;
        let sql = match target {
            LostTarget::FilePath => {
                "UPDATE contents SET file_path = ?1, updated_at = ?2 WHERE id = ?3"
            }
            LostTarget::ThumbnailPath => {
                "UPDATE contents SET thumbnail_path = ?1, updated_at = ?2 WHERE id = ?3"
            }
        };
        self.conn.execute(
            sql,
            rusqlite::params![new_path, chrono::Utc::now().timestamp(), id],
        )?;
        Ok(())
    }
}

/// App-internal media subdirs scanned by default but hidden from the UI result:
/// lost files often resurface here after moves/renames within app data.
const SILENT_SCAN_DIR_NAMES: [&str; 3] = [
    crate::database::PAGE_THUMBNAILS_DIR_NAME,
    crate::clipboard::content::CLIPBOARD_MEDIA_FILES_DIR,
    // ponytail: inlined literal — `IMPORTED_MEDIA_FILES_DIR_NAME` is `pub(super)` in
    // `data_exchange::constants`, unreachable here. Dir name is a disk contract.
    "imported_media_files",
];

/// Platform-default scan directories: ~/Downloads, ~/Desktop, ~/Documents,
/// ~/Pictures, plus the app's internal media dirs (`page_thumbnails`,
/// `clipboard_media_files`, `imported_media_files`). The internal dirs are scanned
/// silently — excluded from the result's `scanned_directories` so they don't
/// surface in the UI.
fn default_scan_dirs(app_data_dir: &Path) -> Vec<PathBuf> {
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"));
    let mut dirs = Vec::new();
    if let Some(home) = home {
        let home = PathBuf::from(home);
        for d in ["Downloads", "Desktop", "Documents", "Pictures"] {
            let p = home.join(d);
            if p.is_dir() {
                dirs.push(p);
            }
        }
    }
    // ponytail: app-internal media dirs scanned silently — not surfaced in UI.
    for d in SILENT_SCAN_DIR_NAMES {
        let p = app_data_dir.join(d);
        if p.is_dir() {
            dirs.push(p);
        }
    }
    dirs
}

/// Parse `tags` JSON from the DB and normalize+join for fingerprint matching.
/// Mirrors `data_exchange::helpers::parse_db_tags` (normalize_tags + join ",").
fn parse_tags_for_fingerprint(tags_json: Option<&str>) -> String {
    let parsed = tags_json
        .and_then(|v| serde_json::from_str::<Vec<String>>(v).ok())
        .unwrap_or_default();
    crate::database::normalize_tags(&parsed).tags.join(",")
}

/// Check if a scanned file's content hash matches a lost content's fingerprint.
///
/// Two formats are tried (see module docs):
/// 1. Raw file hash: `fingerprint == sha256(raw_bytes)`
/// 2. Legacy import: `fingerprint == sha256("file|{sha256(raw_bytes)}|{note}|{tags}")`
fn matches_fingerprint(candidate: &LostFileContent, file_hash: &str) -> bool {
    // Format 1: fingerprint is the raw file hash
    if candidate.fingerprint == file_hash {
        return true;
    }
    // Format 2: legacy import — composite hash
    let composite = format!(
        "file|{file_hash}|{}|{}",
        candidate.note_trimmed, candidate.tags_joined
    );
    candidate.fingerprint == format!("{:x}", Sha256::digest(composite.as_bytes()))
}

/// Recursively walk `dir`, hashing files whose extension appears in `ext_map`.
/// Matched content IDs, their new paths, and relink targets are collected into `found`.
///
/// ponytail: std::fs::read_dir recursion (no walkdir dep). Symlinks are skipped
/// to avoid cycles. Extension pre-filter avoids hashing irrelevant files.
fn walk_dir(
    dir: &Path,
    ext_map: &mut HashMap<String, Vec<LostFileContent>>,
    found: &mut Vec<(i64, LostTarget, String)>,
) {
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(_) => return,
    };
    for entry in entries.flatten() {
        let path = entry.path();
        // ponytail: symlink_metadata to detect symlinks without following them
        let meta = match std::fs::symlink_metadata(&path) {
            Ok(m) => m,
            Err(_) => continue,
        };
        if meta.is_symlink() {
            continue;
        }
        if meta.is_dir() {
            walk_dir(&path, ext_map, found);
        } else if meta.is_file() {
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_lowercase())
                .unwrap_or_default();
            let candidates = match ext_map.get_mut(&ext) {
                Some(c) if !c.is_empty() => c,
                _ => continue,
            };
            let file_hash = match crate::file_utils::sha256_file(&path) {
                Ok(d) => d,
                Err(_) => continue,
            };
            let path_str = path.to_string_lossy().to_string();
            // ponytail: retain unmatched, collect matched — single pass via swap_remove
            let mut i = 0;
            while i < candidates.len() {
                if matches_fingerprint(&candidates[i], &file_hash) {
                    found.push((candidates[i].id, candidates[i].target, path_str.clone()));
                    candidates.swap_remove(i);
                } else {
                    i += 1;
                }
            }
        }
    }
}

/// Async orchestrator: find lost file contents, scan directories, relink matches.
pub fn find_lost_files(
    app_handle: AppHandle,
    input: FindLostFilesInput,
) -> Result<FindLostFilesResult, PressInsertError> {
    let app_data_dir = crate::database::app_data_dir(&app_handle)?;

    // Resolve scan directories
    let dirs: Vec<PathBuf> = input
        .scan_directories
        .map(|d| d.into_iter().take(5).map(PathBuf::from).collect())
        .unwrap_or_else(|| default_scan_dirs(&app_data_dir));

    // Filter to existing directories, dedup
    let scan_dirs: Vec<PathBuf> = {
        let mut seen = std::collections::HashSet::new();
        dirs.into_iter()
            .filter(|p| p.is_dir())
            .filter(|p| seen.insert(p.clone()))
            .collect()
    };
    // ponytail: hide app-internal silent dirs from the reported list so they
    // don't surface in the frontend text.
    let silent_dirs: std::collections::HashSet<PathBuf> = SILENT_SCAN_DIR_NAMES
        .iter()
        .map(|d| app_data_dir.join(d))
        .collect();
    let scanned_directories = scan_dirs
        .iter()
        .filter(|p| !silent_dirs.contains(*p))
        .map(|p| p.to_string_lossy().to_string())
        .collect();

    // 1. Query lost file contents
    let lost_contents = with_database(&app_handle, |db| {
        db.get_lost_file_contents()
            .map_err(PressInsertError::Database)
    })?;

    let lost_count = lost_contents.len();
    if lost_count == 0 || scan_dirs.is_empty() {
        return Ok(FindLostFilesResult {
            lost_count,
            found_count: 0,
            scanned_directories,
        });
    }

    // 2. Build extension → [LostFileContent] map
    let mut ext_map: HashMap<String, Vec<LostFileContent>> = HashMap::new();
    for lost in lost_contents {
        ext_map
            .entry(lost.extension.clone())
            .or_default()
            .push(lost);
    }

    // 3. Walk directories, collect matches
    let mut found: Vec<(i64, LostTarget, String)> = Vec::new();
    for dir in &scan_dirs {
        if ext_map.values().all(|v| v.is_empty()) {
            break; // all fingerprints matched
        }
        walk_dir(dir, &mut ext_map, &mut found);
    }

    // 4. Relink matched contents in DB
    if !found.is_empty() {
        let _media = super::media::lock_media_lifecycle();
        with_database(&app_handle, |db| {
            for (id, target, new_path) in &found {
                db.relink_content_path(*id, *target, new_path)
                    .map_err(PressInsertError::Database)?;
            }
            Ok(())
        })?;
    }

    Ok(FindLostFilesResult {
        lost_count,
        found_count: found.len(),
        scanned_directories,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::{CreateLibraryInput, LibraryType};

    fn setup_db() -> Database {
        crate::database::db::test_database()
    }

    fn create_clipboard_library(db: &Database) -> i64 {
        let lib = db
            .create_library(
                CreateLibraryInput {
                    name: "Clipboard".to_string(),
                    library_type: LibraryType::Clipboard,
                },
                false,
            )
            .expect("library");
        lib.id
    }

    /// Insert a file content row directly, bypassing create_content validation.
    fn seed_file_content(
        db: &Database,
        library_id: i64,
        rapid_id: i64,
        file_path: &str,
        fingerprint: &str,
    ) {
        seed_file_content_with_meta(db, library_id, rapid_id, file_path, fingerprint, "", "[]");
    }

    /// Like `seed_file_content` but also sets `note_text` and `tags`.
    fn seed_file_content_with_meta(
        db: &Database,
        library_id: i64,
        rapid_id: i64,
        file_path: &str,
        fingerprint: &str,
        note_text: &str,
        tags_json: &str,
    ) {
        db.conn
            .execute(
                "INSERT INTO contents (rapid_id, library_id, content_type, file_path, content_fingerprint, note_text, tags, is_starred, position, created_at, updated_at)
                 VALUES (?1, ?2, 'file', ?3, ?4, ?5, ?6, 0, 0, 0, 0)",
                rusqlite::params![rapid_id, library_id, file_path, fingerprint, note_text, tags_json],
            )
            .expect("seed file content with meta");
    }

    /// Build a `LostFileContent` for walk_dir tests (no DB needed).
    fn lost_candidate(id: i64, fingerprint: &str, extension: &str) -> LostFileContent {
        lost_candidate_with_meta(id, fingerprint, extension, "", "")
    }

    /// Build a `LostFileContent` with note + tags for import-format fingerprint tests.
    fn lost_candidate_with_meta(
        id: i64,
        fingerprint: &str,
        extension: &str,
        note: &str,
        tags: &str,
    ) -> LostFileContent {
        LostFileContent {
            id,
            fingerprint: fingerprint.to_string(),
            extension: extension.to_string(),
            note_trimmed: note.to_string(),
            tags_joined: tags.to_string(),
            target: LostTarget::FilePath,
        }
    }

    #[test]
    fn get_lost_file_contents_returns_only_missing_files() {
        let db = setup_db();
        let lib = create_clipboard_library(&db);

        let temp = tempfile::tempdir().unwrap();
        let existing_path = temp.path().join("exists.png");
        std::fs::write(&existing_path, b"img").unwrap();
        seed_file_content(&db, lib, 1, existing_path.to_str().unwrap(), "fp1");
        seed_file_content(&db, lib, 2, "/nonexistent/missing.png", "fp2");

        let lost = db.get_lost_file_contents().unwrap();
        assert_eq!(lost.len(), 1);
        assert_eq!(lost[0].fingerprint, "fp2");
        assert_eq!(lost[0].extension, "png");
    }

    #[test]
    fn get_lost_file_contents_skips_null_fingerprint() {
        let db = setup_db();
        let lib = create_clipboard_library(&db);

        db.conn
            .execute(
                "INSERT INTO contents (rapid_id, library_id, content_type, file_path, tags, is_starred, position, created_at, updated_at)
                 VALUES (?1, ?2, 'file', '/gone.png', '[]', 0, 0, 0, 0)",
                rusqlite::params![1, lib],
            )
            .unwrap();

        assert!(db.get_lost_file_contents().unwrap().is_empty());
    }

    #[test]
    fn relink_updates_file_path_preserving_fingerprint() {
        let fixture_dir = tempfile::tempdir().unwrap();
        let new_path = fixture_dir.path().join("new-media.jpg");
        std::fs::write(&new_path, b"fixture-media").unwrap();
        let new_fixture = new_path.to_str().unwrap();

        let db = setup_db();
        let lib = create_clipboard_library(&db);

        seed_file_content(&db, lib, 1, "/old/path.png", "abc123");
        let id: ContentId = db
            .conn
            .query_row(
                "SELECT id FROM contents WHERE file_path = '/old/path.png'",
                [],
                |row| row.get(0),
            )
            .unwrap();

        db.relink_content_path(id, LostTarget::FilePath, new_fixture)
            .unwrap();

        let (path, fp): (String, String) = db
            .conn
            .query_row(
                "SELECT file_path, content_fingerprint FROM contents WHERE id = ?1",
                rusqlite::params![id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(path, new_fixture);
        assert_eq!(fp, "abc123", "fingerprint must be preserved");
    }

    #[test]
    fn default_scan_dirs_returns_existing_subdirs() {
        let temp = tempfile::tempdir().unwrap();
        let dirs = default_scan_dirs(temp.path());
        for d in &dirs {
            assert!(d.is_dir(), "{:?} should be a directory", d);
        }
    }

    #[test]
    fn default_scan_dirs_includes_silent_app_internal_dirs() {
        let temp = tempfile::tempdir().unwrap();
        for d in SILENT_SCAN_DIR_NAMES {
            std::fs::create_dir_all(temp.path().join(d)).unwrap();
        }
        let dirs = default_scan_dirs(temp.path());
        for d in SILENT_SCAN_DIR_NAMES {
            assert!(
                dirs.iter().any(|p| p.ends_with(d)),
                "{d} should be in defaults"
            );
        }
    }

    #[test]
    fn walk_dir_matches_by_fingerprint_and_extension() {
        let temp = tempfile::tempdir().unwrap();
        let sub = temp.path().join("sub");
        std::fs::create_dir_all(&sub).unwrap();

        let data = b"identical-image-data";
        let fp = format!("{:x}", Sha256::digest(data));

        let png_a = temp.path().join("a.png");
        let png_b = sub.join("b.png");
        let txt = temp.path().join("c.txt");
        std::fs::write(&png_a, data).unwrap();
        std::fs::write(&png_b, data).unwrap();
        std::fs::write(&txt, data).unwrap();

        let mut ext_map: HashMap<String, Vec<LostFileContent>> = HashMap::new();
        ext_map.insert("png".to_string(), vec![lost_candidate(42, &fp, "png")]);

        let mut found = Vec::new();
        walk_dir(temp.path(), &mut ext_map, &mut found);

        assert_eq!(
            found.len(),
            1,
            "first .png match found, then removed from candidates"
        );
        assert_eq!(found[0].0, 42);
        assert!(ext_map["png"].is_empty(), "matched entry should be removed");
    }

    #[cfg(unix)]
    #[test]
    fn walk_dir_skips_symlinks() {
        let temp = tempfile::tempdir().unwrap();
        let target = temp.path().join("real.png");
        std::fs::write(&target, b"x").unwrap();
        let link = temp.path().join("link.png");
        std::os::unix::fs::symlink(&target, &link).unwrap();

        let mut ext_map: HashMap<String, Vec<LostFileContent>> = HashMap::new();
        ext_map.insert("png".to_string(), vec![lost_candidate(1, "nope", "png")]);

        let mut found = Vec::new();
        walk_dir(temp.path(), &mut ext_map, &mut found);
        assert!(found.is_empty(), "symlink should be skipped");
    }

    #[test]
    fn walk_dir_extension_filter_skips_non_matching_files() {
        let temp = tempfile::tempdir().unwrap();
        let data = b"some-data";
        std::fs::write(temp.path().join("a.jpg"), data).unwrap();

        let fp = format!("{:x}", Sha256::digest(data));
        let mut ext_map: HashMap<String, Vec<LostFileContent>> = HashMap::new();
        ext_map.insert("png".to_string(), vec![lost_candidate(1, &fp, "png")]);

        let mut found = Vec::new();
        walk_dir(temp.path(), &mut ext_map, &mut found);
        assert!(
            found.is_empty(),
            ".jpg file should not be hashed when only .png is sought"
        );
    }

    // --- Import-format fingerprint matching ---

    #[test]
    fn matches_fingerprint_clipboard_format() {
        // Clipboard BinaryFile: fingerprint == sha256(raw_bytes)
        let data = b"screenshot-bytes";
        let fp = format!("{:x}", Sha256::digest(data));
        let candidate = lost_candidate(1, &fp, "png");
        assert!(matches_fingerprint(&candidate, &fp));
    }

    #[test]
    fn matches_fingerprint_import_format_no_note_no_tags() {
        // Import: fingerprint = sha256("file|{sha256(bytes)}||")
        let data = b"imported-file";
        let file_hash = format!("{:x}", Sha256::digest(data));
        let composite = format!("file|{}||", file_hash);
        let import_fp = format!("{:x}", Sha256::digest(composite.as_bytes()));

        let candidate = lost_candidate_with_meta(1, &import_fp, "png", "", "");
        assert!(matches_fingerprint(&candidate, &file_hash));
    }

    #[test]
    fn matches_fingerprint_import_format_with_note_and_tags() {
        // Import: fingerprint = sha256("file|{sha256(bytes)}|my note|tag1,tag2")
        let data = b"imported-with-meta";
        let file_hash = format!("{:x}", Sha256::digest(data));
        let note = "my note";
        let tags = "tag1,tag2";
        let composite = format!("file|{}|{}|{}", file_hash, note, tags);
        let import_fp = format!("{:x}", Sha256::digest(composite.as_bytes()));

        let candidate = lost_candidate_with_meta(1, &import_fp, "png", note, tags);
        assert!(matches_fingerprint(&candidate, &file_hash));
    }

    #[test]
    fn matches_fingerprint_rejects_mismatch() {
        let candidate = lost_candidate(1, "deadbeef", "png");
        assert!(!matches_fingerprint(&candidate, "cafebabe"));
    }

    #[test]
    fn walk_dir_matches_import_format_fingerprint() {
        // End-to-end: a file on disk should match an import-format fingerprint
        let temp = tempfile::tempdir().unwrap();
        let data = b"imported-image";
        let file_hash = format!("{:x}", Sha256::digest(data));
        let note = "a note";
        let tags = "work,important";
        let composite = format!("file|{}|{}|{}", file_hash, note, tags);
        let import_fp = format!("{:x}", Sha256::digest(composite.as_bytes()));

        let png = temp.path().join("found.png");
        std::fs::write(&png, data).unwrap();

        let mut ext_map: HashMap<String, Vec<LostFileContent>> = HashMap::new();
        ext_map.insert(
            "png".to_string(),
            vec![lost_candidate_with_meta(7, &import_fp, "png", note, tags)],
        );

        let mut found = Vec::new();
        walk_dir(temp.path(), &mut ext_map, &mut found);

        assert_eq!(found.len(), 1, "import-format fingerprint should match");
        assert_eq!(found[0].0, 7);
    }

    #[test]
    fn get_lost_file_contents_extracts_note_and_tags_for_import_fingerprint() {
        let db = setup_db();
        let lib = create_clipboard_library(&db);

        let data = b"file-with-meta";
        let file_hash = format!("{:x}", Sha256::digest(data));
        let note = "memo";
        let tags_json = r#"["work","urgent"]"#;
        // Build import-format fingerprint: sha256("file|{hash}|memo|work,urgent")
        let tags_joined = crate::database::normalize_tags(
            &serde_json::from_str::<Vec<String>>(tags_json).unwrap(),
        )
        .tags
        .join(",");
        let composite = format!("file|{}|{}|{}", file_hash, note, tags_joined);
        let import_fp = format!("{:x}", Sha256::digest(composite.as_bytes()));

        seed_file_content_with_meta(
            &db,
            lib,
            1,
            "/nonexistent/lost.png",
            &import_fp,
            note,
            tags_json,
        );

        let lost = db.get_lost_file_contents().unwrap();
        assert_eq!(lost.len(), 1);
        assert_eq!(lost[0].fingerprint, import_fp);
        assert_eq!(lost[0].note_trimmed, note);
        assert_eq!(
            lost[0].tags_joined, tags_joined,
            "tags should be normalized + joined"
        );

        // Verify the pre-computed parts actually reconstruct the fingerprint
        assert!(matches_fingerprint(&lost[0], &file_hash));
    }

    // --- Thumbnail loss detection + recovery (URL content) ---

    /// Seed a URL content row with `thumbnail_path` + `thumbnail_fingerprint`,
    /// bypassing create_content (which doesn't set thumbnail_fingerprint).
    fn seed_url_content_with_thumbnail(
        db: &Database,
        library_id: i64,
        rapid_id: i64,
        thumbnail_path: &str,
        thumbnail_fingerprint: &str,
    ) {
        db.conn
            .execute(
                "INSERT INTO contents (rapid_id, library_id, content_type, url_value, thumbnail_path, thumbnail_fingerprint, tags, is_starred, position, created_at, updated_at)
                 VALUES (?1, ?2, 'url', 'https://example.com', ?3, ?4, '[]', 0, 0, 0, 0)",
                rusqlite::params![rapid_id, library_id, thumbnail_path, thumbnail_fingerprint],
            )
            .expect("seed url content with thumbnail");
    }

    #[test]
    fn get_lost_file_contents_detects_missing_thumbnail() {
        // URL content whose thumbnail_path no longer exists should be reported
        // as lost, matched by thumbnail_fingerprint.
        let db = setup_db();
        let lib = create_clipboard_library(&db);

        let temp = tempfile::tempdir().unwrap();
        let existing_thumb = temp.path().join("exists.jpg");
        std::fs::write(&existing_thumb, b"thumb").unwrap();

        seed_url_content_with_thumbnail(
            &db,
            lib,
            1,
            existing_thumb.to_str().unwrap(),
            "fp-existing",
        );
        seed_url_content_with_thumbnail(&db, lib, 2, "/nonexistent/missing.jpg", "fp-missing");

        let lost = db.get_lost_file_contents().unwrap();
        assert_eq!(lost.len(), 1, "only the missing thumbnail should be lost");
        assert_eq!(lost[0].fingerprint, "fp-missing");
        assert_eq!(lost[0].extension, "jpg");
        assert_eq!(lost[0].target, LostTarget::ThumbnailPath);
    }

    #[test]
    fn get_lost_file_contents_skips_url_without_thumbnail_fingerprint() {
        // Content with a missing thumbnail but NULL thumbnail_fingerprint
        // (e.g. imported before this column existed) is not recoverable by hash —
        // don't report it as lost (nothing to match against).
        let db = setup_db();
        let lib = create_clipboard_library(&db);

        db.conn
            .execute(
                "INSERT INTO contents (rapid_id, library_id, content_type, url_value, thumbnail_path, tags, is_starred, position, created_at, updated_at)
                 VALUES (?1, ?2, 'url', 'https://example.com', '/nonexistent/old.jpg', '[]', 0, 0, 0, 0)",
                rusqlite::params![1, lib],
            )
            .unwrap();

        let lost = db.get_lost_file_contents().unwrap();
        assert!(
            lost.is_empty(),
            "URL with NULL thumbnail_fingerprint should not be reported"
        );
    }

    #[test]
    fn relink_updates_thumbnail_path_preserving_fingerprint() {
        let fixture_dir = tempfile::tempdir().unwrap();
        let new_path = fixture_dir.path().join("new-media.jpg");
        std::fs::write(&new_path, b"fixture-media").unwrap();
        let new_fixture = new_path.to_str().unwrap();

        let db = setup_db();
        let lib = create_clipboard_library(&db);

        seed_url_content_with_thumbnail(&db, lib, 1, "/old/thumb.jpg", "thumb-fp");
        let id: ContentId = db
            .conn
            .query_row(
                "SELECT id FROM contents WHERE thumbnail_path = '/old/thumb.jpg'",
                [],
                |row| row.get(0),
            )
            .unwrap();

        db.relink_content_path(id, LostTarget::ThumbnailPath, new_fixture)
            .unwrap();

        let (path, fp): (String, String) = db
            .conn
            .query_row(
                "SELECT thumbnail_path, thumbnail_fingerprint FROM contents WHERE id = ?1",
                rusqlite::params![id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(path, new_fixture);
        assert_eq!(fp, "thumb-fp", "thumbnail_fingerprint must be preserved");
    }

    #[test]
    fn walk_dir_matches_thumbnail_fingerprint_and_relinks() {
        // End-to-end: a URL content's thumbnail is moved to a new location.
        // Scanning should find it by thumbnail_fingerprint (sha256 of bytes)
        // and the relink should update thumbnail_path.
        let db = setup_db();
        let lib = create_clipboard_library(&db);
        let temp = tempfile::tempdir().unwrap();

        let thumb_data = b"jpeg-thumbnail-bytes";
        let thumb_fp = format!("{:x}", Sha256::digest(thumb_data));
        let old_path = temp.path().join("old_thumb.jpg");
        let new_path = temp.path().join("subdir").join("renamed.jpg");
        std::fs::create_dir_all(new_path.parent().unwrap()).unwrap();
        std::fs::write(&new_path, thumb_data).unwrap();
        // old_path does NOT exist — simulating the moved/renamed thumbnail

        seed_url_content_with_thumbnail(&db, lib, 1, old_path.to_str().unwrap(), &thumb_fp);

        let lost = db.get_lost_file_contents().unwrap();
        assert_eq!(lost.len(), 1);
        assert_eq!(lost[0].target, LostTarget::ThumbnailPath);

        // Build ext_map and walk the temp dir to find the moved thumbnail
        let mut ext_map: HashMap<String, Vec<LostFileContent>> = HashMap::new();
        ext_map.insert("jpg".to_string(), vec![lost.into_iter().next().unwrap()]);
        let mut found: Vec<(i64, LostTarget, String)> = Vec::new();
        walk_dir(temp.path(), &mut ext_map, &mut found);

        assert_eq!(found.len(), 1, "moved thumbnail should be found by hash");
        assert_eq!(found[0].1, LostTarget::ThumbnailPath);

        // Relink and verify
        db.relink_content_path(found[0].0, found[0].1, &found[0].2)
            .unwrap();
        let new_thumbnail_path: String = db
            .conn
            .query_row(
                "SELECT thumbnail_path FROM contents WHERE id = ?1",
                rusqlite::params![found[0].0],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(
            new_thumbnail_path,
            new_path.to_string_lossy(),
            "thumbnail_path should point at the rediscovered file"
        );
    }

    #[test]
    fn update_content_preserves_thumbnail_fingerprint_when_path_unchanged() {
        let fixture_dir = tempfile::tempdir().unwrap();
        let new_path = fixture_dir.path().join("new-media.jpg");
        std::fs::write(&new_path, b"fixture-media").unwrap();
        let new_fixture = new_path.to_str().unwrap();

        // update_content for URL type must preserve thumbnail_fingerprint when
        // the thumbnail_path is the same (e.g. user only edited the note).
        let db = setup_db();
        let lib = create_clipboard_library(&db);

        let temp = tempfile::tempdir().unwrap();
        let thumb = temp.path().join("thumb.jpg");
        std::fs::write(&thumb, b"thumb-data").unwrap();
        let thumb_path = thumb.to_string_lossy().to_string();

        seed_url_content_with_thumbnail(&db, lib, 1, &thumb_path, "preserve-me");
        let seeded_id: i64 = db
            .conn
            .query_row(
                "SELECT id FROM contents WHERE thumbnail_path = ?1",
                rusqlite::params![&thumb_path],
                |row| row.get(0),
            )
            .unwrap();

        // update_content with the SAME thumbnail_path (e.g. note edited)
        db.update_content(crate::database::UpdateContentInput {
            id: seeded_id,
            text_value: None,
            file_path: None,
            note_text: Some("new note".to_string()),
            url_value: Some("https://example.com".to_string()),
            thumbnail_path: Some(thumb_path.clone()),
        })
        .unwrap();

        let fp: Option<String> = db
            .conn
            .query_row(
                "SELECT thumbnail_fingerprint FROM contents WHERE id = ?1",
                rusqlite::params![seeded_id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(
            fp.as_deref(),
            Some("preserve-me"),
            "fingerprint preserved when path unchanged"
        );

        // update_content with a DIFFERENT thumbnail_path — fingerprint cleared
        db.update_content(crate::database::UpdateContentInput {
            id: seeded_id,
            text_value: None,
            file_path: None,
            note_text: Some("new note".to_string()),
            url_value: Some("https://example.com".to_string()),
            thumbnail_path: Some(new_fixture.to_string()),
        })
        .unwrap();

        let fp: Option<String> = db
            .conn
            .query_row(
                "SELECT thumbnail_fingerprint FROM contents WHERE id = ?1",
                rusqlite::params![seeded_id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(fp, None, "fingerprint cleared when path changes");
    }

    #[test]
    fn transfer_content_preserves_thumbnail_fingerprint() {
        // Cross-library transfer must carry thumbnail_fingerprint over —
        // otherwise the thumbnail becomes unrecoverable by find-lost-files.
        use crate::database::{CreateLibraryInput, LibraryType, TransferContentsInput};

        let db = setup_db();
        let temp = tempfile::tempdir().unwrap();
        let clipboard = db
            .create_library(
                CreateLibraryInput {
                    name: "Clipboard".to_string(),
                    library_type: LibraryType::Clipboard,
                },
                false,
            )
            .unwrap();
        let custom = db
            .create_library(
                CreateLibraryInput {
                    name: "Custom".to_string(),
                    library_type: LibraryType::Custom,
                },
                false,
            )
            .unwrap();

        seed_url_content_with_thumbnail(&db, clipboard.id, 1, "/thumb.jpg", "transfer-fp");
        let id: ContentId = db
            .conn
            .query_row(
                "SELECT id FROM contents WHERE thumbnail_path = '/thumb.jpg'",
                [],
                |row| row.get(0),
            )
            .unwrap();

        let transfer = db
            .transfer_contents_to_library(
                TransferContentsInput {
                    content_ids: vec![id],
                    new_library_id: custom.id,
                },
                temp.path(),
            )
            .unwrap();
        assert_eq!(transfer.moved_content_ids, vec![id]);
        let moved = db.get_content(id).unwrap();
        assert_eq!(moved.library_id, custom.id);

        let fp: Option<String> = db
            .conn
            .query_row(
                "SELECT thumbnail_fingerprint FROM contents WHERE id = ?1",
                rusqlite::params![moved.id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(
            fp.as_deref(),
            Some("transfer-fp"),
            "thumbnail_fingerprint must survive cross-library transfer"
        );
    }

    // --- Manual file creation + FilePath clipboard (format 1 fingerprint) ---

    #[test]
    fn manual_file_creation_fingerprint_is_recoverable() {
        // Simulates the mutations/mod.rs::create_content flow:
        // 1. create_content (INSERT without fingerprint)
        // 2. backfill fingerprint via UPDATE (sha256 of file bytes)
        // 3. file_path becomes stale (file moved/deleted)
        // 4. recover should find it by scanning a directory
        let db = setup_db();
        let lib = create_clipboard_library(&db);

        let temp = tempfile::tempdir().unwrap();
        let original_path = temp.path().join("original.png");
        let data = b"manually-added-file";
        std::fs::write(&original_path, data).unwrap();

        // Step 1: create_content (INSERT, no fingerprint — matches real create_content)
        let input = crate::database::CreateContentInput {
            library_id: lib,
            content_type: "file".to_string(),
            text_value: None,
            file_path: Some(original_path.to_string_lossy().to_string()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        };
        let content = db.create_content(input).unwrap();

        // Step 2: backfill fingerprint (mutations/mod.rs does this via UPDATE)
        let fingerprint = format!("{:x}", Sha256::digest(data));
        db.conn
            .execute(
                "UPDATE contents SET content_fingerprint = ?1 WHERE id = ?2",
                rusqlite::params![fingerprint, content.id],
            )
            .unwrap();

        // Step 3: file is moved to a new location (original path is now stale)
        let new_location = temp.path().join("moved.png");
        std::fs::rename(&original_path, &new_location).unwrap();

        // Step 4: recover should find it
        let lost = db.get_lost_file_contents().unwrap();
        assert_eq!(lost.len(), 1);
        assert_eq!(lost[0].id, content.id);
        assert_eq!(lost[0].fingerprint, fingerprint);
        assert_eq!(lost[0].extension, "png");

        // The file at new_location should match by fingerprint
        let new_data = std::fs::read(&new_location).unwrap();
        let new_hash = format!("{:x}", Sha256::digest(&new_data));
        assert!(matches_fingerprint(&lost[0], &new_hash));
    }

    #[test]
    fn filepath_clipboard_fingerprint_uses_format1() {
        // FilePath clipboard content stores sha256(raw_bytes) as fingerprint
        // (same format as BinaryFile). Verify it matches via format 1.
        let data = b"filepath-clipboard-content";
        let fingerprint = format!("{:x}", Sha256::digest(data));

        // Simulate a FilePath clipboard save: file_path + fingerprint (format 1)
        let db = setup_db();
        let lib = create_clipboard_library(&db);
        seed_file_content(&db, lib, 1, "/nonexistent/copied-file.png", &fingerprint);

        let lost = db.get_lost_file_contents().unwrap();
        assert_eq!(lost.len(), 1);
        assert_eq!(lost[0].fingerprint, fingerprint);
        // note_trimmed and tags_joined are empty for FilePath (no note/tags)
        assert_eq!(lost[0].note_trimmed, "");
        assert_eq!(lost[0].tags_joined, "");

        // Format 1 match (direct sha256 comparison)
        assert!(matches_fingerprint(&lost[0], &fingerprint));
    }
}

#[cfg(test)]
mod regression_tests {
    use super::*;
    use crate::database::{
        CreateContentInput, CreateLibraryInput, LibraryType, TransferContentsInput,
        UpdateContentInput, UpdateContentTagsInput,
    };
    fn exercise(mutation: &str, imported: bool) {
        let db = crate::database::db::test_database();
        let source = db
            .create_library(
                CreateLibraryInput {
                    name: "Source".into(),
                    library_type: LibraryType::Custom,
                },
                false,
            )
            .unwrap();
        let target = db
            .create_library(
                CreateLibraryInput {
                    name: "Target".into(),
                    library_type: LibraryType::Custom,
                },
                false,
            )
            .unwrap();
        let temp = tempfile::tempdir().unwrap();
        let old = temp.path().join("old.txt");
        let new = temp.path().join("new.txt");
        std::fs::write(&old, b"recoverable file").unwrap();
        let c = db
            .create_content(CreateContentInput {
                library_id: source.id,
                content_type: "file".into(),
                file_path: Some(old.to_string_lossy().into()),
                text_value: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
                rapid_alias: None,
            })
            .unwrap();
        let file_hash = format!("{:x}", Sha256::digest(b"recoverable file"));
        let fingerprint = if imported {
            format!(
                "{:x}",
                Sha256::digest(format!("file|{file_hash}||").as_bytes())
            )
        } else {
            file_hash.clone()
        };
        db.conn
            .execute(
                "UPDATE contents SET content_fingerprint=?1 WHERE id=?2",
                rusqlite::params![fingerprint, c.id],
            )
            .unwrap();
        let already_lost = mutation.starts_with("lost-");
        if already_lost {
            std::fs::rename(&old, &new).unwrap();
        }
        match mutation {
            "lost-tags" => {
                db.set_content_tags(UpdateContentTagsInput {
                    id: c.id,
                    tags: vec!["new".into()],
                })
                .expect_err(
                    "unreadable file metadata must not invalidate its recovery fingerprint",
                );
                assert!(db.get_content(c.id).unwrap().tags.is_empty());
            }
            "lost-note" => {
                db.update_content(UpdateContentInput {
                    id: c.id,
                    file_path: Some(old.to_string_lossy().into()),
                    text_value: None,
                    note_text: Some("new".into()),
                    url_value: None,
                    thumbnail_path: None,
                })
                .expect_err(
                    "unreadable file metadata must not invalidate its recovery fingerprint",
                );
                assert!(db.get_content(c.id).unwrap().note_text.is_none());
            }
            "transfer" => {
                let transfer = db
                    .transfer_contents_to_library(
                        TransferContentsInput {
                            content_ids: vec![c.id],
                            new_library_id: target.id,
                        },
                        temp.path(),
                    )
                    .unwrap();
                assert_eq!(transfer.moved_content_ids, vec![c.id]);
                assert_eq!(db.get_content(c.id).unwrap().library_id, target.id);
            }
            "tags" => {
                db.set_content_tags(UpdateContentTagsInput {
                    id: c.id,
                    tags: vec!["work".into()],
                })
                .unwrap();
            }
            "note" => {
                db.update_content(UpdateContentInput {
                    id: c.id,
                    file_path: Some(old.to_string_lossy().into()),
                    text_value: None,
                    note_text: Some("description".into()),
                    url_value: None,
                    thumbnail_path: None,
                })
                .unwrap();
            }
            _ => unreachable!(),
        }
        if !already_lost {
            std::fs::rename(&old, &new).unwrap();
        }
        let lost = db.get_lost_file_contents().unwrap();
        assert_eq!(
            lost.len(),
            1,
            "{mutation} must preserve file recovery metadata after rename"
        );
        assert!(
            matches_fingerprint(&lost[0], &file_hash),
            "updated metadata must still match the file bytes"
        );
        let mut ext_map = HashMap::from([("txt".to_string(), lost)]);
        let mut found = Vec::new();
        walk_dir(temp.path(), &mut ext_map, &mut found);
        assert_eq!(found.len(), 1);
        let (id, target, path) = &found[0];
        db.relink_content_path(*id, *target, path).unwrap();
        assert_eq!(
            db.get_content(*id).unwrap().file_path.as_deref(),
            Some(new.to_str().unwrap())
        );
        assert!(db.get_lost_file_contents().unwrap().is_empty());
    }
    #[test]
    fn regression_transfer_must_preserve_file_recovery() {
        exercise("transfer", false);
    }
    #[test]
    fn regression_tags_must_preserve_file_recovery() {
        exercise("tags", false);
    }
    #[test]
    fn regression_note_must_preserve_file_recovery() {
        exercise("note", false);
    }
    #[test]
    fn imported_file_fingerprints_recover_after_transfer_and_metadata_updates() {
        for mutation in ["transfer", "tags", "note"] {
            exercise(mutation, true);
        }
    }
    #[test]
    fn metadata_updates_to_unreadable_files_keep_the_previous_recovery_contract() {
        for imported in [true, false] {
            for mutation in ["lost-tags", "lost-note"] {
                exercise(mutation, imported);
            }
        }
    }
}
