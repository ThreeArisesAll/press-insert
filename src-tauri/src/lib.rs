//! Press Insert – shared library crate
//!
//! This module re-exports the internal modules so that integration tests
//! (under `tests/`) can reference them as `press_insert_lib::shortcut`, etc.

/// Extension trait for [`Result`] that adds an ergonomic `.context()` method
/// for attaching descriptive error messages.
///
/// Replaces the common pattern:
/// ```ignore
/// .map_err(|e| format!("Failed to do X: {}", e))
/// ```
/// with:
/// ```ignore
/// .context("Failed to do X")
/// ```
///
/// For messages requiring dynamic values, combine with `format!`:
/// ```ignore
/// .context(format!("Failed to process '{}'", name))
/// ```
pub(crate) trait ErrorContext<T> {
    /// Wraps the error with a descriptive context message.
    fn context(self, message: impl std::fmt::Display) -> Result<T, String>;
}

impl<T, E: std::fmt::Display> ErrorContext<T> for Result<T, E> {
    fn context(self, message: impl std::fmt::Display) -> Result<T, String> {
        self.map_err(|e| format!("{}: {}", message, e))
    }
}

#[cfg(test)]
mod tests {
    use super::ErrorContext;

    #[test]
    fn context_ok_result_passthrough() {
        let result: Result<i32, &str> = Ok(42);
        let got = result.context("Should not change");
        assert_eq!(got, Ok(42));
    }

    #[test]
    fn context_err_adds_prefix() {
        let result: Result<i32, &str> = Err("something broke");
        let got = result.context("Failed to compute");
        assert_eq!(got, Err("Failed to compute: something broke".to_string()));
    }

    #[test]
    fn context_err_with_format_message() {
        let result: Result<i32, &str> = Err("file not found");
        let name = "config.json";
        let got = result.context(format!("Failed to load '{}'", name));
        assert_eq!(
            got,
            Err("Failed to load 'config.json': file not found".to_string())
        );
    }

    #[test]
    fn context_multiple_calls_chain() {
        let result: Result<i32, &str> = Err("inner error");
        let got = result
            .context("Intermediate step")
            .context("Outer step");
        assert_eq!(
            got,
            Err("Outer step: Intermediate step: inner error".to_string())
        );
    }

    #[test]
    fn context_works_with_string_error_type() {
        let result: Result<i32, String> = Err("database error".to_string());
        let got = result.context("Failed to query");
        assert_eq!(got, Err("Failed to query: database error".to_string()));
    }

    #[test]
    fn context_works_with_integer_error_type() {
        let result: Result<i32, i32> = Err(404);
        let got = result.context("Status");
        assert_eq!(got, Err("Status: 404".to_string()));
    }
}

pub mod ai_config;
pub mod ai_engine;
pub mod autostart;
pub mod clipboard;
pub mod constants;
pub mod data_exchange;
pub mod error;
pub mod events;
pub mod database;
pub mod services;
pub mod file_utils;
pub mod insert_coordinator;
pub mod insert_session;
pub mod insert_types;
pub mod license;
pub mod machine_id;
pub mod observability;
pub mod performance;
pub mod pi_trigger;
pub mod screenshot;
pub mod secure_storage;
pub mod shortcut;
pub mod template;
pub mod trackpad_gesture;
pub mod tray;
pub mod window;
