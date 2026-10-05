//! Shared batch-ASR response boundary. 16 MiB allows verbose segment metadata
//! for long recordings; probes and recordings use the same contract.
use anyhow::Result;
use futures_util::StreamExt;
pub(crate) const MAX_RESPONSE_BYTES: usize = 16 * 1024 * 1024;

pub(crate) async fn read_json_response(response: reqwest::Response) -> Result<serde_json::Value> {
    let status = response.status();
    if !status.is_success() {
        anyhow::bail!("providerHttpStatus:{}", status.as_u16());
    }
    let bytes = read_response_with_limit(response, MAX_RESPONSE_BYTES).await?;
    serde_json::from_slice(&bytes).map_err(|_| anyhow::anyhow!("asrInvalidJson"))
}

pub(crate) fn request_error(error: reqwest::Error) -> anyhow::Error {
    if error.is_timeout() {
        anyhow::anyhow!("providerRequestTimeout")
    } else {
        anyhow::anyhow!("providerNetworkError")
    }
}

async fn read_response_with_limit(response: reqwest::Response, limit: usize) -> Result<Vec<u8>> {
    if response
        .content_length()
        .is_some_and(|len| len > limit as u64)
    {
        anyhow::bail!("providerResponseTooLarge");
    }
    let mut body = Vec::new();
    let mut chunks = response.bytes_stream();
    while let Some(chunk) = chunks.next().await {
        let chunk = chunk.map_err(|_| anyhow::anyhow!("providerReadResponseFailed"))?;
        if body.len().saturating_add(chunk.len()) > limit {
            anyhow::bail!("providerResponseTooLarge");
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

pub(crate) fn websocket_config() -> tokio_tungstenite::tungstenite::protocol::WebSocketConfig {
    tokio_tungstenite::tungstenite::protocol::WebSocketConfig {
        max_message_size: Some(MAX_RESPONSE_BYTES),
        max_frame_size: Some(MAX_RESPONSE_BYTES),
        ..Default::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    async fn serve(
        header: &str,
        body: Vec<u8>,
    ) -> (reqwest::Response, tokio::task::JoinHandle<()>) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let header = header.to_owned();
        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut request = [0; 4096];
            stream.read(&mut request).await.unwrap();
            if stream.write_all(header.as_bytes()).await.is_ok() {
                let _ = stream.write_all(&body).await;
            }
        });
        let response = reqwest::Client::builder()
            .no_proxy()
            .build()
            .unwrap()
            .get(format!("http://{addr}"))
            .send()
            .await
            .unwrap();
        (response, server)
    }

    #[tokio::test]
    async fn oversized_declared_and_chunked_responses_are_rejected() {
        let (response, server) = serve(
            "HTTP/1.1 200 OK\r\nContent-Length: 999999999\r\n\r\n",
            vec![],
        )
        .await;
        assert_eq!(
            read_json_response(response).await.unwrap_err().to_string(),
            "providerResponseTooLarge"
        );
        server.await.unwrap();
        let body = format!(
            "{:x}\r\n{}\r\n0\r\n\r\n",
            MAX_RESPONSE_BYTES + 1,
            "x".repeat(MAX_RESPONSE_BYTES + 1)
        )
        .into_bytes();
        let (response, server) = serve(
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n",
            body,
        )
        .await;
        assert_eq!(
            read_json_response(response).await.unwrap_err().to_string(),
            "providerResponseTooLarge"
        );
        server.await.unwrap();
    }

    #[tokio::test]
    async fn service_errors_and_invalid_json_never_echo_sensitive_values() {
        for (status, body, expected) in [
            (500, "sensitive-test-marker", "providerHttpStatus:500"),
            (200, "sensitive-test-marker", "asrInvalidJson"),
        ] {
            let (response, server) = serve(
                &format!(
                    "HTTP/1.1 {status} Test\r\nContent-Length: {}\r\n\r\n",
                    body.len()
                ),
                body.as_bytes().to_vec(),
            )
            .await;
            assert_eq!(
                read_json_response(response).await.unwrap_err().to_string(),
                expected
            );
            server.await.unwrap();
        }
        let body = br#"{"text":"normal transcript"}"#;
        let (response, server) = serve(
            &format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n", body.len()),
            body.to_vec(),
        )
        .await;
        assert_eq!(
            read_json_response(response).await.unwrap()["text"],
            "normal transcript"
        );
        server.await.unwrap();
    }
}

#[cfg(test)]
pub(crate) mod log_capture {
    use std::cell::RefCell;
    thread_local! { static MESSAGES: RefCell<Option<Vec<String>>> = const { RefCell::new(None) }; }
    struct Capture;
    impl log::Log for Capture {
        fn enabled(&self, _: &log::Metadata<'_>) -> bool {
            true
        }
        fn log(&self, record: &log::Record<'_>) {
            MESSAGES.with(|messages| {
                if let Some(messages) = messages.borrow_mut().as_mut() {
                    messages.push(record.args().to_string());
                }
            });
        }
        fn flush(&self) {}
    }
    static LOGGER: Capture = Capture;
    pub fn begin() {
        static INIT: std::sync::Once = std::sync::Once::new();
        INIT.call_once(|| {
            log::set_logger(&LOGGER).expect("install test log capture");
            log::set_max_level(log::LevelFilter::Trace);
        });
        MESSAGES.with(|messages| *messages.borrow_mut() = Some(vec![]));
    }
    pub fn finish() -> Vec<String> {
        MESSAGES.with(|messages| messages.borrow_mut().take().unwrap())
    }
}
