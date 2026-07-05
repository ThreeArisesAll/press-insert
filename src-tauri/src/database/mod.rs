mod commands;
mod constants;
mod content_type;
mod db;
mod error;
mod library_type;
mod models;
mod types;
mod validation;

mod bootstrap;
pub(crate) mod content_repository;
mod library_repository;
mod license_repository;
pub(crate) mod media_store;
mod settings_repository;

#[cfg(test)]
mod tests;

// Re-export public types from sub-modules
pub use commands::*;
pub use content_type::ContentType;
pub use db::{with_database, with_database_read, with_database_write, Database, DatabaseState};
pub use error::LibraryError;
pub use library_type::LibraryType;
pub use models::*;
pub use types::{ContentId, LibraryId};

// Re-export pub(crate) items that external modules need
pub(crate) use constants::*;
pub(crate) use db::enforce_library_item_limit_with_cleanup;
pub(crate) use models::ContentIdOnly;
pub(crate) use validation::*;

// ponytail: store traits deleted — Database inherent methods cover all callers;
// no function ever used these as trait bounds.

// Re-export external crates that sub-modules use via `use super::*`
pub use rusqlite::{params, Connection, Result as SqliteResult};
pub use serde::{Deserialize, Serialize};
pub use std::collections::HashSet;
pub use std::fs;
pub use std::path::Path;
pub use std::sync::atomic::AtomicU64;
pub use std::sync::{Mutex, MutexGuard};
pub use std::time::Duration;
pub use tauri::{AppHandle, Manager};
