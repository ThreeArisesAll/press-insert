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
mod tests {
    //! Unit tests for the platform-agnostic core of `ClipboardManager`.
    //!
    //! These cover the content hashing / dedup decision (`save_if_content_changed`)
    //! and the content selection logic (`choose_content_from_candidates`) — both
    //! `pub(crate)` and exercised by every monitoring path on every platform.
    //!
    //! Platform-specific paths (Windows `GetClipboardSequenceNumber`, macOS
    //! `NSPasteboard` Objective-C calls) are covered by the integration test
    //! in `tests/clipboard_monitoring.rs` since they require a live OS clipboard.

    use super::core::ClipboardManager;
    use crate::clipboard::content::ClipboardContent;
    use std::sync::Arc;
    use std::sync::Mutex;

    // -----------------------------------------------------------------------
    // save_if_content_changed
    // -----------------------------------------------------------------------

    #[test]
    fn save_if_content_changed_saves_on_first_call() {
        let last_hash = Arc::new(Mutex::new(None));
        let saved = ClipboardManager::save_if_content_changed(&last_hash, 42, || Ok(()));
        assert!(saved);
        assert_eq!(*last_hash.lock().unwrap(), Some(42));
    }

    #[test]
    fn save_if_content_changed_skips_duplicate_hash() {
        let last_hash = Arc::new(Mutex::new(Some(42)));
        let save_count = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let save_count_clone = save_count.clone();
        let saved = ClipboardManager::save_if_content_changed(&last_hash, 42, move || {
            save_count_clone.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            Ok(())
        });
        assert!(!saved);
        assert_eq!(save_count.load(std::sync::atomic::Ordering::SeqCst), 0);
    }

    #[test]
    fn save_if_content_changed_saves_when_hash_differs() {
        let last_hash = Arc::new(Mutex::new(Some(42)));
        let saved = ClipboardManager::save_if_content_changed(&last_hash, 99, || Ok(()));
        assert!(saved);
        assert_eq!(*last_hash.lock().unwrap(), Some(99));
    }

    #[test]
    fn save_if_content_changed_does_not_update_hash_on_save_failure() {
        let last_hash = Arc::new(Mutex::new(Some(42)));
        let saved = ClipboardManager::save_if_content_changed(&last_hash, 99, || {
            Err("disk full".to_string())
        });
        assert!(!saved);
        // Hash must remain 42 so the next attempt re-tries
        assert_eq!(*last_hash.lock().unwrap(), Some(42));
    }

    #[test]
    fn save_if_content_changed_returns_false_when_lock_is_poisoned() {
        // A poisoned mutex returns `Err(PoisonError)` from `lock()`. The
        // implementation must treat that as "skip save" — no panic, no save.
        let last_hash = Arc::new(Mutex::new(None::<u64>));
        let last_hash_for_panic = last_hash.clone();
        let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(move || {
            let _guard = last_hash_for_panic.lock().unwrap();
            panic!("intentional panic while holding lock");
        }));
        // The mutex is now poisoned. The next call must still succeed
        // (not panic) and skip the save.
        let saved = ClipboardManager::save_if_content_changed(&last_hash, 42, || Ok(()));
        assert!(!saved);
    }

    // -----------------------------------------------------------------------
    // choose_content_from_candidates
    // -----------------------------------------------------------------------

    #[test]
    fn choose_content_prefers_text_over_image() {
        let result = ClipboardManager::choose_content_from_candidates(
            Some("hello".to_string()),
            Some(vec![0x89, 0x50, 0x4E, 0x47]),
        );
        assert!(matches!(result, Some(ClipboardContent::Text(t)) if t == "hello"));
    }

    #[test]
    fn choose_content_classifies_url_text_as_url() {
        let result = ClipboardManager::choose_content_from_candidates(
            Some("https://example.com".to_string()),
            None,
        );
        assert!(matches!(result, Some(ClipboardContent::Url(_))));
    }

    #[test]
    fn choose_content_skips_whitespace_only_text() {
        let result = ClipboardManager::choose_content_from_candidates(
            Some("   \n\t  ".to_string()),
            Some(vec![1, 2, 3]),
        );
        // Whitespace-only text should NOT be preferred over an available image
        assert!(matches!(result, Some(ClipboardContent::Image(_))));
    }

    #[test]
    fn choose_content_returns_image_when_no_text() {
        let result = ClipboardManager::choose_content_from_candidates(
            None,
            Some(vec![0x89, 0x50, 0x4E, 0x47]),
        );
        assert!(matches!(result, Some(ClipboardContent::Image(_))));
    }

    #[test]
    fn choose_content_returns_none_when_both_empty() {
        let result = ClipboardManager::choose_content_from_candidates(None, None);
        assert!(result.is_none());
    }

    #[test]
    fn choose_content_returns_none_when_text_is_empty_and_no_image() {
        let result = ClipboardManager::choose_content_from_candidates(Some(String::new()), None);
        assert!(result.is_none());
    }

    // -----------------------------------------------------------------------
    // wrap_dib_with_bitmap_file_header (Windows-specific, pure function)
    // -----------------------------------------------------------------------

    #[cfg(target_os = "windows")]
    #[test]
    fn wrap_dib_rejects_truncated_input() {
        // Less than the minimum 40-byte BITMAPINFOHEADER
        assert!(super::windows::wrap_dib_with_bitmap_file_header(&[0; 10]).is_none());
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn wrap_dib_rejects_invalid_header_size() {
        // header_size < 40 is invalid
        let mut bytes = vec![0u8; 40];
        bytes[0..4].copy_from_slice(&20u32.to_le_bytes()); // bogus header size
        assert!(super::windows::wrap_dib_with_bitmap_file_header(&bytes).is_none());
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn wrap_dib_produces_valid_bmp_header() {
        // Minimal valid BITMAPINFOHEADER (40 bytes, 24-bit, no palette, single pixel)
        let mut dib = vec![0u8; 40 + 4]; // header + 1 BGRA pixel
        dib[0..4].copy_from_slice(&40u32.to_le_bytes()); // header size
        dib[4..8].copy_from_slice(&1i32.to_le_bytes()); // width
        dib[8..12].copy_from_slice(&1i32.to_le_bytes()); // height
        dib[12..14].copy_from_slice(&1u16.to_le_bytes()); // planes
        dib[14..16].copy_from_slice(&32u32.to_le_bytes()); // bit_count (32-bit)
                                                           // clr_used stays 0, so no palette

        let bmp =
            super::windows::wrap_dib_with_bitmap_file_header(&dib).expect("wrap should succeed");
        assert_eq!(&bmp[0..2], b"BM");
        let file_size = u32::from_le_bytes(bmp[2..6].try_into().unwrap());
        assert_eq!(file_size as usize, bmp.len());
        // 32-bit DIB with 0 palette entries → pixel offset = 14 + 40 = 54
        let pixel_offset = u32::from_le_bytes(bmp[10..14].try_into().unwrap());
        assert_eq!(pixel_offset, 54);
    }
}
