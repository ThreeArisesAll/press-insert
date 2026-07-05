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
    pub file_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum InsertPart {
    Text(String),
    FilePath(String),
}

impl InsertPart {
    pub fn is_file(&self) -> bool {
        matches!(self, InsertPart::FilePath(_))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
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
