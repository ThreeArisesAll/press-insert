pub mod commands;
pub mod core;

#[cfg(test)]
mod tests;

// Re-export public types and functions for backward compatibility
pub use core::{
    activate_license, validate_license_online, ActivationResult, LicenseError, LicenseInfo,
    LicenseInfoContext, LicenseState, LicenseValidationResult,
};
