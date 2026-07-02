//! Shared constants, event names, and status types for the PI trigger system.
//!
//! Trigger prefixes:
//! * `TRIGGER_PREFIX_ASTERISK` = `"*-"` — lookup by rapid-ID.
//! * `TRIGGER_PREFIX_EQUALS` = `"=-"` — alternate trigger prefix.
//!
//! IPC event names (emitted by the backend, consumed by the frontend):
//! * `pi://template_values_requested` — the trigger expression contains
//!   `{{variable}}` placeholders; frontend shows a template-fill dialog.
//! * `pi://insert_success` / `pi://lookup_failed` — outcome feedback.
//! * `pi://direct_insert_cleared` — the trigger token was removed via backspace
//!   on a silent-clear failure (Content ID not found, template cancel). Used by
//!   the frontend to play a cancel sound without showing a notification.
//!
//! [`DirectInsertListenerStatus`] is the public status payload returned by
//! [`get_direct_insert_listener_status`](super::get_direct_insert_listener_status).

pub const AUTO_APPEND_COMBO_SPACE_SETTING_KEY: &str = "pi_auto_append_combo_space";
pub const AUTO_APPEND_COMBO_SPACE_DEFAULT: bool = true;
pub const TRIGGER_PREFIX_ASTERISK: &str = "*-";
pub const TRIGGER_PREFIX_EQUALS: &str = "=-";
pub const TRIGGER_PREFIXES: &[&str] = &[TRIGGER_PREFIX_ASTERISK, TRIGGER_PREFIX_EQUALS];
pub(crate) use crate::events::{
    PI_DIRECT_INSERT_CLEARED as DIRECT_INSERT_CLEARED_EVENT,
    PI_INSERT_SUCCESS as INSERT_SUCCESS_EVENT, PI_LOOKUP_FAILED as LOOKUP_FAILED_EVENT,
    PI_TEMPLATE_VALUES_REQUESTED as DIRECT_INSERT_TEMPLATE_VALUES_REQUEST_EVENT,
};
pub const DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE: &str =
    "Direct Insert template input was cancelled.";
pub const DIRECT_INSERT_TEMPLATE_VALUES_TIMEOUT: std::time::Duration =
    std::time::Duration::from_secs(300);
pub const FOCUS_CHANGED_ERROR_MESSAGE: &str =
    "Focus changed before insertion finished. Re-enter the *- or =- trigger.";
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

pub(crate) use crate::insert_types::InsertPart as DirectInsertPart;

pub(crate) fn parse_bool_setting(raw_value: Option<String>, default_value: bool) -> bool {
    match raw_value.as_deref().map(str::trim) {
        Some(value)
            if value.eq_ignore_ascii_case("true")
                || value == "1"
                || value.eq_ignore_ascii_case("on")
                || value.eq_ignore_ascii_case("yes") =>
        {
            true
        }
        Some(value)
            if value.eq_ignore_ascii_case("false")
                || value == "0"
                || value.eq_ignore_ascii_case("off")
                || value.eq_ignore_ascii_case("no") =>
        {
            false
        }
        Some(_) => default_value,
        None => default_value,
    }
}
