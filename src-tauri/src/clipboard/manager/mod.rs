//! ClipboardManager -- the central orchestrator for clipboard monitoring.

mod core;

#[cfg(target_os = "macos")]
mod macos;

#[cfg(target_os = "windows")]
pub(crate) mod windows;

pub use core::ClipboardManager;

#[cfg(test)]
mod tests;
