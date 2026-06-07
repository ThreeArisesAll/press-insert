use super::*;
use super::types::LibraryId;

/// Inlined license constants to avoid circular dependency (database <-> license).
const LICENSE_MAX_CONSECUTIVE_FAILURES: i32 = 30;
const LICENSE_OFFLINE_GRACE_DAYS: i64 = 7;

#[cfg(debug_assertions)]
fn is_dev_super_license_key(license_key: &str) -> bool {
    license_key.trim().eq_ignore_ascii_case("super-license")
}

impl Database {
    fn has_premium_entitlement(license: &License) -> bool {
        #[cfg(debug_assertions)]
        if license
            .license_key
            .as_deref()
            .map(is_dev_super_license_key)
            .unwrap_or(false)
        {
            return license.is_active;
        }

        if !license.is_active {
            return false;
        }

        let stored_machine_code = match license.machine_code.as_deref() {
            Some(code) if !code.trim().is_empty() => code,
            _ => return false,
        };

        let current_machine_code = match crate::machine_id::get_machine_code() {
            Ok(code) => {
                if code.trim().is_empty() {
                    return false;
                }
                code
            }
            Err(_) => return false,
        };

        if stored_machine_code != current_machine_code {
            return false;
        }

        if license.consecutive_failures >= LICENSE_MAX_CONSECUTIVE_FAILURES {
            return false;
        }

        let last_validated = match license.last_validated_at.or(license.activated_at) {
            Some(timestamp) => timestamp,
            None => return false,
        };

        let now = chrono::Utc::now().timestamp();
        let days_since = (now - last_validated) / 86_400;
        days_since <= LICENSE_OFFLINE_GRACE_DAYS
    }

    /// Create a new library
    pub fn create_library(&self, input: CreateLibraryInput) -> Result<Library, LibraryError> {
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
            self.conn
                .execute("INSERT OR IGNORE INTO license (id) VALUES (1)", [])?;

            let license = self.conn.query_row(
                "SELECT machine_code, activated_at, last_validated_at, consecutive_failures, is_active
                 FROM license WHERE id = 1",
                [],
                |row| {
                    Ok(License {
                        id: 1,
                        license_key: None,
                        machine_code: row.get(0)?,
                        instance_id: None,
                        activated_at: row.get(1)?,
                        last_validated_at: row.get(2)?,
                        expires_at: None,
                        consecutive_failures: row.get(3)?,
                        last_failure_at: None,
                        deactivated_at: None,
                        deactivation_pending_sync: false,
                        deactivation_sync_attempts: 0,
                        last_deactivation_sync_error: None,
                        is_active: row.get::<_, i32>(4)? == 1,
                    })
                },
            )?;

            if !Self::has_premium_entitlement(&license) && normalized_library_type.is_custom() {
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
    ) -> Result<(), String> {
        let candidate_paths = self
            .collect_library_image_paths(id)
            .map_err(|e| e.to_string())?;
        self.delete_library(id).map_err(|e| e.to_string())?;
        self.cleanup_candidate_image_paths(id, "delete_library", candidate_paths, app_data_dir);
        Ok(())
    }
}

pub async fn create_library(
    app_handle: AppHandle,
    input: CreateLibraryInput,
) -> Result<Library, String> {
    crate::database::with_database(&app_handle, |db| {
        db.create_library(input).map_err(|e| match e {
            LibraryError::LimitExceeded => {
                "Library limit exceeded. Free users can create only one custom library.".to_string()
            }
            LibraryError::InvalidInput(message) => message,
            LibraryError::Database(db_err) => format!("Failed to create library: {}", db_err),
        })
    })
}

pub async fn get_libraries(app_handle: AppHandle) -> Result<Vec<Library>, String> {
    crate::database::with_database(&app_handle, |db| {
        db.get_libraries()
            .map_err(|error| format!("Failed to get libraries: {}", error))
    })
}

pub async fn get_library(app_handle: AppHandle, id: LibraryId) -> Result<Library, String> {
    crate::database::with_database(&app_handle, |db| {
        db.get_library(id)
            .map_err(|error| format!("Failed to get library {}: {}", id, error))
    })
}

pub async fn update_library(
    app_handle: AppHandle,
    input: UpdateLibraryInput,
) -> Result<Library, String> {
    crate::database::with_database(&app_handle, |db| {
        db.update_library(input)
            .map_err(|error| format!("Failed to update library: {}", error))
    })
}

pub async fn update_library_position(
    app_handle: AppHandle,
    input: UpdateLibraryPositionInput,
) -> Result<(), String> {
    crate::database::with_database(&app_handle, |db| {
        db.update_library_position(input)
            .map_err(|error| format!("Failed to update library position: {}", error))
    })
}

pub async fn delete_library(app_handle: AppHandle, id: LibraryId) -> Result<(), String> {
    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|error| format!("Failed to get app data directory: {}", error))?;
    crate::database::with_database(&app_handle, |db| {
        db.delete_library_with_image_cleanup(id, &app_data_dir)
    })
}
