// License Management Module for Press Insert
// Handles license activation, validation, and deactivation

use crate::machine_id;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::AppHandle;

/// Lemon Squeezy API configuration
const LEMON_SQUEEZY_API_BASE: &str = "https://api.lemonsqueezy.com/v1";
const LEMON_SQUEEZY_VALIDATE_ENDPOINT: &str = "/licenses/validate";
#[cfg(debug_assertions)]
const DEV_SUPER_LICENSE_KEY: &str = "super-license";

/// Environment variable for Lemon Squeezy API key
const LEMON_SQUEEZY_API_KEY_ENV: &str = "LEMON_SQUEEZY_API_KEY";

/// Get Lemon Squeezy API key from environment
/// Returns None if not set, allowing operation without authentication
/// (which may work for public license validation)
fn get_api_key() -> Option<String> {
    std::env::var(LEMON_SQUEEZY_API_KEY_ENV).ok()
}

/// License validation policy
pub(crate) const LICENSE_OFFLINE_GRACE_DAYS: i64 = 7;
pub(crate) const LICENSE_MAX_CONSECUTIVE_FAILURES: i32 = 30;

/// License validation result
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LicenseValidationResult {
    pub valid: bool,
    pub error: Option<String>,
    pub license_key: Option<String>,
    pub activation_limit: Option<u32>,
    pub usage_count: Option<u32>,
    pub instance_count: Option<u32>,
    pub instance_id: Option<String>,
}

/// License info returned to frontend
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LicenseInfo {
    pub is_active: bool,
    pub is_premium: bool,
    pub license_key: Option<String>,
    pub machine_code: String,
    pub activated_at: Option<i64>,
    pub last_validated_at: Option<i64>,
    pub deactivated_at: Option<i64>,
    pub deactivation_pending_sync: bool,
    pub deactivation_sync_attempts: i32,
    pub last_deactivation_sync_error: Option<String>,
    pub validation_status: String,
    pub instance_id: Option<String>,
}

/// License activation result
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActivationResult {
    pub success: bool,
    pub message: String,
    pub license_info: Option<LicenseInfo>,
    pub requires_migration: bool,
}

/// License state for offline grace period tracking
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LicenseState {
    pub is_active: bool,
    pub activated_at: Option<i64>,
    pub last_validated_at: Option<i64>,
    pub consecutive_failures: i32,
    pub last_failure_at: Option<i64>,
}

#[derive(Debug, Clone, Default)]
pub struct LicenseInfoContext {
    pub deactivated_at: Option<i64>,
    pub deactivation_pending_sync: bool,
    pub deactivation_sync_attempts: i32,
    pub last_deactivation_sync_error: Option<String>,
    pub instance_id: Option<String>,
}

/// Error types for license operations
#[derive(Debug)]
pub enum LicenseError {
    MachineMismatch,
    NetworkError(String),
    ValidationError(String),
    OfflineExpired,
}

impl std::fmt::Display for LicenseError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            LicenseError::MachineMismatch => write!(f, "license is bound to another device"),
            LicenseError::NetworkError(msg) => write!(f, "network error: {}", msg),
            LicenseError::ValidationError(msg) => write!(f, "validation failed: {}", msg),
            LicenseError::OfflineExpired => {
                write!(f, "offline grace period expired; connect to the internet")
            }
        }
    }
}
/// Lemon Squeezy validate request
#[derive(Debug, Serialize)]
struct ValidateRequest {
    license_key: String,
    instance_name: Option<String>,
}

/// Lemon Squeezy validate response
#[derive(Debug, Deserialize)]
struct ValidateResponse {
    valid: bool,
    #[serde(default)]
    error: Option<String>,
    #[serde(default)]
    license_key: Option<LemonSqueezyLicenseKey>,
    #[serde(default)]
    instance_id: Option<String>,
}

#[derive(Debug, Deserialize)]
struct LemonSqueezyLicenseKey {
    #[serde(default)]
    key: String,
    #[serde(default)]
    activation_limit: Option<u32>,
    #[serde(default)]
    usage_count: u32,
    #[serde(default)]
    instance_count: u32,
}

fn current_unix_timestamp() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs() as i64)
        .unwrap_or(0)
}

fn should_suggest_migration(error_message: Option<&str>) -> bool {
    error_message
        .map(|error| error.to_ascii_lowercase())
        .map(|normalized| {
            normalized.contains("already")
                || normalized.contains("another device")
                || normalized.contains("in use")
                || normalized.contains("activated")
                || normalized.contains("bound")
                || normalized.contains("maximum")
        })
        .unwrap_or(false)
}

#[cfg(debug_assertions)]
pub(crate) fn is_dev_super_license_key(license_key: &str) -> bool {
    license_key
        .trim()
        .eq_ignore_ascii_case(DEV_SUPER_LICENSE_KEY)
}

/// HTTP client with timeout
fn create_http_client() -> Client {
    Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .unwrap_or_else(|_| Client::new())
}

fn classify_validate_http_error(
    status: reqwest::StatusCode,
    api_error: Option<String>,
) -> LicenseError {
    let message = api_error.unwrap_or_else(|| format!("API error: {}", status));
    if status.is_client_error() {
        LicenseError::ValidationError(message)
    } else {
        LicenseError::NetworkError(message)
    }
}

fn is_license_usable(state: &LicenseState) -> bool {
    state.is_active && is_offline_grace_period_valid(state)
}

fn get_validation_status(state: &LicenseState, deactivation_pending_sync: bool) -> String {
    if deactivation_pending_sync {
        "pending_deactivation_sync".to_string()
    } else if is_license_usable(state) {
        "active".to_string()
    } else if state.is_active {
        "offline_grace_expired".to_string()
    } else {
        "inactive".to_string()
    }
}

/// Check if offline grace period is valid
pub fn is_offline_grace_period_valid(state: &LicenseState) -> bool {
    let now = current_unix_timestamp();

    // Check consecutive failures
    if state.consecutive_failures >= LICENSE_MAX_CONSECUTIVE_FAILURES {
        return false;
    }

    // Check grace period
    if let Some(last_validated) = state.last_validated_at {
        let days_since_validation = (now - last_validated) / 86400;
        days_since_validation <= LICENSE_OFFLINE_GRACE_DAYS
    } else if let Some(activated) = state.activated_at {
        let days_since_activation = (now - activated) / 86400;
        days_since_activation <= LICENSE_OFFLINE_GRACE_DAYS
    } else {
        false
    }
}

/// Validate license key with Lemon Squeezy API
pub async fn validate_license_online(
    license_key: &str,
    machine_code: &str,
) -> Result<LicenseValidationResult, LicenseError> {
    let client = create_http_client();
    let machine_code_prefix: String = machine_code.chars().take(8).collect();

    let request = ValidateRequest {
        license_key: license_key.to_string(),
        instance_name: Some(format!("press-insert-{}", machine_code_prefix)),
    };

    let url = format!(
        "{}{}",
        LEMON_SQUEEZY_API_BASE, LEMON_SQUEEZY_VALIDATE_ENDPOINT
    );

    // Build request with optional Authorization header
    let mut request_builder = client
        .post(&url)
        .json(&request)
        .header("Accept", "application/json");

    // Add Authorization header if API key is available
    if let Some(api_key) = get_api_key() {
        request_builder = request_builder.header("Authorization", format!("Bearer {}", api_key));
    }

    let response = request_builder
        .send()
        .await
        .map_err(|e| LicenseError::NetworkError(e.to_string()))?;

    if !response.status().is_success() {
        let status = response.status();
        let api_error = response
            .json::<ValidateResponse>()
            .await
            .ok()
            .and_then(|data| data.error);
        return Err(classify_validate_http_error(status, api_error));
    }

    let data: ValidateResponse = response
        .json()
        .await
        .map_err(|e| LicenseError::ValidationError(e.to_string()))?;

    Ok(LicenseValidationResult {
        valid: data.valid,
        error: data.error,
        license_key: data.license_key.as_ref().map(|k| k.key.clone()),
        activation_limit: data.license_key.as_ref().and_then(|k| k.activation_limit),
        usage_count: data.license_key.as_ref().map(|k| k.usage_count),
        instance_count: data.license_key.as_ref().map(|k| k.instance_count),
        instance_id: data.instance_id,
    })
}

/// Validate license locally (for offline use)
pub fn validate_license_offline(
    stored_machine_code: Option<&str>,
    state: &LicenseState,
) -> Result<LicenseValidationResult, LicenseError> {
    let current_machine_code = machine_id::get_machine_code()
        .map_err(|_| LicenseError::ValidationError("failed to get machine code".to_string()))?;

    // Check if machine code matches
    let stored_machine_code = stored_machine_code.ok_or_else(|| {
        LicenseError::ValidationError("license is missing bound machine code".to_string())
    })?;

    if stored_machine_code != current_machine_code {
        return Err(LicenseError::MachineMismatch);
    }

    // Check offline grace period
    if !is_offline_grace_period_valid(state) {
        return Err(LicenseError::OfflineExpired);
    }

    Ok(LicenseValidationResult {
        valid: state.is_active,
        error: None,
        license_key: None,
        activation_limit: None,
        usage_count: None,
        instance_count: None,
        instance_id: None,
    })
}

/// Activate a license key
pub async fn activate_license(
    license_key: &str,
    _api_key: Option<&str>,
) -> Result<ActivationResult, LicenseError> {
    let machine_code = machine_id::get_machine_code()
        .map_err(|_| LicenseError::ValidationError("failed to get machine code".to_string()))?;

    // Validate with Lemon Squeezy
    let validation_result = validate_license_online(license_key, &machine_code).await?;

    if !validation_result.valid {
        let validation_error = validation_result.error.clone();
        return Ok(ActivationResult {
            success: false,
            message: validation_error.unwrap_or_else(|| "license validation failed".to_string()),
            license_info: None,
            requires_migration: should_suggest_migration(validation_result.error.as_deref()),
        });
    }

    let now = current_unix_timestamp();

    Ok(ActivationResult {
        success: true,
        message: "License activated successfully".to_string(),
        license_info: Some(LicenseInfo {
            is_active: true,
            is_premium: true,
            license_key: Some(license_key.to_string()),
            machine_code,
            activated_at: Some(now),
            last_validated_at: Some(now),
            deactivated_at: None,
            deactivation_pending_sync: false,
            deactivation_sync_attempts: 0,
            last_deactivation_sync_error: None,
            validation_status: "active".to_string(),
            instance_id: validation_result.instance_id,
        }),
        requires_migration: false,
    })
}

/// Get license info from state
pub fn get_license_info_from_state(
    license_key: Option<String>,
    machine_code: Option<String>,
    state: &LicenseState,
    context: LicenseInfoContext,
) -> LicenseInfo {
    let validation_status = get_validation_status(state, context.deactivation_pending_sync);
    let is_usable = is_license_usable(state) && !context.deactivation_pending_sync;

    LicenseInfo {
        is_active: is_usable,
        is_premium: is_usable,
        license_key,
        machine_code: machine_code.unwrap_or_else(|| {
            machine_id::get_machine_code().unwrap_or_else(|_| "unavailable".to_string())
        }),
        activated_at: state.activated_at,
        last_validated_at: state.last_validated_at,
        deactivated_at: context.deactivated_at,
        deactivation_pending_sync: context.deactivation_pending_sync,
        deactivation_sync_attempts: context.deactivation_sync_attempts,
        last_deactivation_sync_error: context.last_deactivation_sync_error,
        validation_status,
        instance_id: context.instance_id,
    }
}

/// Record a validation failure
pub fn record_validation_failure(state: &mut LicenseState) {
    state.consecutive_failures += 1;

    state.last_failure_at = Some(current_unix_timestamp());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_offline_grace_period_valid() {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64;

        let state = LicenseState {
            is_active: true,
            activated_at: Some(now - 86400), // 1 day ago
            last_validated_at: Some(now - 86400),
            consecutive_failures: 0,
            last_failure_at: None,
        };

        assert!(is_offline_grace_period_valid(&state));
    }

    #[test]
    fn test_offline_grace_period_expired() {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64;

        let state = LicenseState {
            is_active: true,
            activated_at: Some(now - (8 * 86400)), // 8 days ago
            last_validated_at: Some(now - (8 * 86400)),
            consecutive_failures: 0,
            last_failure_at: None,
        };

        assert!(!is_offline_grace_period_valid(&state));
    }

    #[test]
    fn test_offline_grace_period_invalid_when_failures_exceed_limit() {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64;

        let state = LicenseState {
            is_active: true,
            activated_at: Some(now - 86400), // 1 day ago
            last_validated_at: Some(now - 86400),
            consecutive_failures: LICENSE_MAX_CONSECUTIVE_FAILURES,
            last_failure_at: Some(now - 60),
        };

        assert!(!is_offline_grace_period_valid(&state));
    }

    #[test]
    fn test_validate_license_offline_machine_mismatch_returns_error() {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64;

        let state = LicenseState {
            is_active: true,
            activated_at: Some(now - 3600),
            last_validated_at: Some(now - 3600),
            consecutive_failures: 0,
            last_failure_at: None,
        };

        let current_machine_code =
            machine_id::get_machine_code().expect("machine code should be available in tests");
        let mismatched_machine_code = format!("{}-mismatch", current_machine_code);

        let result = validate_license_offline(Some(&mismatched_machine_code), &state);
        assert!(matches!(result, Err(LicenseError::MachineMismatch)));
    }

    #[test]
    fn test_validate_license_offline_returns_valid_when_machine_matches_and_grace_is_valid() {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64;

        let state = LicenseState {
            is_active: true,
            activated_at: Some(now - 3600),
            last_validated_at: Some(now - 3600),
            consecutive_failures: 0,
            last_failure_at: None,
        };

        let current_machine_code =
            machine_id::get_machine_code().expect("machine code should be available in tests");

        let result = validate_license_offline(Some(&current_machine_code), &state)
            .expect("offline validation should succeed");
        assert!(result.valid);
        assert!(result.error.is_none());
    }

    #[test]
    fn test_should_suggest_migration_detects_activation_conflicts() {
        assert!(should_suggest_migration(Some(
            "license already in use on another device"
        )));
        assert!(should_suggest_migration(Some(
            "maximum activations reached"
        )));
        assert!(!should_suggest_migration(Some("network timeout")));
        assert!(!should_suggest_migration(None));
    }

    #[test]
    fn test_validation_status_pending_deactivation_sync_takes_precedence() {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64;

        let state = LicenseState {
            is_active: true,
            activated_at: Some(now - 86400),
            last_validated_at: Some(now - 86400),
            consecutive_failures: 0,
            last_failure_at: None,
        };

        let info = get_license_info_from_state(
            Some("key-123".to_string()),
            Some("machine-123".to_string()),
            &state,
            LicenseInfoContext {
                deactivated_at: Some(now),
                deactivation_pending_sync: true,
                deactivation_sync_attempts: 2,
                last_deactivation_sync_error: Some("network timeout".to_string()),
                instance_id: Some("instance-123".to_string()),
            },
        );

        assert_eq!(info.validation_status, "pending_deactivation_sync");
        assert!(!info.is_active);
        assert!(info.deactivation_pending_sync);
        assert_eq!(info.deactivation_sync_attempts, 2);
        assert_eq!(
            info.last_deactivation_sync_error.as_deref(),
            Some("network timeout")
        );
    }

    #[test]
    fn test_validation_status_offline_grace_expired_when_active_but_not_usable() {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64;

        let state = LicenseState {
            is_active: true,
            activated_at: Some(now - (8 * 86400)),
            last_validated_at: Some(now - (8 * 86400)),
            consecutive_failures: 0,
            last_failure_at: None,
        };

        let info = get_license_info_from_state(
            Some("key-123".to_string()),
            Some("machine-123".to_string()),
            &state,
            LicenseInfoContext::default(),
        );

        assert_eq!(info.validation_status, "offline_grace_expired");
    }

    #[test]
    fn test_classify_validate_http_error_client_error_maps_to_validation_error() {
        let error = classify_validate_http_error(
            reqwest::StatusCode::UNAUTHORIZED,
            Some("invalid license key".to_string()),
        );
        match error {
            LicenseError::ValidationError(message) => {
                assert_eq!(message, "invalid license key")
            }
            _ => panic!("expected validation error"),
        }
    }

    #[test]
    fn test_classify_validate_http_error_server_error_maps_to_network_error() {
        let error = classify_validate_http_error(reqwest::StatusCode::INTERNAL_SERVER_ERROR, None);
        match error {
            LicenseError::NetworkError(message) => {
                assert!(message.contains("500"));
            }
            _ => panic!("expected network error"),
        }
    }

    #[cfg(debug_assertions)]
    #[test]
    fn test_super_license_key_is_only_enabled_in_debug_builds() {
        assert!(is_dev_super_license_key("super-license"));
        assert!(is_dev_super_license_key("SUPER-LICENSE"));
        assert!(!is_dev_super_license_key("super-license-plus"));
    }
}

// ============================================================================
// Tauri Commands
// ============================================================================

/// Tauri command to activate a license
#[tauri::command]
pub async fn activate_license_command(
    app_handle: AppHandle,
    license_key: String,
) -> Result<ActivationResult, String> {
    #[cfg(debug_assertions)]
    let mut result = if is_dev_super_license_key(&license_key) {
        let machine_code = machine_id::get_machine_code().map_err(|e| e.to_string())?;
        let now = current_unix_timestamp();

        ActivationResult {
            success: true,
            message: "SUPER LICENSE activated.".to_string(),
            license_info: Some(LicenseInfo {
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
        activate_license(&license_key, None)
            .await
            .map_err(|e| e.to_string())?
    };

    #[cfg(not(debug_assertions))]
    let mut result = activate_license(&license_key, None)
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
        use crate::database::SaveLicenseWithInstanceInput;
        crate::database::with_database(&app_handle, |db| {
            db.save_license_with_instance(SaveLicenseWithInstanceInput {
                license_key: license_key.clone(),
                machine_code: license_info.machine_code.clone(),
                instance_id: license_info.instance_id.clone(),
            })
            .map(|_| ())
            .map_err(|error| error.to_string())
        })?;
    }

    Ok(result)
}

/// Tauri command to validate the current license
#[tauri::command]
pub async fn validate_license_command(
    app_handle: AppHandle,
) -> Result<LicenseValidationResult, String> {
    // Get license from database
    let license = crate::database::with_database(&app_handle, |db| {
        db.get_license().map_err(|error| error.to_string())
    })?;

    // If no license is active, return inactive
    if !license.is_active || license.license_key.is_none() {
        return Ok(LicenseValidationResult {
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
        use crate::database::UpdateLicenseValidationInput;
        let now = current_unix_timestamp();
        crate::database::with_database(&app_handle, |db| {
            db.update_license_validation(UpdateLicenseValidationInput {
                is_active: true,
                last_validated_at: now,
            })
            .map(|_| ())
            .map_err(|error| error.to_string())
        })?;

        return Ok(LicenseValidationResult {
            valid: true,
            error: None,
            license_key: Some(license_key),
            activation_limit: None,
            usage_count: None,
            instance_count: None,
            instance_id: Some("dev-super-license".to_string()),
        });
    }

    let machine_code = machine_id::get_machine_code().map_err(|e| e.to_string())?;
    let stored_machine_code = license.machine_code.clone();
    let existing_instance_id = license.instance_id.clone();
    let fallback_last_validated_at = license
        .last_validated_at
        .unwrap_or_else(current_unix_timestamp);

    // Enforce machine binding before attempting any network validation.
    if stored_machine_code.as_deref() != Some(machine_code.as_str()) {
        use crate::database::UpdateLicenseValidationInput;
        crate::database::with_database(&app_handle, |db| {
            db.update_license_validation(UpdateLicenseValidationInput {
                is_active: false,
                last_validated_at: fallback_last_validated_at,
            })
            .map(|_| ())
            .map_err(|error| error.to_string())
        })?;

        return Ok(LicenseValidationResult {
            valid: false,
            error: Some("license is bound to another device".to_string()),
            license_key: Some(license_key),
            activation_limit: None,
            usage_count: None,
            instance_count: None,
            instance_id: existing_instance_id,
        });
    }

    let mut state = LicenseState {
        is_active: license.is_active,
        activated_at: license.activated_at,
        last_validated_at: license.last_validated_at,
        consecutive_failures: license.consecutive_failures,
        last_failure_at: license.last_failure_at,
    };

    // Try online validation first
    let online_result = validate_license_online(&license_key, &machine_code).await;

    match online_result {
        Ok(result) if result.valid => {
            use crate::database::UpdateLicenseValidationInput;
            let now = current_unix_timestamp();

            crate::database::with_database(&app_handle, |db| {
                db.update_license_validation(UpdateLicenseValidationInput {
                    is_active: true,
                    last_validated_at: now,
                })
                .map(|_| ())
                .map_err(|error| error.to_string())
            })?;

            // If instance_id is returned, update it in database
            if let Some(ref instance_id) = result.instance_id {
                crate::database::with_database(&app_handle, |db| {
                    db.update_license_instance_id(Some(instance_id.clone()))
                        .map(|_| ())
                        .map_err(|error| error.to_string())
                })?;
            }

            Ok(result)
        }
        Ok(result) => {
            // Online response confirmed invalid license; do not fallback offline.
            use crate::database::UpdateLicenseValidationInput;
            crate::database::with_database(&app_handle, |db| {
                db.update_license_validation(UpdateLicenseValidationInput {
                    is_active: false,
                    last_validated_at: fallback_last_validated_at,
                })
                .map(|_| ())
                .map_err(|error| error.to_string())
            })?;

            Ok(result)
        }
        Err(_) => {
            // Network or transport failure: update failure counter then fallback offline.
            record_validation_failure(&mut state);
            if let Some(last_failure_at) = state.last_failure_at {
                crate::database::with_database(&app_handle, |db| {
                    db.record_license_validation_failure(last_failure_at)
                        .map(|_| ())
                        .map_err(|error| error.to_string())
                })?;
            }

            match validate_license_offline(stored_machine_code.as_deref(), &state) {
                Ok(result) => {
                    if !result.valid {
                        use crate::database::UpdateLicenseValidationInput;
                        crate::database::with_database(&app_handle, |db| {
                            db.update_license_validation(UpdateLicenseValidationInput {
                                is_active: false,
                                last_validated_at: fallback_last_validated_at,
                            })
                            .map(|_| ())
                            .map_err(|error| error.to_string())
                        })?;
                    }

                    Ok(result)
                }
                Err(error) => {
                    use crate::database::UpdateLicenseValidationInput;
                    crate::database::with_database(&app_handle, |db| {
                        db.update_license_validation(UpdateLicenseValidationInput {
                            is_active: false,
                            last_validated_at: fallback_last_validated_at,
                        })
                        .map(|_| ())
                        .map_err(|db_error| db_error.to_string())
                    })?;

                    Ok(LicenseValidationResult {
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

/// Tauri command to check if user is premium
#[tauri::command]
pub async fn check_is_premium_command(app_handle: AppHandle) -> Result<bool, String> {
    let license = crate::database::with_database(&app_handle, |db| {
        db.get_license().map_err(|error| error.to_string())
    })?;

    #[cfg(debug_assertions)]
    if license
        .license_key
        .as_deref()
        .map(is_dev_super_license_key)
        .unwrap_or(false)
    {
        return Ok(license.is_active);
    }

    if !license.is_active {
        return Ok(false);
    }

    // Check machine code matches
    let current_machine_code = match machine_id::get_machine_code() {
        Ok(code) => code,
        Err(_) => return Ok(false),
    };

    if license
        .machine_code
        .as_deref()
        .map(|stored_code| stored_code != current_machine_code)
        .unwrap_or(true)
    {
        return Ok(false);
    }

    let state = LicenseState {
        is_active: license.is_active,
        activated_at: license.activated_at,
        last_validated_at: license.last_validated_at,
        consecutive_failures: license.consecutive_failures,
        last_failure_at: license.last_failure_at,
    };

    Ok(is_license_usable(&state))
}

/// Tauri command to get license info
#[tauri::command]
pub async fn get_license_info_command(app_handle: AppHandle) -> Result<LicenseInfo, String> {
    let license = crate::database::with_database(&app_handle, |db| {
        db.get_license().map_err(|error| error.to_string())
    })?;

    #[cfg(debug_assertions)]
    if license
        .license_key
        .as_deref()
        .map(is_dev_super_license_key)
        .unwrap_or(false)
    {
        return Ok(LicenseInfo {
            is_active: license.is_active,
            is_premium: license.is_active,
            license_key: license.license_key,
            machine_code: license.machine_code.unwrap_or_else(|| {
                machine_id::get_machine_code().unwrap_or_else(|_| "unavailable".to_string())
            }),
            activated_at: license.activated_at,
            last_validated_at: Some(current_unix_timestamp()),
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

    let state = LicenseState {
        is_active: license.is_active,
        activated_at: license.activated_at,
        last_validated_at: license.last_validated_at,
        consecutive_failures: license.consecutive_failures,
        last_failure_at: license.last_failure_at,
    };

    Ok(get_license_info_from_state(
        license.license_key,
        license.machine_code,
        &state,
        LicenseInfoContext {
            deactivated_at: license.deactivated_at,
            deactivation_pending_sync: license.deactivation_pending_sync,
            deactivation_sync_attempts: license.deactivation_sync_attempts,
            last_deactivation_sync_error: license.last_deactivation_sync_error,
            instance_id: license.instance_id,
        },
    ))
}
