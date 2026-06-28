//! Webview-based page screenshot module.
//!
//! Loads a URL in a hidden webview window, waits for the page to finish
//! loading, takes a snapshot via the platform's native webview API, and
//! returns the PNG bytes.
//!
//! Platform-specific implementations live in `macos_impl` (macOS WKWebView)
//! and `windows_impl` (Windows WebView2 ICoreWebView2::CapturePreview).
//!
//! **Platform Support**:
//! - ✅ macOS: Uses WKWebView's `takeSnapshotWithConfiguration:completionHandler:`
//! - ✅ Windows: Uses WebView2's `ICoreWebView2.CapturePreview`

use crate::ErrorContext;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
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
/// HEAD check. Each hop is re-validated against `validate_url_not_internal`
/// to prevent SSRF via redirect (e.g. public URL → 192.168.1.1).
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

/// Timeout for DNS resolution during SSRF check (seconds).
const SSRF_DNS_TIMEOUT_SECS: u64 = 5;

/// Maximum number of concurrent screenshot webviews. Each screenshot creates
/// a hidden webview window which is resource-heavy (memory, CPU, network), so
/// we limit concurrency to prevent resource exhaustion when many URL thumbnails
/// are requested simultaneously (e.g. batch clipboard imports).
const MAX_CONCURRENT_SCREENSHOTS: usize = 3;

/// Global semaphore that gates concurrent screenshot webviews. Lazily
/// initialized on first use via `OnceLock`.
///
/// Also used by `clipboard::persistence` to limit concurrent URL thumbnail
/// screenshots triggered from the clipboard monitoring path.
pub fn screenshot_semaphore() -> &'static Semaphore {
    static SEM: OnceLock<Semaphore> = OnceLock::new();
    SEM.get_or_init(|| Semaphore::new(MAX_CONCURRENT_SCREENSHOTS))
}

/// Monotonic counter for screenshot webview labels. Deterministic uniqueness
/// avoids the theoretical (sub-nanosecond) collision risk of timestamp-based
/// labels under concurrency.
static SCREENSHOT_LABEL_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Checks whether the given IP address is private or reserved, which would
/// allow SSRF attacks against internal network services.
fn is_private_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_broadcast()
                || v4.is_unspecified()
                || v4.octets()[0] == 100 && (v4.octets()[1] & 0xC0) == 64 // 100.64.0.0/10 CGNAT
        }
        IpAddr::V6(v6) => {
            v6.is_loopback()
                || v6.is_unspecified()
                // fc00::/7 unique local addresses
                || (v6.segments()[0] & 0xFE00) == 0xFC00
                // fe80::/10 link-local
                || (v6.segments()[0] & 0xFFC0) == 0xFE80
                // ::ffff:0:0/96 IPv4-mapped IPv6 addresses — check the inner IPv4
                || match v6.to_ipv4_mapped() {
                    Some(v4) => is_private_ip(IpAddr::V4(v4)),
                    None => false,
                }
        }
    }
}

/// Returns true if the URL contains userinfo (user:password@). Such URLs
/// are rejected at the command entry point to prevent credentials from
/// leaking into webview history or request logs.
fn url_has_userinfo(url: &tauri::Url) -> bool {
    !url.username().is_empty() || url.password().is_some()
}

/// Resolves the hostname from a parsed URL and checks that none of the
/// resolved IP addresses are private or reserved. This mitigates SSRF
/// attacks via DNS names that resolve to internal addresses (including
/// DNS rebinding within the resolution window).
async fn validate_url_not_internal(url_str: &str) -> Result<(), String> {
    let parsed = tauri::Url::parse(url_str).context(format!("Invalid URL '{}'", url_str))?;
    let host = parsed
        .host_str()
        .ok_or_else(|| "URL has no host component".to_string())?;

    // Fast path: if the host is a direct IP literal, check immediately
    if let Ok(v4) = host.parse::<Ipv4Addr>() {
        if is_private_ip(IpAddr::V4(v4)) {
            return Err(format!(
                "For your data security, screenshots of local or private network addresses ({}) are not allowed. Only public URLs are supported.",
                v4
            ));
        }
        return Ok(());
    }
    if let Ok(v6) = host.parse::<Ipv6Addr>() {
        if is_private_ip(IpAddr::V6(v6)) {
            return Err(format!(
                "For your data security, screenshots of local or private network addresses ({}) are not allowed. Only public URLs are supported.",
                v6
            ));
        }
        return Ok(());
    }

    // Hostname: resolve via DNS and check all returned addresses
    let port = parsed
        .port()
        .unwrap_or(if parsed.scheme() == "https" { 443 } else { 80 });
    let lookup_result = tokio::time::timeout(
        std::time::Duration::from_secs(SSRF_DNS_TIMEOUT_SECS),
        tokio::net::lookup_host(format!("{}:{}", host, port)),
    )
    .await;

    match lookup_result {
        Err(_) => Err(format!(
            "DNS resolution timed out after {}s for host '{}'",
            SSRF_DNS_TIMEOUT_SECS, host
        )),
        Ok(Err(e)) => Err(format!("DNS resolution failed for host '{}': {}", host, e)),
        Ok(Ok(addrs)) => {
            let mut addr_count = 0;
            for socket_addr in addrs {
                addr_count += 1;
                if is_private_ip(socket_addr.ip()) {
                    return Err(format!(
                        "For your data security, screenshots of '{}' are not allowed because it points to a local network address ({}). Only public URLs are supported.",
                        host,
                        socket_addr.ip()
                    ));
                }
            }
            if addr_count == 0 {
                return Err(format!(
                    "DNS resolution returned no addresses for host '{}'",
                    host
                ));
            }
            Ok(())
        }
    }
}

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

    // Parse once for security checks; reuse for webview_url below.
    let parsed_url = tauri::Url::parse(&url).context(format!("Invalid URL '{}'", url))?;

    // Security: reject URLs containing userinfo (user:password@) to prevent
    // credentials from leaking into webview history or request logs.
    if url_has_userinfo(&parsed_url) {
        return Err("URLs containing credentials (user:password@) are not allowed".to_string());
    }

    // Acquire a concurrency permit before doing any heavy work (DNS, network,
    // webview creation). The permit is held for the entire screenshot lifetime
    // and released when this function returns.
    let _permit = screenshot_semaphore()
        .acquire()
        .await
        .context("Failed to acquire screenshot semaphore")?;

    let width = input.width.unwrap_or(SCREENSHOT_WIDTH);
    let height = input.height.unwrap_or(SCREENSHOT_HEIGHT);

    let webview_url = WebviewUrl::External(parsed_url.clone());

    // SSRF mitigation: resolve the hostname and verify that none of the
    // resulting IP addresses are private or reserved. This catches both
    // direct IP literals (e.g. http://192.168.1.1) and DNS names that
    // resolve to internal addresses.
    validate_url_not_internal(&url).await?;

    // Pre-flight HEAD request: quickly verify URL reachability before
    // creating a webview. Catches DNS failures, connection refused, etc.
    // in URL_CHECK_TIMEOUT_SECS seconds instead of waiting for the full
    // page load timeout. HTTP 4xx/5xx responses are treated as errors
    // since capturing an error page produces a useless thumbnail.
    //
    // Redirects are followed manually (reqwest auto-redirect disabled) so
    // each hop's Location can be re-validated via `validate_url_not_internal`.
    // Without this, a public URL that 302-redirects to a private IP would
    // bypass the SSRF check on the original host and leak internal page
    // content via the screenshot. 405/501 (method not supported) are treated
    // as non-fatal since some servers reject HEAD but serve GET normally.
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
                    // SSRF re-validation on the redirect target's host.
                    validate_url_not_internal(&next_url).await?;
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

    Ok(CapturePageScreenshotResult { png_bytes, url })
}

#[cfg(test)]
mod tests {
    //! Unit tests for SSRF protection (`is_private_ip` and
    //! `validate_url_not_internal`). These are the highest-risk functions in
    //! the screenshot module because a regression would let attackers probe
    //! or attack the user's local network via the page-screenshot command.

    use super::*;
    use std::net::Ipv4Addr;

    // -----------------------------------------------------------------------
    // is_private_ip — IPv4 cases
    // -----------------------------------------------------------------------

    #[test]
    fn is_private_ip_loopback_v4() {
        assert!(is_private_ip(IpAddr::V4(Ipv4Addr::new(127, 0, 0, 1))));
        assert!(is_private_ip(IpAddr::V4(Ipv4Addr::new(127, 255, 255, 254))));
    }

    #[test]
    fn is_private_ip_rfc1918_10_dot() {
        assert!(is_private_ip(IpAddr::V4(Ipv4Addr::new(10, 0, 0, 1))));
        assert!(is_private_ip(IpAddr::V4(Ipv4Addr::new(10, 255, 255, 254))));
    }

    #[test]
    fn is_private_ip_rfc1918_172_16() {
        assert!(is_private_ip(IpAddr::V4(Ipv4Addr::new(172, 16, 0, 1))));
        assert!(is_private_ip(IpAddr::V4(Ipv4Addr::new(172, 31, 255, 254))));
    }

    #[test]
    fn is_private_ip_rfc1918_192_168() {
        assert!(is_private_ip(IpAddr::V4(Ipv4Addr::new(192, 168, 0, 1))));
        assert!(is_private_ip(IpAddr::V4(Ipv4Addr::new(192, 168, 255, 254))));
    }

    #[test]
    fn is_private_ip_link_local_169_254() {
        assert!(is_private_ip(IpAddr::V4(Ipv4Addr::new(169, 254, 0, 1))));
        assert!(is_private_ip(IpAddr::V4(Ipv4Addr::new(169, 254, 255, 254))));
    }

    #[test]
    fn is_private_ip_cgnat_100_64() {
        assert!(is_private_ip(IpAddr::V4(Ipv4Addr::new(100, 64, 0, 1))));
        assert!(is_private_ip(IpAddr::V4(Ipv4Addr::new(100, 127, 255, 254))));
    }

    #[test]
    fn is_private_ip_unspecified_v4() {
        assert!(is_private_ip(IpAddr::V4(Ipv4Addr::new(0, 0, 0, 0))));
    }

    #[test]
    fn is_private_ip_broadcast_v4() {
        assert!(is_private_ip(IpAddr::V4(Ipv4Addr::new(255, 255, 255, 255))));
    }

    #[test]
    fn is_private_ip_public_v4() {
        // Public addresses that MUST be allowed
        assert!(!is_private_ip(IpAddr::V4(Ipv4Addr::new(8, 8, 8, 8))));
        assert!(!is_private_ip(IpAddr::V4(Ipv4Addr::new(1, 1, 1, 1))));
        assert!(!is_private_ip(IpAddr::V4(Ipv4Addr::new(93, 184, 216, 34))));
    }

    #[test]
    fn is_private_ip_boundary_just_outside_rfc1918() {
        // 11.x.x.x is public (just above 10.0.0.0/8)
        assert!(!is_private_ip(IpAddr::V4(Ipv4Addr::new(11, 0, 0, 1))));
        // 172.15.x.x is public
        assert!(!is_private_ip(IpAddr::V4(Ipv4Addr::new(172, 15, 0, 1))));
        // 172.32.x.x is public
        assert!(!is_private_ip(IpAddr::V4(Ipv4Addr::new(172, 32, 0, 1))));
        // 192.167.x.x is public
        assert!(!is_private_ip(IpAddr::V4(Ipv4Addr::new(
            192, 167, 255, 254
        ))));
        // 192.169.x.x is public
        assert!(!is_private_ip(IpAddr::V4(Ipv4Addr::new(192, 169, 0, 1))));
    }

    // -----------------------------------------------------------------------
    // is_private_ip — IPv6 cases
    // -----------------------------------------------------------------------

    #[test]
    fn is_private_ip_loopback_v6() {
        assert!(is_private_ip(IpAddr::V6("::1".parse().unwrap())));
    }

    #[test]
    fn is_private_ip_unique_local_v6() {
        // fc00::/7 — covers both fc00:: and fd00::
        assert!(is_private_ip(IpAddr::V6("fc00::1".parse().unwrap())));
        assert!(is_private_ip(IpAddr::V6("fd00::1".parse().unwrap())));
        assert!(is_private_ip(IpAddr::V6(
            "fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff".parse().unwrap()
        )));
    }

    #[test]
    fn is_private_ip_link_local_v6() {
        assert!(is_private_ip(IpAddr::V6("fe80::1".parse().unwrap())));
    }

    #[test]
    fn is_private_ip_ipv4_mapped_loopback() {
        // ::ffff:127.0.0.1 — IPv4-mapped IPv6 that should be detected as private
        assert!(is_private_ip(IpAddr::V6(
            "::ffff:127.0.0.1".parse().unwrap()
        )));
    }

    #[test]
    fn is_private_ip_ipv4_mapped_public() {
        // ::ffff:8.8.8.8 — IPv4-mapped IPv6 that should be public
        assert!(!is_private_ip(IpAddr::V6(
            "::ffff:8.8.8.8".parse().unwrap()
        )));
    }

    #[test]
    fn is_private_ip_public_v6() {
        assert!(!is_private_ip(IpAddr::V6(
            "2001:4860:4860::8888".parse().unwrap()
        )));
    }

    // -----------------------------------------------------------------------
    // url_has_userinfo — credential URL rejection
    // -----------------------------------------------------------------------

    #[test]
    fn url_has_userinfo_rejects_user_only() {
        let url = tauri::Url::parse("https://user@example.com/").unwrap();
        assert!(url_has_userinfo(&url));
    }

    #[test]
    fn url_has_userinfo_rejects_user_password() {
        let url = tauri::Url::parse("https://user:pass@example.com/").unwrap();
        assert!(url_has_userinfo(&url));
    }

    #[test]
    fn url_has_userinfo_allows_no_userinfo() {
        let url = tauri::Url::parse("https://example.com/path?q=1").unwrap();
        assert!(!url_has_userinfo(&url));
    }

    // -----------------------------------------------------------------------
    // validate_url_not_internal — URL parsing cases
    // -----------------------------------------------------------------------

    #[tokio::test]
    async fn validate_url_not_internal_rejects_loopback_literal() {
        let result = validate_url_not_internal("http://127.0.0.1/x").await;
        assert!(result.is_err());
        assert!(result.unwrap_err().to_lowercase().contains("local"));
    }

    #[tokio::test]
    async fn validate_url_not_internal_rejects_rfc1918_literal() {
        assert!(validate_url_not_internal("http://10.0.0.1/").await.is_err());
        assert!(validate_url_not_internal("http://192.168.1.1/")
            .await
            .is_err());
        assert!(validate_url_not_internal("http://172.16.0.1/")
            .await
            .is_err());
    }

    #[tokio::test]
    async fn validate_url_not_internal_rejects_link_local_literal() {
        assert!(validate_url_not_internal("http://169.254.169.254/")
            .await
            .is_err());
    }

    #[tokio::test]
    async fn validate_url_not_internal_rejects_invalid_url() {
        let result = validate_url_not_internal("not a url").await;
        assert!(result.is_err());
    }

    #[tokio::test]
    async fn validate_url_not_internal_rejects_url_without_host() {
        // file:///path has no host component
        let result = validate_url_not_internal("file:///etc/passwd").await;
        assert!(result.is_err());
    }

    #[tokio::test]
    async fn validate_url_not_internal_allows_public_ip_literal() {
        // Cloudflare DNS — public address
        let result = validate_url_not_internal("https://1.1.1.1/").await;
        assert!(result.is_ok(), "1.1.1.1 should be public: {:?}", result);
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
