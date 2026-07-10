//! Platform-specific keystroke simulation for paste and window-switching.
//!
//! * Windows — [`SendInput`] with `VK_CONTROL` + `VK_V` (and optionally
//!   `VK_SHIFT` for Ctrl+Shift+V). Alt+Tab uses `VK_MENU` + `VK_TAB`.
//! * macOS — [`CGEvent`] (`CGEventCreateKeyboardEvent`) full key-event sequence
//!   (modifier keyDown → key keyDown/keyUp → modifier keyUp) for Cmd+V and
//!   Cmd+Shift+Option+V, following Apple's recommended approach.
//!
//! The public entry point is [`simulate_paste_for_app`], which reads the
//! user's preferred paste mode from settings.

use crate::shortcut::foreground::is_foreground_terminal_app;
use crate::shortcut::types::PasteHotkeyMode;

#[cfg(windows)]
use windows::Win32::UI::Input::KeyboardAndMouse::{
    SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP,
    VIRTUAL_KEY,
};

pub fn simulate_paste_for_app() -> Result<(), String> {
    let mode = if is_foreground_terminal_app() {
        PasteHotkeyMode::CtrlShiftV
    } else {
        PasteHotkeyMode::Standard
    };
    simulate_paste_internal(mode)
}

#[cfg(windows)]
pub fn simulate_paste_internal(mode: PasteHotkeyMode) -> Result<(), String> {
    const VK_CONTROL: VIRTUAL_KEY = VIRTUAL_KEY(0x11);
    const VK_SHIFT: VIRTUAL_KEY = VIRTUAL_KEY(0x10);
    const VK_V: VIRTUAL_KEY = VIRTUAL_KEY(0x56);

    let shift = mode == PasteHotkeyMode::CtrlShiftV;
    let mut inputs: Vec<INPUT> = Vec::with_capacity(if shift { 6 } else { 4 });
    inputs.push(kb(VK_CONTROL, false));
    if shift {
        inputs.push(kb(VK_SHIFT, false));
    }
    inputs.push(kb(VK_V, false));
    inputs.push(kb(VK_V, true));
    if shift {
        inputs.push(kb(VK_SHIFT, true));
    }
    inputs.push(kb(VK_CONTROL, true));

    let sent = unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) };
    if sent as usize == inputs.len() {
        Ok(())
    } else {
        Err("Failed to send all input events".to_string())
    }
}

#[cfg(target_os = "macos")]
pub fn simulate_paste_internal(mode: PasteHotkeyMode) -> Result<(), String> {
    use crate::macos_cg::{
        post_shortcut, KCG_EVENT_FLAG_MASK_ALTERNATE, KCG_EVENT_FLAG_MASK_COMMAND,
        KCG_EVENT_FLAG_MASK_SHIFT, KVK_COMMAND, KVK_OPTION, KVK_SHIFT,
    };

    /// kVK_ANSI_V
    const KEY_V: u16 = 9;
    let (modifiers, flags) = match mode {
        PasteHotkeyMode::Standard => (&[KVK_COMMAND][..], KCG_EVENT_FLAG_MASK_COMMAND),
        // Terminal paste: Cmd+Shift+Option+V (matches prior AppleScript behavior)
        PasteHotkeyMode::CtrlShiftV => (
            &[KVK_COMMAND, KVK_SHIFT, KVK_OPTION][..],
            KCG_EVENT_FLAG_MASK_COMMAND | KCG_EVENT_FLAG_MASK_SHIFT | KCG_EVENT_FLAG_MASK_ALTERNATE,
        ),
    };
    post_shortcut(KEY_V, modifiers, flags)
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn simulate_paste_internal(_mode: PasteHotkeyMode) -> Result<(), String> {
    Err("This platform is unsupported by PressInsert.".to_string())
}

/// Build a single keyboard INPUT event (mirrors `selection.rs::keyboard_event`).
#[cfg(windows)]
fn kb(vk: VIRTUAL_KEY, key_up: bool) -> INPUT {
    let mut flags = KEYBD_EVENT_FLAGS(0);
    if key_up {
        flags |= KEYEVENTF_KEYUP;
    }
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                wScan: 0,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    }
}

#[cfg(windows)]
pub(crate) fn simulate_alt_tab_internal() -> Result<(), String> {
    const VK_ALT: VIRTUAL_KEY = VIRTUAL_KEY(0x12);
    const VK_TAB: VIRTUAL_KEY = VIRTUAL_KEY(0x09);

    let inputs = [
        kb(VK_ALT, false),
        kb(VK_TAB, false),
        kb(VK_TAB, true),
        kb(VK_ALT, true),
    ];

    let sent = unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) };
    if sent as usize == inputs.len() {
        Ok(())
    } else {
        Err("Failed to send Alt+Tab input events".to_string())
    }
}

#[cfg(target_os = "macos")]
pub(crate) fn simulate_alt_tab_internal() -> Result<(), String> {
    /// kVK_Tab
    const KEY_TAB: u16 = 48;
    crate::macos_cg::post_shortcut(
        KEY_TAB,
        &[crate::macos_cg::KVK_COMMAND],
        crate::macos_cg::KCG_EVENT_FLAG_MASK_COMMAND,
    )
}

#[cfg(not(any(windows, target_os = "macos")))]
pub(crate) fn simulate_alt_tab_internal() -> Result<(), String> {
    Ok(())
}
