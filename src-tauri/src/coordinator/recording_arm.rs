//! Shared Active ASR arm for dictation and QA recording starts.
//!
//! Owns: resolve Active ASR Provider → microphone gate → begin session.
//! Product phases (dictation Starting / QA Starting) still own admission,
//! slot storage, mute/recorder, and finish_starting — those differ by owner.

use std::sync::Arc;

use crate::asr_provider::{self, AsrSession};

use super::llm_pipeline::enabled_hotwords;
use super::microphone_permission::ensure_microphone_permission;
use super::Inner;

/// Active ASR session ready to be stored under a recording owner.
pub(super) struct ArmedAsr {
    pub(super) provider_id: String,
    pub(super) session: Arc<AsrSession>,
}

/// Resolve the Active ASR Provider, gate the microphone, and begin a session.
///
/// Error strings keep the failing stage so dictation/QA logs stay diagnostic.
pub(super) fn arm_active_asr(inner: &Arc<Inner>) -> Result<ArmedAsr, String> {
    let provider = asr_provider::active()
        .map_err(|error| format!("Active ASR configuration failed: {error}"))?;
    ensure_microphone_permission()
        .map_err(|message| format!("Microphone permission gate failed: {message}"))?;
    let session = provider.begin(enabled_hotwords(inner));
    Ok(ArmedAsr {
        provider_id: provider.id().to_string(),
        session,
    })
}
