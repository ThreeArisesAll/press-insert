//! Shared constants, event names, and status types for the PI trigger system.
//!
//! Trigger prefixes:
//! * `TRIGGER_PREFIX_ASTERISK` = `"*-"` — lookup by rapid-ID.
//! * `TRIGGER_PREFIX_DASH` = `"--"` — alternate trigger prefix.
//! * `TRIGGER_PREFIX_EQUALS` = `"=-"` — alternate trigger prefix.
//!
//! IPC event names (emitted by the backend, consumed by the frontend):
//! * `pi://template_values_requested` — the trigger expression contains
//!   `{{variable}}` placeholders; frontend shows a template-fill dialog.
//! * `pi://insert_success` / `pi://lookup_failed` — outcome feedback.
//! * `pi://direct_insert_cleared` — the trigger prefix was removed via backspace
//!   on a silent-clear failure (Content ID not found, template cancel). Used by
//!   the frontend to play a cancel sound without showing a notification.
//!
//! [`DirectInsertListenerStatus`] is the public status payload returned by
//! [`get_direct_insert_listener_status`](super::get_direct_insert_listener_status).

pub const AUTO_APPEND_COMBO_SPACE_SETTING_KEY: &str = "pi_auto_append_combo_space";
pub const AUTO_APPEND_COMBO_SPACE_DEFAULT: bool = true;
pub const TRIGGER_PREFIX_ASTERISK: &str = "*-";
pub const TRIGGER_PREFIX_DASH: &str = "--";
pub const TRIGGER_PREFIX_EQUALS: &str = "=-";
pub const TRIGGER_PREFIXES: &[&str] = &[TRIGGER_PREFIX_ASTERISK, TRIGGER_PREFIX_DASH, TRIGGER_PREFIX_EQUALS];
pub const PI_TRIGGER_MAX_BUFFER_LEN: usize = 128;

// Re-exported from the shared `insert_types` module.
pub use crate::insert_types::DirectInsertListenerStatus;

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectInsertTemplateValuesRequest {
    pub request_id: String,
    pub variables: Vec<String>,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolveDirectInsertTemplateValuesInput {
    pub request_id: String,
    pub values: Option<std::collections::HashMap<String, String>>,
    pub error: Option<String>,
}

/// Per-value length cap for template values submitted by the frontend.
///
/// 100 KB is far above any realistic snippet/template variable payload while
/// bounding the O(n) cost of [`sanitize_template_values`] → `render_text` →
/// clipboard write (H-1: DoS hardening at the IPC trust boundary).
pub const MAX_TEMPLATE_VALUE_LEN: usize = 100_000;
/// Maximum number of template key/value pairs accepted in one resolve call.
pub const MAX_TEMPLATE_VALUES_COUNT: usize = 50;
/// Maximum length of the frontend-supplied `error` string (log-bloat bound).
pub const MAX_ERROR_LEN: usize = 1_000;

/// Validate a frontend-supplied [`ResolveDirectInsertTemplateValuesInput`]
/// at the IPC trust boundary (H-1).
///
/// Bounds the number of template values, the length of each value, and the
/// length of the `error` field so a misbehaving webview cannot exhaust memory,
/// freeze the UI, or bloat logs. Pure function — no app state — so it is
/// directly unit-testable.
pub fn validate_resolve_input(
    input: &ResolveDirectInsertTemplateValuesInput,
) -> Result<(), String> {
    if let Some(ref values) = input.values {
        if values.len() > MAX_TEMPLATE_VALUES_COUNT {
            return Err(format!(
                "Too many template values ({} > {MAX_TEMPLATE_VALUES_COUNT}).",
                values.len()
            ));
        }
        for (k, v) in values {
            if v.len() > MAX_TEMPLATE_VALUE_LEN {
                return Err(format!(
                    "Template value '{}' exceeds maximum length ({} > {MAX_TEMPLATE_VALUE_LEN}).",
                    k,
                    v.len()
                ));
            }
        }
    }
    if let Some(ref error) = input.error {
        if error.len() > MAX_ERROR_LEN {
            return Err(format!(
                "Error message too long ({} > {MAX_ERROR_LEN}).",
                error.len()
            ));
        }
    }
    Ok(())
}

pub(crate) fn parse_bool_setting(raw_value: Option<String>, default_value: bool) -> bool {
    match raw_value.as_deref().map(str::trim) {
        Some(value) if value.eq_ignore_ascii_case("true") || value == "1" => true,
        Some(value) if value.eq_ignore_ascii_case("false") || value == "0" => false,
        _ => default_value,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn input(request_id: &str) -> ResolveDirectInsertTemplateValuesInput {
        ResolveDirectInsertTemplateValuesInput {
            request_id: request_id.to_string(),
            values: None,
            error: None,
        }
    }

    #[test]
    fn accepts_empty_input() {
        assert!(validate_resolve_input(&input("req-1")).is_ok());
    }

    #[test]
    fn accepts_values_within_limits() {
        let mut values = HashMap::new();
        values.insert("name".to_string(), "Alice".to_string());
        let mut i = input("req-1");
        i.values = Some(values);
        assert!(validate_resolve_input(&i).is_ok());
    }

    #[test]
    fn rejects_too_many_values() {
        let mut values = HashMap::new();
        for n in 0..(MAX_TEMPLATE_VALUES_COUNT + 1) {
            values.insert(format!("k{n}"), "v".to_string());
        }
        let mut i = input("req-1");
        i.values = Some(values);
        let err = validate_resolve_input(&i).unwrap_err();
        assert!(err.contains("Too many template values"), "{err}");
    }

    #[test]
    fn rejects_oversized_value() {
        let mut values = HashMap::new();
        values.insert("big".to_string(), "x".repeat(MAX_TEMPLATE_VALUE_LEN + 1));
        let mut i = input("req-1");
        i.values = Some(values);
        let err = validate_resolve_input(&i).unwrap_err();
        assert!(
            err.contains("'big'") && err.contains("maximum length"),
            "{err}"
        );
    }

    #[test]
    fn rejects_oversized_error() {
        let mut i = input("req-1");
        i.error = Some("e".repeat(MAX_ERROR_LEN + 1));
        let err = validate_resolve_input(&i).unwrap_err();
        assert!(err.contains("Error message too long"), "{err}");
    }

    #[test]
    fn boundary_values_are_accepted() {
        let mut values = HashMap::new();
        for n in 0..MAX_TEMPLATE_VALUES_COUNT {
            values.insert(format!("k{n}"), "x".repeat(MAX_TEMPLATE_VALUE_LEN));
        }
        let mut i = input("req-1");
        i.values = Some(values);
        i.error = Some("e".repeat(MAX_ERROR_LEN));
        assert!(validate_resolve_input(&i).is_ok());
    }

    // ── parse_bool_setting ──

    #[test]
    fn parse_bool_setting_accepts_true_variants() {
        assert!(parse_bool_setting(Some("true".to_string()), false));
        assert!(parse_bool_setting(Some("TRUE".to_string()), false));
        assert!(parse_bool_setting(Some("1".to_string()), false));
        assert!(parse_bool_setting(Some("  true  ".to_string()), false));
    }

    #[test]
    fn parse_bool_setting_accepts_false_variants() {
        assert!(!parse_bool_setting(Some("false".to_string()), true));
        assert!(!parse_bool_setting(Some("FALSE".to_string()), true));
        assert!(!parse_bool_setting(Some("0".to_string()), true));
    }

    #[test]
    fn parse_bool_setting_returns_default_for_unknown_or_none() {
        assert!(parse_bool_setting(Some("yes".to_string()), true));
        assert!(!parse_bool_setting(Some("yes".to_string()), false));
        assert!(parse_bool_setting(Some("on".to_string()), true));
        assert!(!parse_bool_setting(Some("on".to_string()), false));
        assert!(parse_bool_setting(None, true));
        assert!(!parse_bool_setting(None, false));
        assert!(parse_bool_setting(Some("garbage".to_string()), true));
    }
}
