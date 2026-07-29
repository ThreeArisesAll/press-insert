//! Alibaba Cloud Bailian / DashScope realtime ASR client.
//!
//! Uses the classic DashScope realtime recognition WebSocket protocol
//! (`/api-ws/v1/inference`) because it accepts raw 16 kHz mono PCM frames and
//! matches PressInsert' recorder output directly. The Qwen OpenAI Realtime line is
//! a different protocol and is intentionally left for a follow-up provider.

use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use futures_util::{SinkExt, StreamExt};
use parking_lot::Mutex;
use serde_json::{json, Value};
use tokio::net::TcpStream;
use tokio::runtime::Handle;
use tokio::sync::{mpsc, oneshot, Mutex as AsyncMutex, Notify};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::header::HeaderValue;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{connect_async, MaybeTlsStream, WebSocketStream};
use uuid::Uuid;

use super::RawTranscript;
use crate::recorder::AudioConsumer;

pub const PROVIDER_ID: &str = "bailian";
pub const DEFAULT_ENDPOINT: &str = "wss://dashscope.aliyuncs.com/api-ws/v1/inference/";
pub const DEFAULT_MODEL: &str = "fun-asr-realtime";

/// 100 ms of 16 kHz / 16-bit / mono PCM.
pub const TARGET_AUDIO_CHUNK_BYTES: usize = 3_200;
const BYTES_PER_MS: u64 = 32;
const FINAL_RESULT_TIMEOUT: Duration = Duration::from_secs(12);

type SharedWriter = Arc<
    AsyncMutex<
        Option<
            futures_util::stream::SplitSink<WebSocketStream<MaybeTlsStream<TcpStream>>, Message>,
        >,
    >,
>;

#[derive(Clone, Debug)]
pub struct BailianCredentials {
    pub api_key: String,
    pub endpoint: String,
    pub model: String,
    pub vocabulary_id: Option<String>,
}

impl BailianCredentials {
    pub fn normalized_endpoint(&self) -> String {
        let endpoint = self.endpoint.trim();
        if endpoint.is_empty() {
            DEFAULT_ENDPOINT.to_string()
        } else {
            endpoint.to_string()
        }
    }

    pub fn normalized_model(&self) -> String {
        let model = self.model.trim();
        if model.is_empty() {
            DEFAULT_MODEL.to_string()
        } else {
            model.to_string()
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum BailianASRError {
    #[error("credentials missing")]
    CredentialsMissing,
    #[error("connection failed: {0}")]
    ConnectionFailed(String),
    #[error("send failed: {0}")]
    SendFailed(String),
    #[error("task failed: {0}")]
    TaskFailed(String),
    #[error("no final result")]
    NoFinalResult,
    #[error("final result timed out")]
    FinalResultTimeout,
}

enum SendItem {
    Audio(Vec<u8>),
    Finish(oneshot::Sender<Result<(), BailianASRError>>),
}

#[derive(Default)]
struct SyncState {
    task_id: String,
    pending_audio: Vec<u8>,
    audio_scratch: Vec<u8>,
    bytes_received: u64,
    task_started: bool,
    task_finished: bool,
    runtime: Option<Handle>,
    start: Option<Instant>,
    final_tx: Option<oneshot::Sender<Result<RawTranscript, BailianASRError>>>,
    send_tx: Option<mpsc::UnboundedSender<SendItem>>,
    /// sentence_id → text, sorted by sentence_id and concatenated to produce final text.
    /// Later results with the same sentence_id overwrite earlier ones, eliminating
    /// duplication caused by cumulative text.
    final_segments: BTreeMap<i64, String>,
    /// sentence_id → interim text, updated when sentence_end == false,
    /// moved to final_segments when final result with same sentence_id arrives.
    partial_segments: BTreeMap<i64, String>,
    last_result_text: String,
}

pub struct BailianRealtimeASR {
    credentials: BailianCredentials,
    state: Mutex<SyncState>,
    writer: SharedWriter,
    final_rx: Mutex<Option<oneshot::Receiver<Result<RawTranscript, BailianASRError>>>>,
    task_started: Arc<Notify>,
}

impl BailianRealtimeASR {
    pub fn new(credentials: BailianCredentials) -> Self {
        Self {
            credentials,
            state: Mutex::new(SyncState::default()),
            writer: Arc::new(AsyncMutex::new(None)),
            final_rx: Mutex::new(None),
            task_started: Arc::new(Notify::new()),
        }
    }

    pub async fn open_session(self: &Arc<Self>) -> Result<(), BailianASRError> {
        if self.credentials.api_key.trim().is_empty() {
            return Err(BailianASRError::CredentialsMissing);
        }

        let task_id = Uuid::new_v4().simple().to_string();
        let endpoint = self.credentials.normalized_endpoint();
        let mut request = endpoint
            .into_client_request()
            .map_err(|e| BailianASRError::ConnectionFailed(e.to_string()))?;
        let auth = format!("bearer {}", self.credentials.api_key.trim());
        request.headers_mut().insert(
            "Authorization",
            HeaderValue::from_str(&auth)
                .map_err(|e| BailianASRError::ConnectionFailed(e.to_string()))?,
        );

        let (ws, _resp) = connect_async(request)
            .await
            .map_err(|e| BailianASRError::ConnectionFailed(e.to_string()))?;
        let (write, read) = ws.split();
        *self.writer.lock().await = Some(write);

        let (final_tx, final_rx) = oneshot::channel();
        let (send_tx, mut send_rx) = mpsc::unbounded_channel::<SendItem>();
        {
            let mut st = self.state.lock();
            *st = SyncState::default();
            st.task_id = task_id.clone();
            st.runtime = Some(Handle::current());
            st.start = Some(Instant::now());
            st.final_tx = Some(final_tx);
            st.send_tx = Some(send_tx);
        }
        *self.final_rx.lock() = Some(final_rx);

        let writer_for_worker = Arc::clone(&self.writer);
        let task_id_for_worker = task_id.clone();
        tokio::spawn(async move {
            while let Some(item) = send_rx.recv().await {
                match item {
                    SendItem::Audio(chunk) => {
                        if let Err(e) = send_binary(&writer_for_worker, chunk).await {
                            log::error!("[bailian-asr] audio frame send failed: {e}");
                        }
                    }
                    SendItem::Finish(done) => {
                        let result =
                            send_text(&writer_for_worker, finish_task_message(&task_id_for_worker))
                                .await
                                .map_err(|e| BailianASRError::SendFailed(e.to_string()));
                        let _ = done.send(result);
                    }
                }
            }
        });

        send_text(
            &self.writer,
            run_task_message(
                &task_id,
                &self.credentials.normalized_model(),
                self.credentials.vocabulary_id.as_deref(),
            ),
        )
        .await?;

        let weak_self = Arc::downgrade(self);
        tokio::spawn(async move {
            let mut read = read;
            while let Some(msg) = read.next().await {
                let Some(this) = weak_self.upgrade() else {
                    break;
                };
                match msg {
                    Ok(Message::Text(text)) => {
                        if !this.handle_text_message(&text) {
                            break;
                        }
                    }
                    Ok(Message::Close(_)) => {
                        this.finish_with_partial_or_error(BailianASRError::NoFinalResult);
                        break;
                    }
                    Ok(_) => {}
                    Err(e) => {
                        log::error!("[bailian-asr] receive loop error: {e}");
                        this.finish_with_partial_or_error(BailianASRError::ConnectionFailed(
                            e.to_string(),
                        ));
                        break;
                    }
                }
            }
        });

        Ok(())
    }

    pub async fn send_last_frame(&self) -> Result<(), BailianASRError> {
        let started = self.task_started.notified();
        tokio::pin!(started);
        started.as_mut().enable();
        let ready = {
            let st = self.state.lock();
            st.task_started || st.task_finished
        };
        if !ready {
            tokio::time::timeout(Duration::from_secs(5), started)
                .await
                .map_err(|_| BailianASRError::FinalResultTimeout)?;
        }
        let (send_tx, tail_chunks) = {
            let mut st = self.state.lock();
            let send_tx = st.send_tx.clone();
            if !st.pending_audio.is_empty() {
                let pending = std::mem::take(&mut st.pending_audio);
                st.audio_scratch.extend_from_slice(&pending);
            }
            let tail = if st.audio_scratch.is_empty() {
                Vec::new()
            } else {
                vec![std::mem::take(&mut st.audio_scratch)]
            };
            (send_tx, tail)
        };
        let Some(send_tx) = send_tx else {
            return Ok(());
        };
        for chunk in tail_chunks {
            let _ = send_tx.send(SendItem::Audio(chunk));
        }
        let (done_tx, done_rx) = oneshot::channel();
        send_tx
            .send(SendItem::Finish(done_tx))
            .map_err(|_| BailianASRError::SendFailed("send worker closed".to_string()))?;
        done_rx
            .await
            .map_err(|_| BailianASRError::SendFailed("finish ack dropped".to_string()))?
    }

    pub async fn await_final_result(&self) -> Result<RawTranscript, BailianASRError> {
        self.await_final_result_with_timeout(FINAL_RESULT_TIMEOUT)
            .await
    }

    async fn await_final_result_with_timeout(
        &self,
        timeout: Duration,
    ) -> Result<RawTranscript, BailianASRError> {
        let rx = self.final_rx.lock().take();
        let Some(rx) = rx else {
            return Err(BailianASRError::NoFinalResult);
        };
        match tokio::time::timeout(timeout, rx).await {
            Ok(Ok(result)) => result,
            Ok(Err(_)) => Err(BailianASRError::NoFinalResult),
            Err(_) => {
                log::error!(
                    "[bailian-asr] final result timed out after {} ms",
                    timeout.as_millis()
                );
                self.cancel();
                Err(BailianASRError::FinalResultTimeout)
            }
        }
    }

    pub fn cancel(&self) {
        let mut st = self.state.lock();
        st.pending_audio.clear();
        st.audio_scratch.clear();
        st.send_tx.take();
        st.final_tx.take();
        st.task_finished = true;
        drop(st);
        let writer = Arc::clone(&self.writer);
        if let Ok(handle) = Handle::try_current() {
            handle.spawn(async move {
                let _ = close_writer(&writer).await;
            });
        } else {
            std::thread::spawn(move || {
                if let Ok(rt) = tokio::runtime::Runtime::new() {
                    rt.block_on(async move {
                        let _ = close_writer(&writer).await;
                    });
                }
            });
        }
    }

    fn handle_text_message(&self, text: &str) -> bool {
        let value: Value = match serde_json::from_str(text) {
            Ok(v) => v,
            Err(e) => {
                log::warn!("[bailian-asr] invalid json event: {e}");
                return true;
            }
        };
        let event = value
            .get("header")
            .and_then(|h| h.get("event"))
            .and_then(Value::as_str)
            .unwrap_or_default();
        match event {
            "task-started" => {
                self.mark_task_started();
                true
            }
            "result-generated" => {
                self.record_result(&value);
                true
            }
            "task-finished" => {
                self.finish_success();
                false
            }
            "task-failed" => {
                let message = value
                    .get("header")
                    .and_then(|h| h.get("error_message"))
                    .and_then(Value::as_str)
                    .unwrap_or("task failed")
                    .to_string();
                self.finish_error(BailianASRError::TaskFailed(message));
                false
            }
            _ => true,
        }
    }

    fn mark_task_started(&self) {
        let (send_tx, chunks) = {
            let mut st = self.state.lock();
            st.task_started = true;
            if !st.pending_audio.is_empty() {
                let pending = std::mem::take(&mut st.pending_audio);
                st.audio_scratch.extend_from_slice(&pending);
            }
            let send_tx = st.send_tx.clone();
            let chunks = drain_audio_chunks(&mut st.audio_scratch);
            (send_tx, chunks)
        };
        if let Some(tx) = send_tx {
            for chunk in chunks {
                let _ = tx.send(SendItem::Audio(chunk));
            }
        }
        self.task_started.notify_waiters();
    }

    fn record_result(&self, value: &Value) {
        let sentence = value
            .get("payload")
            .and_then(|p| p.get("output"))
            .and_then(|o| o.get("sentence"));
        let Some(sentence) = sentence else {
            return;
        };

        // Skip heartbeat events (contain no recognition text)
        if sentence
            .get("heartbeat")
            .and_then(Value::as_bool)
            .unwrap_or(false)
        {
            return;
        }

        let Some(text) = sentence.get("text").and_then(Value::as_str) else {
            return;
        };
        let trimmed = text.trim();
        if trimmed.is_empty() {
            return;
        }

        // Use sentence_end as marked in the API docs for finality determination.
        // end_time > 0 only as compatibility fallback when sentence_end field is completely absent,
        // because DashScope interim results also contain positive end_time (increasing with audio progress),
        // directly falling back would cause interim results to be incorrectly marked as final, reproducing cumulative text duplication.
        let sentence_end_val = sentence.get("sentence_end");
        let sentence_end = sentence_end_val.and_then(Value::as_bool).unwrap_or(false);
        let end_time = sentence
            .get("end_time")
            .and_then(Value::as_i64)
            .unwrap_or(0);
        let is_sentence_final = match sentence_end_val {
            Some(_) => sentence_end,
            None => end_time > 0,
        };

        let sentence_id = sentence
            .get("sentence_id")
            .and_then(Value::as_i64)
            .unwrap_or(0);

        let mut st = self.state.lock();
        st.last_result_text = trimmed.to_string();

        if is_sentence_final {
            // All final results (including sentence_id == 0) are stored in final_segments.
            // BTreeMap's ordering semantics guarantee no duplicate appending for same sentence_id.
            st.final_segments.insert(sentence_id, trimmed.to_string());
            // Clean up the interim cache for this sentence
            st.partial_segments.remove(&sentence_id);
        } else {
            // Interim results are temporarily stored in partial; same sentence_id later
            // results overwrite earlier ones
            st.partial_segments.insert(sentence_id, trimmed.to_string());
        }
    }

    fn finish_success(&self) {
        let (tx, text, duration_ms) = {
            let mut st = self.state.lock();
            if st.task_finished {
                return;
            }
            st.task_finished = true;
            st.send_tx.take();
            let text = if st.final_segments.is_empty() {
                st.last_result_text.clone()
            } else {
                let segments: Vec<String> = st.final_segments.values().cloned().collect();
                merge_segments(&segments)
            };
            let duration_ms = if st.bytes_received > 0 {
                st.bytes_received / BYTES_PER_MS
            } else {
                st.start
                    .map(|start| start.elapsed().as_millis() as u64)
                    .unwrap_or_default()
            };
            (st.final_tx.take(), text, duration_ms)
        };
        if let Some(tx) = tx {
            let _ = tx.send(Ok(RawTranscript { text, duration_ms }));
        }
        self.close_on_runtime();
    }

    fn finish_with_partial_or_error(&self, error: BailianASRError) {
        let has_partial = {
            let st = self.state.lock();
            !st.last_result_text.trim().is_empty()
                || !st.final_segments.is_empty()
                || !st.partial_segments.is_empty()
        };
        if has_partial {
            // Consistent with Volcengine: prioritize fallback return on connection error when partial exists, to avoid losing user's already recognized content.
            self.finish_success();
        } else {
            self.finish_error(error);
        }
    }

    fn finish_error(&self, error: BailianASRError) {
        let tx = {
            let mut st = self.state.lock();
            if st.task_finished {
                return;
            }
            st.task_finished = true;
            st.send_tx.take();
            st.final_tx.take()
        };
        if let Some(tx) = tx {
            let _ = tx.send(Err(error));
        }
        self.close_on_runtime();
    }

    fn close_on_runtime(&self) {
        let writer = Arc::clone(&self.writer);
        if let Some(handle) = self.state.lock().runtime.clone() {
            handle.spawn(async move {
                let _ = close_writer(&writer).await;
            });
        }
    }
}

impl AudioConsumer for BailianRealtimeASR {
    fn consume_pcm_chunk(&self, pcm: &[u8]) {
        if pcm.is_empty() {
            return;
        }
        let (send_tx, chunks) = {
            let mut st = self.state.lock();
            st.bytes_received = st.bytes_received.saturating_add(pcm.len() as u64);
            if !st.task_started {
                st.pending_audio.extend_from_slice(pcm);
                return;
            }
            st.audio_scratch.extend_from_slice(pcm);
            let chunks = drain_audio_chunks(&mut st.audio_scratch);
            (st.send_tx.clone(), chunks)
        };
        if let Some(tx) = send_tx {
            for chunk in chunks {
                let _ = tx.send(SendItem::Audio(chunk));
            }
        }
    }
}

fn drain_audio_chunks(buffer: &mut Vec<u8>) -> Vec<Vec<u8>> {
    let mut chunks = Vec::new();
    while buffer.len() >= TARGET_AUDIO_CHUNK_BYTES {
        chunks.push(buffer.drain(..TARGET_AUDIO_CHUNK_BYTES).collect());
    }
    chunks
}

/// Text segment merging with overlap detection: if the start of the next segment
/// overlaps with the end of the previous segment, only append the non-overlapping tail
/// to avoid cumulative text duplication caused by API replay or duplicate events.
///
/// Minimum overlap length is 2 characters to avoid single-character coincidental matches
/// (e.g., "good" + "morning" → "goodmorning")
/// For example ["howare", "areyou"] → "howareyou"
fn merge_segments(segments: &[String]) -> String {
    let mut result = String::new();
    for seg in segments {
        if result.is_empty() {
            result = seg.clone();
            continue;
        }
        let result_chars: Vec<char> = result.chars().collect();
        let seg_chars: Vec<char> = seg.chars().collect();
        let max_overlap = result_chars.len().min(seg_chars.len());
        let mut overlap = 0;
        for n in (2..=max_overlap).rev() {
            if result_chars[result_chars.len() - n..] == seg_chars[..n] {
                overlap = n;
                break;
            }
        }
        let tail: String = seg_chars[overlap..].iter().collect();
        result.push_str(&tail);
    }
    result
}

fn run_task_message(task_id: &str, model: &str, vocabulary_id: Option<&str>) -> String {
    let mut parameters = json!({
        "sample_rate": 16000,
        "format": "pcm"
    });
    if let Some(vocab) = vocabulary_id.filter(|id| !id.trim().is_empty()) {
        parameters["vocabulary_id"] = json!(vocab.trim());
    }

    json!({
        "header": {
            "action": "run-task",
            "task_id": task_id,
            "streaming": "duplex"
        },
        "payload": {
            "task_group": "audio",
            "task": "asr",
            "function": "recognition",
            "model": model,
            "parameters": parameters,
            "input": {}
        }
    })
    .to_string()
}

fn finish_task_message(task_id: &str) -> String {
    json!({
        "header": {
            "action": "finish-task",
            "task_id": task_id,
            "streaming": "duplex"
        },
        "payload": { "input": {} }
    })
    .to_string()
}

async fn send_text(writer: &SharedWriter, text: String) -> Result<(), BailianASRError> {
    let mut guard = writer.lock().await;
    let Some(ws) = guard.as_mut() else {
        return Err(BailianASRError::ConnectionFailed(
            "websocket writer not available".to_string(),
        ));
    };
    ws.send(Message::Text(text))
        .await
        .map_err(|e| BailianASRError::SendFailed(e.to_string()))
}

async fn send_binary(writer: &SharedWriter, data: Vec<u8>) -> Result<(), BailianASRError> {
    let mut guard = writer.lock().await;
    let Some(ws) = guard.as_mut() else {
        return Err(BailianASRError::ConnectionFailed(
            "websocket writer not available".to_string(),
        ));
    };
    ws.send(Message::Binary(data))
        .await
        .map_err(|e| BailianASRError::SendFailed(e.to_string()))
}

async fn close_writer(writer: &SharedWriter) -> Result<(), BailianASRError> {
    let mut guard = writer.lock().await;
    if let Some(mut ws) = guard.take() {
        let _ = ws.close().await;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::net::TcpListener;
    use tokio_tungstenite::tungstenite::handshake::server::{Request, Response};
    use tokio_tungstenite::{accept_async, accept_hdr_async, tungstenite::Message};

    // ---- helpers ----

    fn make_result_event(sentence_id: i64, text: &str, is_final: bool) -> Value {
        json!({
            "payload": {
                "output": {
                    "sentence": {
                        "sentence_id": sentence_id,
                        "text": text,
                        "sentence_end": is_final,
                        // end_time is always positive, matching DashScope real API behavior:
                        // both interim and final carry positive end_time.
                        "end_time": 1000 + sentence_id * 100
                    }
                }
            }
        })
    }

    fn make_heartbeat_event() -> Value {
        json!({
            "payload": {
                "output": {
                    "sentence": {
                        "heartbeat": true
                    }
                }
            }
        })
    }

    fn create_test_asr() -> BailianRealtimeASR {
        BailianRealtimeASR::new(BailianCredentials {
            api_key: "sk-test".to_string(),
            endpoint: String::new(),
            model: String::new(),
            vocabulary_id: None,
        })
    }

    // ---- merge_segments ----

    #[test]
    fn merge_segments_dedupes_overlap() {
        let segments = vec!["你好吗".to_string(), "好吗我们".to_string()];
        assert_eq!(merge_segments(&segments), "你好吗我们");
    }

    #[test]
    fn merge_segments_no_overlap() {
        let segments = vec!["今天".to_string(), "天气真好".to_string()];
        assert_eq!(merge_segments(&segments), "今天天气真好");
    }

    #[test]
    fn merge_segments_single_segment() {
        let segments = vec!["仅一段".to_string()];
        assert_eq!(merge_segments(&segments), "仅一段");
    }

    #[test]
    fn merge_segments_empty_input() {
        let segments: Vec<String> = vec![];
        assert_eq!(merge_segments(&segments), "");
    }

    #[test]
    fn merge_segments_full_overlap() {
        let segments = vec!["重复重复".to_string(), "重复重复".to_string()];
        assert_eq!(merge_segments(&segments), "重复重复");
    }

    #[test]
    fn merge_segments_three_segments_chain() {
        let segments = vec![
            "今天天气".to_string(),
            "天气真不错".to_string(),
            "不错我们出去玩".to_string(),
        ];
        assert_eq!(merge_segments(&segments), "今天天气真不错我们出去玩");
    }

    // ---- record_result: heartbeat ----

    #[test]
    fn heartbeat_event_is_skipped() {
        let asr = create_test_asr();
        asr.record_result(&make_heartbeat_event());
        let st = asr.state.lock();
        assert!(st.last_result_text.is_empty());
        assert!(st.final_segments.is_empty());
        assert!(st.partial_segments.is_empty());
    }

    // ---- record_result: partial / interim ----

    #[test]
    fn partial_results_same_sentence_id_overwrite() {
        let asr = create_test_asr();
        asr.record_result(&make_result_event(1, "你", false));
        asr.record_result(&make_result_event(1, "你好", false));
        asr.record_result(&make_result_event(1, "你好吗", false));
        let st = asr.state.lock();
        assert!(st.final_segments.is_empty(), "no final yet");
        assert_eq!(st.partial_segments.len(), 1);
        assert_eq!(st.partial_segments.get(&1).unwrap(), "你好吗");
    }

    #[test]
    fn final_result_replaces_partial_same_sentence_id() {
        let asr = create_test_asr();
        asr.record_result(&make_result_event(1, "你", false));
        asr.record_result(&make_result_event(1, "你好", false));
        asr.record_result(&make_result_event(1, "你好吗", true));
        let st = asr.state.lock();
        assert_eq!(st.final_segments.len(), 1);
        assert_eq!(st.final_segments.get(&1).unwrap(), "你好吗");
        assert!(st.partial_segments.is_empty(), "partial not cleaned up");
    }

    #[test]
    fn interim_with_positive_end_time_not_mistaken_for_final() {
        // DashScope real API interim results carry both sentence_end: false
        // and positive end_time; verify this is not mistaken for final.
        let asr = create_test_asr();
        asr.record_result(&make_result_event(1, "中间结果", false));
        let st = asr.state.lock();
        assert!(
            st.final_segments.is_empty(),
            "interim with end_time > 0 but sentence_end=false should not be final"
        );
        assert_eq!(st.partial_segments.len(), 1);
        assert_eq!(st.partial_segments.get(&1).unwrap(), "中间结果");
    }

    // ---- record_result: duplicate final ----

    #[test]
    fn duplicate_final_event_not_duplicated() {
        let asr = create_test_asr();
        asr.record_result(&make_result_event(1, "你好吗", true));
        asr.record_result(&make_result_event(1, "你好吗", true));
        let st = asr.state.lock();
        assert_eq!(st.final_segments.len(), 1);
        assert_eq!(st.final_segments.get(&1).unwrap(), "你好吗");
    }

    #[test]
    fn duplicate_final_event_updated_text() {
        let asr = create_test_asr();
        asr.record_result(&make_result_event(1, "旧版本", true));
        asr.record_result(&make_result_event(1, "新版本", true));
        let st = asr.state.lock();
        assert_eq!(st.final_segments.len(), 1);
        assert_eq!(st.final_segments.get(&1).unwrap(), "新版本");
    }

    // ---- record_result: sentence_id == 0 ----

    #[test]
    fn final_with_zero_sentence_id_not_dropped() {
        let asr = create_test_asr();
        let event = json!({
            "payload": {
                "output": {
                    "sentence": {
                        "text": "短句",
                        "sentence_end": true,
                        "end_time": 500
                    }
                }
            }
        });
        asr.record_result(&event);
        let st = asr.state.lock();
        assert_eq!(st.final_segments.len(), 1);
        assert!(st.final_segments.contains_key(&0));
        assert_eq!(st.final_segments.get(&0).unwrap(), "短句");
    }

    // ---- record_result: multiple sentence IDs ----

    #[test]
    fn multiple_sentence_ids_tracked_separately() {
        let asr = create_test_asr();
        asr.record_result(&make_result_event(1, "第一句", true));
        asr.record_result(&make_result_event(2, "第二句", true));
        asr.record_result(&make_result_event(3, "第三句", true));
        let st = asr.state.lock();
        assert_eq!(st.final_segments.len(), 3);
        // BTreeMap keeps insertion order
        let texts: Vec<&String> = st.final_segments.values().collect();
        assert_eq!(texts, vec!["第一句", "第二句", "第三句"]);
    }

    #[test]
    fn mixed_partial_and_final_interleaved() {
        let asr = create_test_asr();
        // sentence 1: interim updates
        asr.record_result(&make_result_event(1, "我", false));
        asr.record_result(&make_result_event(1, "我想", false));
        // sentence 2: interim updates
        asr.record_result(&make_result_event(2, "测", false));
        asr.record_result(&make_result_event(2, "测试", false));
        // sentence 1 final
        asr.record_result(&make_result_event(1, "我想吃饭", true));
        // sentence 2 final
        asr.record_result(&make_result_event(2, "测试一下", true));
        let st = asr.state.lock();
        assert_eq!(st.final_segments.len(), 2);
        assert_eq!(st.final_segments.get(&1).unwrap(), "我想吃饭");
        assert_eq!(st.final_segments.get(&2).unwrap(), "测试一下");
        assert!(st.partial_segments.is_empty(), "partials not cleaned up");
    }

    // ---- finish_success ----

    #[test]
    fn finish_success_assembles_segments_with_merge_guard() {
        let asr = create_test_asr();
        asr.record_result(&make_result_event(1, "今天天气", true));
        asr.record_result(&make_result_event(2, "天气真不错", true));
        asr.record_result(&make_result_event(3, "不错吧", true));

        let (tx, mut rx) = oneshot::channel();
        {
            let mut st = asr.state.lock();
            st.final_tx = Some(tx);
            st.bytes_received = 10000;
        }

        asr.finish_success();
        let result = rx.try_recv().unwrap().unwrap();
        assert_eq!(result.text, "今天天气真不错吧");
    }

    #[test]
    fn finish_success_fallback_to_last_result_text() {
        let asr = create_test_asr();
        // interim only, no final segments
        asr.record_result(&make_result_event(1, "中间结果", false));

        let (tx, mut rx) = oneshot::channel();
        {
            let mut st = asr.state.lock();
            st.final_tx = Some(tx);
            st.bytes_received = 10000;
        }

        asr.finish_success();
        let result = rx.try_recv().unwrap().unwrap();
        assert_eq!(result.text, "中间结果");
    }

    // ---- existing tests kept ----

    #[test]
    fn credentials_apply_default_endpoint_and_model() {
        let creds = BailianCredentials {
            api_key: "sk-test".to_string(),
            endpoint: "".to_string(),
            model: "".to_string(),
            vocabulary_id: None,
        };
        assert_eq!(creds.normalized_endpoint(), DEFAULT_ENDPOINT);
        assert_eq!(creds.normalized_model(), DEFAULT_MODEL);
    }

    #[test]
    fn run_task_message_uses_pcm_16k() {
        let value: Value =
            serde_json::from_str(&run_task_message("abc", DEFAULT_MODEL, None)).unwrap();
        assert_eq!(value["header"]["action"], "run-task");
        assert_eq!(value["payload"]["model"], DEFAULT_MODEL);
        assert_eq!(value["payload"]["parameters"]["sample_rate"], 16000);
        assert_eq!(value["payload"]["parameters"]["format"], "pcm");
        assert!(value["payload"]["parameters"]["vocabulary_id"].is_null());
    }

    #[test]
    fn run_task_message_includes_optional_vocabulary_id() {
        let value: Value =
            serde_json::from_str(&run_task_message("abc", DEFAULT_MODEL, Some(" vocab-123 ")))
                .unwrap();
        assert_eq!(value["payload"]["parameters"]["vocabulary_id"], "vocab-123");
    }

    #[test]
    fn drain_audio_chunks_keeps_tail_buffered() {
        let mut buffer = vec![1u8; TARGET_AUDIO_CHUNK_BYTES * 2 + 17];
        let chunks = drain_audio_chunks(&mut buffer);
        assert_eq!(chunks.len(), 2);
        assert_eq!(chunks[0].len(), TARGET_AUDIO_CHUNK_BYTES);
        assert_eq!(chunks[1].len(), TARGET_AUDIO_CHUNK_BYTES);
        assert_eq!(buffer.len(), 17);
    }

    #[tokio::test]
    #[allow(clippy::result_large_err)]
    async fn websocket_contract_sends_task_audio_and_finish_then_reads_final_result() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("ws://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            let mut websocket =
                accept_hdr_async(stream, |request: &Request, response: Response| {
                    assert_eq!(request.headers()["authorization"], "bearer sk-contract");
                    Ok(response)
                })
                .await
                .unwrap();

            let run_task = websocket
                .next()
                .await
                .unwrap()
                .unwrap()
                .into_text()
                .unwrap();
            let run_task: Value = serde_json::from_str(&run_task).unwrap();
            assert_eq!(run_task["header"]["action"], "run-task");
            assert_eq!(run_task["payload"]["model"], "contract-model");
            assert_eq!(
                run_task["payload"]["parameters"]["vocabulary_id"],
                "contract-vocabulary"
            );
            let task_id = run_task["header"]["task_id"].as_str().unwrap().to_string();
            assert_eq!(task_id.len(), 32);

            websocket
                .send(Message::Text(
                    json!({
                        "header": {
                            "event": "task-started",
                            "task_id": task_id
                        },
                        "payload": {}
                    })
                    .to_string(),
                ))
                .await
                .unwrap();

            let audio = websocket.next().await.unwrap().unwrap().into_data();
            assert_eq!(audio, vec![9; TARGET_AUDIO_CHUNK_BYTES]);

            let finish_task = websocket
                .next()
                .await
                .unwrap()
                .unwrap()
                .into_text()
                .unwrap();
            let finish_task: Value = serde_json::from_str(&finish_task).unwrap();
            assert_eq!(finish_task["header"]["action"], "finish-task");
            assert_eq!(finish_task["header"]["task_id"], task_id);

            websocket
                .send(Message::Text(
                    json!({
                        "header": {
                            "event": "result-generated",
                            "task_id": task_id
                        },
                        "payload": {
                            "output": {
                                "sentence": {
                                    "sentence_id": 1,
                                    "text": "契约转写",
                                    "sentence_end": true,
                                    "end_time": 100
                                }
                            }
                        }
                    })
                    .to_string(),
                ))
                .await
                .unwrap();
            websocket
                .send(Message::Text(
                    json!({
                        "header": {
                            "event": "task-finished",
                            "task_id": task_id
                        },
                        "payload": {}
                    })
                    .to_string(),
                ))
                .await
                .unwrap();
        });

        let asr = Arc::new(BailianRealtimeASR::new(BailianCredentials {
            api_key: "sk-contract".into(),
            endpoint,
            model: "contract-model".into(),
            vocabulary_id: Some("contract-vocabulary".into()),
        }));
        asr.open_session().await.unwrap();
        asr.consume_pcm_chunk(&vec![9; TARGET_AUDIO_CHUNK_BYTES]);
        asr.send_last_frame().await.unwrap();
        let transcript = asr.await_final_result().await.unwrap();

        assert_eq!(transcript.text, "契约转写");
        assert_eq!(transcript.duration_ms, 100);
        server.await.unwrap();
    }

    #[tokio::test]
    async fn websocket_contract_returns_partial_text_when_server_closes_early() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("ws://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            let mut websocket = accept_async(stream).await.unwrap();
            let run_task = websocket
                .next()
                .await
                .unwrap()
                .unwrap()
                .into_text()
                .unwrap();
            let run_task: Value = serde_json::from_str(&run_task).unwrap();
            let task_id = run_task["header"]["task_id"].as_str().unwrap();

            websocket
                .send(Message::Text(
                    json!({
                        "header": {
                            "event": "result-generated",
                            "task_id": task_id
                        },
                        "payload": {
                            "output": {
                                "sentence": {
                                    "sentence_id": 1,
                                    "text": "保留中间结果",
                                    "sentence_end": false,
                                    "end_time": 100
                                }
                            }
                        }
                    })
                    .to_string(),
                ))
                .await
                .unwrap();
            websocket.close(None).await.unwrap();
        });

        let asr = Arc::new(BailianRealtimeASR::new(BailianCredentials {
            api_key: "sk-contract".into(),
            endpoint,
            model: "contract-model".into(),
            vocabulary_id: None,
        }));
        asr.open_session().await.unwrap();
        let transcript = asr.await_final_result().await.unwrap();

        assert_eq!(transcript.text, "保留中间结果");
        server.await.unwrap();
    }

    #[tokio::test]
    async fn final_result_timeout_closes_the_websocket_session() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("ws://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            let mut websocket = accept_async(stream).await.unwrap();
            let _run_task = websocket.next().await.unwrap().unwrap();
            let closed = tokio::time::timeout(Duration::from_secs(1), websocket.next()).await;
            assert!(matches!(closed, Ok(Some(Ok(Message::Close(_)))) | Ok(None)));
        });

        let asr = Arc::new(BailianRealtimeASR::new(BailianCredentials {
            api_key: "sk-contract".into(),
            endpoint,
            model: "contract-model".into(),
            vocabulary_id: None,
        }));
        asr.open_session().await.unwrap();
        let result = asr
            .await_final_result_with_timeout(Duration::from_millis(10))
            .await;

        assert!(matches!(result, Err(BailianASRError::FinalResultTimeout)));
        server.await.unwrap();
    }
}
