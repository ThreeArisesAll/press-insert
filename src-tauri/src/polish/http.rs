//! HTTP 客户端工具：请求构建、重试、URL 处理与代理绕过。
//!
//! 所有对外请求共用 `reqwest` 客户端，并通过 [`send_with_transient_retry`] 对
//! 连接/请求阶段的瞬态失败进行一次性重试；超时错误不重复请求，避免 LLM 重复计费。
//! [`should_bypass_proxy_for_base_url`] 用于本地回环地址跳过系统代理。

use std::net::IpAddr;
use std::time::Duration;

use crate::polish::types::LLMError;

const MAX_LLM_RESPONSE_BODY_BYTES: usize = 1024 * 1024;

pub(crate) fn safe_str_slice(s: &str, end: usize) -> &str {
    &s[..s.floor_char_boundary(end)]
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
            request.send().await.map_err(map_send_error)
        }
        Err(e) => Err(map_send_error(e)),
    }
}

pub(crate) async fn read_response_text_with_limit(
    response: reqwest::Response,
) -> Result<String, LLMError> {
    let status = response.status();
    if response
        .content_length()
        .is_some_and(|length| length > MAX_LLM_RESPONSE_BODY_BYTES as u64)
    {
        return Err(response_body_too_large(status));
    }

    use futures_util::StreamExt;

    let mut body = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| LLMError::Network(e.to_string()))?;
        if body.len().saturating_add(chunk.len()) > MAX_LLM_RESPONSE_BODY_BYTES {
            return Err(response_body_too_large(status));
        }
        body.extend_from_slice(&chunk);
    }

    Ok(String::from_utf8_lossy(&body).into_owned())
}

fn response_body_too_large(status: reqwest::StatusCode) -> LLMError {
    LLMError::InvalidResponse {
        status: status.as_u16(),
        body: format!(
            "response body exceeds {} byte limit",
            MAX_LLM_RESPONSE_BODY_BYTES
        ),
    }
}

fn map_send_error(e: reqwest::Error) -> LLMError {
    if e.is_timeout() {
        LLMError::Timeout
    } else {
        LLMError::Network(e.to_string())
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
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::thread;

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

    #[tokio::test]
    async fn response_reader_rejects_announced_oversized_body() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            read_request(&mut stream);
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                MAX_LLM_RESPONSE_BODY_BYTES + 1
            );
            stream.write_all(response.as_bytes()).unwrap();
        });

        let error = tokio::time::timeout(Duration::from_secs(5), async {
            let response = reqwest::Client::builder()
                .no_proxy()
                .build()
                .unwrap()
                .get(format!("http://{addr}"))
                .send()
                .await
                .unwrap();
            read_response_text_with_limit(response).await
        })
        .await
        .expect("announced oversized response test timed out")
        .unwrap_err();

        assert!(
            matches!(
                error,
            LLMError::InvalidResponse { status: 200, ref body }
                    if body.contains("exceeds")
            ),
            "unexpected error: {error:?}"
        );
        server.join().unwrap();
    }

    #[tokio::test]
    async fn response_reader_rejects_chunked_oversized_body() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            read_request(&mut stream);
            let body = vec![b'x'; MAX_LLM_RESPONSE_BODY_BYTES + 1];
            let _ = stream.write_all(
                b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n",
            );
            let _ = write!(stream, "{:X}\r\n", body.len());
            let _ = stream.write_all(&body);
            let _ = stream.write_all(b"\r\n0\r\n\r\n");
        });

        let response = reqwest::Client::builder()
            .no_proxy()
            .build()
            .unwrap()
            .get(format!("http://{addr}"))
            .send()
            .await
            .unwrap();
        let error = read_response_text_with_limit(response).await.unwrap_err();

        assert!(
            matches!(
                error,
            LLMError::InvalidResponse { status: 200, ref body }
                    if body.contains("exceeds")
            ),
            "unexpected error: {error:?}"
        );
        server.join().unwrap();
    }

    fn read_request(stream: &mut std::net::TcpStream) {
        let mut request = [0u8; 4096];
        let _ = stream.read(&mut request);
    }
}
