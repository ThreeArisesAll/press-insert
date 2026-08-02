//! Webview-based page screenshot module.
//!
//! Loads a URL in a hidden webview window, waits for the page to finish
//! loading, takes a snapshot via the platform's native webview API, and
//! returns the PNG bytes.
//!
//! Platform-specific implementations live in `macos_impl` (macOS WKWebView)
//! and `windows_impl` (Windows WebView2 ICoreWebView2::CapturePreview).
//!
#![allow(clippy::items_after_test_module)]

//! **Platform Support**:
//! - ✅ macOS: Uses WKWebView's `takeSnapshotWithConfiguration:completionHandler:`
//! - ✅ Windows: Uses WebView2's `ICoreWebView2.CapturePreview`

use crate::ErrorContext;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use tauri::{Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tokio::sync::{oneshot, Semaphore};

#[cfg(target_os = "macos")]
mod macos_impl;

#[cfg(windows)]
mod windows_impl;

pub mod commands;

/// Timeout for the pre-flight HEAD request (seconds), used to quickly
/// detect unreachable URLs (DNS failure, connection refused, etc.).
const URL_CHECK_TIMEOUT_SECS: u64 = 5;

/// Maximum number of HTTP redirects to follow manually during the pre-flight
/// HEAD check.
const MAX_REDIRECTS: usize = 10;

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

/// Maximum number of concurrent screenshot webviews. Each screenshot creates
/// a hidden webview window which is resource-heavy (memory, CPU, network), so
/// we limit concurrency to prevent overlapping requests from exhausting
/// resources.
const MAX_CONCURRENT_SCREENSHOTS: usize = 3;

/// Global semaphore that gates concurrent screenshot webviews. Lazily
/// initialized on first use via `OnceLock`.
fn screenshot_semaphore() -> &'static Semaphore {
    static SEM: OnceLock<Semaphore> = OnceLock::new();
    SEM.get_or_init(|| Semaphore::new(MAX_CONCURRENT_SCREENSHOTS))
}

/// Monotonic counter for screenshot webview labels. Deterministic uniqueness
/// avoids the theoretical (sub-nanosecond) collision risk of timestamp-based
/// labels under concurrency.
static SCREENSHOT_LABEL_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Returns true if the URL contains userinfo (user:password@). Such URLs
/// are rejected at the command entry point to prevent credentials from
/// leaking into webview history or request logs.
fn url_has_userinfo(url: &tauri::Url) -> bool {
    !url.username().is_empty() || url.password().is_some()
}

fn parse_screenshot_url(url: &str) -> Result<tauri::Url, String> {
    let parsed = tauri::Url::parse(url).context(format!("Invalid URL '{}'", url))?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err(format!(
            "URL scheme not allowed. Only http:// and https:// are supported, got '{}'",
            parsed.scheme()
        ));
    }
    if parsed.host_str().is_none() {
        return Err("URL has no host component".to_string());
    }
    if url_has_userinfo(&parsed) {
        return Err("URLs containing credentials (user:password@) are not allowed".to_string());
    }
    Ok(parsed)
}

/// Input for `capture_page_screenshot`.
#[derive(Debug, serde::Deserialize)]
pub struct CapturePageScreenshotInput {
    /// The URL to capture.
    pub url: String,
}

/// Result of `capture_page_screenshot`.
#[derive(Debug, serde::Serialize)]
pub struct CapturePageScreenshotResult {
    /// PNG image bytes.
    pub png_bytes: Vec<u8>,
}

/// Captures a screenshot of a web page by loading it in a hidden webview.
///
/// Internal function — not exposed as a Tauri command. Called by
/// `capture_and_save_url_thumbnail`.
pub async fn capture_page_screenshot(
    app_handle: tauri::AppHandle,
    input: CapturePageScreenshotInput,
) -> Result<CapturePageScreenshotResult, String> {
    let url = input.url;
    let parsed_url = parse_screenshot_url(&url)?;

    // Acquire a concurrency permit before doing any heavy work (DNS, network,
    // webview creation). The permit is held for the entire screenshot lifetime
    // and released when this function returns.
    let _permit = screenshot_semaphore()
        .acquire()
        .await
        .context("Failed to acquire screenshot semaphore")?;

    let width = SCREENSHOT_WIDTH;
    let height = SCREENSHOT_HEIGHT;

    let webview_url = WebviewUrl::External(parsed_url.clone());

    // Pre-flight HEAD request: quickly verify URL reachability before
    // creating a webview. Catches DNS failures, connection refused, etc.
    // in URL_CHECK_TIMEOUT_SECS seconds instead of waiting for the full
    // page load timeout. HTTP 4xx/5xx responses are treated as errors
    // since capturing an error page produces a useless thumbnail.
    //
    // Redirects are followed manually (reqwest auto-redirect disabled) to
    // bound redirect loops and reject non-http(s) targets. 405/501 (method not
    // supported) are non-fatal since some servers reject HEAD but serve GET.
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(URL_CHECK_TIMEOUT_SECS))
        .build()
        .context("Failed to create HTTP client")?;

    let mut current_url = url.clone();
    let mut redirects = 0usize;
    loop {
        let head_result = client.head(&current_url).send().await;
        match &head_result {
            Err(e) if e.is_connect() || e.is_timeout() => {
                return Err(format!(
                    "Failed to reach URL (checked for {}s): {}",
                    URL_CHECK_TIMEOUT_SECS, e
                ));
            }
            Err(_) => {
                // Other errors (e.g. invalid cert, protocol error) are
                // non-fatal — let the webview attempt the request anyway.
                break;
            }
            Ok(response) => {
                let status = response.status();
                if status.is_redirection() {
                    redirects += 1;
                    if redirects > MAX_REDIRECTS {
                        return Err(format!(
                            "Too many redirects (>{}) while checking URL",
                            MAX_REDIRECTS
                        ));
                    }
                    let location = response
                        .headers()
                        .get(reqwest::header::LOCATION)
                        .ok_or_else(|| "Redirect response missing Location header".to_string())?
                        .to_str()
                        .map_err(|e| format!("Invalid Location header: {}", e))?;
                    let base = tauri::Url::parse(&current_url)
                        .context(format!("Invalid URL '{}'", current_url))?;
                    let next_url = base
                        .join(location)
                        .map_err(|e| {
                            format!("Failed to resolve redirect Location '{}': {}", location, e)
                        })?
                        .to_string();
                    // Reject redirects to non-http(s) schemes (javascript:,
                    // file:, data:, etc.) to prevent scheme-based escapes.
                    let next_parsed = tauri::Url::parse(&next_url)
                        .context(format!("Invalid redirect URL '{}'", next_url))?;
                    if next_parsed.scheme() != "http" && next_parsed.scheme() != "https" {
                        return Err(format!(
                            "Redirect targets disallowed scheme '{}', only http/https allowed",
                            next_parsed.scheme()
                        ));
                    }
                    current_url = next_url;
                    continue;
                }
                // 405 Method Not Allowed / 501 Not Implemented: server does
                // not support HEAD. Non-fatal — let the webview try a GET.
                if status.as_u16() == 405 || status.as_u16() == 501 {
                    break;
                }
                if status.is_client_error() || status.is_server_error() {
                    return Err(format!(
                        "URL returned HTTP {} — skipping screenshot for error page",
                        status
                    ));
                }
                break;
            }
        }
    }

    // Generate a unique label for the screenshot webview using a monotonic
    // counter. Deterministic uniqueness eliminates the theoretical collision
    // risk of timestamp-based labels under concurrency.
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
            if let Some(tx) = tx_timeout.lock().unwrap_or_else(|e| e.into_inner()).take() {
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
                let tx = tx.lock().unwrap_or_else(|e| e.into_inner()).take();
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
                            if let Some(tx) =
                                tx_arc.lock().unwrap_or_else(|e| e.into_inner()).take()
                            {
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
        .context("Failed to create screenshot webview")?;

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
        .context("Screenshot channel dropped")?
        .context("Screenshot failed");

    let png_bytes = result?;

    Ok(CapturePageScreenshotResult { png_bytes })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_screenshot_url_accepts_public_and_local_http_urls() {
        for url in [
            "https://example.com/path?q=1",
            "http://localhost:3000/",
            "http://127.0.0.1/",
            "http://192.168.1.1/",
            "http://[::1]/",
            "http://[fdfe:dcba:9876::7e]/",
        ] {
            assert!(
                parse_screenshot_url(url).is_ok(),
                "{url} should be accepted"
            );
        }
    }

    #[test]
    fn parse_screenshot_url_rejects_non_http_schemes() {
        for url in [
            "file:///etc/passwd",
            "data:text/plain,hello",
            "javascript:alert(1)",
            "ftp://example.com/",
        ] {
            assert!(
                parse_screenshot_url(url).is_err(),
                "{url} should be rejected"
            );
        }
    }

    #[test]
    fn parse_screenshot_url_rejects_credentials() {
        assert!(parse_screenshot_url("https://user@example.com/").is_err());
        assert!(parse_screenshot_url("https://user:pass@example.com/").is_err());
    }

    #[test]
    fn parse_screenshot_url_rejects_invalid_or_hostless_urls() {
        assert!(parse_screenshot_url("not a url").is_err());
        assert!(parse_screenshot_url("http://").is_err());
    }
}
/// Takes a screenshot of the webview identified by `label` using the
/// platform's native webview snapshot API. Dispatches to the macOS or
/// Windows implementation based on the build target.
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
            macos_impl::take_snapshot(platform_webview, tx);
        }

        #[cfg(windows)]
        {
            windows_impl::take_snapshot(platform_webview, tx);
        }

        #[cfg(not(any(target_os = "macos", windows)))]
        {
            let _ = tx.send(Err(
                "Page screenshot is not supported on this platform".to_string()
            ));
        }
    });
}
