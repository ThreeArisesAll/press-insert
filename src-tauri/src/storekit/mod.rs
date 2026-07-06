//! StoreKit 2 bridge for macOS App Store IAP.
//!
//! On macOS: delegates to Swift bridge via FFI.
//! On non-macOS: compiles as empty module (no StoreKit).

pub const STOREKIT_PRODUCT_ID: &str = "com.pressinsert.pro";

#[cfg(target_os = "macos")]
pub mod ffi;

#[cfg(target_os = "macos")]
pub mod commands;

#[cfg(test)]
mod tests;
