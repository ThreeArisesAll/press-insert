#![allow(clippy::module_inception)]

#[cfg(test)]
mod tests {
    // FFI functions can't be unit tested without a real StoreKit environment.
    // These tests verify the Rust-side types and logic only.

    #[cfg(target_os = "macos")]
    #[test]
    fn test_product_info_serde() {
        let json =
            r#"{"id":"com.pressinsert.pro","displayName":"PressInsert Pro","price":"$9.99"}"#;
        let info: super::super::ffi::ProductInfo = serde_json::from_str(json).unwrap();
        assert_eq!(info.id, "com.pressinsert.pro");
        assert_eq!(info.display_name, "PressInsert Pro");
        assert_eq!(info.price, "$9.99");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn test_product_info_invalid_json() {
        let json = r#"{"id":"bad"}"#;
        let result: Result<super::super::ffi::ProductInfo, _> = serde_json::from_str(json);
        assert!(result.is_err());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn test_purchase_outcome_success() {
        let outcome = super::super::ffi::PurchaseOutcome {
            success: true,
            error: None,
        };
        assert!(outcome.success);
        assert!(outcome.error.is_none());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn test_purchase_outcome_failure() {
        let outcome = super::super::ffi::PurchaseOutcome {
            success: false,
            error: Some("User cancelled".to_string()),
        };
        assert!(!outcome.success);
        assert_eq!(outcome.error.as_deref(), Some("User cancelled"));
    }

    #[test]
    fn test_product_id_constant() {
        assert_eq!(super::super::STOREKIT_PRODUCT_ID, "com.pressinsert.pro");
    }
}
