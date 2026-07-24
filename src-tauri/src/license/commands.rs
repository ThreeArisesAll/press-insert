// Tauri commands for license management

use tauri::AppHandle;

use super::core;
use crate::error::PressInsertError;

#[cfg(debug_assertions)]
use super::core::is_dev_super_license_key;
#[cfg(debug_assertions)]
use super::core::is_super_license;

/// Tauri command to activate a license
#[tauri::command]
pub async fn activate_license_command(
    app_handle: AppHandle,
    license_key: String,
) -> Result<core::ActivationResult, PressInsertError> {
    #[cfg(debug_assertions)]
    let mut result = if is_dev_super_license_key(&license_key) {
        let machine_code = crate::machine_id::get_machine_code().map_err(|e| e.to_string())?;
        let now = core::current_unix_timestamp();

        core::ActivationResult {
            success: true,
            message: "SUPER LICENSE activated.".to_string(),
            license_info: Some(core::LicenseInfo {
                is_active: true,
                is_premium: true,
                license_key: Some(license_key.clone()),
                machine_code,
                activated_at: Some(now),
                last_validated_at: Some(now),
                deactivated_at: None,
                deactivation_pending_sync: false,
                deactivation_sync_attempts: 0,
                last_deactivation_sync_error: None,
                validation_status: "active".to_string(),
                instance_id: Some("dev-super-license".to_string()),
            }),
            requires_migration: false,
        }
    } else {
        core::activate_license(&license_key, None)
            .await
            .map_err(|e| e.to_string())?
    };

    #[cfg(not(debug_assertions))]
    let mut result = core::activate_license(&license_key, None)
        .await
        .map_err(|e| e.to_string())?;

    if !result.success {
        if result.requires_migration {
            result.message = format!(
                "{}\n\nThis license is already bound to another device. License migration is disabled for this product.",
                result.message
            );
            result.requires_migration = false;
        }

        return Ok(result);
    }

    // Save to database if activation succeeded
    if let Some(license_info) = &result.license_info {
        crate::services::save_license_with_instance(
            &app_handle,
            crate::database::SaveLicenseWithInstanceInput {
                license_key: license_key.clone(),
                machine_code: license_info.machine_code.clone(),
                instance_id: license_info.instance_id.clone(),
            },
        )?;
    }

    Ok(result)
}

/// Tauri command to validate the current license
#[tauri::command]
#[allow(unreachable_code)]
pub async fn validate_license_command(
    app_handle: AppHandle,
) -> Result<core::LicenseValidationResult, PressInsertError> {
    // Get license from database
    let license = crate::services::get_license(&app_handle)?;

    // If no license is active, return inactive
    if !license.is_active || license.license_key.is_none() {
        return Ok(core::LicenseValidationResult {
            valid: false,
            error: None,
            license_key: None,
            activation_limit: None,
            usage_count: None,
            instance_count: None,
            instance_id: None,
        });
    }

    let license_key = license
        .license_key
        .ok_or_else(|| "license key is missing".to_string())?;

    #[cfg(debug_assertions)]
    if is_dev_super_license_key(&license_key) {
        let now = core::current_unix_timestamp();
        core::update_validation(&app_handle, true, now)?;

        return Ok(core::LicenseValidationResult {
            valid: true,
            error: None,
            license_key: Some(license_key),
            activation_limit: None,
            usage_count: None,
            instance_count: None,
            instance_id: Some("dev-super-license".to_string()),
        });
    }

    let machine_code = crate::machine_id::get_machine_code().map_err(|e| e.to_string())?;
    let stored_machine_code = license.machine_code.clone();
    let existing_instance_id = license.instance_id.clone();
    let fallback_last_validated_at = license
        .last_validated_at
        .unwrap_or_else(core::current_unix_timestamp);

    // Enforce machine binding before attempting any network validation.
    if stored_machine_code.as_deref() != Some(machine_code.as_str()) {
        core::update_validation(&app_handle, false, fallback_last_validated_at)?;

        return Ok(core::LicenseValidationResult {
            valid: false,
            error: Some("license is bound to another device".to_string()),
            license_key: Some(license_key),
            activation_limit: None,
            usage_count: None,
            instance_count: None,
            instance_id: existing_instance_id,
        });
    }

    let mut state = core::LicenseState {
        is_active: license.is_active,
        activated_at: license.activated_at,
        last_validated_at: license.last_validated_at,
        consecutive_failures: license.consecutive_failures,
        last_failure_at: license.last_failure_at,
    };

    // Try online validation first
    let online_result = core::validate_license_online(&license_key, &machine_code).await;

    match online_result {
        Ok(result) if result.valid => {
            let now = core::current_unix_timestamp();
            core::update_validation(&app_handle, true, now)?;

            // If instance_id is returned, update it in database
            if let Some(ref instance_id) = result.instance_id {
                crate::services::update_license_instance_id(
                    &app_handle,
                    Some(instance_id.clone()),
                )?;
            }

            Ok(result)
        }
        Ok(result) => {
            // Online response confirmed invalid license; do not fallback offline.
            core::update_validation(&app_handle, false, fallback_last_validated_at)?;

            Ok(result)
        }
        Err(_) => {
            // Network or transport failure: update failure counter then fallback offline.
            core::record_validation_failure(&mut state);
            if let Some(failure_at) = state.last_failure_at {
                crate::services::record_license_validation_failure(&app_handle, failure_at)?;
            }

            match core::validate_license_offline(
                stored_machine_code.as_deref(),
                &machine_code,
                &state,
            ) {
                Ok(result) => Ok(result),
                Err(error) => {
                    core::update_validation(&app_handle, false, fallback_last_validated_at)?;

                    Ok(core::LicenseValidationResult {
                        valid: false,
                        error: Some(error.to_string()),
                        license_key: Some(license_key),
                        activation_limit: None,
                        usage_count: None,
                        instance_count: None,
                        instance_id: existing_instance_id,
                    })
                }
            }
        }
    }
}

/// Tauri command to get license info
#[tauri::command]
#[allow(unreachable_code)]
pub async fn get_license_info_command(
    app_handle: AppHandle,
) -> Result<core::LicenseInfo, PressInsertError> {
    let license = crate::services::get_license(&app_handle)?;

    #[cfg(debug_assertions)]
    if is_super_license(license.license_key.as_deref()) {
        return Ok(core::LicenseInfo {
            is_active: license.is_active,
            is_premium: license.is_active,
            license_key: license.license_key,
            machine_code: license.machine_code.unwrap_or_else(|| {
                crate::machine_id::get_machine_code().unwrap_or_else(|_| "unavailable".to_string())
            }),
            activated_at: license.activated_at,
            last_validated_at: Some(core::current_unix_timestamp()),
            deactivated_at: license.deactivated_at,
            deactivation_pending_sync: false,
            deactivation_sync_attempts: 0,
            last_deactivation_sync_error: None,
            validation_status: if license.is_active {
                "active".to_string()
            } else {
                "inactive".to_string()
            },
            instance_id: Some("dev-super-license".to_string()),
        });
    }

    let state = core::LicenseState {
        is_active: license.is_active,
        activated_at: license.activated_at,
        last_validated_at: license.last_validated_at,
        consecutive_failures: license.consecutive_failures,
        last_failure_at: license.last_failure_at,
    };

    Ok(core::get_license_info_from_state(
        license.license_key,
        license.machine_code,
        &state,
        core::LicenseInfoContext {
            deactivated_at: license.deactivated_at,
            deactivation_pending_sync: license.deactivation_pending_sync,
            deactivation_sync_attempts: license.deactivation_sync_attempts,
            last_deactivation_sync_error: license.last_deactivation_sync_error,
            instance_id: license.instance_id,
        },
    ))
}

/// Dev-only command to toggle premium entitlement for testing Free/Pro UX.
///
/// Only available in debug builds. When enabling:
/// - If the dev super-license key is not yet set, activates it (writes
///   `super-license` to the DB with `is_active = 1`).
/// - If already set, just flips `is_active` to `1`.
/// When disabling, sets `is_active = 0` while keeping the license key so the
/// toggle can be reversed.
///
/// The frontend refreshes the license store after calling this.
#[cfg(debug_assertions)]
#[tauri::command]
pub async fn dev_toggle_premium_command(
    app_handle: AppHandle,
    enabled: bool,
) -> Result<(), PressInsertError> {
    let now = core::current_unix_timestamp();
    let license = crate::services::get_license(&app_handle)?;

    if enabled {
        if !is_super_license(license.license_key.as_deref()) {
            // First-time activation of the dev super-license key.
            let machine_code =
                crate::machine_id::get_machine_code().unwrap_or_else(|_| "unavailable".to_string());
            crate::services::save_license_with_instance(
                &app_handle,
                crate::database::SaveLicenseWithInstanceInput {
                    license_key: "super-license".to_string(),
                    machine_code,
                    instance_id: Some("dev-super-license".to_string()),
                },
            )?;
        } else {
            crate::services::update_license_validation(&app_handle, true, now)?;
        }
    } else {
        // Deactivate while preserving the license key for re-toggling.
        crate::services::update_license_validation(&app_handle, false, now)?;
    }

    Ok(())
}
