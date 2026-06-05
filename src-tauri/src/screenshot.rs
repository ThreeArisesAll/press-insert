//! Webview-based page screenshot module.
//!
//! Loads a URL in a hidden webview window, waits for the page to finish
//! loading, takes a snapshot via the platform's native webview API, and
//! returns the PNG bytes.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tokio::sync::oneshot;

/// Timeout for the pre-flight HEAD request (seconds), used to quickly
/// detect unreachable URLs (DNS failure, connection refused, etc.).
const URL_CHECK_TIMEOUT_SECS: u64 = 5;

/// Monotonically increasing counter for generating unique screenshot webview labels.
static SCREENSHOT_LABEL_COUNTER: AtomicU64 = AtomicU64::new(0);

/// RAII guard that destroys the webview window when dropped,
/// ensuring cleanup even on early returns or panics.
struct WebviewGuard(Option<WebviewWindow>);

impl Drop for WebviewGuard {
    fn drop(&mut self) {
        if let Some(window) = self.0.take() {
            let _ = window.destroy();
        }
    }
}

/// Delay after page load before taking the screenshot (milliseconds),
/// allowing JavaScript to render the page content.
const POST_LOAD_DELAY_MS: u64 = 3000;

/// Default viewport width for the screenshot webview.
const SCREENSHOT_WIDTH: f64 = 1280.0;
/// Default viewport height for the screenshot webview.
const SCREENSHOT_HEIGHT: f64 = 800.0;
/// Maximum time to wait for the page to load (seconds).
const PAGE_LOAD_TIMEOUT_SECS: u64 = 15;

/// Extra buffer beyond page load + post-load delay to account for
/// main-thread scheduling latency and screenshot capture time.
const EXTRA_BUFFER_SECS: u64 = 5;

/// Input for the `capture_page_screenshot` command.
#[derive(Debug, serde::Deserialize)]
pub struct CapturePageScreenshotInput {
    /// The URL to capture.
    pub url: String,
    /// Optional viewport width (defaults to 1280).
    pub width: Option<f64>,
    /// Optional viewport height (defaults to 800).
    pub height: Option<f64>,
}

/// Result of the `capture_page_screenshot` command.
#[derive(Debug, serde::Serialize)]
pub struct CapturePageScreenshotResult {
    /// PNG image bytes.
    pub png_bytes: Vec<u8>,
    /// The URL that was captured.
    pub url: String,
}

/// Captures a screenshot of a web page by loading it in a hidden webview.
#[tauri::command]
pub async fn capture_page_screenshot(
    app_handle: tauri::AppHandle,
    input: CapturePageScreenshotInput,
) -> Result<CapturePageScreenshotResult, String> {
    let url = input.url;

    // Security: restrict to http/https only to prevent SSRF attacks and
    // local file access via file://, data://, javascript://, etc.
    let is_allowed_scheme = url.starts_with("http://") || url.starts_with("https://");
    if !is_allowed_scheme {
        return Err(format!(
            "URL scheme not allowed. Only http:// and https:// are supported, got '{}'",
            url
        ));
    }

    let width = input.width.unwrap_or(SCREENSHOT_WIDTH);
    let height = input.height.unwrap_or(SCREENSHOT_HEIGHT);

    let webview_url = WebviewUrl::External(
        tauri::Url::parse(&url).map_err(|e| format!("Invalid URL '{}': {}", url, e))?,
    );

    // Pre-flight HEAD request: quickly verify URL reachability before
    // creating a webview. Catches DNS failures, connection refused, etc.
    // in URL_CHECK_TIMEOUT_SECS seconds instead of waiting for the full
    // page load timeout. Non-fatal HTTP errors (4xx/5xx) are ignored
    // since the server is reachable and the webview should handle them.
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(URL_CHECK_TIMEOUT_SECS))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))?;

    let head_result = client.head(&url).send().await;
    if let Err(e) = &head_result {
        if e.is_connect() || e.is_timeout() {
            return Err(format!(
                "Failed to reach URL (checked for {}s): {}",
                URL_CHECK_TIMEOUT_SECS, e
            ));
        }
        // Other errors (e.g. redirect loop) are non-fatal — let the
        // webview attempt the request anyway.
    }

    // Generate a unique label for the screenshot webview using a monotonically
    // increasing counter, safe under high concurrency.
    let label = format!(
        "screenshot-{}",
        SCREENSHOT_LABEL_COUNTER.fetch_add(1, Ordering::Relaxed)
    );

    let (tx, rx) = oneshot::channel::<Result<Vec<u8>, String>>();
    // Wrap the oneshot sender in Arc<Mutex<Option<>>> so the block closure
    // can take ownership via Option::take (which is Fn-safe).
    let tx = Arc::new(Mutex::new(Some(tx)));

    // Track whether PageLoadEvent::Finished has been received. This
    // allows the timeout guard (below) to detect when navigation fails
    // silently (e.g. WKWebView never fires Finished on DNS errors).
    let page_load_finished = Arc::new(AtomicBool::new(false));

    // Clone of tx for the timeout guard task, so it can send an error
    // if the page never signals Finished.
    let tx_timeout = tx.clone();
    let page_load_finished_guard = page_load_finished.clone();

    // Timeout guard: if PageLoadEvent::Finished is not received within
    // PAGE_LOAD_TIMEOUT_SECS, send an error through the channel so the
    // caller fails fast instead of waiting for the overall timeout (which
    // includes post-load delay and buffer).
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(PAGE_LOAD_TIMEOUT_SECS)).await;
        if !page_load_finished_guard.load(Ordering::Relaxed) {
            if let Some(tx) = tx_timeout.lock().unwrap().take() {
                let _ = tx.send(Err(format!(
                    "Page load timed out after {}s",
                    PAGE_LOAD_TIMEOUT_SECS
                )));
            }
        }
    });

    let label_clone = label.clone();
    let page_load_finished_cb = page_load_finished.clone();

    let webview_window = WebviewWindowBuilder::new(&app_handle, &label, webview_url)
        .inner_size(width, height)
        .visible(false)
        .initialization_script(
            r#"
            (function() {
                function silenceMedia(el) {
                    el.muted = true;
                    el.autoplay = false;
                    el.removeAttribute('autoplay');
                    try { el.pause(); } catch(_) {}
                }
                document.addEventListener('play', function(e) {
                    if (e.target instanceof HTMLMediaElement) {
                        silenceMedia(e.target);
                    }
                }, true);
                var _play = HTMLMediaElement.prototype.play;
                HTMLMediaElement.prototype.play = function() {
                    silenceMedia(this);
                    return _play.apply(this, arguments);
                };
                new MutationObserver(function(mutations) {
                    mutations.forEach(function(m) {
                        m.addedNodes.forEach(function(node) {
                            if (node instanceof HTMLMediaElement) silenceMedia(node);
                            if (node.querySelectorAll) {
                                node.querySelectorAll('video,audio').forEach(silenceMedia);
                            }
                        });
                    });
                }).observe(document.documentElement, { childList: true, subtree: true });
                var _AudioContext = window.AudioContext || window.webkitAudioContext;
                if (_AudioContext) {
                    window.AudioContext = function() {
                        var ctx = new _AudioContext();
                        ctx.suspend();
                        // Prevent websites from unsuspending via .resume()
                        ctx.resume = function() { return Promise.resolve(); };
                        return ctx;
                    };
                    window.AudioContext.prototype = _AudioContext.prototype;
                }
            })();
            "#,
        )
        .on_page_load(move |window, payload| {
            use tauri::webview::PageLoadEvent;

            if payload.event() == PageLoadEvent::Finished {
                // Mark Finished as received so the timeout guard
                // (spawned above) can proceed without error.
                page_load_finished_cb.store(true, Ordering::Relaxed);

                // Prevent the timeout guard from racing with the
                // screenshot path below: if the guard already took
                // the tx, then Finished arrived too late and the
                // caller has already been notified of the timeout.
                let tx_arc = tx.clone();
                let tx = tx.lock().unwrap().take();
                if let Some(tx) = tx {
                    let label = label_clone.clone();
                    let app = window.app_handle().clone();

                    // Delay to let JavaScript render the page before capturing.
                    tauri::async_runtime::spawn(async move {
                        tokio::time::sleep(std::time::Duration::from_millis(POST_LOAD_DELAY_MS))
                            .await;
                        let app = app.clone();
                        let app_clone = app.clone();
                        if let Err(e) = app.run_on_main_thread(move || {
                            take_screenshot(app_clone, label, tx);
                        }) {
                            // Main-thread scheduling failed (e.g. app is
                            // shutting down). Consume the sender so the
                            // receiver is unblocked immediately instead of
                            // waiting for the full timeout.
                            if let Some(tx) = tx_arc.lock().unwrap().take() {
                                let _ = tx.send(Err(format!(
                                    "Failed to schedule screenshot on main thread: {}",
                                    e
                                )));
                            }
                        }
                    });
                }
            }
        })
        .build()
        .map_err(|e| format!("Failed to create screenshot webview: {}", e))?;

    // RAII guard: destroys the webview window when this scope exits,
    // regardless of success, error, or timeout.
    let _guard = WebviewGuard(Some(webview_window));

    // Wait for the screenshot result with a timeout.
    // Total timeout includes: page load time + post-load delay + main-thread scheduling + buffer.
    let total_timeout_secs = PAGE_LOAD_TIMEOUT_SECS + POST_LOAD_DELAY_MS / 1000 + EXTRA_BUFFER_SECS;
    let result = tokio::time::timeout(std::time::Duration::from_secs(total_timeout_secs), rx)
        .await
        .map_err(|_| {
            format!(
                "Timed out waiting for screenshot after {}s",
                total_timeout_secs
            )
        })?
        .map_err(|e| format!("Screenshot channel dropped: {}", e))?
        .map_err(|e| format!("Screenshot failed: {}", e));

    let png_bytes = result?;

    Ok(CapturePageScreenshotResult { png_bytes, url })
}

/// Takes a screenshot of the webview identified by `label` using the
/// platform's native webview snapshot API.
fn take_screenshot(
    app_handle: tauri::AppHandle,
    label: String,
    tx: oneshot::Sender<Result<Vec<u8>, String>>,
) {
    let webview = match app_handle.get_webview(&label) {
        Some(w) => w,
        None => {
            let _ = tx.send(Err(format!("Webview '{}' not found", label)));
            return;
        }
    };

    let _ = webview.with_webview(move |platform_webview| {
        #[cfg(target_os = "macos")]
        {
            macos_take_snapshot(platform_webview, tx);
        }

        #[cfg(not(target_os = "macos"))]
        {
            let _ = tx.send(Err(
                "Page screenshot is currently only supported on macOS".to_string()
            ));
        }
    });
}

/// macOS implementation: uses WKWebView's `takeSnapshotWithConfiguration:completionHandler:`
/// to capture the webview contents as a PNG image.
///
/// The completion handler signature is `void (^)(NSImage *, NSError *)`.
/// We convert NSImage → TIFF → NSBitmapImageRep → PNG NSData → Vec<u8>.
#[cfg(target_os = "macos")]
fn macos_take_snapshot(
    platform_webview: tauri::webview::PlatformWebview,
    tx: oneshot::Sender<Result<Vec<u8>, String>>,
) {
    use cocoa::base::{id, nil};
    use objc::{class, msg_send, sel, sel_impl};

    // Wrap the sender in Arc<Mutex<Option<>>> so the ObjC block (which must
    // be Fn) can consume it via Option::take.
    let tx = Arc::new(Mutex::new(Some(tx)));

    unsafe {
        let wkwebview: id = platform_webview.inner().cast();

        // Create WKSnapshotConfiguration.
        let snapshot_config: id = msg_send![class!(WKSnapshotConfiguration), alloc];
        let snapshot_config: id = msg_send![snapshot_config, init];

        // Build the completion handler block: void (^)(NSImage *, NSError *)
        let block = block::ConcreteBlock::new(move |image: id, _error: id| {
            let tx = tx.lock().unwrap().take();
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

                let png_bytes = std::slice::from_raw_parts(bytes_ptr, length).to_vec();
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
