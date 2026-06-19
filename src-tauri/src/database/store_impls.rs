//! Trait implementations for `Database`.
//!
//! Each trait delegates to the corresponding inherent `Database` methods
//! defined in the repository sub-modules. This keeps the repository files
//! unchanged while giving the compiler the ability to enforce domain
//! boundaries at call sites that use trait bounds.

use super::db::Database;
use super::*;

// ── ContentStore ─────────────────────────────────────────────────────────

impl ContentStore for Database {
    fn get_content(&self, id: i64) -> SqliteResult<Content> {
        self.get_content(id)
    }

    fn get_contents(&self, library_id: i64) -> SqliteResult<Vec<Content>> {
        self.get_contents(library_id)
    }

    fn get_contents_bulk(&self, library_ids: &[i64]) -> SqliteResult<Vec<Content>> {
        self.get_contents_bulk(library_ids)
    }

    fn get_contents_by_rapid_ids(&self, rapid_ids: &[i64]) -> SqliteResult<Vec<Content>> {
        self.get_contents_by_rapid_ids(rapid_ids)
    }

    fn get_contents_by_library(&self, library_id: i64) -> SqliteResult<Vec<Content>> {
        self.get_contents_by_library(library_id)
    }

    fn get_oldest_content_ids(
        &self,
        library_id: i64,
        count_to_delete: usize,
    ) -> SqliteResult<Vec<i64>> {
        self.get_oldest_content_ids(library_id, count_to_delete)
    }

    fn count_contents(&self, library_id: i64) -> SqliteResult<i64> {
        self.count_contents(library_id)
    }

    fn find_url_content(&self, library_id: i64, url_value: &str) -> SqliteResult<Option<Content>> {
        self.find_url_content(library_id, url_value)
    }

    fn create_content(&self, input: CreateContentInput) -> SqliteResult<Content> {
        self.create_content(input)
    }

    fn create_text_content_replacing_duplicates(
        &self,
        library_id: i64,
        text_value: &str,
        app_data_dir: &Path,
    ) -> Result<Content, String> {
        self.create_text_content_replacing_duplicates(library_id, text_value, app_data_dir)
    }

    fn create_url_content_replacing_duplicates(
        &self,
        library_id: i64,
        url_value: &str,
        app_data_dir: &Path,
    ) -> Result<Content, String> {
        self.create_url_content_replacing_duplicates(library_id, url_value, app_data_dir)
    }

    fn update_content(&self, input: UpdateContentInput) -> SqliteResult<Content> {
        self.update_content(input)
    }

    fn update_content_with_image_cleanup(
        &self,
        input: UpdateContentInput,
        app_data_dir: &Path,
    ) -> Result<Content, String> {
        self.update_content_with_image_cleanup(input, app_data_dir)
    }

    fn set_content_tags(
        &self,
        input: UpdateContentTagsInput,
    ) -> SqliteResult<SetContentTagsResult> {
        self.set_content_tags(input)
    }

    fn update_content_position(&self, input: UpdateContentPositionInput) -> SqliteResult<()> {
        self.update_content_position(input)
    }

    fn update_contents_positions(&self, input: UpdateContentPositionsInput) -> SqliteResult<()> {
        self.update_contents_positions(input)
    }

    fn update_content_starred(&self, input: UpdateContentStarredInput) -> SqliteResult<Content> {
        self.update_content_starred(input)
    }

    fn update_content_rapid_id(&self, input: UpdateContentRapidIdInput) -> SqliteResult<Content> {
        self.update_content_rapid_id(input)
    }

    fn delete_content(&self, id: i64) -> SqliteResult<()> {
        self.delete_content(id)
    }

    fn delete_content_with_image_cleanup(
        &self,
        id: i64,
        app_data_dir: &Path,
    ) -> Result<(), String> {
        self.delete_content_with_image_cleanup(id, app_data_dir)
    }

    fn move_content_to_library(
        &self,
        input: MoveContentInput,
        app_data_dir: &Path,
    ) -> Result<Content, String> {
        self.move_content_to_library(input, app_data_dir)
    }

    fn replace_content_media(
        &self,
        content_id: i64,
        file_data: &[u8],
        file_name: Option<&str>,
        media_type: &str,
        app_data_dir: &Path,
    ) -> Result<String, String> {
        self.replace_content_media(content_id, file_data, file_name, media_type, app_data_dir)
    }
}

// ── LibraryStore ─────────────────────────────────────────────────────────

impl LibraryStore for Database {
    fn create_library(
        &self,
        input: CreateLibraryInput,
        is_premium: bool,
    ) -> Result<Library, LibraryError> {
        self.create_library(input, is_premium)
    }

    fn get_libraries(&self) -> SqliteResult<Vec<Library>> {
        self.get_libraries()
    }

    fn get_library(&self, id: i64) -> SqliteResult<Library> {
        self.get_library(id)
    }

    fn update_library(&self, input: UpdateLibraryInput) -> Result<Library, LibraryError> {
        self.update_library(input)
    }

    fn update_library_position(&self, input: UpdateLibraryPositionInput) -> SqliteResult<()> {
        self.update_library_position(input)
    }

    fn delete_library(&self, id: i64) -> SqliteResult<()> {
        self.delete_library(id)
    }

    fn delete_library_with_image_cleanup(
        &self,
        id: i64,
        app_data_dir: &Path,
    ) -> Result<(), String> {
        self.delete_library_with_image_cleanup(id, app_data_dir)
            .map_err(|e| e.to_string())
    }
}

// ── LicenseStore ─────────────────────────────────────────────────────────

impl LicenseStore for Database {
    fn get_license(&self) -> SqliteResult<License> {
        self.get_license()
    }

    fn save_license_with_instance(
        &self,
        input: SaveLicenseWithInstanceInput,
    ) -> SqliteResult<License> {
        self.save_license_with_instance(input)
    }

    fn update_license_instance_id(&self, instance_id: Option<String>) -> SqliteResult<License> {
        self.update_license_instance_id(instance_id)
    }

    fn update_license_validation(
        &self,
        input: UpdateLicenseValidationInput,
    ) -> SqliteResult<License> {
        self.update_license_validation(input)
    }

    fn record_license_validation_failure(&self, last_failure_at: i64) -> SqliteResult<License> {
        self.record_license_validation_failure(last_failure_at)
    }
}

// ── SettingsStore ────────────────────────────────────────────────────────

impl SettingsStore for Database {
    fn get_setting(&self, key: &str) -> SqliteResult<Option<String>> {
        self.get_setting(key)
    }

    fn set_setting(&self, input: SetSettingInput) -> SqliteResult<()> {
        self.set_setting(input)
    }
}
