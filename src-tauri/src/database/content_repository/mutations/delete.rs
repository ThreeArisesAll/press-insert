//! Content deletion operations.

use super::super::media::collect_content_file_paths;
use crate::database::*;
use rusqlite::OptionalExtension;

impl Database {
    /// Delete a content record by ID. Does not clean up associated media files.
    pub(super) fn delete_content(&self, id: i64) -> SqliteResult<()> {
        self.conn
            .execute("DELETE FROM contents WHERE id = ?1", params![id])?;
        Ok(())
    }

    /// Delete a content record and clean up any media files that become
    /// unreferenced as a result.
    ///
    /// If the content does not exist, this is a no-op (no error).
    ///
    /// Handles all content types — "file" refers to the top-level
    /// `ContentType::File`, but media cleanup also covers `thumbnail_path`
    /// for `ContentType::Url`.
    pub fn delete_content_with_file_cleanup(
        &self,
        id: i64,
        app_data_dir: &Path,
    ) -> SqliteResult<()> {
        let _media = super::super::media::lock_media_lifecycle();
        let content_before_delete = self.get_content(id).optional()?;
        self.delete_content(id)?;

        if let Some(content) = content_before_delete {
            let candidate_paths = collect_content_file_paths(&content);
            self.cleanup_candidate_file_paths(id, "delete_content", candidate_paths, app_data_dir);
        }

        Ok(())
    }
}
