//! Content deletion operations.
//!
//! This module contains all database methods that delete content records,
//! including media file cleanup.

use super::super::media::collect_content_image_paths;
use crate::database::*;
use rusqlite::OptionalExtension;

impl Database {
    /// Delete a content record by ID. Does not clean up associated media files.
    pub fn delete_content(&self, id: i64) -> SqliteResult<()> {
        self.conn
            .execute("DELETE FROM contents WHERE id = ?1", params![id])?;
        Ok(())
    }

    /// Delete a content record and clean up any media files that become
    /// unreferenced as a result.
    ///
    /// If the content does not exist, this is a no-op (no error).
    pub fn delete_content_with_image_cleanup(
        &self,
        id: i64,
        app_data_dir: &Path,
    ) -> Result<(), String> {
        let content_before_delete = self.get_content(id).optional().map_err(|e| e.to_string())?;
        self.delete_content(id).map_err(|e| e.to_string())?;

        if let Some(content) = content_before_delete {
            let candidate_paths = collect_content_image_paths(&content);
            self.cleanup_candidate_image_paths(id, "delete_content", candidate_paths, app_data_dir);
        }

        Ok(())
    }
}
