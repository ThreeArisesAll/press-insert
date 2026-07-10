//! Service layer between database and business modules.
//!
//! Business modules MUST use this layer instead of calling `with_database`
//! directly. Each service wraps one or more repository calls with business
//! semantics appropriate to its domain.

use tauri::{AppHandle, Runtime};

use crate::database::{Database, SqliteResult};
use crate::error::PressInsertError;

/// Read-through delegation: wraps `with_database_read` + error conversion.
fn db_read<R: Runtime, T>(
    app_handle: &AppHandle<R>,
    f: impl FnOnce(&Database) -> SqliteResult<T>,
) -> Result<T, String> {
    crate::database::with_database_read(app_handle, |db| f(db).map_err(PressInsertError::Database))
        .map_err(|e| e.to_string())
}

/// Write-through delegation: wraps `with_database_write` + error conversion.
fn db_write<R: Runtime, T>(
    app_handle: &AppHandle<R>,
    f: impl FnOnce(&Database) -> SqliteResult<T>,
) -> Result<T, String> {
    crate::database::with_database_write(app_handle, |db| f(db).map_err(PressInsertError::Database))
        .map_err(|e| e.to_string())
}

mod content_service;
mod license_service;
mod settings_service;

pub use content_service::*;
pub use license_service::*;
pub use settings_service::*;
