//! Windows implementation: uses WebView2's `ICoreWebView2.CapturePreview` to
//! capture the webview contents as a PNG image into an in-memory IStream,
//! then copies the bytes into a `Vec<u8>`.
//!
//! The hidden webview still renders its contents (the `visible(false)` flag
//! in `WebviewWindowBuilder` only hides the native window, not the webview
//! surface itself), which is required for `CapturePreview` to produce a
//! non-empty image. This mirrors the macOS `WKWebView.takeSnapshot` flow.

use std::sync::{Arc, Mutex};
use tauri::webview::PlatformWebview;
use tokio::sync::oneshot;
use webview2_com::CapturePreviewCompletedHandler;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2, COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
};
use windows::Win32::Foundation::HGLOBAL;
use windows::Win32::System::Com::{
    IStream, StructuredStorage::CreateStreamOnHGlobal, STREAM_SEEK_SET,
};

pub(super) fn take_snapshot(
    platform_webview: PlatformWebview,
    tx: oneshot::Sender<Result<Vec<u8>, String>>,
) {
    let tx = Arc::new(Mutex::new(Some(tx)));

    // Tauri exposes the ICoreWebView2Controller (and through it the
    // ICoreWebView2) for Windows webviews. `with_webview` runs on the
    // UI thread, which is the only thread that may touch WebView2
    // interfaces.
    let core_webview2: ICoreWebView2 = match unsafe { platform_webview.controller().CoreWebView2() }
    {
        Ok(c) => c,
        Err(e) => {
            if let Some(tx) = tx.lock().unwrap_or_else(|e| e.into_inner()).take() {
                let _ = tx.send(Err(format!(
                    "ICoreWebView2Controller.CoreWebView2 failed: {}",
                    format_error(e)
                )));
            }
            return;
        }
    };

    // Create an in-memory IStream that receives the PNG bytes. Passing
    // a null HGLOBAL asks the system to allocate a fresh HGLOBAL, and
    // `fDeleteOnRelease = true` causes it to be freed when the last
    // IStream reference is released.
    //
    // COM reference counting handles cleanup automatically:
    // - The local `stream` binding holds one reference
    // - `stream_for_callback.clone()` adds another for the callback closure
    // - When this function returns, `stream` drops and releases its ref
    // - When the callback completes, `stream_for_callback` drops and releases its ref
    // - At that point, refcount reaches 0 and the HGLOBAL is freed (fDeleteOnRelease=true)
    let stream = match unsafe { CreateStreamOnHGlobal(HGLOBAL(std::ptr::null_mut()), true) } {
        Ok(s) => s,
        Err(e) => {
            if let Some(tx) = tx.lock().unwrap_or_else(|e| e.into_inner()).take() {
                let _ = tx.send(Err(format!(
                    "CreateStreamOnHGlobal failed: {}",
                    format_error(e)
                )));
            }
            return;
        }
    };

    // Clone the stream (COM refcount++) so the callback can read it
    // even after the local binding in this frame goes out of scope.
    let stream_for_callback = stream.clone();
    let tx_for_callback = tx.clone();

    // The webview2-com `completed_callback` macro generates a closure of
    // shape `FnOnce(Result<()>) -> Result<()>` — the `webview2_com`
    // crate installs a custom `ClosureArg for HRESULT` impl that maps the
    // raw HRESULT to a clean Rust `Result<(), Error>` via `HRESULT::ok()`.
    let handler = CapturePreviewCompletedHandler::create(Box::new(move |result| {
        // The closure is FnOnce + Send + 'static, so we can't move
        // `tx_for_callback` out. Take from the Option to consume.
        let tx = tx_for_callback
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take();
        let Some(tx) = tx else {
            return Ok(());
        };

        if let Err(e) = result {
            let _ = tx.send(Err(format!(
                "ICoreWebView2.CapturePreview failed: {}",
                format_error(e)
            )));
            return Ok(());
        }

        match read_stream_to_vec(&stream_for_callback) {
            Ok(bytes) => {
                let _ = tx.send(Ok(bytes));
            }
            Err(e) => {
                let _ = tx.send(Err(e));
            }
        }
        Ok(())
    }));

    // Kick off the capture. The completion handler runs on the UI
    // thread when WebView2 has finished writing the PNG.
    if let Err(e) = unsafe {
        core_webview2.CapturePreview(
            COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
            &stream,
            &handler,
        )
    } {
        // CapturePreview rejected the call synchronously — the
        // completion handler will not fire, so propagate the error
        // ourselves to avoid hanging the receiver.
        if let Some(tx) = tx.lock().unwrap_or_else(|e| e.into_inner()).take() {
            let _ = tx.send(Err(format!(
                "ICoreWebView2.CapturePreview call failed: {}",
                format_error(e)
            )));
        }
    }
}

/// Drains an `IStream` (rewound to offset 0) into a `Vec<u8>` by reading
/// fixed-size chunks until the stream reports EOF. We rewind first because
/// WebView2 leaves the stream pointer at the end of the PNG payload.
fn read_stream_to_vec(stream: &IStream) -> Result<Vec<u8>, String> {
    const CHUNK_SIZE: usize = 8 * 1024;
    /// Upper bound on screenshot PNG size (50 MB). A 1280×800 PNG is
    /// typically under 2 MB; anything beyond this almost certainly indicates
    /// a corrupted or unexpected stream.
    const MAX_STREAM_BYTES: usize = 50 * 1024 * 1024;

    let mut new_pos: u64 = 0;
    // `IStream::Seek` returns `Result<(), Error>` in windows-rs 0.61, so
    // we can `?` after converting the error into a String.
    unsafe { stream.Seek(0, STREAM_SEEK_SET, Some(&mut new_pos)) }.map_err(|e| {
        tracing::error!(error = %format_error(e), "Failed to seek stream to beginning");
        format_error(e)
    })?;

    let mut output = Vec::new();
    let mut buffer = vec![0u8; CHUNK_SIZE];
    loop {
        let mut bytes_read: u32 = 0;
        // `IStream::Read` returns a raw `HRESULT` (not a `Result`), so we
        // check it manually. S_OK / S_FALSE both indicate "stop or
        // continue reading per `pcbread`", so we rely on `bytes_read`
        // for the actual EOF signal.
        let read_hr = unsafe {
            stream.Read(
                buffer.as_mut_ptr() as *mut std::ffi::c_void,
                buffer.len() as u32,
                Some(&mut bytes_read),
            )
        };
        if read_hr.is_err() {
            return Err(format!(
                "IStream.Read failed: HRESULT 0x{:08X} ({})",
                read_hr.0 as u32,
                read_hr.message()
            ));
        }
        if bytes_read == 0 {
            break;
        }
        output.extend_from_slice(&buffer[..bytes_read as usize]);
        if output.len() > MAX_STREAM_BYTES {
            return Err(format!(
                "Screenshot stream exceeds maximum allowed size of {} MB",
                MAX_STREAM_BYTES / (1024 * 1024)
            ));
        }
        if (bytes_read as usize) < buffer.len() {
            // Short read means we hit the end of the stream.
            break;
        }
    }

    // Validate that we captured non-empty, valid PNG data
    if output.is_empty() {
        return Err("Captured screenshot is empty".to_string());
    }

    // Verify PNG file header magic bytes: 89 50 4E 47 (‰PNG)
    if output.len() < 4 || &output[0..4] != &[0x89, 0x50, 0x4E, 0x47] {
        return Err("Captured data is not a valid PNG image".to_string());
    }

    Ok(output)
}

/// Formats a `windows::core::Error` (the wrapper used by `Result<()>`-typed
/// COM methods and by the `CapturePreview` callback) into a human-readable
/// string with both the message and hex code, so log lines stay useful even
/// when the message is empty.
fn format_error(err: windows::core::Error) -> String {
    let code = err.code();
    let message = err.message();
    if message.is_empty() {
        format!("HRESULT 0x{:08X}", code.0 as u32)
    } else {
        format!("HRESULT 0x{:08X}: {}", code.0 as u32, message)
    }
}
