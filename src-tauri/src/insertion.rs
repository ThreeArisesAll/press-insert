//! Cross-platform cursor-position text insertion.
//!
//! - macOS: write to the clipboard, then use CoreGraphics to post Cmd+V.
//! - Windows: TSF first, then paced Unicode SendInput guarded by the frozen target.

// ponytail: was a zero-field struct TextInserter with methods that never read self — converted to free functions.

use crate::types::InsertStatus;
#[cfg(target_os = "macos")]
use crate::types::PasteShortcut;

#[cfg(any(target_os = "windows", test))]
#[derive(Debug)]
pub(crate) struct UnicodeInsertionError {
    pub sent_chars: usize,
    pub reason: String,
}

#[cfg(target_os = "windows")]
pub(crate) fn insert_via_unicode_keystrokes(
    text: &str,
    target: Option<&crate::insert_session::ForegroundWindowInfo>,
) -> Result<usize, UnicodeInsertionError> {
    send_guarded_text_with(
        text,
        || {
            target.is_some_and(|target| {
                crate::insert_session::foreground_matches_target_application(
                    target,
                    &crate::shortcut::get_foreground_window_info_internal(),
                )
            })
        },
        windows_unicode::send_codepoint,
        || std::thread::sleep(std::time::Duration::from_millis(12)),
    )
}

/// Check before every codepoint; keep pacing batches bounded and never retry a partial send.
#[cfg(any(target_os = "windows", test))]
fn send_guarded_text_with(
    text: &str,
    mut target_matches: impl FnMut() -> bool,
    mut send: impl FnMut(char) -> Result<(), String>,
    mut pause: impl FnMut(),
) -> Result<usize, UnicodeInsertionError> {
    let mut sent_chars = 0;
    let mut chars = text.chars().peekable();
    while let Some(ch) = chars.next() {
        if !target_matches() {
            return Err(UnicodeInsertionError {
                sent_chars,
                reason: "Insertion stopped: target changed".into(),
            });
        }
        send(ch).map_err(|reason| UnicodeInsertionError { sent_chars, reason })?;
        sent_chars += 1;
        if sent_chars % 16 == 0 && chars.peek().is_some() {
            pause();
        }
    }
    Ok(sent_chars)
}

/// macOS path: write clipboard + post Cmd+V via full key-event sequence (Apple recommended).
#[cfg(target_os = "macos")]
pub fn insert(text: &str, _paste_shortcut: PasteShortcut) -> InsertStatus {
    if text.is_empty() {
        return InsertStatus::CopiedFallback;
    }
    if !copy_to_clipboard(text) {
        return InsertStatus::Failed;
    }
    macos_insert_status_after_paste(simulate_paste())
}

/// Write clipboard only, no simulated paste. Fallback path for when target control active state cannot be verified.
pub fn copy_fallback(text: &str) -> InsertStatus {
    if text.is_empty() {
        return InsertStatus::CopiedFallback;
    }
    if copy_to_clipboard(text) {
        InsertStatus::CopiedFallback
    } else {
        InsertStatus::Failed
    }
}

#[cfg(target_os = "macos")]
fn macos_insert_status_after_paste(result: Result<(), String>) -> InsertStatus {
    match result {
        Ok(()) => InsertStatus::Inserted,
        Err(err) => {
            log::warn!("[insertion] simulated paste failed: {}", err);
            InsertStatus::CopiedFallback
        }
    }
}

fn copy_to_clipboard(text: &str) -> bool {
    let mut clipboard = match arboard::Clipboard::new() {
        Ok(c) => c,
        Err(err) => {
            log::error!("[insertion] clipboard init failed: {}", err);
            return false;
        }
    };
    if let Err(err) = clipboard.set_text(text.to_string()) {
        log::error!("[insertion] clipboard set_text failed: {}", err);
        return false;
    }
    true
}

#[cfg(target_os = "macos")]
fn simulate_paste() -> Result<(), String> {
    if !matches!(
        crate::permissions::check_accessibility(),
        crate::permissions::PermissionStatus::Granted
    ) {
        return Err("accessibility permission is not granted".into());
    }
    /// kVK_ANSI_V
    const KEY_V: u16 = 9;
    crate::macos_cg::post_shortcut(
        KEY_V,
        &[crate::macos_cg::KVK_COMMAND],
        crate::macos_cg::KCG_EVENT_FLAG_MASK_COMMAND,
    )
}

#[cfg(target_os = "windows")]
mod windows_unicode {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP,
        KEYEVENTF_UNICODE, VIRTUAL_KEY,
    };

    pub fn send_codepoint(ch: char) -> Result<(), String> {
        let mut buf = [0u16; 2];
        let mut inputs = Vec::with_capacity(4);
        for unit in ch.encode_utf16(&mut buf) {
            for flags in [KEYEVENTF_UNICODE, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP] {
                inputs.push(INPUT {
                    r#type: INPUT_KEYBOARD,
                    Anonymous: INPUT_0 {
                        ki: KEYBDINPUT {
                            wVk: VIRTUAL_KEY(0),
                            wScan: *unit,
                            dwFlags: KEYBD_EVENT_FLAGS(flags.0),
                            time: 0,
                            dwExtraInfo: 0,
                        },
                    },
                });
            }
        }
        // Submit a complete codepoint's down/up events together to avoid routing
        // separate calls (including surrogate pairs) across a focus change.
        let sent = unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) };
        if sent as usize == inputs.len() {
            Ok(())
        } else {
            Err(format!(
                "Unicode SendInput sent {sent}/{} events: {}",
                inputs.len(),
                std::io::Error::last_os_error()
            ))
        }
    }
}

#[cfg(test)]
mod guarded_unicode_tests {
    use super::send_guarded_text_with;
    use std::cell::{Cell, RefCell};

    #[test]
    fn target_switch_during_pacing_stops_at_confirmed_prefix() {
        let focused = Cell::new(true);
        let sent = RefCell::new(String::new());
        let text = "语😀".repeat(32);
        let error = send_guarded_text_with(
            &text,
            || focused.get(),
            |ch| {
                sent.borrow_mut().push(ch);
                Ok(())
            },
            || focused.set(false),
        )
        .unwrap_err();
        assert_eq!(error.sent_chars, 16);
        assert_eq!(*sent.borrow(), text.chars().take(16).collect::<String>());
    }

    #[test]
    fn target_is_rechecked_inside_each_pacing_batch() {
        let focused = Cell::new(true);
        let sent = Cell::new(0);
        let error = send_guarded_text_with(
            "abcdef",
            || focused.get(),
            |_| {
                sent.set(sent.get() + 1);
                focused.set(false);
                Ok(())
            },
            || panic!("short input needs no pause"),
        )
        .unwrap_err();
        assert_eq!(error.sent_chars, 1);
        assert_eq!(sent.get(), 1);
    }

    #[test]
    fn missing_or_changed_target_after_tsf_sends_nothing() {
        let error = send_guarded_text_with("hello", || false, |_| panic!("must not send"), || {})
            .unwrap_err();
        assert_eq!(error.sent_chars, 0);
        assert_eq!(error.reason, "Insertion stopped: target changed");
    }

    #[test]
    fn native_failure_keeps_only_complete_codepoints_and_never_retries() {
        let mut calls = 0;
        let error = send_guarded_text_with(
            "A😀Z",
            || true,
            |_| {
                calls += 1;
                if calls == 2 {
                    Err("partial native input".into())
                } else {
                    Ok(())
                }
            },
            || {},
        )
        .unwrap_err();
        assert_eq!(error.sent_chars, 1);
        assert_eq!(calls, 2);
        assert_eq!(error.reason, "partial native input");
    }

    #[test]
    fn stable_target_completes_and_paces_only_between_batches() {
        let mut sent = String::new();
        let mut pauses = 0;
        let text = "😀".repeat(32);
        assert_eq!(
            send_guarded_text_with(
                &text,
                || true,
                |ch| {
                    sent.push(ch);
                    Ok(())
                },
                || pauses += 1
            )
            .unwrap(),
            32
        );
        assert_eq!(sent, text);
        assert_eq!(pauses, 1);
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn empty_insertions_never_touch_clipboard_or_paste_path() {
        assert_eq!(
            insert("", PasteShortcut::CtrlV),
            InsertStatus::CopiedFallback
        );
        assert_eq!(copy_fallback(""), InsertStatus::CopiedFallback);
    }

    #[test]
    fn macos_direct_write_or_paste_failure_keeps_copied_fallback_available() {
        assert_eq!(
            macos_insert_status_after_paste(Ok(())),
            InsertStatus::Inserted
        );
        assert_eq!(
            macos_insert_status_after_paste(Err("AX direct write unavailable".to_string())),
            InsertStatus::CopiedFallback
        );
    }
}
