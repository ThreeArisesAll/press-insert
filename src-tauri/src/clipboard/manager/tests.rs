//! Unit tests for the platform-agnostic core of `ClipboardManager`.
//!
//! These cover the content selection logic
//! (`choose_content_from_candidates`) — `pub(crate)` and exercised by every
//! monitoring path on every platform.
//!
//! Platform-specific paths (Windows `GetClipboardSequenceNumber`, macOS
//! `NSPasteboard` Objective-C calls) require a live OS clipboard and are
//! not unit-tested here.

use super::core::ClipboardManager;
use crate::clipboard::content::ClipboardContent;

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
    assert!(matches!(result, Some(ClipboardContent::BinaryFile { .. })));
}

#[test]
fn choose_content_returns_image_when_no_text() {
    let result =
        ClipboardManager::choose_content_from_candidates(None, Some(vec![0x89, 0x50, 0x4E, 0x47]));
    assert!(matches!(result, Some(ClipboardContent::BinaryFile { .. })));
}

#[test]
fn choose_content_returns_none_when_no_usable_content() {
    // No text candidate, no image candidate
    assert!(ClipboardManager::choose_content_from_candidates(None, None).is_none());
    // Empty text is filtered by trim(), no image to fall back to
    assert!(ClipboardManager::choose_content_from_candidates(Some(String::new()), None).is_none());
}

#[test]
fn choose_content_skips_test_sentinel_text() {
    use crate::clipboard::content::CLIPBOARD_TEST_SENTINEL;
    // Sentinel-prefixed text must be ignored so test clipboard writes
    // don't pollute the history database when the app is running.
    let result = ClipboardManager::choose_content_from_candidates(
        Some(format!("{CLIPBOARD_TEST_SENTINEL}clipboard-readiness")),
        None,
    );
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

    let bmp = super::windows::wrap_dib_with_bitmap_file_header(&dib).expect("wrap should succeed");
    assert_eq!(&bmp[0..2], b"BM");
    let file_size = u32::from_le_bytes(bmp[2..6].try_into().unwrap());
    assert_eq!(file_size as usize, bmp.len());
    // 32-bit DIB with 0 palette entries → pixel offset = 14 + 40 = 54
    let pixel_offset = u32::from_le_bytes(bmp[10..14].try_into().unwrap());
    assert_eq!(pixel_offset, 54);
}
