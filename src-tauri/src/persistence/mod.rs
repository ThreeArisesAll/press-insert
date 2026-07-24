//! Local persistence: history JSON, user preferences JSON, vocab JSON, and
//! platform-backed credentials vault.
//!
//! Storage roots:
//! - macOS:   `~/Library/Application Support/PressInsert`
//! - Windows: `%APPDATA%\PressInsert`
//!
//! Credential storage policy: provider credentials are stored in the OS
//! credential vault (macOS Keychain, Windows Credential Manager).
//! A legacy plaintext JSON file is read once as a migration source and removed
//! after a successful vault write; new writes never persist plaintext secrets.

mod correction_rules;
mod credentials;
mod dictionary;
mod history;
mod preferences;
mod shared;
mod style_packs;
mod vocab_presets;

// Re-export the public API so callers can use `crate::persistence::*` exactly
// as they did when everything lived in a single file.
pub use correction_rules::CorrectionRuleStore;
pub use credentials::{CredentialAccount, CredentialsSnapshot, CredentialsVault};
pub use dictionary::DictionaryStore;
pub use history::HistoryStore;
pub use preferences::PreferencesStore;
pub use shared::{
    default_models_root, prune_recordings, recording_path_for_session, recordings_root,
};
pub use style_packs::{
    enabled_modes_from_style_packs, sync_style_pack_preferences, StylePackStore,
};
pub use vocab_presets::{list_vocab_presets, save_vocab_presets};
