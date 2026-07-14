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
    SingleToken,
    MultiToken,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DirectInsertListenerStatus {
    pub ready: bool,
    pub mode: String,
    pub detail: Option<String>,
}

/// A Rapid expression token: either a numeric Rapid ID or a text Rapid Alias.
///
/// Alias variants always store the lowercased form — parsing normalises to
/// lowercase so lookup and uniqueness are case-insensitive while the DB
/// preserves the original casing for display.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RapidToken {
    Id(i64),
    Alias(String),
}

impl std::fmt::Display for RapidToken {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Id(id) => write!(f, "{id}"),
            Self::Alias(alias) => write!(f, "{alias}"),
        }
    }
}

/// Check whether a content row matches a token.
pub fn content_matches_token(content: &crate::database::Content, token: &RapidToken) -> bool {
    match token {
        RapidToken::Id(id) => content.rapid_id == *id,
        RapidToken::Alias(alias) => content
            .rapid_alias
            .as_deref()
            .map(|a| a.eq_ignore_ascii_case(alias))
            .unwrap_or(false),
    }
}
