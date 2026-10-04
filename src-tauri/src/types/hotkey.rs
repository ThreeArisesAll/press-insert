use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutBinding {
    pub primary: String,
    pub modifiers: Vec<String>,
}

impl ShortcutBinding {
    pub fn default_qa() -> Self {
        #[cfg(target_os = "macos")]
        {
            Self {
                primary: ";".into(),
                modifiers: vec!["cmd".into(), "shift".into()],
            }
        }
        #[cfg(not(target_os = "macos"))]
        {
            Self {
                primary: ";".into(),
                modifiers: vec!["ctrl".into(), "shift".into()],
            }
        }
    }

    pub fn display_label(&self) -> String {
        let mut parts: Vec<String> = Vec::new();
        let modifier_order = ["cmd", "ctrl", "alt", "shift", "super"];
        for tag in modifier_order {
            if self.modifiers.iter().any(|m| m.eq_ignore_ascii_case(tag)) {
                parts.push(modifier_display(tag).to_string());
            }
        }
        parts.push(display_primary(&self.primary));
        parts.join("+")
    }
}

impl Default for ShortcutBinding {
    fn default() -> Self {
        Self::default_qa()
    }
}

fn modifier_display(tag: &str) -> &'static str {
    match tag {
        "cmd" => {
            if cfg!(target_os = "macos") {
                "Cmd"
            } else if cfg!(target_os = "windows") {
                "Ctrl"
            } else {
                "Super"
            }
        }
        "ctrl" => "Ctrl",
        "alt" => {
            if cfg!(target_os = "macos") {
                "Option"
            } else {
                "Alt"
            }
        }
        "shift" => "Shift",
        "super" => "Super",
        _ => "",
    }
}

fn display_primary(primary: &str) -> String {
    let trimmed = primary.trim();
    if trimmed.is_empty() {
        return "?".to_string();
    }
    if trimmed.chars().count() == 1 {
        let ch = trimmed
            .chars()
            .next()
            .expect("guarded by chars().count() == 1 check above");
        if ch.is_ascii_alphabetic() {
            return ch.to_ascii_uppercase().to_string();
        }
    }
    trimmed.to_string()
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum HotkeyTrigger {
    RightOption,
    LeftOption,
    RightControl,
    LeftControl,
    RightCommand,
    LeftCommand,
    Fn,
    RightAlt,
    MediaPlayPause,
}

impl HotkeyTrigger {
    pub fn display_name(&self) -> &'static str {
        match self {
            HotkeyTrigger::RightOption => "Right Option",
            HotkeyTrigger::LeftOption => "Left Option",
            HotkeyTrigger::RightControl => "Right Control",
            HotkeyTrigger::LeftControl => "Left Control",
            HotkeyTrigger::RightCommand => "Right Command",
            HotkeyTrigger::LeftCommand => "Left Command",
            HotkeyTrigger::Fn => "Fn (Globe Key)",
            HotkeyTrigger::RightAlt => "Right Alt",
            HotkeyTrigger::MediaPlayPause => "⏯ Media Play/Pause",
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum HotkeyMode {
    Toggle,
    Hold,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum HotkeyAdapterKind {
    MacEventTap,
    WindowsLowLevel,
}

impl HotkeyAdapterKind {
    pub fn display_name(&self) -> &'static str {
        match self {
            HotkeyAdapterKind::MacEventTap => "macOS Event Tap",
            HotkeyAdapterKind::WindowsLowLevel => "Windows Low-Level Keyboard Hook",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HotkeyCapability {
    pub adapter: HotkeyAdapterKind,
    pub available_triggers: Vec<HotkeyTrigger>,
    pub requires_accessibility_permission: bool,
    pub explicit_fallback_available: bool,
    pub status_hint: Option<String>,
}

impl HotkeyCapability {
    pub fn current() -> Self {
        #[cfg(target_os = "macos")]
        {
            Self {
                adapter: HotkeyAdapterKind::MacEventTap,
                available_triggers: vec![
                    HotkeyTrigger::RightOption,
                    HotkeyTrigger::LeftOption,
                    HotkeyTrigger::RightControl,
                    HotkeyTrigger::LeftControl,
                    HotkeyTrigger::RightCommand,
                    HotkeyTrigger::LeftCommand,
                    HotkeyTrigger::Fn,
                ],
                requires_accessibility_permission: true,
                explicit_fallback_available: false,
                status_hint: Some(
                    "After granting Accessibility permission, you usually need to fully quit and reopen PressInsert.".into(),
                ),
            }
        }

        #[cfg(target_os = "windows")]
        {
            return Self {
                adapter: HotkeyAdapterKind::WindowsLowLevel,
                available_triggers: vec![
                    HotkeyTrigger::RightControl,
                    HotkeyTrigger::RightAlt,
                    HotkeyTrigger::LeftControl,
                    HotkeyTrigger::RightCommand,
                    HotkeyTrigger::LeftCommand,
                    HotkeyTrigger::MediaPlayPause,
                ],
                requires_accessibility_permission: false,
                explicit_fallback_available: false,
                status_hint: Some(
                    "By default, \"Right Ctrl + Click\" is recommended. If you prefer push-to-talk, switch to \"Hold\" in recording settings. If unresponsive, check the hook installation status on the permissions page."
                        .into(),
                ),
            };
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HotkeyInstallError {
    pub code: String,
    pub message: String,
}

impl std::fmt::Display for HotkeyInstallError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{} ({})", self.message, self.code)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HotkeyStatus {
    pub adapter: HotkeyAdapterKind,
    pub state: HotkeyStatusState,
    pub message: Option<String>,
    pub last_error: Option<HotkeyInstallError>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum WindowsImeInstallState {
    Installed,
    NotInstalled,
    RegistrationBroken,
    NotWindows,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WindowsImeStatus {
    pub state: WindowsImeInstallState,
    pub using_tsf_backend: bool,
    pub message: String,
    pub dll_path: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum HotkeyStatusState {
    Starting,
    Installed,
    Failed,
}

impl Default for HotkeyStatus {
    fn default() -> Self {
        Self {
            adapter: HotkeyCapability::current().adapter,
            state: HotkeyStatusState::Starting,
            message: Some("Installing global hotkey listener".into()),
            last_error: None,
        }
    }
}
