//! Service layer between database and business modules.
//!
//! Business modules MUST use this layer instead of calling `with_database`
//! directly. Each service wraps one or more repository calls with business
//! semantics appropriate to its domain.

use tauri::{AppHandle, Runtime};

use crate::database::{Database, SqliteResult};
use crate::error::PressInsertError;

// ponytail: db_read/db_write were identical wrappers around with_database_read/with_database_write —
// both collapsed into one `db` now that with_database is the sole entry point.
fn db<R: Runtime, T>(
    app_handle: &AppHandle<R>,
    f: impl FnOnce(&Database) -> SqliteResult<T>,
) -> Result<T, String> {
    crate::database::with_database(app_handle, |db| f(db).map_err(PressInsertError::Database))
        .map_err(|e| e.to_string())
}

mod content_service;
mod license_service;
mod settings_service;

pub use content_service::*;
pub use license_service::*;
pub use settings_service::*;
