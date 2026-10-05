//! Batch Whisper ASR client — collects PCM in a buffer, then POSTs a WAV file
//! to any OpenAI-compatible `/audio/transcriptions` endpoint on session end.

use anyhow::{Context, Result};
use base64::Engine;
use parking_lot::Mutex;

use crate::asr::wav::encode_wav_16k_mono;
use crate::asr::RawTranscript;

/// Conservative upper bound (in characters) for Whisper's `prompt` parameter.
///
/// OpenAI / Groq's Audio Transcriptions API accepts `prompt` up to 244 tokens.
/// Tokenizers use BPE; chars-per-token varies by language: ~4 for English,
/// ~1 for CJK at worst. To safely fit CJK users, cap at 240 characters.
pub const PROMPT_CHAR_BUDGET: usize = 240;

/// Separator (ASCII). Whisper's tokenizer handles it consistently across all languages.
const PROMPT_SEPARATOR: &str = ", ";

/// `/audio/transcriptions` request body encoding.
///
/// OpenAI official and most compatible providers use `multipart/form-data` (file + model).
/// This client uses OpenRouter's `application/json` body option:
/// `{model, input_audio:{data:<base64 wav>, format:"wav"}}` (issue #582).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum AsrRequestFormat {
    /// `multipart/form-data` (existing behavior, default).
    Multipart,
    /// OpenRouter `application/json` + base64 audio.
    OpenRouterJson,
}

pub struct WhisperBatchASR {
    api_key: String,
    base_url: String,
    model: String,
    /// Arbitrary prompt (vocabulary hints, etc.). Don't send if empty or whitespace only.
    /// `None` = no prompt (existing behavior).
    prompt: Option<String>,
    /// For providers with file-length limits even for OpenAI-compatible APIs. None = send as one chunk (traditional behavior).
    max_chunk_duration_ms: Option<u64>,
    /// Request `response_format=verbose_json` to get segment-level metadata
    /// (no_speech_prob / avg_logprob / compression_ratio) and discard hallucinated segments.
    /// OpenAI / Groq Whisper supports full verbose_json. SenseVoice / TeleSpeech etc.
    /// (SiliconFlow) don't have response_format, so set to false to keep sending
    /// the traditional `json` (don't break them).
    verbose_json: bool,
    /// Request body encoding. Default `Multipart`, OpenRouter uses `OpenRouterJson`.
    request_format: AsrRequestFormat,
    buffer: Mutex<Vec<u8>>,
}

impl WhisperBatchASR {
    pub fn new(
        api_key: String,
        base_url: String,
        model: String,
        prompt: Option<String>,
        max_chunk_duration_ms: Option<u64>,
        verbose_json: bool,
    ) -> Self {
        Self {
            api_key,
            base_url,
            model,
            prompt,
            max_chunk_duration_ms,
            verbose_json,
            request_format: AsrRequestFormat::Multipart,
            buffer: Mutex::new(Vec::new()),
        }
    }

    /// Set request body encoding (default `Multipart`). The OpenRouter preset uses `OpenRouterJson`.
    /// Use builder instead of modifying `new()` signature to avoid breaking existing call sites.
    pub fn with_request_format(mut self, request_format: AsrRequestFormat) -> Self {
        self.request_format = request_format;
        self
    }

    /// Stop collecting audio, encode the buffer as WAV, and POST to the
    /// Whisper transcriptions endpoint.
    ///
    /// On failure, the PCM buffer is **preserved**, giving the caller a chance to retry
    /// or at least keep a failure record in history;
    /// previous implementation cleared the buffer immediately with `mem::take`, so
    /// wrong credentials or network interruption would cause the user's recording to disappear.
    pub async fn transcribe(&self) -> Result<RawTranscript> {
        // clone instead of take: ~30s 16 kHz 16-bit audio ≈ 960 KB, called once at
        // session end, acceptable.
        let pcm = self.buffer.lock().clone();
        if pcm.is_empty() {
            return Ok(RawTranscript {
                text: String::new(),
                duration_ms: 0,
            });
        }

        let result = self.transcribe_inner(&pcm).await;
        // Only clear buffer on success path. On failure PCM remains so coordinator gets Err but
        // user can trigger stop again to resend, or retry entry can be added later.
        if result.is_ok() {
            self.buffer.lock().clear();
        }
        result
    }

    async fn transcribe_inner(&self, pcm: &[u8]) -> Result<RawTranscript> {
        let duration_ms = super::pcm::pcm_duration_ms(pcm);
        let chunks =
            super::pcm::split_pcm_by_duration(pcm, self.max_chunk_duration_ms.unwrap_or(0));
        let mut texts = Vec::with_capacity(chunks.len());

        for chunk in chunks {
            texts.push(self.transcribe_chunk(chunk, false).await?);
        }

        Ok(RawTranscript {
            text: join_transcript_chunks(&texts),
            duration_ms,
        })
    }

    /// Check the configured model with the same request and response path used
    /// for a recording. The short probe has a separate network bound so an
    /// unreachable provider cannot leave the settings action pending forever.
    pub(crate) async fn validate(&self) -> std::result::Result<(), String> {
        let silence = [0u8; 8_000]; // 250 ms, 16 kHz, mono, 16-bit PCM.
        let mut attempt = 0;
        loop {
            attempt += 1;
            match self.transcribe_chunk(&silence, true).await {
                Ok(_) => return Ok(()),
                Err(error) if error.to_string() == "providerNetworkError" && attempt < 6 => {
                    let backoff = (200u64 * 2u64.pow((attempt - 1).min(3))).min(900);
                    tokio::time::sleep(std::time::Duration::from_millis(backoff)).await;
                }
                Err(error) => return Err(error.to_string()),
            }
        }
    }

    async fn transcribe_chunk(&self, pcm: &[u8], validation: bool) -> Result<String> {
        let samples: Vec<i16> = pcm
            .chunks_exact(2)
            .map(|chunk| i16::from_le_bytes([chunk[0], chunk[1]]))
            .collect();
        let wav = encode_wav_16k_mono(&samples);
        let url = transcription_url(&self.base_url).map_err(|error| {
            if validation {
                anyhow::anyhow!("endpointInvalid")
            } else {
                error
            }
        })?;
        let client = if validation {
            crate::polish::http_client_builder(&url, 20)
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .map_err(|_| anyhow::anyhow!("providerClientInitFailed"))?
        } else {
            let builder = reqwest::Client::builder();
            let builder = if crate::polish::should_bypass_proxy_for_base_url(&url) {
                builder.no_proxy()
            } else {
                builder
            };
            builder
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .context("initialize Whisper HTTP client")?
        };

        let request = match self.request_format {
            AsrRequestFormat::Multipart => {
                let wav_part = reqwest::multipart::Part::bytes(wav)
                    .file_name("audio.wav")
                    .mime_str("audio/wav")
                    .context("set MIME type")?;
                let mut form = reqwest::multipart::Form::new()
                    .part("file", wav_part)
                    .text("model", self.model.clone());

                // Only request verbose_json response with segment metadata and temperature 0 for
                // compatible providers (OpenAI / Groq). Don't send to incompatible providers
                // (SiliconFlow's SenseVoice / TeleSpeech etc.), keep traditional response to avoid
                // 4xx from unknown parameters.
                if self.verbose_json {
                    form = form
                        .text("response_format", "verbose_json")
                        .text("temperature", "0");
                }

                // Don't send empty prompt: some OpenAI-compatible implementations
                // return errors on empty strings (Groq tolerates it but skip defensively).
                // Also exclude whitespace-only after `trim()`.
                if let Some(prompt) = self.prompt.as_ref() {
                    let trimmed = prompt.trim();
                    if !trimmed.is_empty() {
                        form = form.text("prompt", trimmed.to_string());
                    }
                }

                client.post(&url).multipart(form)
            }
            AsrRequestFormat::OpenRouterJson => {
                // OpenRouter /audio/transcriptions: application/json, audio uses standard
                // base64 (with padding). No multipart-specific prompt/response_format
                // fields to avoid 4xx from unknown fields; verbose_json stays off for this protocol.
                let body = serde_json::json!({
                    "model": self.model,
                    "input_audio": {
                        "data": base64::engine::general_purpose::STANDARD.encode(&wav),
                        "format": "wav",
                    },
                });
                client.post(&url).json(&body)
            }
        };

        let request = if self.api_key.trim().is_empty() {
            request
        } else {
            request.header("Authorization", format!("Bearer {}", self.api_key))
        };

        let resp = request
            .send()
            .await
            .map_err(super::response::request_error)?;
        let json = super::response::read_json_response(resp).await?;
        extract_whisper_text(&json, self.verbose_json).map_err(|error| {
            if validation {
                anyhow::anyhow!("asrMissingTextField")
            } else {
                error
            }
        })
    }

    pub fn cancel(&self) {
        self.buffer.lock().clear();
    }
}

impl crate::recorder::AudioConsumer for WhisperBatchASR {
    fn consume_pcm_chunk(&self, pcm: &[u8]) {
        self.buffer.lock().extend_from_slice(pcm);
    }
}

/// Reconstructs text from verbose_json response by removing "hallucination" segments.
///
/// Whisper generates "plausible but user-never-said" text in silent / weak / noisy
/// sections (known hallucination defect): silence before/after recording or microphone
/// noise can turn into irrelevant words. verbose_json provides per-segment
/// `no_speech_prob` / `avg_logprob` / `compression_ratio` to identify and discard
/// segments that are clearly not real speech.
///
/// Detection (discard if any matches):
/// - `no_speech_prob > 0.6` AND `avg_logprob < -0.5`: high silence probability and low confidence, silence was transcribed
/// - `compression_ratio > 2.4`: same phrase repeatedly hallucinated (Whisper standard threshold)
/// - `avg_logprob < -1.0`: extremely low confidence, noise was wordified
///
/// Thresholds are conservative to minimize false positives (deleting real speech).
/// If `segments` field is missing (e.g., provider ignored verbose_json), falls back
/// to plain `text`, matching legacy behavior. Missing metadata fields default to
/// "don't discard" (unwrap_or defaults), so this is a no-op for providers that
/// don't return these metrics.
fn extract_confident_text(json: &serde_json::Value) -> String {
    let Some(segments) = json.get("segments").and_then(|s| s.as_array()) else {
        return json["text"].as_str().unwrap_or("").trim().to_string();
    };

    let mut kept = String::new();
    for seg in segments {
        let text = seg.get("text").and_then(|t| t.as_str()).unwrap_or("");
        if text.trim().is_empty() {
            continue;
        }
        let no_speech = seg
            .get("no_speech_prob")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0);
        let avg_logprob = seg
            .get("avg_logprob")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0);
        let compression = seg
            .get("compression_ratio")
            .and_then(|v| v.as_f64())
            .unwrap_or(1.0);

        let is_hallucination =
            (no_speech > 0.6 && avg_logprob < -0.5) || compression > 2.4 || avg_logprob < -1.0;
        if is_hallucination {
            log::warn!(
                "[whisper] Discarded suspected hallucination segment: no_speech={:.2} avg_logprob={:.2} compression={:.2}",
                no_speech,
                avg_logprob,
                compression
            );
            continue;
        }
        kept.push_str(text);
    }

    let kept = kept.trim().to_string();
    if kept.is_empty() {
        // All segments were flagged as hallucination (≈ almost entirely silence).
        // Falling back to raw text would reintroduce the hallucinations,
        // so return an empty string; upper layer treats empty transcription as "said nothing", which is harmless.
        return String::new();
    }
    kept
}

/// Extract a transcription only from a response shape the configured protocol
/// actually promises. A valid empty `text` remains an empty transcription, but
/// a malformed 2xx response becomes an error so [`WhisperBatchASR::transcribe`]
/// keeps its buffered recording instead of silently discarding it.
fn extract_whisper_text(json: &serde_json::Value, verbose_json: bool) -> Result<String> {
    if verbose_json {
        let has_text = json.get("text").is_some_and(serde_json::Value::is_string);
        let has_segments = json
            .get("segments")
            .is_some_and(serde_json::Value::is_array);
        if !has_text && !has_segments {
            anyhow::bail!("Whisper response missing text or segments");
        }
        return Ok(extract_confident_text(json));
    }

    json.get("text")
        .and_then(serde_json::Value::as_str)
        .map(|text| text.trim().to_string())
        .context("Whisper response missing text")
}

pub(crate) fn transcription_url(base_url: &str) -> Result<String> {
    let mut url = reqwest::Url::parse(base_url.trim()).context("parse Whisper base URL")?;
    let path = url.path().trim_end_matches('/');
    let next_path = if path.ends_with("/audio/transcriptions") {
        path.to_string()
    } else if path.ends_with("/audio") {
        format!("{path}/transcriptions")
    } else if let Some(prefix) = path.strip_suffix("/chat/completions") {
        format!("{prefix}/audio/transcriptions")
    } else {
        format!("{path}/audio/transcriptions")
    };
    url.set_path(&next_path);
    url.set_fragment(None);
    Ok(url.to_string())
}

pub(crate) fn join_transcript_chunks(chunks: &[String]) -> String {
    let mut joined = String::new();
    for chunk in chunks.iter().map(|chunk| chunk.trim()) {
        if chunk.is_empty() {
            continue;
        }
        if needs_chunk_separator(&joined, chunk) {
            joined.push(' ');
        }
        joined.push_str(chunk);
    }
    joined
}

fn needs_chunk_separator(current: &str, next: &str) -> bool {
    let Some(prev) = current.chars().last() else {
        return false;
    };
    let Some(first) = next.chars().next() else {
        return false;
    };

    if is_closing_punctuation(first) || is_opening_punctuation(prev) {
        return false;
    }
    if is_cjk(prev) && (is_cjk(first) || is_opening_punctuation(first)) {
        return false;
    }
    if is_cjk(first) && is_closing_punctuation(prev) {
        return false;
    }
    if is_cjk_punctuation(prev) && is_cjk(first) {
        return false;
    }
    true
}

fn is_opening_punctuation(ch: char) -> bool {
    matches!(
        ch,
        '(' | '[' | '{' | '"' | '\'' | '（' | '「' | '『' | '《' | '“' | '‘'
    )
}

fn is_closing_punctuation(ch: char) -> bool {
    matches!(
        ch,
        ',' | '.'
            | '!'
            | '?'
            | ':'
            | ';'
            | ')'
            | ']'
            | '}'
            | '"'
            | '\''
            | '，'
            | '。'
            | '、'
            | '！'
            | '？'
            | '：'
            | '；'
            | '）'
            | '」'
            | '』'
            | '》'
            | '”'
            | '’'
            | '…'
    )
}

fn is_cjk_punctuation(ch: char) -> bool {
    matches!(
        ch,
        '，' | '。'
            | '、'
            | '！'
            | '？'
            | '：'
            | '；'
            | '（'
            | '）'
            | '「'
            | '」'
            | '『'
            | '』'
            | '《'
            | '》'
            | '“'
            | '”'
            | '‘'
            | '’'
            | '…'
            | '—'
    )
}

fn is_cjk(ch: char) -> bool {
    matches!(
        ch as u32,
        0x3400..=0x4DBF
            | 0x4E00..=0x9FFF
            | 0x3040..=0x30FF
            | 0xAC00..=0xD7AF
            | 0xF900..=0xFAFF
    )
}

/// Builds Whisper's `prompt` parameter from user dictionary active phrases.
///
/// Whisper's `prompt` accepts vocabulary hints / style context: proper nouns and
/// technical terminology spelling variations can be suppressed, biasing ASR towards
/// the correct spelling (including Chinese character selection) at the ASR stage.
/// The existing dictionary feature was previously only passed to Volcengine ASR and
/// Polish LLM, and was not flowing to Whisper-compatible providers (whisper /
/// siliconflow / zhipu / groq). This function delivers the same entries to Whisper.
///
/// # Specification
///
/// - Phrases that are whitespace-only are excluded
/// - Separator is `, `
/// - Appends `.` at the end to explicitly signal "end of sentence" to Whisper
///   (reduces model misinterpretation that prompt is a continuation and injecting
///   it at the start of transcription)
/// - Entries whose character count exceeds `PROMPT_CHAR_BUDGET` are **skipped**,
///   not truncated. This avoids "long entry at head causes all remaining entries
///   to be dropped" and maximizes included entries while preserving insertion order
/// - If input is empty or has 0 valid phrases, returns `None`. Using Optional
///   eliminates the need for the caller to distinguish "no prompt" from "empty prompt"
pub fn build_prompt_from_phrases(phrases: &[String]) -> Option<String> {
    let mut included: Vec<&str> = Vec::new();
    let mut total_chars: usize = 0;

    for phrase in phrases {
        let trimmed = phrase.trim();
        if trimmed.is_empty() {
            continue;
        }
        let phrase_chars = trimmed.chars().count();
        let added = if included.is_empty() {
            phrase_chars
        } else {
            PROMPT_SEPARATOR.chars().count() + phrase_chars
        };
        // Also reserve 1 character for trailing ".".
        if total_chars + added + 1 > PROMPT_CHAR_BUDGET {
            continue;
        }
        included.push(trimmed);
        total_chars += added;
    }

    if included.is_empty() {
        return None;
    }
    let mut s = included.join(PROMPT_SEPARATOR);
    s.push('.');
    Some(s)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::recorder::AudioConsumer;
    use std::io::{Read, Write};
    use std::net::{TcpListener, TcpStream};
    use std::thread;
    use std::time::Duration;

    #[test]
    fn build_prompt_returns_none_for_empty_input() {
        assert_eq!(build_prompt_from_phrases(&[]), None);
    }

    #[test]
    fn build_prompt_returns_none_when_all_phrases_blank() {
        let phrases = vec!["".to_string(), "   ".to_string(), "\t\n".to_string()];
        assert_eq!(build_prompt_from_phrases(&phrases), None);
    }

    #[test]
    fn build_prompt_single_phrase() {
        let phrases = vec!["梁山泊".to_string()];
        assert_eq!(
            build_prompt_from_phrases(&phrases),
            Some("梁山泊.".to_string())
        );
    }

    #[test]
    fn build_prompt_joins_with_comma_and_appends_period() {
        let phrases = vec![
            "梁山泊".to_string(),
            "片沼ほとり".to_string(),
            "TRC".to_string(),
        ];
        assert_eq!(
            build_prompt_from_phrases(&phrases),
            Some("梁山泊, 片沼ほとり, TRC.".to_string())
        );
    }

    #[test]
    fn build_prompt_trims_each_phrase() {
        let phrases = vec!["  梁山泊  ".to_string(), "\tTRC\n".to_string()];
        assert_eq!(
            build_prompt_from_phrases(&phrases),
            Some("梁山泊, TRC.".to_string())
        );
    }

    #[test]
    fn build_prompt_skips_blank_entries_in_middle() {
        let phrases = vec![
            "alpha".to_string(),
            "".to_string(),
            "   ".to_string(),
            "beta".to_string(),
        ];
        assert_eq!(
            build_prompt_from_phrases(&phrases),
            Some("alpha, beta.".to_string())
        );
    }

    #[test]
    fn build_prompt_truncates_overflow_but_keeps_short_entries_after_long_one() {
        // 250-char entry at head -> exceeds budget alone -> skipped.
        // Subsequent shorter entries are included. Verifies the
        // "don't break mid-way" contract.
        let long = "あ".repeat(250);
        let phrases = vec![long.clone(), "梁山泊".to_string(), "TRC".to_string()];
        let prompt = build_prompt_from_phrases(&phrases).expect("non-empty");
        assert!(!prompt.contains(&long), "long phrase must be dropped");
        assert!(prompt.contains("梁山泊"));
        assert!(prompt.contains("TRC"));
        assert!(prompt.ends_with('.'));
    }

    #[test]
    fn build_prompt_respects_char_budget() {
        // 6 chars × 50 entries = 300 chars (separators add more) -> budget exceeded, discard excess.
        let phrases: Vec<String> = (0..50).map(|i| format!("word{:02}", i)).collect();
        let prompt = build_prompt_from_phrases(&phrases).expect("non-empty");
        assert!(
            prompt.chars().count() <= PROMPT_CHAR_BUDGET,
            "prompt length {} exceeds budget {}",
            prompt.chars().count(),
            PROMPT_CHAR_BUDGET
        );
        assert!(prompt.ends_with('.'));
    }

    #[test]
    fn build_prompt_includes_first_entries_when_truncating_in_order() {
        // Order guarantee: earlier registered entries are included. Later ones are dropped.
        let phrases: Vec<String> = (0..100).map(|i| format!("entry{:03}", i)).collect();
        let prompt = build_prompt_from_phrases(&phrases).expect("non-empty");
        assert!(prompt.contains("entry000"));
        assert!(prompt.contains("entry001"));
        // 100 entries × 8+ chars each certainly exceeds budget -> tail entries not included
        assert!(!prompt.contains("entry099"));
    }

    #[test]
    fn transcription_url_accepts_base_audio_or_full_endpoint() {
        assert_eq!(
            transcription_url("https://open.bigmodel.cn/api/paas/v4").unwrap(),
            "https://open.bigmodel.cn/api/paas/v4/audio/transcriptions"
        );
        assert_eq!(
            transcription_url("https://api.openai.com/v1/chat/completions").unwrap(),
            "https://api.openai.com/v1/audio/transcriptions"
        );
        assert_eq!(
            transcription_url("https://open.bigmodel.cn/api/paas/v4/audio").unwrap(),
            "https://open.bigmodel.cn/api/paas/v4/audio/transcriptions"
        );
        assert_eq!(
            transcription_url("https://open.bigmodel.cn/api/paas/v4/audio/transcriptions").unwrap(),
            "https://open.bigmodel.cn/api/paas/v4/audio/transcriptions"
        );
        assert_eq!(
            transcription_url(
                "https://open.bigmodel.cn/api/paas/v4/audio/transcriptions?api-version=2026-01-01"
            )
            .unwrap(),
            "https://open.bigmodel.cn/api/paas/v4/audio/transcriptions?api-version=2026-01-01"
        );
    }

    #[test]
    fn join_transcript_chunks_skips_empty_chunks() {
        let chunks = vec![" hello ".to_string(), "".to_string(), "world".to_string()];
        assert_eq!(join_transcript_chunks(&chunks), "hello world");
    }

    #[test]
    fn join_transcript_chunks_keeps_cjk_together() {
        let chunks = vec!["你好".to_string(), "世界".to_string()];
        assert_eq!(join_transcript_chunks(&chunks), "你好世界");
    }

    #[test]
    fn join_transcript_chunks_separates_mixed_script_boundaries() {
        let chunks = vec!["中文".to_string(), "English".to_string()];
        assert_eq!(join_transcript_chunks(&chunks), "中文 English");

        let chunks = vec!["PressInsert".to_string(), "中文".to_string()];
        assert_eq!(join_transcript_chunks(&chunks), "PressInsert 中文");
    }

    #[test]
    fn join_transcript_chunks_handles_punctuation_boundaries() {
        let chunks = vec!["hello,".to_string(), "world".to_string()];
        assert_eq!(join_transcript_chunks(&chunks), "hello, world");

        let chunks = vec!["hello".to_string(), ",".to_string(), "world".to_string()];
        assert_eq!(join_transcript_chunks(&chunks), "hello, world");

        let chunks = vec!["foo.".to_string(), "bar".to_string()];
        assert_eq!(join_transcript_chunks(&chunks), "foo. bar");

        let chunks = vec!["(".to_string(), "hello".to_string(), ")".to_string()];
        assert_eq!(join_transcript_chunks(&chunks), "(hello)");
    }

    #[test]
    fn join_transcript_chunks_handles_cjk_punctuation_boundaries() {
        let chunks = vec!["你好".to_string(), "，世界".to_string()];
        assert_eq!(join_transcript_chunks(&chunks), "你好，世界");

        let chunks = vec!["中文".to_string(), "。".to_string(), "下一句".to_string()];
        assert_eq!(join_transcript_chunks(&chunks), "中文。下一句");

        let chunks = vec!["他说".to_string(), "：".to_string(), "你好".to_string()];
        assert_eq!(join_transcript_chunks(&chunks), "他说：你好");

        let chunks = vec!["中文。".to_string(), "OpenAI".to_string()];
        assert_eq!(join_transcript_chunks(&chunks), "中文。 OpenAI");

        let chunks = vec!["「".to_string(), "中文".to_string(), "」".to_string()];
        assert_eq!(join_transcript_chunks(&chunks), "「中文」");
    }

    #[test]
    fn extract_confident_text_drops_hallucinated_segment() {
        let json = serde_json::json!({
            "text": "本当の発話 幻聴",
            "segments": [
                {"text": "本当の発話", "no_speech_prob": 0.01, "avg_logprob": -0.2, "compression_ratio": 1.2},
                {"text": "幻聴", "no_speech_prob": 0.9, "avg_logprob": -0.8, "compression_ratio": 1.1},
            ]
        });
        assert_eq!(extract_confident_text(&json), "本当の発話");
    }

    #[test]
    fn extract_confident_text_keeps_all_confident_segments() {
        let json = serde_json::json!({
            "text": "ignored",
            "segments": [
                {"text": "前半", "no_speech_prob": 0.0, "avg_logprob": -0.1, "compression_ratio": 1.0},
                {"text": "後半", "no_speech_prob": 0.0, "avg_logprob": -0.2, "compression_ratio": 1.0},
            ]
        });
        assert_eq!(extract_confident_text(&json), "前半後半");
    }

    #[test]
    fn extract_confident_text_falls_back_to_text_without_segments() {
        let json = serde_json::json!({ "text": "  素の文字起こし  " });
        assert_eq!(extract_confident_text(&json), "素の文字起こし");
    }

    #[test]
    fn extract_confident_text_missing_metrics_keeps_segment() {
        // If provider doesn't return metrics, "don't discard" = keep as-is (harmless no-op).
        let json = serde_json::json!({
            "text": "x",
            "segments": [ {"text": "保留される"} ]
        });
        assert_eq!(extract_confident_text(&json), "保留される");
    }

    #[test]
    fn extract_whisper_text_distinguishes_empty_text_from_malformed_response() {
        assert_eq!(
            extract_whisper_text(&serde_json::json!({ "text": "" }), false).unwrap(),
            ""
        );
        assert!(extract_whisper_text(&serde_json::json!({ "unexpected": true }), false).is_err());
    }

    #[tokio::test]
    async fn transcribe_posts_single_request_without_chunk_limit() {
        let (base_url, server) = start_whisper_test_server(vec!["one"]);
        let asr = WhisperBatchASR::new(
            "key".to_string(),
            base_url,
            "model".to_string(),
            None,
            None,
            false,
        );
        let pcm = vec![0u8; 32_000 * 65];
        asr.consume_pcm_chunk(&pcm);

        let transcript = asr.transcribe().await.unwrap();

        assert_eq!(transcript.text, "one");
        assert_eq!(transcript.duration_ms, 65_000);
        server.join().unwrap();
    }

    #[tokio::test]
    async fn transcribe_splits_requests_when_chunk_limit_is_set() {
        let (base_url, server) = start_whisper_test_server(vec!["你好", "world", "尾"]);
        let asr = WhisperBatchASR::new(
            "key".to_string(),
            base_url,
            "model".to_string(),
            None,
            Some(30_000),
            false,
        );
        let pcm = vec![0u8; 32_000 * 65];
        asr.consume_pcm_chunk(&pcm);

        let transcript = asr.transcribe().await.unwrap();

        assert_eq!(transcript.text, "你好 world 尾");
        assert_eq!(transcript.duration_ms, 65_000);
        server.join().unwrap();
    }

    #[tokio::test]
    async fn openrouter_format_posts_json_with_base64_audio() {
        // issue #582: OpenRouterJson sends application/json + input_audio.data(base64),
        // not multipart; response is still parsed as {text}.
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
            assert!(request_text.starts_with("POST /audio/transcriptions HTTP/1.1"));
            assert!(lower.contains("content-type: application/json"));
            assert!(lower.contains("authorization: bearer key"));
            // body is JSON: contains input_audio.data + format:"wav", not multipart.
            assert!(request_text.contains("input_audio"));
            assert!(request_text.contains(r#""format":"wav""#));
            assert!(!lower.contains("multipart/form-data"));
            write_json_response(&mut stream, r#"{"text":"openrouter ok"}"#);
        });
        let base_url = format!("http://{}", addr);

        let asr = WhisperBatchASR::new(
            "key".to_string(),
            base_url,
            "openai/whisper-large-v3-turbo".to_string(),
            None,
            None,
            false,
        )
        .with_request_format(AsrRequestFormat::OpenRouterJson);
        let pcm = vec![0u8; 32_000 * 2];
        asr.consume_pcm_chunk(&pcm);

        let transcript = asr.transcribe().await.unwrap();
        assert_eq!(transcript.text, "openrouter ok");
        server.join().unwrap();
    }

    #[tokio::test]
    async fn keyless_custom_endpoint_validates_and_transcribes_without_authorization() {
        for (api_key, request_format) in [
            ("", AsrRequestFormat::Multipart),
            (" \t ", AsrRequestFormat::OpenRouterJson),
        ] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let addr = listener.local_addr().unwrap();
            let server = thread::spawn(move || {
                for _ in 0..2 {
                    let (mut stream, _) = listener.accept().unwrap();
                    stream
                        .set_read_timeout(Some(Duration::from_secs(5)))
                        .unwrap();
                    let request = read_http_request(&mut stream);
                    let request_text = String::from_utf8_lossy(&request);
                    let headers = request_text.split("\r\n\r\n").next().unwrap();
                    assert!(headers.starts_with("POST /audio/transcriptions HTTP/1.1"));
                    assert!(!headers.to_ascii_lowercase().contains("authorization:"));
                    match request_format {
                        AsrRequestFormat::Multipart => {
                            assert!(headers.to_ascii_lowercase().contains("multipart/form-data"));
                        }
                        AsrRequestFormat::OpenRouterJson => {
                            assert!(headers.to_ascii_lowercase().contains("application/json"));
                            assert!(request_text.contains("input_audio"));
                        }
                    }
                    write_json_response(&mut stream, r#"{"text":"keyless ok"}"#);
                }
            });
            let asr = WhisperBatchASR::new(
                api_key.to_string(),
                format!("http://{addr}"),
                "model".to_string(),
                None,
                None,
                false,
            )
            .with_request_format(request_format);
            asr.consume_pcm_chunk(&vec![0u8; 32_000]);

            asr.validate().await.unwrap();
            let transcript = asr.transcribe().await.unwrap();

            assert_eq!(transcript.text, "keyless ok");
            assert_eq!(transcript.duration_ms, 1_000);
            server.join().unwrap();
        }
    }

    #[tokio::test]
    async fn validation_rejects_a_success_response_without_string_text() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let _request = read_http_request(&mut stream);
            write_json_response(&mut stream, r#"{"text":null}"#);
        });
        let asr = WhisperBatchASR::new(
            String::new(),
            format!("http://{addr}"),
            "model".to_string(),
            None,
            None,
            false,
        );

        assert_eq!(asr.validate().await.unwrap_err(), "asrMissingTextField");
        server.join().unwrap();
    }

    #[tokio::test]
    async fn validation_rejects_an_oversized_response() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let _request = read_http_request(&mut stream);
            write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 16777217\r\nConnection: close\r\n\r\n"
            )
            .unwrap();
        });
        let asr = WhisperBatchASR::new(
            String::new(),
            format!("http://{addr}"),
            "model".to_string(),
            None,
            None,
            false,
        );

        assert_eq!(
            asr.validate().await.unwrap_err(),
            "providerResponseTooLarge"
        );
        server.join().unwrap();
    }

    #[tokio::test]
    async fn validation_retries_a_disconnected_request_then_succeeds() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = thread::spawn(move || {
            let (mut first, _) = listener.accept().unwrap();
            first
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let request = read_http_request(&mut first);
            assert!(request.starts_with(b"POST /audio/transcriptions HTTP/1.1"));
            drop(first); // Simulate a transient disconnect before the HTTP response.

            let (mut second, _) = listener.accept().unwrap();
            second
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let request = read_http_request(&mut second);
            assert!(request.starts_with(b"POST /audio/transcriptions HTTP/1.1"));
            write_json_response(&mut second, r#"{"text":"retry ok"}"#);
        });
        let asr = WhisperBatchASR::new(
            "key".to_string(),
            format!("http://{addr}"),
            "model".to_string(),
            None,
            None,
            false,
        );

        asr.validate().await.unwrap();
        server.join().unwrap();
    }

    #[tokio::test]
    async fn validation_and_recording_do_not_follow_redirects_to_metadata() {
        for status in [307, 308] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let addr = listener.local_addr().unwrap();
            let server = thread::spawn(move || {
                for _ in 0..2 {
                    let (mut stream, _) = listener.accept().unwrap();
                    stream
                        .set_read_timeout(Some(Duration::from_secs(5)))
                        .unwrap();
                    let request = read_http_request(&mut stream);
                    assert!(request.starts_with(b"POST /audio/transcriptions HTTP/1.1"));
                    write!(
                        stream,
                        "HTTP/1.1 {status} Redirect\r\nLocation: http://169.254.169.254/latest/meta-data/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                    )
                    .unwrap();
                }
            });
            let asr = WhisperBatchASR::new(
                "key".to_string(),
                format!("http://{addr}"),
                "model".to_string(),
                None,
                None,
                false,
            );
            asr.consume_pcm_chunk(&vec![0u8; 32_000]);

            let validation = tokio::time::timeout(Duration::from_secs(3), asr.validate())
                .await
                .expect("validation should stop at redirect");
            assert_eq!(
                validation.unwrap_err(),
                format!("providerHttpStatus:{status}")
            );
            let transcription = tokio::time::timeout(Duration::from_secs(3), asr.transcribe())
                .await
                .expect("recording should stop at redirect")
                .unwrap_err();
            assert!(transcription
                .to_string()
                .contains(&format!("providerHttpStatus:{status}")));
            server.join().unwrap();
        }
    }

    #[tokio::test]
    async fn transcribe_preserves_audio_when_success_response_lacks_text() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let _request = read_http_request(&mut stream);
            write_json_response(&mut stream, r#"{"unexpected":true}"#);
        });
        let asr = WhisperBatchASR::new(
            "key".to_string(),
            format!("http://{addr}"),
            "model".to_string(),
            None,
            None,
            false,
        );
        let pcm = vec![0u8; 32_000];
        asr.consume_pcm_chunk(&pcm);

        let error = asr.transcribe().await.unwrap_err();

        assert!(error.to_string().contains("Whisper response missing text"));
        assert_eq!(*asr.buffer.lock(), pcm);
        server.join().unwrap();
    }

    fn start_whisper_test_server(texts: Vec<&'static str>) -> (String, thread::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = thread::spawn(move || {
            for text in texts {
                let (mut stream, _) = listener.accept().unwrap();
                stream.set_nonblocking(false).unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let request = read_http_request(&mut stream);
                let request_text = String::from_utf8_lossy(&request);
                let request_text_lower = request_text.to_ascii_lowercase();
                assert!(request_text.starts_with("POST /audio/transcriptions HTTP/1.1"));
                assert!(request_text_lower.contains("authorization: bearer key"));
                assert!(request_text.contains("model"));
                write_json_response(&mut stream, &format!(r#"{{"text":"{}"}}"#, text));
            }
        });
        (format!("http://{}", addr), server)
    }

    fn read_http_request(stream: &mut TcpStream) -> Vec<u8> {
        let mut buf = [0u8; 8192];
        let mut request = Vec::new();
        loop {
            let n = stream.read(&mut buf).unwrap();
            if n == 0 {
                break;
            }
            request.extend_from_slice(&buf[..n]);
            let Some(header_end) = request.windows(4).position(|w| w == b"\r\n\r\n") else {
                continue;
            };
            let header_text = String::from_utf8_lossy(&request[..header_end + 4]);
            let content_length = header_text
                .lines()
                .find_map(|line| {
                    line.strip_prefix("content-length:")
                        .or_else(|| line.strip_prefix("Content-Length:"))
                })
                .and_then(|value| value.trim().parse::<usize>().ok())
                .unwrap_or(0);
            if request.len() >= header_end + 4 + content_length {
                break;
            }
        }
        request
    }

    fn write_json_response(stream: &mut TcpStream, body: &str) {
        write!(
            stream,
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            body.len(),
            body
        )
        .unwrap();
    }
    #[tokio::test(flavor = "current_thread")]
    async fn service_error_marker_cannot_reach_logs_or_ipc_and_audio_is_retained() {
        super::super::response::log_capture::begin();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let marker = "asr-sensitive-unique-test-marker";
        let server = thread::spawn(move || {
            for _ in 0..2 {
                let (mut stream, _) = listener.accept().unwrap();
                read_http_request(&mut stream);
                write!(
                    stream,
                    "HTTP/1.1 500 Test\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    marker.len(),
                    marker
                )
                .unwrap();
            }
        });
        let asr = WhisperBatchASR::new(
            String::new(),
            format!("http://{addr}"),
            "model".into(),
            None,
            None,
            false,
        );
        let pcm = vec![0; 8000];
        asr.consume_pcm_chunk(&pcm);
        assert_eq!(asr.validate().await.unwrap_err(), "providerHttpStatus:500");
        let error = asr.transcribe().await.unwrap_err();
        log::error!("ASR failed: {error}");
        let ipc_error = crate::error::PressInsertError::Internal(error.to_string());
        assert!(!serde_json::to_string(&ipc_error).unwrap().contains(marker));
        assert_eq!(*asr.buffer.lock(), pcm);
        let json = serde_json::json!({"text": marker, "segments": [{"text": marker, "no_speech_prob": 0.9, "avg_logprob": -2.0, "compression_ratio": 1.0}]});
        assert_eq!(extract_confident_text(&json), "");
        let logs = super::super::response::log_capture::finish();
        assert!(logs
            .iter()
            .any(|message| message.contains("providerHttpStatus:500")));
        assert!(
            logs.iter().all(|message| !message.contains(marker)),
            "logs must redact response values"
        );
        server.join().unwrap();
    }
}
