// License management core logic
// Handles license validation, activation, and grace period tracking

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

pub(crate) fn current_unix_timestamp() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs() as i64)
        .unwrap_or(0)
}

pub(crate) fn should_suggest_migration(error_message: Option<&str>) -> bool {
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

#[cfg(debug_assertions)]
pub(crate) fn is_super_license(license_key: Option<&str>) -> bool {
    license_key.map(is_dev_super_license_key).unwrap_or(false)
}

/// HTTP client with timeout
fn create_http_client() -> Client {
    Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .unwrap_or_else(|_| Client::new())
}

pub(crate) fn classify_validate_http_error(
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

pub(crate) fn is_license_usable(state: &LicenseState) -> bool {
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
    current_machine_code: &str,
    state: &LicenseState,
) -> Result<LicenseValidationResult, LicenseError> {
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

pub(crate) fn update_validation(
    app_handle: &AppHandle,
    is_active: bool,
    last_validated_at: i64,
) -> Result<(), String> {
    crate::services::update_license_validation(app_handle, is_active, last_validated_at)
}
