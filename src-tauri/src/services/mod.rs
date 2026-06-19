//! Service layer between database and business modules.
//!
//! Business modules MUST use this layer instead of calling `with_database`
//! directly. Each service wraps one or more repository calls with business
//! semantics appropriate to its domain.

mod content_service;
mod license_service;
mod settings_service;

pub use content_service::*;
pub use license_service::*;
pub use settings_service::*;
