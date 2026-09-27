//! Xiaomi MiMo ASR client.
//!
//! MiMo ASR uses the official OpenAI-compatible `/chat/completions` endpoint
//! with `messages[].content[].input_audio`, not Whisper's
//! `/audio/transcriptions` protocol.

use anyhow::{Context, Result};
use base64::Engine;
use parking_lot::Mutex;
use serde_json::Value;

use super::pcm::{pcm_duration_ms, split_pcm_by_duration};
use super::whisper::join_transcript_chunks;
use crate::asr::wav::encode_wav_16k_mono;
use crate::asr::RawTranscript;

// Official limit: base64-encoded audio data must not exceed 10MB.
// 180s of 16k/16-bit/mono WAV base64 is ~7.7MB, leaving margin for
// JSON/data-url prefix and vendor MB calculation differences.
const MIMO_MAX_CHUNK_DURATION_MS: u64 = 180_000;
pub const PROVIDER_ID: &str = "xiaomi-mimo-asr";
pub const DEFAULT_MODEL: &str = "mimo-v2.5-asr";

pub struct MimoBatchASR {
    api_key: String,
    base_url: String,
    model: String,
    buffer: Mutex<Vec<u8>>,
}

impl MimoBatchASR {
    pub fn new(api_key: String, base_url: String, model: String) -> Self {
        Self {
            api_key,
            base_url,
            model,
            buffer: Mutex::new(Vec::new()),
        }
    }

    pub async fn transcribe(&self) -> Result<RawTranscript> {
        let pcm = self.buffer.lock().clone();
        if pcm.is_empty() {
            return Ok(RawTranscript {
                text: String::new(),
                duration_ms: 0,
            });
        }

        let result = self.transcribe_inner(&pcm).await;
        if result.is_ok() {
            self.buffer.lock().clear();
        }
        result
    }

    async fn transcribe_inner(&self, pcm: &[u8]) -> Result<RawTranscript> {
        if self.api_key.trim().is_empty() {
            anyhow::bail!("MiMo API key missing");
        }

        let duration_ms = pcm_duration_ms(pcm);
        let chunks = split_pcm_by_duration(pcm, MIMO_MAX_CHUNK_DURATION_MS);
        let mut texts = Vec::with_capacity(chunks.len());
        for chunk in chunks {
            texts.push(self.transcribe_chunk(chunk).await?);
        }

        Ok(RawTranscript {
            text: join_transcript_chunks(&texts),
            duration_ms,
        })
    }

    async fn transcribe_chunk(&self, pcm: &[u8]) -> Result<String> {
        let samples: Vec<i16> = pcm
            .chunks_exact(2)
            .map(|chunk| i16::from_le_bytes([chunk[0], chunk[1]]))
            .collect();
        let wav = encode_wav_16k_mono(&samples);
        let body = mimo_chat_body(&self.model, &wav);
        let url = mimo_chat_completions_url(&self.base_url)?;
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .context("initialize MiMo ASR HTTP client")?;
        let resp = client
            .post(&url)
            .header("Authorization", format!("Bearer {}", self.api_key.trim()))
            .json(&body)
            .send()
            .await
            .context("MiMo ASR HTTP request failed")?;

        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            anyhow::bail!("MiMo ASR API error {}: {}", status, body);
        }

        let json: Value = resp.json().await.context("parse MiMo ASR response")?;
        Ok(extract_mimo_text(&json)?.trim().to_string())
    }

    pub fn cancel(&self) {
        self.buffer.lock().clear();
    }
}

impl crate::recorder::AudioConsumer for MimoBatchASR {
    fn consume_pcm_chunk(&self, pcm: &[u8]) {
        self.buffer.lock().extend_from_slice(pcm);
    }
}

pub fn mimo_chat_completions_url(base_url: &str) -> Result<String> {
    let parsed = reqwest::Url::parse(base_url.trim()).context("parse MiMo base URL")?;
    let mut url = parsed.clone();
    let path = parsed.path().trim_end_matches('/');
    let next_path = if path.ends_with("/chat/completions") {
        path.to_string()
    } else if path.ends_with("/chat") {
        format!("{path}/completions")
    } else {
        format!("{path}/chat/completions")
    };
    url.set_path(&next_path);
    Ok(url.to_string())
}

pub fn mimo_chat_body(model: &str, wav: &[u8]) -> Value {
    let audio_data = format!(
        "data:audio/wav;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(wav)
    );
    serde_json::json!({
        "model": model,
        "stream": false,
        "messages": [{
            "role": "user",
            "content": [{
                "type": "input_audio",
                "input_audio": {
                    "data": audio_data,
                    "format": "wav",
                },
            }],
        }],
    })
}

pub fn extract_mimo_text(json: &Value) -> Result<String> {
    let content = json
        .get("choices")
        .and_then(|v| v.as_array())
        .and_then(|choices| choices.first())
        .and_then(|choice| choice.get("message"))
        .and_then(|message| message.get("content"))
        .context("MiMo response missing choices[0].message.content")?;

    if let Some(text) = content.as_str() {
        return Ok(text.to_string());
    }

    content
        .as_array()
        .context("MiMo response content must be a string or array")
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    item.get("text")
                        .and_then(|text| text.as_str())
                        .or_else(|| item.get("content").and_then(|text| text.as_str()))
                })
                .collect::<Vec<_>>()
                .join("")
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::recorder::AudioConsumer;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::thread;
    use std::time::Duration;

    #[test]
    fn mimo_url_targets_chat_completions() {
        assert_eq!(
            mimo_chat_completions_url("https://api.xiaomimimo.com/v1").unwrap(),
            "https://api.xiaomimimo.com/v1/chat/completions"
        );
        assert_eq!(
            mimo_chat_completions_url("https://api.xiaomimimo.com/v1/chat/completions").unwrap(),
            "https://api.xiaomimimo.com/v1/chat/completions"
        );
    }

    #[test]
    fn mimo_body_uses_official_input_audio_shape() {
        let body = mimo_chat_body(DEFAULT_MODEL, b"wav");
        assert_eq!(body["model"], DEFAULT_MODEL);
        assert_eq!(body["stream"], false);
        let audio = &body["messages"][0]["content"][0];
        assert_eq!(audio["type"], "input_audio");
        assert_eq!(audio["input_audio"]["format"], "wav");
        assert!(audio["input_audio"]["data"]
            .as_str()
            .unwrap()
            .starts_with("data:audio/wav;base64,"));
    }

    #[test]
    fn mimo_response_extracts_message_content() {
        let json = serde_json::json!({
            "choices": [{ "message": { "content": "你好 MiMo" } }]
        });
        assert_eq!(extract_mimo_text(&json).unwrap(), "你好 MiMo");
    }

    #[test]
    fn mimo_response_accepts_content_array_text() {
        let json = serde_json::json!({
            "choices": [{
                "message": {
                    "content": [
                        { "type": "text", "text": "你好" },
                        { "type": "text", "text": "MiMo" }
                    ]
                }
            }]
        });
        assert_eq!(extract_mimo_text(&json).unwrap(), "你好MiMo");
    }

    #[test]
    fn mimo_response_distinguishes_empty_content_from_malformed_response() {
        let empty = serde_json::json!({
            "choices": [{ "message": { "content": "" } }]
        });
        assert_eq!(extract_mimo_text(&empty).unwrap(), "");
        assert!(extract_mimo_text(&serde_json::json!({ "unexpected": true })).is_err());
    }

    #[tokio::test]
    async fn mimo_posts_chat_completion_audio_request() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream.set_nonblocking(false).unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let request = read_http_request(&mut stream);
            let request_text = String::from_utf8_lossy(&request);
            let lower = request_text.to_ascii_lowercase();
            assert!(request_text.starts_with("POST /chat/completions HTTP/1.1"));
            assert!(lower.contains("authorization: bearer key"));
            assert!(lower.contains("content-type: application/json"));
            assert!(request_text.contains(r#""model":"mimo-v2.5-asr""#));
            assert!(request_text.contains(r#""type":"input_audio""#));
            assert!(request_text.contains("data:audio/wav;base64,"));
            write_json_response(
                &mut stream,
                r#"{"choices":[{"message":{"content":"mimo ok"}}]}"#,
            );
        });

        let asr = MimoBatchASR::new(
            "key".to_string(),
            format!("http://{}", addr),
            DEFAULT_MODEL.to_string(),
        );
        asr.consume_pcm_chunk(&vec![0u8; 32_000]);
        let transcript = asr.transcribe().await.unwrap();

        assert_eq!(transcript.text, "mimo ok");
        assert_eq!(transcript.duration_ms, 1_000);
        server.join().unwrap();
    }

    #[tokio::test]
    async fn mimo_rejects_redirects_without_contacting_destination() {
        for status in [307, 308] {
            let destination = TcpListener::bind("127.0.0.1:0").unwrap();
            destination.set_nonblocking(true).unwrap();
            let destination_addr = destination.local_addr().unwrap();
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let addr = listener.local_addr().unwrap();
            let server = thread::spawn(move || {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let request = read_http_request(&mut stream);
                let request_text = String::from_utf8_lossy(&request);
                assert!(request_text.starts_with("POST /chat/completions HTTP/1.1"));
                assert!(request_text.contains("data:audio/wav;base64,"));
                write!(
                    stream,
                    "HTTP/1.1 {status} Redirect\r\nLocation: http://{destination_addr}/chat/completions\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                )
                .unwrap();
            });

            let asr = MimoBatchASR::new(
                "key".to_string(),
                format!("http://{addr}"),
                DEFAULT_MODEL.to_string(),
            );
            let pcm = vec![0u8; 32_000];
            asr.consume_pcm_chunk(&pcm);
            let error = tokio::time::timeout(Duration::from_secs(3), asr.transcribe())
                .await
                .expect("MiMo must return the original redirect response")
                .unwrap_err();

            assert!(error
                .to_string()
                .contains(&format!("MiMo ASR API error {status}")));
            assert_eq!(*asr.buffer.lock(), pcm);
            assert!(matches!(
                destination.accept(),
                Err(error) if error.kind() == std::io::ErrorKind::WouldBlock
            ));
            server.join().unwrap();
        }
    }

    #[tokio::test]
    async fn mimo_splits_audio_before_base64_limit() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = thread::spawn(move || {
            for (index, text) in ["hello", "world"].into_iter().enumerate() {
                let (mut stream, _) = listener.accept().unwrap();
                stream.set_nonblocking(false).unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let request = read_http_request(&mut stream);
                let request_text = String::from_utf8_lossy(&request);
                assert!(request_text.starts_with("POST /chat/completions HTTP/1.1"));
                assert!(request_text.contains(r#""model":"mimo-v2.5-asr""#));
                assert!(request_text.contains("data:audio/wav;base64,"));
                assert!(
                    request_text.len() < 10 * 1024 * 1024,
                    "chunk {index} exceeded MiMo 10MB base64 request budget"
                );
                write_json_response(
                    &mut stream,
                    &format!(r#"{{"choices":[{{"message":{{"content":"{text}"}}}}]}}"#),
                );
            }
        });

        let asr = MimoBatchASR::new(
            "key".to_string(),
            format!("http://{}", addr),
            DEFAULT_MODEL.to_string(),
        );
        let pcm = vec![0u8; 32_000 * 181];
        asr.consume_pcm_chunk(&pcm);
        let transcript = asr.transcribe().await.unwrap();

        assert_eq!(transcript.text, "hello world");
        assert_eq!(transcript.duration_ms, 181_000);
        server.join().unwrap();
    }

    #[tokio::test]
    async fn mimo_preserves_audio_when_success_response_lacks_content() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let _request = read_http_request(&mut stream);
            write_json_response(&mut stream, r#"{"unexpected":true}"#);
        });
        let asr = MimoBatchASR::new(
            "key".to_string(),
            format!("http://{addr}"),
            DEFAULT_MODEL.to_string(),
        );
        let pcm = vec![0u8; 32_000];
        asr.consume_pcm_chunk(&pcm);

        let error = asr.transcribe().await.unwrap_err();

        assert!(error
            .to_string()
            .contains("MiMo response missing choices[0].message.content"));
        assert_eq!(*asr.buffer.lock(), pcm);
        server.join().unwrap();
    }

    fn read_http_request(stream: &mut std::net::TcpStream) -> Vec<u8> {
        let mut request = Vec::new();
        let mut buf = [0u8; 4096];
        let mut expected_len = None;
        loop {
            let read = stream.read(&mut buf).unwrap();
            if read == 0 {
                break;
            }
            request.extend_from_slice(&buf[..read]);
            if expected_len.is_none() {
                expected_len = parse_expected_request_len(&request);
            }
            if expected_len.is_some_and(|len| request.len() >= len) {
                break;
            }
        }
        request
    }

    fn parse_expected_request_len(request: &[u8]) -> Option<usize> {
        let header_end = request.windows(4).position(|w| w == b"\r\n\r\n")? + 4;
        let headers = String::from_utf8_lossy(&request[..header_end]);
        let content_len = headers.lines().find_map(|line| {
            let (name, value) = line.split_once(':')?;
            if name.eq_ignore_ascii_case("content-length") {
                value.trim().parse::<usize>().ok()
            } else {
                None
            }
        })?;
        Some(header_end + content_len)
    }

    fn write_json_response(stream: &mut std::net::TcpStream, body: &str) {
        let response = format!(
            "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{}",
            body.len(),
            body
        );
        stream.write_all(response.as_bytes()).unwrap();
        stream.flush().unwrap();
    }
}
