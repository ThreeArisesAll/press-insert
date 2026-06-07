use rusqlite::Connection;
use std::path::Path;
use std::sync::{Mutex, MutexGuard};
use tauri::{AppHandle, Manager};

use super::constants::*;

pub struct Database {
    pub(super) conn: Connection,
}

pub struct DatabaseState {
    database: Mutex<Database>,
}

impl Database {
    pub(crate) fn conn(&self) -> &Connection {
        &self.conn
    }
}

impl DatabaseState {
    pub fn new(app_handle: &AppHandle) -> Result<Self, String> {
        let database = Database::init(app_handle).map_err(|error| error.to_string())?;
        database
            .create_tables()
            .and_then(|_| database.run_migrations())
            .map_err(|error| error.to_string())?;

        Ok(Self {
            database: Mutex::new(database),
        })
    }

    fn lock(&self) -> Result<MutexGuard<'_, Database>, String> {
        self.database
            .lock()
            .map_err(|_| "Database state lock poisoned".to_string())
    }
}

pub fn with_database<T, F>(app_handle: &AppHandle, operation: F) -> Result<T, String>
where
    F: FnOnce(&Database) -> Result<T, String>,
{
    let state = app_handle
        .try_state::<DatabaseState>()
        .ok_or_else(|| "Database state is not initialized".to_string())?;
    let database = state.lock()?;
    operation(&database)
}

pub(crate) fn capped_library_item_limit(library_type: super::library_type::LibraryType) -> Option<usize> {
    match library_type {
        super::library_type::LibraryType::Clipboard | super::library_type::LibraryType::Custom => Some(MAX_LIBRARY_CONTENT_ITEMS),
    }
}

pub(crate) fn enforce_library_item_limit_with_cleanup(
    db: &Database,
    library_id: i64,
    app_data_dir: &Path,
) -> Result<(), String> {
    let library = db
        .get_library(library_id)
        .map_err(|error| format!("Failed to get library {}: {}", library_id, error))?;
    let Some(limit) = capped_library_item_limit(library.library_type) else {
        return Ok(());
    };

    let content_count =
        db.count_contents(library_id)
            .map_err(|error| format!("Failed to count contents: {}", error))? as usize;
    if content_count <= limit {
        return Ok(());
    }

    let count_to_delete = content_count - limit;
    let oldest_content_ids = db
        .get_oldest_content_ids(library_id, count_to_delete)
        .map_err(|error| format!("Failed to get oldest content IDs: {}", error))?;

    for content_id in oldest_content_ids {
        db.delete_content_with_image_cleanup(content_id, app_data_dir)?;
    }

    Ok(())
}
