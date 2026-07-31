//! Unit tests for the platform-agnostic core of `ClipboardManager`.
//!
//! These cover the shared lifecycle barrier and content selection logic
//! (`choose_content_from_candidates`) exercised by every monitoring path.
//!
//! Platform-specific paths (Windows `GetClipboardSequenceNumber`, macOS
//! `NSPasteboard` Objective-C calls) require a live OS clipboard and are
//! not unit-tested here.

use super::core::{stop_monitoring_if_running, ClipboardManager};
use crate::clipboard::content::ClipboardContent;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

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
// Monitor lifecycle
// -----------------------------------------------------------------------

#[test]
fn stop_waits_for_in_flight_write_and_invalidates_worker() {
    let monitor_write_gate = Arc::new(Mutex::new(()));
    let is_running = Arc::new(Mutex::new(true));
    let monitor_epoch = Arc::new(AtomicU64::new(1));
    let write_permit =
        ClipboardManager::monitor_write_permit(&monitor_write_gate, &is_running, &monitor_epoch, 1)
            .expect("active worker should receive a write permit");

    let (attempted_tx, attempted_rx) = mpsc::channel();
    let (stopped_tx, stopped_rx) = mpsc::channel();
    let thread_gate = Arc::clone(&monitor_write_gate);
    let thread_running = Arc::clone(&is_running);
    let thread_epoch = Arc::clone(&monitor_epoch);
    let stop_thread = std::thread::spawn(move || {
        attempted_tx.send(()).unwrap();
        let result = stop_monitoring_if_running(&thread_gate, &thread_running, &thread_epoch);
        stopped_tx.send(result).unwrap();
    });

    attempted_rx.recv_timeout(Duration::from_secs(1)).unwrap();
    assert!(
        stopped_rx.recv_timeout(Duration::from_millis(50)).is_err(),
        "stop must wait while a monitor write is in flight"
    );

    drop(write_permit);
    assert!(stopped_rx
        .recv_timeout(Duration::from_secs(1))
        .unwrap()
        .unwrap());
    stop_thread.join().unwrap();

    assert!(!*is_running.lock().unwrap());
    assert_eq!(monitor_epoch.load(Ordering::SeqCst), 2);
    assert!(
        ClipboardManager::monitor_write_permit(
            &monitor_write_gate,
            &is_running,
            &monitor_epoch,
            1,
        )
        .is_none(),
        "stopped worker must not reacquire persistence access"
    );
}

#[test]
fn stop_fails_closed_when_write_gate_is_poisoned() {
    let monitor_write_gate = Arc::new(Mutex::new(()));
    let poison_gate = Arc::clone(&monitor_write_gate);
    assert!(std::thread::spawn(move || {
        let _guard = poison_gate.lock().unwrap();
        panic!("poison monitor write gate");
    })
    .join()
    .is_err());

    let is_running = Mutex::new(true);
    let monitor_epoch = AtomicU64::new(7);
    let error =
        stop_monitoring_if_running(&monitor_write_gate, &is_running, &monitor_epoch).unwrap_err();

    assert!(error.contains("Failed to stop clipboard monitoring"));
    assert!(*is_running.lock().unwrap());
    assert_eq!(monitor_epoch.load(Ordering::SeqCst), 7);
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
