pub mod commands;
pub mod core;

#[cfg(test)]
mod tests;

pub use core::{
    activate_license, validate_license_online, ActivationResult, LicenseError, LicenseInfo,
    LicenseInfoContext, LicenseState, LicenseValidationResult,
};
