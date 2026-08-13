//! ClipboardManager -- the central orchestrator for clipboard monitoring.

mod core;

#[cfg(target_os = "macos")]
mod macos;

#[cfg(target_os = "windows")]
pub(crate) mod windows;

pub(crate) fn platform_clipboard_revision() -> Option<u64> {
    #[cfg(target_os = "macos")]
    {
        u64::try_from(macos::get_macos_pasteboard_change_count()).ok()
    }

    #[cfg(windows)]
    {
        windows::windows_clipboard_sequence_number().map(u64::from)
    }

    #[cfg(not(any(windows, target_os = "macos")))]
    None
}

pub use core::ClipboardManager;

#[cfg(test)]
mod tests;
