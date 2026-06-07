//! License service — wraps `license_repository` calls.
//!
//! Provides business-semantic functions for persisting and retrieving license
//! data. Used by `license/` modules to avoid direct `with_database` calls.

use tauri::AppHandle;

use crate::database;
use crate::database::{License, SaveLicenseWithInstanceInput, UpdateLicenseValidationInput};

/// Retrieve the license record from the database.
///
/// Returns the full [`License`] row, or an error if no license row exists
/// (the database is expected to always have row id=1 after initialization).
pub fn get_license(app_handle: &AppHandle) -> Result<License, String> {
    database::with_database(app_handle, |db| {
        db.get_license().map_err(|error| error.to_string())
    })
}

/// Persist a newly activated license with its instance ID.
pub fn save_license_with_instance(
    app_handle: &AppHandle,
    input: SaveLicenseWithInstanceInput,
) -> Result<(), String> {
    database::with_database(app_handle, |db| {
        db.save_license_with_instance(input)
            .map(|_| ())
            .map_err(|error| error.to_string())
    })
}

/// Update the stored instance ID for the current license.
pub fn update_license_instance_id(
    app_handle: &AppHandle,
    instance_id: Option<String>,
) -> Result<(), String> {
    database::with_database(app_handle, |db| {
        db.update_license_instance_id(instance_id)
            .map(|_| ())
            .map_err(|error| error.to_string())
    })
}

/// Update the validation status and timestamp of the current license.
pub fn update_license_validation(
    app_handle: &AppHandle,
    is_active: bool,
    last_validated_at: i64,
) -> Result<(), String> {
    database::with_database(app_handle, |db| {
        db.update_license_validation(UpdateLicenseValidationInput {
            is_active,
            last_validated_at,
        })
        .map(|_| ())
        .map_err(|error| error.to_string())
    })
}

/// Record a failed online validation attempt.
pub fn record_license_validation_failure(
    app_handle: &AppHandle,
    last_failure_at: i64,
) -> Result<(), String> {
    database::with_database(app_handle, |db| {
        db.record_license_validation_failure(last_failure_at)
            .map(|_| ())
            .map_err(|error| error.to_string())
    })
}
