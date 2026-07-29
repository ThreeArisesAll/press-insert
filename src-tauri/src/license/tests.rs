#![allow(clippy::module_inception)]

#[cfg(test)]
mod tests {
    use crate::license::core;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn now_ts() -> i64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64
    }

    #[test]
    fn test_offline_grace_period_valid() {
        let now = now_ts();

        let state = core::LicenseState {
            is_active: true,
            activated_at: Some(now - 86400), // 1 day ago
            last_validated_at: Some(now - 86400),
            consecutive_failures: 0,
            last_failure_at: None,
        };

        assert!(core::is_offline_grace_period_valid(&state));
    }

    #[test]
    fn test_offline_grace_period_expired() {
        let now = now_ts();

        let state = core::LicenseState {
            is_active: true,
            activated_at: Some(now - (8 * 86400)), // 8 days ago
            last_validated_at: Some(now - (8 * 86400)),
            consecutive_failures: 0,
            last_failure_at: None,
        };

        assert!(!core::is_offline_grace_period_valid(&state));
    }

    #[test]
    fn test_offline_grace_period_invalid_when_failures_exceed_limit() {
        let now = now_ts();

        let state = core::LicenseState {
            is_active: true,
            activated_at: Some(now - 86400), // 1 day ago
            last_validated_at: Some(now - 86400),
            consecutive_failures: core::LICENSE_MAX_CONSECUTIVE_FAILURES,
            last_failure_at: Some(now - 60),
        };

        assert!(!core::is_offline_grace_period_valid(&state));
    }

    #[test]
    fn test_validate_license_offline_machine_mismatch_returns_error() {
        let now = now_ts();

        let state = core::LicenseState {
            is_active: true,
            activated_at: Some(now - 3600),
            last_validated_at: Some(now - 3600),
            consecutive_failures: 0,
            last_failure_at: None,
        };

        let current_machine_code = crate::machine_id::get_machine_code()
            .expect("machine code should be available in tests");
        let mismatched_machine_code = format!("{}-mismatch", current_machine_code);

        let result = core::validate_license_offline(
            Some(&mismatched_machine_code),
            &current_machine_code,
            &state,
        );
        assert!(matches!(result, Err(core::LicenseError::MachineMismatch)));
    }

    #[test]
    fn test_validate_license_offline_returns_valid_when_machine_matches_and_grace_is_valid() {
        let now = now_ts();

        let state = core::LicenseState {
            is_active: true,
            activated_at: Some(now - 3600),
            last_validated_at: Some(now - 3600),
            consecutive_failures: 0,
            last_failure_at: None,
        };

        let current_machine_code = crate::machine_id::get_machine_code()
            .expect("machine code should be available in tests");

        let result = core::validate_license_offline(
            Some(&current_machine_code),
            &current_machine_code,
            &state,
        )
        .expect("offline validation should succeed");
        assert!(result.valid);
        assert!(result.error.is_none());
    }

    #[test]
    fn test_should_suggest_migration_detects_activation_conflicts() {
        assert!(core::should_suggest_migration(Some(
            "license already in use on another device"
        )));
        assert!(core::should_suggest_migration(Some(
            "maximum activations reached"
        )));
        assert!(!core::should_suggest_migration(Some("network timeout")));
        assert!(!core::should_suggest_migration(None));
    }

    #[test]
    fn test_validation_status_pending_deactivation_sync_takes_precedence() {
        let now = now_ts();

        let state = core::LicenseState {
            is_active: true,
            activated_at: Some(now - 86400),
            last_validated_at: Some(now - 86400),
            consecutive_failures: 0,
            last_failure_at: None,
        };

        let info = core::get_license_info_from_state(
            Some("key-123".to_string()),
            Some("machine-123".to_string()),
            &state,
            core::LicenseInfoContext {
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
        let now = now_ts();

        let state = core::LicenseState {
            is_active: true,
            activated_at: Some(now - (8 * 86400)),
            last_validated_at: Some(now - (8 * 86400)),
            consecutive_failures: 0,
            last_failure_at: None,
        };

        let info = core::get_license_info_from_state(
            Some("key-123".to_string()),
            Some("machine-123".to_string()),
            &state,
            core::LicenseInfoContext::default(),
        );

        assert_eq!(info.validation_status, "offline_grace_expired");
    }

    #[test]
    fn test_classify_validate_http_error_client_error_maps_to_validation_error() {
        let error = core::classify_validate_http_error(
            reqwest::StatusCode::UNAUTHORIZED,
            Some("invalid license key".to_string()),
        );
        match error {
            core::LicenseError::ValidationError(message) => {
                assert_eq!(message, "invalid license key")
            }
            _ => panic!("expected validation error"),
        }
    }

    #[test]
    fn test_classify_validate_http_error_server_error_maps_to_network_error() {
        let error =
            core::classify_validate_http_error(reqwest::StatusCode::INTERNAL_SERVER_ERROR, None);
        match error {
            core::LicenseError::NetworkError(message) => {
                assert!(message.contains("500"));
            }
            _ => panic!("expected network error"),
        }
    }

    #[cfg(debug_assertions)]
    #[test]
    fn test_super_license_key_is_only_enabled_in_debug_builds() {
        assert!(core::is_dev_super_license_key("super-license"));
        assert!(core::is_dev_super_license_key("SUPER-LICENSE"));
        assert!(!core::is_dev_super_license_key("super-license-plus"));
    }
}
