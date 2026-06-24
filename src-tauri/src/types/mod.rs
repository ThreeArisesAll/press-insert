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

pub use builtin_prompts::{default_style_system_prompt_for_mode, HOTWORDS_PLACEHOLDER};
pub use dictation::DictationSession;
pub use dictionary::{CorrectionRule, DictionaryEntry, VocabPreset, VocabPresetStore};
pub use hotkey::{
    ComboBinding, HotkeyAdapterKind, HotkeyBinding, HotkeyCapability, HotkeyInstallError,
    HotkeyKey, HotkeyMode, HotkeyStatus, HotkeyStatusState, HotkeyTrigger, QaHotkeyBinding,
    ShortcutBinding, WindowsImeInstallState, WindowsImeStatus,
};
pub use insert::{InsertStatus, PasteShortcut};
pub use polish::{
    PolishMode, SupportedVariants, VariantLanguage, VariantOption,
};
pub(crate) use polish::variant_guidance;
pub use runtime::{CapsulePayload, CapsuleState, CredentialsStatus, QaChatMessage, TodayMetrics};
pub use style_pack::{
    builtin_style_pack_for_mode, builtin_style_pack_id, builtin_style_packs,
    default_active_style_pack_id, StylePack, StylePackExample, StylePackKind,
    StylePackRuntimeDiagnostics, BUILTIN_STYLE_PACK_FORMAL_ID, BUILTIN_STYLE_PACK_LIGHT_ID,
    BUILTIN_STYLE_PACK_RAW_ID, BUILTIN_STYLE_PACK_STRUCTURED_ID,
};
pub use style_prompts::{CustomStylePrompts, StyleSystemPrompts};
pub use user_preferences::UserPreferences;
