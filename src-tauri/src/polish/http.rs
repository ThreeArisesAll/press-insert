//! HTTP 客户端工具：请求构建、重试、URL 处理与代理绕过。
//!
//! 所有对外请求共用 `reqwest` 客户端，并通过 [`send_with_transient_retry`] 对
//! 连接/请求阶段的瞬态失败进行一次性重试；超时错误不重复请求，避免 LLM 重复计费。
//! [`should_bypass_proxy_for_base_url`] 用于本地回环地址跳过系统代理。

use std::net::IpAddr;
use std::time::Duration;

use crate::polish::types::LLMError;

pub(crate) fn safe_str_slice(s: &str, end: usize) -> &str {
    if end >= s.len() {
        return s;
    }
    let mut cut = end;
    while cut > 0 && !s.is_char_boundary(cut) {
        cut -= 1;
    }
    &s[..cut]
}
pub(crate) fn chat_completions_url(base_url: &str) -> String {
    let trimmed = base_url.trim();
    if trimmed.ends_with("/chat/completions") {
        return trimmed.to_string();
    }
    let without_trailing = trimmed.strip_suffix('/').unwrap_or(trimmed);
    format!("{}/chat/completions", without_trailing)
}
pub fn http_client_builder(base_url: &str, timeout_secs: u64) -> reqwest::ClientBuilder {
    let builder = reqwest::Client::builder().timeout(Duration::from_secs(timeout_secs));
    if should_bypass_proxy_for_base_url(base_url) {
        builder.no_proxy()
    } else {
        builder
    }
}
pub(crate) async fn send_with_transient_retry(
    request: reqwest::RequestBuilder,
) -> Result<reqwest::Response, LLMError> {
    const RETRY_DELAY_MS: u64 = 500;
    let initial = request
        .try_clone()
        .expect("memory-backed body (json/form) must be clonable for retry");
    match initial.send().await {
        Ok(r) => Ok(r),
        Err(e) if e.is_connect() || e.is_request() => {
            log::warn!(
                "[llm] send transient failure, retry in {}ms: {}",
                RETRY_DELAY_MS,
                e
            );
            tokio::time::sleep(Duration::from_millis(RETRY_DELAY_MS)).await;
            match request.send().await {
                Ok(r) => Ok(r),
                Err(e2) => {
                    if e2.is_timeout() {
                        Err(LLMError::Timeout)
                    } else {
                        Err(LLMError::Network(e2.to_string()))
                    }
                }
            }
        }
        Err(e) => {
            if e.is_timeout() {
                Err(LLMError::Timeout)
            } else {
                Err(LLMError::Network(e.to_string()))
            }
        }
    }
}
pub(crate) fn should_bypass_proxy_for_base_url(base_url: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(base_url.trim()) else {
        return false;
    };
    let Some(host) = url.host_str() else {
        return false;
    };
    if host.eq_ignore_ascii_case("localhost") {
        return true;
    }
    host.parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chat_completions_url_appends_endpoint_cleanly() {
        assert_eq!(
            chat_completions_url("https://api.openai.com/v1"),
            "https://api.openai.com/v1/chat/completions"
        );
        assert_eq!(
            chat_completions_url("https://api.openai.com/v1/"),
            "https://api.openai.com/v1/chat/completions"
        );
    }

    #[test]
    fn chat_completions_url_preserves_already_suffixed_url() {
        let url = "https://api.openai.com/v1/chat/completions";
        assert_eq!(chat_completions_url(url), url);
    }

    #[test]
    fn should_bypass_proxy_for_loopback_and_localhost() {
        assert!(should_bypass_proxy_for_base_url("http://localhost:8080"));
        assert!(should_bypass_proxy_for_base_url("http://127.0.0.1:8080"));
    }

    #[test]
    fn should_not_bypass_proxy_for_public_or_invalid_host() {
        assert!(!should_bypass_proxy_for_base_url(
            "https://api.openai.com/v1"
        ));
        assert!(!should_bypass_proxy_for_base_url("not-a-url"));
    }
}
