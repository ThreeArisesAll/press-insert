//! Platform-specific keystroke simulation for paste and window-switching.
//!
//! * Windows — [`SendInput`] with `VK_CONTROL` + `VK_V` (and optionally
//!   `VK_SHIFT` for Ctrl+Shift+V). Alt+Tab uses `VK_MENU` + `VK_TAB`.
//! * macOS — [`CGEvent`] (`CGEventCreateKeyboardEvent`) for Cmd+V and
//!   Cmd+Shift+V.
//!
//! The public entry point is [`simulate_paste_for_app`], which reads the
//! user's preferred paste mode from settings.

use crate::shortcut::types::{PasteHotkeyMode, PASTE_HOTKEY_MODE_SETTING_KEY};
use tauri::AppHandle;

/// Load the user's preferred paste-hotkey mode from the database.
///
/// Returns [`PasteHotkeyMode::Standard`] (Ctrl+V) when the setting is absent,
/// empty, or unrecognised.
pub(crate) fn load_paste_hotkey_mode_from_db(app_handle: &AppHandle) -> PasteHotkeyMode {
    let raw_value = crate::database::with_database(app_handle, |db| {
        db.get_setting(PASTE_HOTKEY_MODE_SETTING_KEY)
            .map_err(crate::error::PressInsertError::Database)
    })
    .ok()
    .flatten();

    PasteHotkeyMode::from_setting_value(raw_value.as_deref())
}

pub fn simulate_paste_for_app(app_handle: &AppHandle) -> Result<(), String> {
    simulate_paste_internal(load_paste_hotkey_mode_from_db(app_handle))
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
    use std::process::Command;

    let script = match mode {
        PasteHotkeyMode::CtrlShiftV => {
            "tell application \"System Events\" to keystroke \"v\" using {command down, shift down, option down}"
        }
        PasteHotkeyMode::Standard => {
            "tell application \"System Events\" to keystroke \"v\" using command down"
        }
    };

    let result = Command::new("osascript").arg("-e").arg(script).output();

    match result {
        Ok(output) if output.status.success() => Ok(()),
        Ok(_) => Err("AppleScript failed".to_string()),
        Err(e) => Err(format!("Failed to execute AppleScript: {}", e)),
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn simulate_paste_internal(_mode: PasteHotkeyMode) -> Result<(), String> {
    Err("This platform is unsupported by Press Insert.".to_string())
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
    use std::process::Command;

    let result = Command::new("osascript")
        .arg("-e")
        .arg("tell application \"System Events\" to key code 48 using command down")
        .output();

    match result {
        Ok(output) if output.status.success() => Ok(()),
        Ok(_) => Err("AppleScript Cmd+Tab failed".to_string()),
        Err(e) => Err(format!("Failed to execute AppleScript Cmd+Tab: {}", e)),
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
pub(crate) fn simulate_alt_tab_internal() -> Result<(), String> {
    Ok(())
}
