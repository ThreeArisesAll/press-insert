//! Process-level shared HTTP client with connection pool.
//!
//! Previously each network command did its own `reqwest::Client::new()`, so a
//! successful TLS handshake was discarded after one use and the next command had
//! to re-handshake — on unstable-handshake networks (proxy routing, etc.) the
//! first handshake was often reset and users had to retry. [`http()`] shares one
//! client process-wide: a handshake-successful connection enters the pool and
//! later commands reuse it directly, no handshake cost.

use std::sync::OnceLock;
use std::time::Duration;

static HTTP: OnceLock<reqwest::Client> = OnceLock::new();

/// Process-level shared HTTP client with connection pool — connections after a
/// successful handshake are reused by subsequent requests.
pub fn http() -> &'static reqwest::Client {
    HTTP.get_or_init(|| {
        reqwest::Client::builder()
            // Fail fast on a stuck handshake so the caller can react quickly.
            .connect_timeout(Duration::from_secs(8))
            // Keep a handshake-successful connection for 90s for later commands.
            .pool_idle_timeout(Duration::from_secs(90))
            .pool_max_idle_per_host(8)
            .tcp_keepalive(Duration::from_secs(30))
            .user_agent(concat!("PressInsert/", env!("CARGO_PKG_VERSION")))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    })
}
