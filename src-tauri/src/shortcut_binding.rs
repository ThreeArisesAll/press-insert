//! Shared parsing/validation for user-configurable shortcut bindings.

use global_hotkey::hotkey::{Code, HotKey, Modifiers};

use crate::types::{HotkeyTrigger, ShortcutBinding};

/// One normalized execution plan for a user-configured shortcut.
///
/// Callers decide what each action does, but they do not re-parse or reclassify
/// the binding. Modifier-only shortcuts use the low-level platform hook;
/// ordinary keys and combos use the shared `global-hotkey` runtime.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ResolvedShortcut {
    Disabled,
    BareShift,
    ModifierOnly(HotkeyTrigger),
    Global(HotKey),
}

#[derive(Debug, thiserror::Error)]
pub enum ShortcutBindingError {
    #[error("Unsupported modifier: {0}")]
    UnsupportedModifier(String),
    #[error("Unsupported key: {0}")]
    UnsupportedKey(String),
}

/// Bare `Shift` with no modifiers — handled by the keyboard hook, not `global_hotkey`.
pub fn is_bare_shift(binding: &ShortcutBinding) -> bool {
    binding.modifiers.is_empty() && binding.primary.trim().eq_ignore_ascii_case("shift")
}

pub fn validate_binding(binding: &ShortcutBinding) -> Result<(), ShortcutBindingError> {
    match resolve_binding(binding)? {
        ResolvedShortcut::Disabled => Err(ShortcutBindingError::UnsupportedKey("(empty)".into())),
        _ => Ok(()),
    }
}

pub fn resolve_binding(
    binding: &ShortcutBinding,
) -> Result<ResolvedShortcut, ShortcutBindingError> {
    if binding.primary.trim().is_empty() {
        return Ok(ResolvedShortcut::Disabled);
    }
    if is_bare_shift(binding) {
        return Ok(ResolvedShortcut::BareShift);
    }
    if let Some(trigger) = modifier_only_trigger(binding) {
        return Ok(ResolvedShortcut::ModifierOnly(trigger));
    }
    parse_global_hotkey(binding).map(ResolvedShortcut::Global)
}

fn parse_global_hotkey(binding: &ShortcutBinding) -> Result<HotKey, ShortcutBindingError> {
    let mut mods = Modifiers::empty();
    for raw in &binding.modifiers {
        let tag = normalize_modifier_tag(raw);
        let bit = match tag.as_str() {
            "cmd" | "command" | "super" | "meta" | "win" => Modifiers::SUPER,
            "ctrl" | "control" => Modifiers::CONTROL,
            "alt" | "option" | "opt" => Modifiers::ALT,
            "shift" => Modifiers::SHIFT,
            other => return Err(ShortcutBindingError::UnsupportedModifier(other.to_string())),
        };
        mods |= bit;
    }
    let code = parse_primary(&binding.primary)?;
    let mods = if mods.is_empty() { None } else { Some(mods) };
    Ok(HotKey::new(mods, code))
}

fn modifier_only_trigger(binding: &ShortcutBinding) -> Option<HotkeyTrigger> {
    if !binding.modifiers.is_empty() {
        return None;
    }
    match normalize_primary(&binding.primary).as_str() {
        "rightoption" | "rightalt" => Some(platform_right_option_trigger()),
        "leftoption" | "leftalt" => Some(HotkeyTrigger::LeftOption),
        "rightcontrol" | "rightctrl" => Some(HotkeyTrigger::RightControl),
        "leftcontrol" | "leftctrl" => Some(HotkeyTrigger::LeftControl),
        "rightcommand" | "rightcmd" | "rightsuper" | "rightmeta" => {
            Some(HotkeyTrigger::RightCommand)
        }
        "leftcommand" | "leftcmd" | "leftsuper" | "leftmeta" => Some(HotkeyTrigger::LeftCommand),
        "fn" | "function" => Some(HotkeyTrigger::Fn),
        "mediaplaypause" | "mediaplay" | "playpause" => Some(HotkeyTrigger::MediaPlayPause),
        _ => None,
    }
}

fn platform_right_option_trigger() -> HotkeyTrigger {
    #[cfg(target_os = "windows")]
    {
        HotkeyTrigger::RightAlt
    }
    #[cfg(not(target_os = "windows"))]
    {
        HotkeyTrigger::RightOption
    }
}

fn normalize_modifier_tag(raw: &str) -> String {
    let tag = raw.trim().to_ascii_lowercase();
    #[cfg(target_os = "windows")]
    {
        if matches!(tag.as_str(), "cmd" | "command") {
            return "ctrl".to_string();
        }
    }
    tag
}

fn normalize_primary(raw: &str) -> String {
    raw.trim()
        .chars()
        .filter(|c| !matches!(c, ' ' | '-' | '_'))
        .collect::<String>()
        .to_ascii_lowercase()
}

fn parse_primary(raw: &str) -> Result<Code, ShortcutBindingError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(ShortcutBindingError::UnsupportedKey("(empty)".into()));
    }
    if trimmed.chars().count() == 1 {
        let ch = trimmed
            .chars()
            .next()
            .expect("guarded by chars().count() == 1 check above");
        if let Some(code) = char_to_code(ch) {
            return Ok(code);
        }
    }
    let upper = trimmed.to_ascii_uppercase();
    let named = match upper.as_str() {
        "ENTER" | "RETURN" => Code::Enter,
        "TAB" => Code::Tab,
        "ESC" | "ESCAPE" => Code::Escape,
        "SPACE" => Code::Space,
        "BACKSPACE" => Code::Backspace,
        "DELETE" | "DEL" => Code::Delete,
        "HOME" => Code::Home,
        "END" => Code::End,
        "PAGEUP" => Code::PageUp,
        "PAGEDOWN" => Code::PageDown,
        "ARROWUP" | "UP" => Code::ArrowUp,
        "ARROWDOWN" | "DOWN" => Code::ArrowDown,
        "ARROWLEFT" | "LEFT" => Code::ArrowLeft,
        "ARROWRIGHT" | "RIGHT" => Code::ArrowRight,
        "F1" => Code::F1,
        "F2" => Code::F2,
        "F3" => Code::F3,
        "F4" => Code::F4,
        "F5" => Code::F5,
        "F6" => Code::F6,
        "F7" => Code::F7,
        "F8" => Code::F8,
        "F9" => Code::F9,
        "F10" => Code::F10,
        "F11" => Code::F11,
        "F12" => Code::F12,
        _ => return Err(ShortcutBindingError::UnsupportedKey(trimmed.to_string())),
    };
    Ok(named)
}

fn char_to_code(ch: char) -> Option<Code> {
    let c = ch.to_ascii_uppercase();
    let code = match c {
        'A' => Code::KeyA,
        'B' => Code::KeyB,
        'C' => Code::KeyC,
        'D' => Code::KeyD,
        'E' => Code::KeyE,
        'F' => Code::KeyF,
        'G' => Code::KeyG,
        'H' => Code::KeyH,
        'I' => Code::KeyI,
        'J' => Code::KeyJ,
        'K' => Code::KeyK,
        'L' => Code::KeyL,
        'M' => Code::KeyM,
        'N' => Code::KeyN,
        'O' => Code::KeyO,
        'P' => Code::KeyP,
        'Q' => Code::KeyQ,
        'R' => Code::KeyR,
        'S' => Code::KeyS,
        'T' => Code::KeyT,
        'U' => Code::KeyU,
        'V' => Code::KeyV,
        'W' => Code::KeyW,
        'X' => Code::KeyX,
        'Y' => Code::KeyY,
        'Z' => Code::KeyZ,
        '0' | ')' => Code::Digit0,
        '1' | '!' => Code::Digit1,
        '2' | '@' => Code::Digit2,
        '3' | '#' => Code::Digit3,
        '4' | '$' => Code::Digit4,
        '5' | '%' => Code::Digit5,
        '6' | '^' => Code::Digit6,
        '7' | '&' => Code::Digit7,
        '8' | '*' => Code::Digit8,
        '9' | '(' => Code::Digit9,
        ';' | ':' => Code::Semicolon,
        ',' | '<' => Code::Comma,
        '.' | '>' => Code::Period,
        '/' | '?' => Code::Slash,
        '\\' | '|' => Code::Backslash,
        '[' | '{' => Code::BracketLeft,
        ']' | '}' => Code::BracketRight,
        '\'' | '"' => Code::Quote,
        '`' | '~' => Code::Backquote,
        '-' | '_' => Code::Minus,
        '=' | '+' => Code::Equal,
        ' ' => Code::Space,
        _ => return None,
    };
    Some(code)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_combo_and_single_key() {
        let combo = ShortcutBinding {
            primary: "D".into(),
            modifiers: vec!["cmd".into(), "shift".into()],
        };
        let ResolvedShortcut::Global(parsed) = resolve_binding(&combo).expect("combo resolves")
        else {
            panic!("combo should use global-hotkey");
        };
        #[cfg(target_os = "windows")]
        assert!(parsed.mods.contains(Modifiers::CONTROL));
        #[cfg(not(target_os = "windows"))]
        assert!(parsed.mods.contains(Modifiers::SUPER));
        assert!(parsed.mods.contains(Modifiers::SHIFT));
        assert_eq!(parsed.key, Code::KeyD);

        let single = ShortcutBinding {
            primary: "F8".into(),
            modifiers: vec![],
        };
        let ResolvedShortcut::Global(parsed) =
            resolve_binding(&single).expect("single key resolves")
        else {
            panic!("single key should use global-hotkey");
        };
        assert!(parsed.mods.is_empty());
        assert_eq!(parsed.key, Code::F8);
    }

    #[test]
    fn resolves_modifier_only_without_a_second_persisted_representation() {
        let binding = ShortcutBinding {
            primary: "RightControl".into(),
            modifiers: vec![],
        };
        assert_eq!(
            resolve_binding(&binding).unwrap(),
            ResolvedShortcut::ModifierOnly(HotkeyTrigger::RightControl)
        );

        let right_option = resolve_binding(&ShortcutBinding {
            primary: "RightAlt".into(),
            modifiers: vec![],
        })
        .unwrap();
        #[cfg(target_os = "windows")]
        assert_eq!(
            right_option,
            ResolvedShortcut::ModifierOnly(HotkeyTrigger::RightAlt)
        );
        #[cfg(not(target_os = "windows"))]
        assert_eq!(
            right_option,
            ResolvedShortcut::ModifierOnly(HotkeyTrigger::RightOption)
        );
    }

    #[test]
    fn resolves_disabled_and_translation_shift_explicitly() {
        assert_eq!(
            resolve_binding(&ShortcutBinding {
                primary: " ".into(),
                modifiers: vec![],
            })
            .unwrap(),
            ResolvedShortcut::Disabled
        );
        assert_eq!(
            resolve_binding(&ShortcutBinding {
                primary: " Shift ".into(),
                modifiers: vec![],
            })
            .unwrap(),
            ResolvedShortcut::BareShift
        );
    }

    #[test]
    fn accepts_shifted_printable_aliases() {
        let cases = [
            ("?", Code::Slash),
            ("!", Code::Digit1),
            (":", Code::Semicolon),
            ("+", Code::Equal),
            ("_", Code::Minus),
            ("{", Code::BracketLeft),
            ("|", Code::Backslash),
        ];
        for (primary, expected) in cases {
            let binding = ShortcutBinding {
                primary: primary.into(),
                modifiers: vec!["shift".into()],
            };
            let ResolvedShortcut::Global(parsed) =
                resolve_binding(&binding).expect("shifted printable resolves")
            else {
                panic!("shifted printable should use global-hotkey");
            };
            assert_eq!(parsed.key, expected);
            assert!(parsed.mods.contains(Modifiers::SHIFT));
        }
    }
}
