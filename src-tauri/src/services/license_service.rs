//! License service — wraps `license_repository` calls.
//!
//! Provides business-semantic functions for persisting and retrieving license
//! data. Used by `license/` modules to avoid direct `with_database` calls.

use tauri::AppHandle;

use crate::database;
use crate::database::{License, SaveLicenseWithInstanceInput, UpdateLicenseValidationInput};
use crate::error::PressInsertError;

/// Maximum consecutive validation failures before the offline grace is revoked.
#[cfg(not(target_os = "macos"))]
const LICENSE_MAX_CONSECUTIVE_FAILURES: i32 = 30;

/// Days after last successful validation during which the license is still
/// considered valid without an online check.
#[cfg(not(target_os = "macos"))]
const LICENSE_OFFLINE_GRACE_DAYS: i64 = 7;

#[cfg(debug_assertions)]
fn is_dev_super_license_key(license_key: &str) -> bool {
    license_key.trim().eq_ignore_ascii_case("super-license")
}

/// Retrieve the license record from the database.
///
/// Returns the full [`License`] row, or an error if no license row exists
/// (the database is expected to always have row id=1 after initialization).
pub fn get_license(app_handle: &AppHandle) -> Result<License, String> {
    database::with_database_read(app_handle, |db| {
        db.get_license().map_err(PressInsertError::Database)
    })
    .map_err(|e| e.to_string())
}

/// Check whether the current installation holds a valid premium entitlement.
///
/// This is the single source of truth for "is the user premium?" used by
/// library creation (limit enforcement) and data transfer (import/export).
///
/// Validation logic:
/// 1. In debug builds, a dev super-license key bypasses all checks except `is_active`.
/// 2. `is_active` must be true.
/// 3. The stored `machine_code` must match the current machine code (non-empty).
/// 4. `consecutive_failures` must be below the threshold.
/// 5. The last successful validation (or activation) must be within the offline
///    grace window.
pub fn is_premium_entitled(app_handle: &AppHandle) -> bool {
    #[cfg(target_os = "macos")]
    {
        return is_premium_entitled_macos(app_handle);
    }

    #[cfg(not(target_os = "macos"))]
    {
        let license = match get_license(app_handle) {
            Ok(lic) => lic,
            Err(_) => return false,
        };
        is_premium_entitled_for_license(&license)
    }
}

/// macOS entitlement check — reads StoreKit cache from license table.
/// StoreKit manages device binding and offline caching; we only check is_active.
#[cfg(target_os = "macos")]
fn is_premium_entitled_macos(app_handle: &AppHandle) -> bool {
    let license = match get_license(app_handle) {
        Ok(lic) => lic,
        Err(_) => return false,
    };

    // Dev super-license bypass in debug builds.
    #[cfg(debug_assertions)]
    if license
        .license_key
        .as_deref()
        .map(is_dev_super_license_key)
        .unwrap_or(false)
    {
        return license.is_active;
    }

    license.is_active
}

/// Pure-logic helper that evaluates premium entitlement from a [`License`] row.
/// Separated from `is_premium_entitled` so it can be unit-tested without an
/// `AppHandle`.
#[cfg(not(target_os = "macos"))]
fn is_premium_entitled_for_license(license: &License) -> bool {
    // Dev super-license key bypasses all checks except is_active in debug builds.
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

/// Persist a newly activated license with its instance ID.
pub fn save_license_with_instance(
    app_handle: &AppHandle,
    input: SaveLicenseWithInstanceInput,
) -> Result<(), String> {
    database::with_database_write(app_handle, |db| {
        db.save_license_with_instance(input)
            .map(|_| ())
            .map_err(PressInsertError::Database)
    })
    .map_err(|e| e.to_string())
}

/// Update the stored instance ID for the current license.
pub fn update_license_instance_id(
    app_handle: &AppHandle,
    instance_id: Option<String>,
) -> Result<(), String> {
    database::with_database_write(app_handle, |db| {
        db.update_license_instance_id(instance_id)
            .map(|_| ())
            .map_err(PressInsertError::Database)
    })
    .map_err(|e| e.to_string())
}

/// Update the validation status and timestamp of the current license.
pub fn update_license_validation(
    app_handle: &AppHandle,
    is_active: bool,
    last_validated_at: i64,
) -> Result<(), String> {
    database::with_database_write(app_handle, |db| {
        db.update_license_validation(UpdateLicenseValidationInput {
            is_active,
            last_validated_at,
        })
        .map(|_| ())
        .map_err(PressInsertError::Database)
    })
    .map_err(|e| e.to_string())
}

/// Record a failed online validation attempt.
pub fn record_license_validation_failure(
    app_handle: &AppHandle,
    last_failure_at: i64,
) -> Result<(), String> {
    database::with_database_write(app_handle, |db| {
        db.record_license_validation_failure(last_failure_at)
            .map(|_| ())
            .map_err(PressInsertError::Database)
    })
    .map_err(|e| e.to_string())
}
