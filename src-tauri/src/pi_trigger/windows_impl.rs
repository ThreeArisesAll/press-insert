//! Windows keyboard-hook implementation using the Win32
//! [`SetWindowsHookExW`](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setwindowshookexw)
//! API with `WH_KEYBOARD_LL`.
//!
//! Runs a dedicated message-pump thread that intercepts low-level keyboard
//! events, builds a character buffer, detects PI trigger patterns (`*-` /
//! `--`), and dispatches trigger jobs. Injected keystrokes (e.g. from
//! `SendInput` during paste) are filtered out via the `LLKHF_INJECTED` flag.
//!
//! Keyboard modifier state (Shift, Ctrl, Alt) is tracked to avoid emitting
//! extraneous keystrokes while modifiers are held.

use super::insert::{derive_direct_insert_target, execute_trigger_job, DirectInsertError};
use super::parsing::{
    append_buffer_char_with_limit, clear_runtime_input_buffer, extract_trigger_from_buffer,
    reset_buffer_if_idle as shared_reset_buffer_if_idle,
    touch_last_input as shared_touch_last_input,
};
use super::types::{parse_bool_setting, DirectInsertListenerStatus, FOCUS_CHANGED_ERROR_MESSAGE};
use crate::insert_session::InsertTargetStrength;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};
use tauri::AppHandle;
use windows::Win32::Foundation::{HINSTANCE, HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, GetKeyboardLayout, SendInput, ToUnicodeEx, INPUT, INPUT_KEYBOARD, KEYBDINPUT,
    KEYEVENTF_KEYUP, VIRTUAL_KEY,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, DispatchMessageW, GetForegroundWindow, GetMessageW, GetWindowThreadProcessId,
    PostThreadMessageW, SetWindowsHookExW, TranslateMessage, UnhookWindowsHookEx, KBDLLHOOKSTRUCT,
    MSG, WH_KEYBOARD_LL, WM_KEYDOWN, WM_QUIT, WM_SYSKEYDOWN,
};

const LLKHF_INJECTED_FLAG: u32 = 0x10;

const VK_BACK_CODE: u32 = 0x08;
const VK_RETURN_CODE: u32 = 0x0D;
const VK_SPACE_CODE: u32 = 0x20;
const VK_SHIFT_CODE: i32 = 0x10;
const VK_CONTROL_CODE: i32 = 0x11;
const VK_MENU_CODE: i32 = 0x12;
const VK_LWIN_CODE: i32 = 0x5B;
const VK_RWIN_CODE: i32 = 0x5C;
const VK_SUBTRACT_CODE: u32 = 0x6D;
const VK_ADD_CODE: u32 = 0x6B;
const VK_MULTIPLY_CODE: u32 = 0x6A;

#[derive(Debug, Clone)]
struct TriggerJob {
    rapid_ids: Vec<i64>,
    token_length: usize,
    foreground_hwnd: isize,
}

struct PiTriggerRuntime {
    sender: Sender<TriggerJob>,
    input_buffer: Mutex<String>,
    last_foreground_hwnd: Mutex<isize>,
    last_input_at: Mutex<Option<Instant>>,
}

struct HookLoopState {
    thread_id: AtomicU32,
    shutdown_requested: AtomicBool,
}

/// Bundled state for the Windows PI trigger listener.
///
/// Contains the PiTriggerRuntime (channel, buffer, last hwnd) and the
/// HookLoopState (thread id, shutdown flag).
///
/// **Why OnceLock**: Cannot be separate statics because the low-level
/// keyboard hook callback runs on the hook message-pump thread and requires
/// static-lifetime access to the runtime and hook state.
///
/// **Initialization**: Called once during app startup via
/// `pi_trigger::init_pi_trigger_listener(app_handle)` in `main.rs` setup.
/// **Shutdown**: `shutdown()` is called during exit via
/// `pi_trigger::shutdown_pi_trigger_listener()` which posts `WM_QUIT` to
/// the hook thread.
struct WindowsPiTriggerState {
    runtime: PiTriggerRuntime,
    hook_loop: HookLoopState,
}

static WINDOWS_PI_STATE: OnceLock<WindowsPiTriggerState> = OnceLock::new();

/// Read the PI_ALLOW_INJECTED_DIRECT_INSERT env var. No caching needed since
/// this is only called from the low-level keyboard hook callback.
fn allow_injected_direct_insert() -> bool {
    parse_bool_setting(std::env::var("PI_ALLOW_INJECTED_DIRECT_INSERT").ok(), false)
}

pub(super) fn listener_status() -> DirectInsertListenerStatus {
    DirectInsertListenerStatus {
        ready: WINDOWS_PI_STATE.get().is_some(),
        mode: "native-hook".to_string(),
        detail: Some(
            "Windows uses the native low-level keyboard hook for Direct Insert triggers."
                .to_string(),
        ),
    }
}

pub(super) fn shutdown() {
    let state = match WINDOWS_PI_STATE.get() {
        Some(s) => s,
        None => return,
    };
    state
        .hook_loop
        .shutdown_requested
        .store(true, Ordering::SeqCst);

    let thread_id = state.hook_loop.thread_id.load(Ordering::SeqCst);
    if thread_id == 0 {
        tracing::warn!("Shutdown requested before keyboard hook loop became ready");
        return;
    }

    let post_result = unsafe { PostThreadMessageW(thread_id, WM_QUIT, WPARAM(0), LPARAM(0)) };
    if post_result.is_ok() {
        tracing::info!(
            thread_id = thread_id,
            "Shutdown requested for keyboard hook loop via WM_QUIT"
        );
    } else if let Err(error) = post_result {
        tracing::error!(thread_id = thread_id, error = %error, "Failed to post WM_QUIT to keyboard hook loop");
    }
}

pub(super) fn init(app_handle: &AppHandle) {
    if WINDOWS_PI_STATE.get().is_some() {
        return;
    }

    let (sender, receiver) = mpsc::channel::<TriggerJob>();

    if WINDOWS_PI_STATE
        .set(WindowsPiTriggerState {
            runtime: PiTriggerRuntime {
                sender,
                input_buffer: Mutex::new(String::new()),
                last_foreground_hwnd: Mutex::new(0),
                last_input_at: Mutex::new(None),
            },
            hook_loop: HookLoopState {
                thread_id: AtomicU32::new(0),
                shutdown_requested: AtomicBool::new(false),
            },
        })
        .is_err()
    {
        return;
    }

    let worker_app = app_handle.clone();
    thread::spawn(move || {
        super::run_trigger_worker_loop(worker_app, receiver, process_trigger_job);
    });
    thread::spawn(install_keyboard_hook_loop);

    if allow_injected_direct_insert() {
        tracing::info!(
            "PI_ALLOW_INJECTED_DIRECT_INSERT enabled; accepting injected keyboard events"
        );
    }
    tracing::info!("Global trigger listener initialized");
}

fn process_trigger_job(app_handle: &AppHandle, job: TriggerJob) -> Result<(), DirectInsertError> {
    let TriggerJob {
        rapid_ids,
        token_length,
        foreground_hwnd,
    } = job;

    tracing::debug!(ids = ?rapid_ids, token_length = token_length, hwnd = format!("0x{:x}", foreground_hwnd), "Processing trigger job");

    // Populate previous_window from the trigger-time foreground_hwnd, mirroring
    // the macOS implementation (unix_impl.rs process_trigger_job). This is
    // critical: restore_focus_and_backspace's Windows branch reads
    // state.previous_window to restore focus before backspace. Without this,
    // the focus restoration block is skipped (when previous_window is None)
    // or restores to a stale target (when previous_window holds a value left
    // by a prior main-window insert), causing backspace to land in the wrong
    // window if focus drifts between validate_focus and restore_focus_and_backspace.
    {
        let hwnd = HWND(foreground_hwnd as *mut _);
        let previous_window = crate::shortcut::foreground::get_window_info_for_hwnd(hwnd);
        if let Some(state) = app_handle.try_state::<crate::insert_session::ShortcutGlobalState>() {
            if let Ok(mut guard) = state.previous_window.lock() {
                tracing::debug!(
                    window = ?previous_window,
                    "Setting previous_window for focus restoration"
                );
                *guard = Some(previous_window);
            }
        }
    }

    execute_trigger_job(
        app_handle,
        &rapid_ids,
        token_length,
        derive_direct_insert_target(
            Some(&foreground_hwnd.to_string()),
            InsertTargetStrength::Strong,
        ),
        move || {
            if !is_same_foreground_window(foreground_hwnd) {
                return Err(FOCUS_CHANGED_ERROR_MESSAGE.to_string());
            }
            Ok(())
        },
        simulate_backspace,
    )
}

/// Maximum retry attempts for `SendInput` when it under-delivers events.
///
/// `SendInput` can partially fail (return fewer events than requested) due to
/// transient input-queue saturation. Retrying the unsent portion improves
/// reliability. (UIPI blocks are permanent, not transient — retrying won't
/// help those, but the cost is only a few ms.)
const SEND_INPUT_RETRY_MAX: usize = 3;

/// Delay between `SendInput` retry attempts.
const SEND_INPUT_RETRY_DELAY: Duration = Duration::from_millis(5);

fn simulate_backspace(count: usize) -> Result<(), String> {
    if count == 0 {
        return Ok(());
    }

    let mut inputs = Vec::with_capacity(count * 2);

    for _ in 0..count {
        let mut down = INPUT {
            r#type: INPUT_KEYBOARD,
            ..Default::default()
        };
        down.Anonymous.ki = KEYBDINPUT {
            wVk: VIRTUAL_KEY(VK_BACK_CODE as u16),
            ..Default::default()
        };
        inputs.push(down);

        let mut up = INPUT {
            r#type: INPUT_KEYBOARD,
            ..Default::default()
        };
        up.Anonymous.ki = KEYBDINPUT {
            wVk: VIRTUAL_KEY(VK_BACK_CODE as u16),
            dwFlags: KEYEVENTF_KEYUP,
            ..Default::default()
        };
        inputs.push(up);
    }

    // ponytail: no osascript-style fallback — Windows has no alternative to
    // SendInput. Retry on partial delivery instead.
    let mut remaining = inputs.as_slice();
    for attempt in 0..SEND_INPUT_RETRY_MAX {
        if remaining.is_empty() {
            return Ok(());
        }
        let sent = unsafe { SendInput(remaining, std::mem::size_of::<INPUT>() as i32) };
        if sent as usize == remaining.len() {
            return Ok(());
        }
        remaining = &remaining[sent as usize..];
        tracing::warn!(
            attempt = attempt + 1,
            max_attempts = SEND_INPUT_RETRY_MAX,
            remaining = remaining.len(),
            "SendInput under-delivered backspace events, retrying"
        );
        if attempt + 1 < SEND_INPUT_RETRY_MAX {
            thread::sleep(SEND_INPUT_RETRY_DELAY);
        }
    }

    Err(format!(
        "Failed to remove trigger text from target input after {} attempts \
         ({} of {} backspace events delivered)",
        SEND_INPUT_RETRY_MAX,
        inputs.len() - remaining.len(),
        inputs.len()
    ))
}

fn install_keyboard_hook_loop() {
    let bundle = match WINDOWS_PI_STATE.get() {
        Some(b) => b,
        None => {
            tracing::error!("State not initialized, cannot install keyboard hook");
            return;
        }
    };
    let state = &bundle.hook_loop;
    state
        .thread_id
        .store(unsafe { GetCurrentThreadId() }, Ordering::SeqCst);
    state.shutdown_requested.store(false, Ordering::SeqCst);

    let hook = match unsafe {
        SetWindowsHookExW(
            WH_KEYBOARD_LL,
            Some(low_level_keyboard_proc),
            HINSTANCE::default(),
            0,
        )
    } {
        Ok(hook) => hook,
        Err(error) => {
            state.thread_id.store(0, Ordering::SeqCst);
            tracing::error!(error = %error, "Failed to install low-level keyboard hook");
            return;
        }
    };

    let mut message = MSG::default();
    loop {
        let result = unsafe { GetMessageW(&mut message, HWND(std::ptr::null_mut()), 0, 0) };
        if result.0 == -1 {
            tracing::error!("Keyboard hook message loop failed");
            break;
        }
        if result.0 == 0 {
            if state.shutdown_requested.load(Ordering::SeqCst) {
                tracing::info!("Keyboard hook message loop received shutdown signal");
            }
            break;
        }
        unsafe {
            let _ = TranslateMessage(&message);
            DispatchMessageW(&message);
        }
    }

    unsafe {
        let _ = UnhookWindowsHookEx(hook);
    }
    state.thread_id.store(0, Ordering::SeqCst);
    state.shutdown_requested.store(false, Ordering::SeqCst);
    tracing::info!("Keyboard hook loop stopped and unhooked cleanly");
}

unsafe extern "system" fn low_level_keyboard_proc(
    n_code: i32,
    w_param: WPARAM,
    l_param: LPARAM,
) -> LRESULT {
    if n_code < 0 {
        return CallNextHookEx(None, n_code, w_param, l_param);
    }

    let message = w_param.0 as u32;
    if message != WM_KEYDOWN && message != WM_SYSKEYDOWN {
        return CallNextHookEx(None, n_code, w_param, l_param);
    }

    let keyboard = &*(l_param.0 as *const KBDLLHOOKSTRUCT);
    let is_injected = (keyboard.flags.0 & LLKHF_INJECTED_FLAG) != 0;
    if is_injected && !allow_injected_direct_insert() {
        return CallNextHookEx(None, n_code, w_param, l_param);
    }

    let runtime = match WINDOWS_PI_STATE.get() {
        Some(bundle) => &bundle.runtime,
        None => return CallNextHookEx(None, n_code, w_param, l_param),
    };

    if is_current_process_foreground_window() {
        clear_runtime_input_buffer(runtime, |rt| &rt.input_buffer);
        // Match macOS: refresh the idle timestamp so the next keystroke after
        // leaving the app window is not falsely treated as post-idle input.
        touch_last_input(runtime);
        return CallNextHookEx(None, n_code, w_param, l_param);
    }

    let foreground_hwnd = GetForegroundWindow().0 as isize;
    refresh_foreground_window(runtime, foreground_hwnd);

    // H2 fix: clear the buffer if the previous keystroke was more than
    // BUFFER_IDLE_RESET ago. Mirrors the macOS implementation so Windows
    // users get the same "stale prefix forgotten after 8s idle" behaviour.
    reset_buffer_if_idle(runtime);

    let vk_code = keyboard.vkCode;

    if vk_code == VK_RETURN_CODE {
        let mut swallow_enter = false;
        if let Ok(mut buffer) = runtime.input_buffer.lock() {
            let captured_buffer = buffer.clone();
            if let Some((rapid_ids, token_length)) = extract_trigger_from_buffer(&buffer) {
                tracing::debug!(ids = ?rapid_ids, token_length = token_length, injected = is_injected, "Enter matched trigger");
                let job = TriggerJob {
                    rapid_ids,
                    token_length,
                    foreground_hwnd,
                };
                swallow_enter = runtime.sender.send(job).is_ok();
            } else if captured_buffer.contains("*-") || captured_buffer.contains("--") {
                tracing::debug!(buffer = ?captured_buffer, injected = is_injected, "Enter did not match trigger");
            }
            buffer.clear();
        }

        touch_last_input(runtime);
        if swallow_enter {
            return LRESULT(1);
        }
        return CallNextHookEx(None, n_code, w_param, l_param);
    }

    if is_shortcut_modifier_pressed() {
        touch_last_input(runtime);
        return CallNextHookEx(None, n_code, w_param, l_param);
    }

    if vk_code == VK_BACK_CODE {
        if let Ok(mut buffer) = runtime.input_buffer.lock() {
            buffer.pop();
        }
        touch_last_input(runtime);
        return CallNextHookEx(None, n_code, w_param, l_param);
    }

    if let Some(ch) = map_vk_to_char(vk_code, keyboard.scanCode, is_shift_pressed()) {
        if let Ok(mut buffer) = runtime.input_buffer.lock() {
            append_buffer_char_with_limit(&mut buffer, ch);
        }
    }

    touch_last_input(runtime);
    CallNextHookEx(None, n_code, w_param, l_param)
}

fn refresh_foreground_window(runtime: &PiTriggerRuntime, foreground_hwnd: isize) {
    if let Ok(mut last_hwnd) = runtime.last_foreground_hwnd.lock() {
        if *last_hwnd != foreground_hwnd {
            *last_hwnd = foreground_hwnd;
            clear_runtime_input_buffer(runtime, |rt| &rt.input_buffer);
        }
    }
}

fn touch_last_input(runtime: &PiTriggerRuntime) {
    shared_touch_last_input(runtime, |rt| &rt.last_input_at);
}

fn reset_buffer_if_idle(runtime: &PiTriggerRuntime) {
    shared_reset_buffer_if_idle(runtime, |rt| &rt.last_input_at, |rt| &rt.input_buffer);
}

fn map_vk_to_char(vk_code: u32, scan_code: u32, shift_pressed: bool) -> Option<char> {
    match vk_code {
        0x60..=0x69 => Some((b'0' + (vk_code - 0x60) as u8) as char),
        VK_SUBTRACT_CODE => Some('-'),
        VK_ADD_CODE => Some('+'),
        VK_MULTIPLY_CODE => Some('*'),
        VK_SPACE_CODE => Some(' '),
        _ => map_vk_to_char_layout_aware(vk_code, scan_code, shift_pressed),
    }
}

/// Translate a virtual key to a character using the foreground window's
/// keyboard layout via `ToUnicodeEx`.
///
/// This replaces the previous US-QWERTY hardcoded mapping (`SHIFTED_DIGITS`,
/// `VK_OEM_PLUS` → `=`), which made trigger detection (`*-` / `--`) impossible
/// on non-US layouts (German QWERTZ, French AZERTY, etc.). With
/// `ToUnicodeEx`, the character is determined by the active keyboard layout,
/// so `*` is recognized regardless of which physical key produces it.
fn map_vk_to_char_layout_aware(vk_code: u32, scan_code: u32, shift_pressed: bool) -> Option<char> {
    let mut keyboard_state = [0u8; 256];
    if shift_pressed {
        keyboard_state[VK_SHIFT_CODE as usize] = 0x80;
    }

    let foreground = unsafe { GetForegroundWindow() };
    let thread_id = unsafe { GetWindowThreadProcessId(foreground, None) };
    let layout = unsafe { GetKeyboardLayout(thread_id) };

    let mut chars = [0u16; 8];
    let result = unsafe {
        ToUnicodeEx(
            vk_code,
            scan_code,
            &keyboard_state,
            &mut chars,
            0,
            Some(layout),
        )
    };

    if result > 0 {
        char::from_u32(chars[0] as u32)
    } else {
        None
    }
}

fn is_current_process_foreground_window() -> bool {
    let foreground = unsafe { GetForegroundWindow() };
    if foreground.0.is_null() {
        return false;
    }

    let mut process_id: u32 = 0;
    unsafe {
        let _ = GetWindowThreadProcessId(foreground, Some(&mut process_id));
    }
    process_id == std::process::id()
}

pub(crate) fn is_same_foreground_window(expected_hwnd: isize) -> bool {
    let current = unsafe { GetForegroundWindow() }.0 as isize;
    current == expected_hwnd
}

fn is_key_pressed(vk_code: i32) -> bool {
    unsafe { GetAsyncKeyState(vk_code) < 0 }
}

fn is_shift_pressed() -> bool {
    is_key_pressed(VK_SHIFT_CODE)
}

fn is_shortcut_modifier_pressed() -> bool {
    is_key_pressed(VK_CONTROL_CODE)
        || is_key_pressed(VK_MENU_CODE)
        || is_key_pressed(VK_LWIN_CODE)
        || is_key_pressed(VK_RWIN_CODE)
}
