//! Service layer between database and business modules.
//!
//! Business modules MUST use this layer instead of calling `with_database`
//! directly. Each service wraps one or more repository calls with business
//! semantics appropriate to its domain.

// ponytail: shared db_read!/db_write! macros — defined before submodules so they're in scope.
/// Read-through delegation: wraps `with_database_read` + error conversion.
macro_rules! db_read {
    ($app_handle:expr, |$db:ident| $body:expr) => {
        $crate::database::with_database_read($app_handle, |$db| $body.map_err($crate::error::PressInsertError::Database))
            .map_err(|e| e.to_string())
    };
}

/// Write-through delegation: wraps `with_database_write` + error conversion.
macro_rules! db_write {
    ($app_handle:expr, |$db:ident| $body:expr) => {
        $crate::database::with_database_write($app_handle, |$db| $body.map_err($crate::error::PressInsertError::Database))
            .map_err(|e| e.to_string())
    };
}

mod content_service;
mod license_service;
mod settings_service;

pub use content_service::*;
pub use license_service::*;
pub use settings_service::*;
