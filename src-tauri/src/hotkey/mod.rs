mod shared;

use std::sync::mpsc::Sender;

use crate::types::{HotkeyAdapterKind, HotkeyInstallError, HotkeyTrigger};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HotkeyEvent {
    Pressed,
    Released,
    Cancelled,
    TranslationModifierPressed,
    QaShortcutPressed,
}

pub struct HotkeyMonitor {
    adapter: platform::HotkeyAdapter,
}

impl HotkeyMonitor {
    pub fn start(
        dictation_trigger: Option<HotkeyTrigger>,
        tx: Sender<HotkeyEvent>,
    ) -> Result<Self, HotkeyInstallError> {
        Ok(Self {
            adapter: platform::start_adapter(dictation_trigger, tx)?,
        })
    }

    pub fn update_dictation_trigger(&self, trigger: Option<HotkeyTrigger>) {
        self.adapter.update_dictation_trigger(trigger);
    }

    pub fn update_modifier_shortcuts(
        &self,
        qa_trigger: Option<HotkeyTrigger>,
        translation_trigger: Option<HotkeyTrigger>,
    ) {
        self.adapter
            .update_modifier_shortcuts(qa_trigger, translation_trigger);
    }

    pub fn kind(&self) -> HotkeyAdapterKind {
        self.adapter.kind()
    }

    pub fn reset_held_state(&self) {
        self.adapter.reset_held_state();
    }
}

impl Drop for HotkeyMonitor {
    fn drop(&mut self) {
        self.adapter.shutdown();
    }
}

#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
use macos as platform;

#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "windows")]
use windows as platform;
