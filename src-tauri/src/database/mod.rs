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
mod store_impls;

#[cfg(test)]
mod tests;

// ── Store traits ─────────────────────────────────────────────────────────
//
// Each trait encapsulates the database operations for a single domain.
// `Database` implements all traits, so consumers that hold a `&Database`
// can call any method from any trait whose bound is in scope.
// This gives the compiler enough information to enforce module boundaries:
// a function that only takes `&(impl ContentStore + LibraryStore)` cannot
// accidentally call `LicenseStore` methods.

/// Content CRUD, queries, tags, positions, and media replacement.
pub trait ContentStore {
    fn get_content(&self, id: i64) -> SqliteResult<Content>;
    fn get_contents(&self, library_id: i64) -> SqliteResult<Vec<Content>>;
    fn get_contents_bulk(&self, library_ids: &[i64]) -> SqliteResult<Vec<Content>>;
    fn get_contents_by_rapid_ids(&self, rapid_ids: &[i64]) -> SqliteResult<Vec<Content>>;
    fn get_contents_by_library(&self, library_id: i64) -> SqliteResult<Vec<Content>>;
    fn get_oldest_content_ids(
        &self,
        library_id: i64,
        count_to_delete: usize,
    ) -> SqliteResult<Vec<i64>>;
    fn count_contents(&self, library_id: i64) -> SqliteResult<i64>;
    fn find_url_content(&self, library_id: i64, url_value: &str) -> SqliteResult<Option<Content>>;
    fn create_content(&self, input: CreateContentInput) -> SqliteResult<Content>;
    fn create_text_content_replacing_duplicates(
        &self,
        library_id: i64,
        text_value: &str,
        app_data_dir: &Path,
    ) -> Result<Content, String>;
    fn create_url_content_replacing_duplicates(
        &self,
        library_id: i64,
        url_value: &str,
        app_data_dir: &Path,
    ) -> Result<Content, String>;
    fn update_content(&self, input: UpdateContentInput) -> SqliteResult<Content>;
    fn update_content_with_image_cleanup(
        &self,
        input: UpdateContentInput,
        app_data_dir: &Path,
    ) -> Result<Content, String>;
    fn set_content_tags(&self, input: UpdateContentTagsInput)
        -> SqliteResult<SetContentTagsResult>;
    fn update_content_position(&self, input: UpdateContentPositionInput) -> SqliteResult<()>;
    fn update_contents_positions(&self, input: UpdateContentPositionsInput) -> SqliteResult<()>;
    fn update_content_starred(&self, input: UpdateContentStarredInput) -> SqliteResult<Content>;
    fn update_content_rapid_id(&self, input: UpdateContentRapidIdInput) -> SqliteResult<Content>;
    fn delete_content(&self, id: i64) -> SqliteResult<()>;
    fn delete_content_with_image_cleanup(&self, id: i64, app_data_dir: &Path)
        -> Result<(), String>;
    fn move_content_to_library(
        &self,
        input: MoveContentInput,
        app_data_dir: &Path,
    ) -> Result<Content, String>;
    fn replace_content_media(
        &self,
        content_id: i64,
        file_data: &[u8],
        file_name: Option<&str>,
        media_type: &str,
        app_data_dir: &Path,
    ) -> Result<String, String>;
}

/// Library CRUD, ordering, and deletion with media cleanup.
pub trait LibraryStore {
    fn create_library(
        &self,
        input: CreateLibraryInput,
        is_premium: bool,
    ) -> Result<Library, LibraryError>;
    fn get_libraries(&self) -> SqliteResult<Vec<Library>>;
    fn get_library(&self, id: i64) -> SqliteResult<Library>;
    fn update_library(&self, input: UpdateLibraryInput) -> Result<Library, LibraryError>;
    fn update_library_position(&self, input: UpdateLibraryPositionInput) -> SqliteResult<()>;
    fn delete_library(&self, id: i64) -> SqliteResult<()>;
    fn delete_library_with_image_cleanup(&self, id: i64, app_data_dir: &Path)
        -> Result<(), String>;
}

/// License singleton row operations.
pub trait LicenseStore {
    fn get_license(&self) -> SqliteResult<License>;
    fn save_license_with_instance(
        &self,
        input: SaveLicenseWithInstanceInput,
    ) -> SqliteResult<License>;
    fn update_license_instance_id(&self, instance_id: Option<String>) -> SqliteResult<License>;
    fn update_license_validation(
        &self,
        input: UpdateLicenseValidationInput,
    ) -> SqliteResult<License>;
    fn record_license_validation_failure(&self, last_failure_at: i64) -> SqliteResult<License>;
}

/// Key-value settings operations.
pub trait SettingsStore {
    fn get_setting(&self, key: &str) -> SqliteResult<Option<String>>;
    fn set_setting(&self, input: SetSettingInput) -> SqliteResult<()>;
}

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
