//! QA hotkey — re-exports from `combo_hotkey` to avoid a duplicate implementation.
//!
//! The QA hotkey only cares about Pressed events; Released events are ignored by the
//! bridge loop (`qa_hotkey_bridge_loop` in `coordinator/hotkey_supervisors.rs`).

pub use crate::combo_hotkey::{
    GlobalHotkeyMonitor as QaHotkeyMonitor, HotkeyError as QaHotkeyError,
    HotkeyEvent as QaHotkeyEvent,
};
