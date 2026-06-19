use super::types::LibraryId;
use super::*;
use crate::error::PressInsertError;

impl Database {
    /// Create a new library.
    ///
    /// `is_premium` is the caller-resolved premium entitlement status (from
    /// `license_service::is_premium_entitled`). When the caller is the Tauri
    /// command layer it performs the check once; for direct in-process callers
    /// the flag can be passed through.
    pub fn create_library(
        &self,
        input: CreateLibraryInput,
        is_premium: bool,
    ) -> Result<Library, LibraryError> {
        let normalized_name = input.name.trim().to_string();
        if normalized_name.is_empty() {
            return Err(LibraryError::InvalidInput(
                "Library name cannot be empty".to_string(),
            ));
        }
        if normalized_name.chars().count() > MAX_LIBRARY_NAME {
            return Err(LibraryError::InvalidInput(format!(
                "Library name too long. Maximum length is {} characters",
                MAX_LIBRARY_NAME
            )));
        }
        let normalized_library_type = input.library_type;

        let now = chrono::Utc::now().timestamp();
        self.conn.execute_batch("BEGIN IMMEDIATE TRANSACTION")?;

        let operation_result: Result<i64, LibraryError> = (|| {
            if !is_premium && normalized_library_type.is_custom() {
                let custom_count: i64 = self.conn.query_row(
                    "SELECT COUNT(*) FROM libraries WHERE library_type = 'custom'",
                    [],
                    |row| row.get(0),
                )?;

                if custom_count >= FREE_CUSTOM_LIBRARY_LIMIT {
                    return Err(LibraryError::LimitExceeded);
                }
            }

            let next_position: i64 = self.conn.query_row(
                "SELECT COALESCE(MAX(position), -1) + 1 FROM libraries",
                [],
                |row| row.get(0),
            )?;

            self.conn.execute(
                "INSERT INTO libraries (name, library_type, position, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    normalized_name,
                    normalized_library_type,
                    next_position,
                    now,
                    now
                ],
            )?;

            Ok(self.conn.last_insert_rowid())
        })();

        match operation_result {
            Ok(library_id) => {
                self.conn.execute_batch("COMMIT")?;
                Ok(self.get_library(library_id)?)
            }
            Err(err) => {
                let _ = self.conn.execute_batch("ROLLBACK");
                Err(err)
            }
        }
    }

    /// Get all libraries ordered by position
    pub fn get_libraries(&self) -> SqliteResult<Vec<Library>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, name, library_type, position, created_at, updated_at
             FROM libraries
             ORDER BY position ASC",
        )?;

        let libraries = stmt.query_map([], |row| {
            Ok(Library {
                id: row.get(0)?,
                name: row.get(1)?,
                library_type: row.get(2)?,
                position: row.get(3)?,
                created_at: row.get(4)?,
                updated_at: row.get(5)?,
            })
        })?;

        libraries.collect()
    }

    /// Get a library by ID
    pub fn get_library(&self, id: i64) -> SqliteResult<Library> {
        self.conn.query_row(
            "SELECT id, name, library_type, position, created_at, updated_at
             FROM libraries WHERE id = ?1",
            params![id],
            |row| {
                Ok(Library {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    library_type: row.get(2)?,
                    position: row.get(3)?,
                    created_at: row.get(4)?,
                    updated_at: row.get(5)?,
                })
            },
        )
    }

    /// Update library name
    pub fn update_library(&self, input: UpdateLibraryInput) -> Result<Library, LibraryError> {
        let normalized_name = input.name.trim().to_string();
        if normalized_name.is_empty() {
            return Err(LibraryError::InvalidInput(
                "Library name cannot be empty".to_string(),
            ));
        }
        if normalized_name.chars().count() > MAX_LIBRARY_NAME {
            return Err(LibraryError::InvalidInput(format!(
                "Library name too long. Maximum length is {} characters",
                MAX_LIBRARY_NAME
            )));
        }

        let now = chrono::Utc::now().timestamp();

        self.conn.execute(
            "UPDATE libraries SET name = ?1, updated_at = ?2 WHERE id = ?3",
            params![normalized_name, now, input.id],
        )?;

        Ok(self.get_library(input.id)?)
    }

    /// Update library position
    pub fn update_library_position(&self, input: UpdateLibraryPositionInput) -> SqliteResult<()> {
        let now = chrono::Utc::now().timestamp();

        self.conn.execute(
            "UPDATE libraries SET position = ?1, updated_at = ?2 WHERE id = ?3",
            params![input.position, now, input.id],
        )?;

        Ok(())
    }

    /// Delete a library
    pub fn delete_library(&self, id: i64) -> SqliteResult<()> {
        self.conn
            .execute("DELETE FROM libraries WHERE id = ?1", params![id])?;
        Ok(())
    }

    pub fn delete_library_with_image_cleanup(
        &self,
        id: i64,
        app_data_dir: &Path,
    ) -> Result<(), PressInsertError> {
        let candidate_paths = self
            .collect_library_file_paths(id)
            .map_err(PressInsertError::Database)?;
        self.delete_library(id)
            .map_err(PressInsertError::Database)?;
        self.cleanup_candidate_file_paths(id, "delete_library", candidate_paths, app_data_dir);
        Ok(())
    }
}

pub async fn create_library(
    app_handle: AppHandle,
    input: CreateLibraryInput,
    is_premium: bool,
) -> Result<Library, PressInsertError> {
    crate::database::with_database(&app_handle, |db| {
        db.create_library(input, is_premium).map_err(Into::into)
    })
}

pub async fn get_libraries(app_handle: AppHandle) -> Result<Vec<Library>, PressInsertError> {
    crate::database::with_database_read(&app_handle, |db| {
        db.get_libraries().map_err(PressInsertError::Database)
    })
}

pub async fn get_library(
    app_handle: AppHandle,
    id: LibraryId,
) -> Result<Library, PressInsertError> {
    crate::database::with_database_read(&app_handle, |db| {
        db.get_library(id).map_err(PressInsertError::Database)
    })
}

pub async fn update_library(
    app_handle: AppHandle,
    input: UpdateLibraryInput,
) -> Result<Library, PressInsertError> {
    crate::database::with_database(&app_handle, |db| {
        db.update_library(input).map_err(Into::into)
    })
}

pub async fn update_library_position(
    app_handle: AppHandle,
    input: UpdateLibraryPositionInput,
) -> Result<(), PressInsertError> {
    crate::database::with_database(&app_handle, |db| {
        db.update_library_position(input)
            .map_err(PressInsertError::Database)
    })
}

pub async fn delete_library(app_handle: AppHandle, id: LibraryId) -> Result<(), PressInsertError> {
    let app_data_dir = app_handle.path().app_data_dir().map_err(|error| {
        PressInsertError::Internal(format!("Failed to get app data directory: {}", error))
    })?;
    crate::database::with_database(&app_handle, |db| {
        db.delete_library_with_image_cleanup(id, &app_data_dir)
    })
}
