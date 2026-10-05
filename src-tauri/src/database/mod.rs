pub(crate) mod blocking;
mod commands;
mod constants;
mod content_type;
mod db;
mod library_type;
mod models;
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
pub use db::{with_database, Database, DatabaseState};
pub use library_type::LibraryType;
pub use models::*;

// Re-export pub(crate) items that external modules need
pub(crate) use constants::*;
pub(crate) use db::{app_data_dir, enforce_library_item_limit_with_cleanup};
pub(crate) use media_store::build_content_media_filename;
pub(crate) use validation::*;

// ponytail: store traits deleted — Database inherent methods cover all callers;
// no function ever used these as trait bounds.

// Re-export external crates that sub-modules use via `use super::*`
pub use rusqlite::{params, Connection, Result as SqliteResult};
pub use std::collections::HashSet;
pub use std::fs;
pub use std::path::Path;
pub use tauri::AppHandle;
