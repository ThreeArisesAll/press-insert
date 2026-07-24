//! Tauri commands for StoreKit IAP (macOS only).

use serde::Serialize;
use tauri::AppHandle;

use super::ffi;
use crate::error::PressInsertError;
use crate::services;

/// Result of a purchase attempt.
#[derive(Debug, Clone, Serialize)]
pub struct PurchaseResult {
    pub success: bool,
    pub message: String,
}

/// Purchase the Pro IAP via StoreKit.
#[tauri::command]
pub async fn purchase_pro_command(
    app_handle: AppHandle,
) -> Result<PurchaseResult, PressInsertError> {
    // Dev super-license bypass in debug builds.
    #[cfg(debug_assertions)]
    {
        let license = services::get_license(&app_handle)?;
        if license
            .license_key
            .as_deref()
            .map(|k| k.trim().eq_ignore_ascii_case("super-license"))
            .unwrap_or(false)
        {
            return Ok(PurchaseResult {
                success: true,
                message: "Super license active (debug)".to_string(),
            });
        }
    }

    let outcome = ffi::purchase().await?;

    if outcome.success {
        // Update license table: mark as active.
        let now = crate::license::core::current_unix_timestamp();
        services::update_license_validation(&app_handle, true, now)?;
    }

    Ok(PurchaseResult {
        success: outcome.success,
        message: outcome
            .error
            .unwrap_or_else(|| "Purchase successful".to_string()),
    })
}

/// Restore purchases — re-check StoreKit entitlement and update local cache.
#[tauri::command]
pub async fn restore_purchases_command(app_handle: AppHandle) -> Result<(), PressInsertError> {
    let entitled = ffi::check_entitlement();
    let now = crate::license::core::current_unix_timestamp();
    services::update_license_validation(&app_handle, entitled, now)?;
    Ok(())
}

/// Check StoreKit entitlement — called at app startup to refresh cache.
#[tauri::command]
pub async fn check_storekit_entitlement_command(
    app_handle: AppHandle,
) -> Result<bool, PressInsertError> {
    let entitled = ffi::check_entitlement();
    let now = crate::license::core::current_unix_timestamp();
    services::update_license_validation(&app_handle, entitled, now)?;
    Ok(entitled)
}
