//! Shared HTTP client + request sending with retry.
//!
//! Background: previously each network command did its own `reqwest::Client::new()`,
//! connection pools were not shared — a successful TLS connection was discarded after use,
//! and the next command had to re-handshake. On networks with unstable handshakes (proxy
//! routing, etc.) the first handshake was often reset, and users had to retry multiple times.
//!
//! This module provides two things:
//! - `http()`: process-level shared client. After a successful handshake, the connection
//!   enters the connection pool and subsequent commands reuse it directly, no handshake cost.
//! - `send_with_retry`: only does exponential backoff retry for **connection-layer failures**
//!   (`is_connect()` — handshake reset / connection refused, etc.). These failures occur
//!   before the request reaches the server and are usually transient (proxy routing jitter, etc.),
//!   retry is idempotent-safe and meaningful. **Does NOT retry timeouts and other request-layer errors**:
//!   timeouts may occur after the server has already received the request (retrying POST / DELETE
//!   would re-execute); `is_request()` errors are mostly deterministic failures (e.g. endpoint
//!   misconfiguration), retry just adds seconds of delay. HTTP 4xx/5xx are also not retried —
//!   server has already responded, status code is for caller to judge.

use std::time::Duration;

use std::sync::OnceLock;

static HTTP: OnceLock<reqwest::Client> = OnceLock::new();

/// Process-level shared HTTP client with connection pool — connections after a successful handshake are reused by subsequent requests.
pub fn http() -> &'static reqwest::Client {
    HTTP.get_or_init(|| {
        reqwest::Client::builder()
            // Separate timeout for handshake: if stuck on handshake, fail quickly so send_with_retry can retry immediately.
            .connect_timeout(Duration::from_secs(8))
            // Connection pool: a handshake-successful connection is kept for 90s for subsequent commands to reuse.
            .pool_idle_timeout(Duration::from_secs(90))
            .pool_max_idle_per_host(8)
            .tcp_keepalive(Duration::from_secs(30))
            .user_agent(concat!("PressInsert/", env!("CARGO_PKG_VERSION")))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    })
}

/// Maximum number of attempts per request. Failures themselves are fast (handshake reset ~0.5s), total time for 10 attempts is still manageable.
const MAX_ATTEMPTS: u32 = 10;

/// Send request, only doing exponential backoff retry for connection-layer failures (`is_connect()`: handshake reset / connection refused, etc.).
///
/// `make` reconstructs `RequestBuilder` on each attempt (`send()` consumes it). Only retries
/// `is_connect()` — connection not yet established, request not delivered to server, and these
/// failures are usually transient, retry is idempotent-safe and worthwhile. Timeouts (server may
/// already be processing) and other `is_request()` errors (mostly deterministic failures like
/// endpoint misconfiguration) are not retried. Any HTTP response (including 4xx/5xx) is returned
/// immediately; status code is judged by caller.
pub async fn send_with_retry<F>(make: F) -> reqwest::Result<reqwest::Response>
where
    F: Fn() -> reqwest::RequestBuilder,
{
    let mut attempt: u32 = 0;
    loop {
        attempt += 1;
        match make().send().await {
            Ok(resp) => return Ok(resp),
            Err(err) => {
                let retryable = err.is_connect();
                if !retryable || attempt >= MAX_ATTEMPTS {
                    return Err(err);
                }
                // 150 / 300 / 600 / 900 / 900 … ms backoff.
                let backoff = (150u64 * 2u64.pow((attempt - 1).min(3))).min(900);
                log::warn!(
                    "[net] transient failure (attempt {attempt}/{MAX_ATTEMPTS}), retry in {backoff}ms: {err}"
                );
                tokio::time::sleep(Duration::from_millis(backoff)).await;
            }
        }
    }
}
