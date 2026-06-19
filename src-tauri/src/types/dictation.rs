use serde::{Deserialize, Serialize};

use super::insert::InsertStatus;
use super::polish::PolishMode;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DictationSession {
    pub id: String,
    pub created_at: String,
    pub raw_transcript: String,
    pub final_text: String,
    pub mode: PolishMode,

    #[serde(default)]
    pub style_pack_id: Option<String>,

    #[serde(default)]
    pub translation_active: bool,

    #[serde(default)]
    pub polish_source: Option<String>,
    pub app_bundle_id: Option<String>,
    pub app_name: Option<String>,
    pub insert_status: InsertStatus,
    pub error_code: Option<String>,
    pub duration_ms: Option<u64>,
    pub dictionary_entry_count: Option<u32>,

    #[serde(default)]
    pub has_audio_recording: Option<bool>,
}
