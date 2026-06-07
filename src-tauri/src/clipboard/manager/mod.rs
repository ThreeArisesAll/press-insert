//! ClipboardManager -- the central orchestrator for clipboard monitoring.
//!
//! This module is split into sub-modules following the single-responsibility
//! principle:
//!
//! | Module | Responsibility |
//! |---|---|
//! | [`core`] | ClipboardManager struct, lifecycle, content dedup, content selection, cross-platform reading |
//! | [`macos`] | macOS-specific monitoring loop, pasteboard reading, GIF detection |
//! | [`windows`] | Windows-specific monitoring loop, image fallback readers, HDROP file reading |

pub mod core;

#[cfg(target_os = "macos")]
pub(crate) mod macos;

#[cfg(target_os = "windows")]
pub(crate) mod windows;

// Re-export the primary public API
pub use core::ClipboardManager;

#[cfg(test)]
mod tests;
