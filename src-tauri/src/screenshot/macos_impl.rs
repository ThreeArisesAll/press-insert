//! macOS implementation: uses WKWebView's `takeSnapshotWithConfiguration:completionHandler:`
//! to capture the webview contents as a PNG image.
//!
//! The completion handler signature is `void (^)(NSImage *, NSError *)`.
//! We convert NSImage → TIFF → NSBitmapImageRep → PNG NSData → Vec<u8>.

use std::sync::{Arc, Mutex};
use tauri::webview::PlatformWebview;
use tokio::sync::oneshot;

pub(super) fn take_snapshot(
    platform_webview: PlatformWebview,
    tx: oneshot::Sender<Result<Vec<u8>, String>>,
) {
    use cocoa::base::{id, nil};
    use objc::{class, msg_send, sel, sel_impl};

    // Wrap the sender in Arc<Mutex<Option<>>> so the ObjC block (which must
    // be Fn) can consume it via Option::take.
    let tx = Arc::new(Mutex::new(Some(tx)));

    unsafe {
        let inner = platform_webview.inner();
        if inner.is_null() {
            let _ = tx
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .take()
                .map(|tx| tx.send(Err("Platform webview inner pointer is null".to_string())));
            return;
        }
        let wkwebview: id = inner.cast();

        // Create WKSnapshotConfiguration.
        let snapshot_config: id = msg_send![class!(WKSnapshotConfiguration), alloc];
        let snapshot_config: id = msg_send![snapshot_config, init];

        // Build the completion handler block: void (^)(NSImage *, NSError *)
        let block = block::ConcreteBlock::new(move |image: id, _error: id| {
            let tx = tx.lock().unwrap_or_else(|e| e.into_inner()).take();
            if let Some(tx) = tx {
                if image == nil {
                    let _ = tx.send(Err("WKWebView.takeSnapshot returned nil image".to_string()));
                    return;
                }

                // Get TIFF representation from NSImage.
                let tiff_data: id = msg_send![image, TIFFRepresentation];
                if tiff_data == nil {
                    let _ = tx.send(Err(
                        "Failed to get TIFF representation from snapshot".to_string()
                    ));
                    return;
                }

                // Convert TIFF to PNG via NSBitmapImageRep.
                let rep: id = msg_send![class!(NSBitmapImageRep), alloc];
                let rep: id = msg_send![rep, initWithData: tiff_data];
                if rep == nil {
                    let _ = tx.send(Err(
                        "Failed to create NSBitmapImageRep from TIFF data".to_string()
                    ));
                    return;
                }

                // NSBitmapImageFileTypePNG = 4
                let png_data: id = msg_send![rep, representationUsingType: 4 properties: nil];

                if png_data == nil {
                    let _ = tx.send(Err("Failed to convert to PNG data".to_string()));
                    return;
                }

                let length: usize = msg_send![png_data, length];
                let bytes_ptr: *const u8 = msg_send![png_data, bytes];

                if bytes_ptr.is_null() || length == 0 {
                    let _ = tx.send(Err(
                        "PNG data has null bytes pointer or zero length".to_string()
                    ));
                    return;
                }

                let png_bytes = std::slice::from_raw_parts(bytes_ptr, length).to_vec();

                // Validate PNG magic bytes (‰PNG) to match the Windows
                // implementation's guard and give a clear error instead of
                // passing invalid bytes to compress_and_resize_image.
                const PNG_MAGIC: [u8; 4] = [0x89, 0x50, 0x4E, 0x47];
                if png_bytes.len() < 4 || png_bytes[0..4] != PNG_MAGIC {
                    let _ = tx.send(Err("Captured data is not a valid PNG image".to_string()));
                    return;
                }

                let _ = tx.send(Ok(png_bytes));
            }
        });
        let block = block.copy();

        let _: () = msg_send![
            wkwebview,
            takeSnapshotWithConfiguration: snapshot_config
            completionHandler: block
        ];
    }
}
