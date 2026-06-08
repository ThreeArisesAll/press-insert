//! Shared insert-related types used by both `shortcut` and `pi_trigger`.
//!
//! This module exists to break the bidirectional type coupling between
//! `shortcut` (which owns `InsertPart`, `InsertPartInput`, `InsertFlowKind`)
//! and `pi_trigger` (which owns `DirectInsertListenerStatus`).

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InsertPartInput {
    pub kind: String,
    pub text: Option<String>,
    pub image_path: Option<String>,
    pub video_path: Option<String>,
    pub audio_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum InsertPart {
    Text(String),
    ImagePath(String),
    VideoPath(String),
    AudioPath(String),
}

impl InsertPart {
    pub fn is_file(&self) -> bool {
        matches!(
            self,
            InsertPart::ImagePath(_) | InsertPart::VideoPath(_) | InsertPart::AudioPath(_)
        )
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InsertFlowKind {
    Single,
    Combo,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DirectInsertListenerStatus {
    pub ready: bool,
    pub mode: String,
    pub detail: Option<String>,
}
