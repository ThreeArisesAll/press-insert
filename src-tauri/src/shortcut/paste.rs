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
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VIRTUAL_KEY,
    };

    const VK_CONTROL_VAL: u16 = 0x11;
    const VK_SHIFT_VAL: u16 = 0x10;
    const VK_V: VIRTUAL_KEY = VIRTUAL_KEY(0x56);

    unsafe {
        let mut inputs: Vec<INPUT> = Vec::with_capacity(if mode == PasteHotkeyMode::CtrlShiftV {
            6
        } else {
            4
        });

        let kb_input = KEYBDINPUT {
            wVk: VIRTUAL_KEY(VK_CONTROL_VAL),
            ..Default::default()
        };
        let mut input = INPUT {
            r#type: INPUT_KEYBOARD,
            ..Default::default()
        };
        input.Anonymous.ki = kb_input;
        inputs.push(input);

        if mode == PasteHotkeyMode::CtrlShiftV {
            let kb_input = KEYBDINPUT {
                wVk: VIRTUAL_KEY(VK_SHIFT_VAL),
                ..Default::default()
            };
            let mut input = INPUT {
                r#type: INPUT_KEYBOARD,
                ..Default::default()
            };
            input.Anonymous.ki = kb_input;
            inputs.push(input);
        }

        let kb_input = KEYBDINPUT {
            wVk: VK_V,
            ..Default::default()
        };
        let mut input = INPUT {
            r#type: INPUT_KEYBOARD,
            ..Default::default()
        };
        input.Anonymous.ki = kb_input;
        inputs.push(input);

        let kb_input = KEYBDINPUT {
            wVk: VK_V,
            dwFlags: KEYEVENTF_KEYUP,
            ..Default::default()
        };
        let mut input = INPUT {
            r#type: INPUT_KEYBOARD,
            ..Default::default()
        };
        input.Anonymous.ki = kb_input;
        inputs.push(input);

        if mode == PasteHotkeyMode::CtrlShiftV {
            let kb_input = KEYBDINPUT {
                wVk: VIRTUAL_KEY(VK_SHIFT_VAL),
                dwFlags: KEYEVENTF_KEYUP,
                ..Default::default()
            };
            let mut input = INPUT {
                r#type: INPUT_KEYBOARD,
                ..Default::default()
            };
            input.Anonymous.ki = kb_input;
            inputs.push(input);
        }

        let kb_input = KEYBDINPUT {
            wVk: VIRTUAL_KEY(VK_CONTROL_VAL),
            dwFlags: KEYEVENTF_KEYUP,
            ..Default::default()
        };
        let mut input = INPUT {
            r#type: INPUT_KEYBOARD,
            ..Default::default()
        };
        input.Anonymous.ki = kb_input;
        inputs.push(input);

        let result = SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);

        if result as usize == inputs.len() {
            Ok(())
        } else {
            Err("Failed to send all input events".to_string())
        }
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

#[cfg(windows)]
pub(crate) fn simulate_alt_tab_internal() -> Result<(), String> {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VIRTUAL_KEY,
    };

    const VK_ALT: u16 = 0x12;
    const VK_TAB: VIRTUAL_KEY = VIRTUAL_KEY(0x09);

    unsafe {
        let mut inputs: Vec<INPUT> = Vec::with_capacity(4);

        let alt_down = KEYBDINPUT {
            wVk: VIRTUAL_KEY(VK_ALT),
            ..Default::default()
        };
        let mut alt_down_input = INPUT {
            r#type: INPUT_KEYBOARD,
            ..Default::default()
        };
        alt_down_input.Anonymous.ki = alt_down;
        inputs.push(alt_down_input);

        let tab_down = KEYBDINPUT {
            wVk: VK_TAB,
            ..Default::default()
        };
        let mut tab_down_input = INPUT {
            r#type: INPUT_KEYBOARD,
            ..Default::default()
        };
        tab_down_input.Anonymous.ki = tab_down;
        inputs.push(tab_down_input);

        let tab_up = KEYBDINPUT {
            wVk: VK_TAB,
            dwFlags: KEYEVENTF_KEYUP,
            ..Default::default()
        };
        let mut tab_up_input = INPUT {
            r#type: INPUT_KEYBOARD,
            ..Default::default()
        };
        tab_up_input.Anonymous.ki = tab_up;
        inputs.push(tab_up_input);

        let alt_up = KEYBDINPUT {
            wVk: VIRTUAL_KEY(VK_ALT),
            dwFlags: KEYEVENTF_KEYUP,
            ..Default::default()
        };
        let mut alt_up_input = INPUT {
            r#type: INPUT_KEYBOARD,
            ..Default::default()
        };
        alt_up_input.Anonymous.ki = alt_up;
        inputs.push(alt_up_input);

        let sent = SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
        if sent as usize == inputs.len() {
            Ok(())
        } else {
            Err("Failed to send Alt+Tab input events".to_string())
        }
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
