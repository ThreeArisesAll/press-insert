//! Streaming ASR providers.
//!
//! Mirrors the Swift `PressInsertASR` library. The Volcengine SAUC bigmodel
//! client is the reference implementation; the wire protocol lives in
//! `frame.rs` (binary frame codec) and the session lifecycle in
//! `volcengine.rs`.

pub mod bailian;
mod frame;
pub mod mimo;
pub mod pcm;
pub(crate) mod response;
pub mod volcengine;
pub mod wav;
pub mod whisper;

pub use bailian::{BailianCredentials, BailianRealtimeASR};
pub use mimo::MimoBatchASR;
pub use volcengine::{VolcengineCredentials, VolcengineStreamingASR};
pub use whisper::WhisperBatchASR;

// `AudioConsumer` lives in `crate::recorder` (the Recorder pushes PCM chunks to
// it). ASR providers implement that same trait — see `bailian.rs` / `volcengine.rs`.

/// What the ASR session yielded once the stream closed.
#[derive(Debug, Clone)]
pub struct RawTranscript {
    pub text: String,
    pub duration_ms: u64,
}

/// User-defined hotword the ASR provider may use to bias decoding.
#[derive(Debug, Clone)]
pub struct DictionaryHotword {
    pub phrase: String,
    pub enabled: bool,
}
