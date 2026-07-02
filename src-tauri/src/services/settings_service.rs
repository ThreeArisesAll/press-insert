//! Settings service — wraps `settings_repository` calls.
//!
//! Provides business-semantic functions for reading and writing persisted
//! key-value settings. Used by `window/`, `ai_config.rs`, and other modules
//! that need to store or retrieve configuration.

use tauri::{AppHandle, Runtime};

use crate::database;
use crate::error::PressInsertError;

/// Retrieve a setting value by its key.
///
/// Returns `None` when the key does not exist.
pub fn get_setting<R: Runtime>(
    app_handle: &AppHandle<R>,
    key: &str,
) -> Result<Option<String>, String> {
    database::with_database_read(app_handle, |db| {
        db.get_setting(key).map_err(PressInsertError::Database)
    })
    .map_err(|e| e.to_string())
}

/// Persist a key-value setting.
///
/// Overwrites any existing value for the same key.
pub fn set_setting<R: Runtime>(
    app_handle: &AppHandle<R>,
    key: &str,
    value: &str,
) -> Result<(), String> {
    database::with_database_write(app_handle, |db| {
        db.set_setting(database::SetSettingInput {
            key: key.to_string(),
            value: value.to_string(),
        })
        .map_err(PressInsertError::Database)
    })
    .map_err(|e| e.to_string())
}
