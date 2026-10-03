mod builtin_prompts;
mod dictation;
mod dictionary;
mod hotkey;
mod insert;
mod polish;
mod runtime;
mod style_pack;
mod style_prompts;
mod user_preferences;

pub(super) fn default_true() -> bool {
    true
}

pub use builtin_prompts::HOTWORDS_PLACEHOLDER;
// Only consumed by the test-only `polish::prompts::system_prompt` via
// `crate::types::default_style_system_prompt_for_mode`; other callers
// (`style_pack`, `style_prompts`) import directly from `builtin_prompts`.
#[cfg(test)]
pub use builtin_prompts::default_style_system_prompt_for_mode;
pub use dictation::DictationSession;
pub use dictionary::{CorrectionRule, DictionaryEntry, VocabPresetStore};
// `VocabPreset` is only consumed by the `#[cfg(test)]` module in
// `persistence::vocab_presets`; gate the re-export to match.
#[cfg(test)]
pub use dictionary::VocabPreset;
pub use hotkey::{
    ComboBinding, HotkeyAdapterKind, HotkeyBinding, HotkeyCapability, HotkeyInstallError,
    HotkeyMode, HotkeyStatus, HotkeyStatusState, HotkeyTrigger, ShortcutBinding,
    WindowsImeInstallState, WindowsImeStatus,
};
pub use insert::InsertStatus;
#[cfg(target_os = "macos")]
pub use insert::PasteShortcut;
pub(crate) use polish::variant_guidance;
pub use polish::{PolishMode, SupportedVariants};
pub use runtime::{CapsulePayload, CapsuleState, CredentialsStatus, QaChatMessage};
pub use style_pack::{
    builtin_style_pack_for_mode, builtin_style_pack_id, builtin_style_packs,
    default_active_style_pack_id, StylePack, StylePackExample, StylePackKind,
    StylePackRuntimeDiagnostics, BUILTIN_STYLE_PACK_LIGHT_ID, BUILTIN_STYLE_PACK_RAW_ID,
};
pub use style_prompts::{CustomStylePrompts, StyleSystemPrompts};
pub use user_preferences::{PreferencesSnapshot, UserPreferences};
mod preferences_patch;
pub use preferences_patch::PreferencesPatch;
