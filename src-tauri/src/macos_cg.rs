//! Shared macOS CoreGraphics (CGEvent) + CoreFoundation FFI bindings.
//!
//! Consolidates the CGEvent keyboard-event FFI previously duplicated across
//! `selection.rs`, `insertion.rs`, and `unicode_keystroke.rs`.

use std::ffi::c_void;
use std::time::Duration;

pub type CGEventTapLocation = u32;
pub type CGEventField = u32;
pub type CGEventMask = u64;
pub type CGEventTapPlacement = u32;
pub type CGEventTapOptions = u32;
pub type CGEventType = u32;
type CGEventSourceStateID = i32;
pub type CGKeyCode = u16;
pub type CGEventFlags = u64;

#[repr(C)]
pub struct OpaqueCGEvent(c_void);
pub type CGEventRef = *mut OpaqueCGEvent;

#[repr(C)]
pub struct OpaqueCGEventSource(c_void);
pub type CGEventSourceRef = *mut OpaqueCGEventSource;

#[repr(C)]
pub struct OpaqueCGEventTap(c_void);
pub type CGEventTapRef = *mut OpaqueCGEventTap;

#[repr(C)]
pub struct OpaqueCGRunLoop(c_void);
pub type CGRunLoopRef = *mut OpaqueCGRunLoop;

#[repr(C)]
pub struct OpaqueCGRunLoopSource(c_void);
pub type CGRunLoopSourceRef = *mut OpaqueCGRunLoopSource;

pub const KCG_HID_EVENT_TAP: CGEventTapLocation = 0;
pub const KCG_EVENT_SOURCE_STATE_HID_SYSTEM_STATE: CGEventSourceStateID = 1;
pub const KCG_EVENT_FLAG_MASK_SHIFT: CGEventFlags = 0x0002_0000;
pub const KCG_EVENT_FLAG_MASK_CONTROL: CGEventFlags = 0x0004_0000;
pub const KCG_EVENT_FLAG_MASK_ALTERNATE: CGEventFlags = 0x0008_0000;
pub const KCG_EVENT_FLAG_MASK_COMMAND: CGEventFlags = 0x0010_0000;
pub const KCG_EVENT_FLAG_MASK_SECONDARY_FN: CGEventFlags = 0x0080_0000;

pub const KCG_SESSION_EVENT_TAP: CGEventTapLocation = 1;
pub const KCG_HEAD_INSERT_EVENT_TAP: CGEventTapPlacement = 0;
pub const KCG_EVENT_TAP_OPTION_DEFAULT: CGEventTapOptions = 0;
pub const KCG_EVENT_TAP_OPTION_LISTEN_ONLY: CGEventTapOptions = 1;
pub const KCG_KEY_DOWN: CGEventType = 10;
pub const KCG_FLAGS_CHANGED: CGEventType = 12;
pub const KCG_EVENT_SCROLL_WHEEL: CGEventType = 22;
pub const KCG_EVENT_TAP_DISABLED_BY_TIMEOUT: CGEventType = 0xFFFF_FFFE;
pub const KCG_EVENT_TAP_DISABLED_BY_USER_INPUT: CGEventType = 0xFFFF_FFFF;
pub const KCG_KEYBOARD_EVENT_KEYCODE: CGEventField = 9;
pub const KCG_SCROLL_WHEEL_EVENT_DELTA_AXIS_1: CGEventField = 11;
pub const KCG_SCROLL_WHEEL_EVENT_PHASE: CGEventField = 99;
pub const KCG_SCROLL_WHEEL_EVENT_MOMENTUM_PHASE: CGEventField = 100;
pub const KCG_SCROLL_PHASE_BEGAN: i64 = 1;
pub const KCG_SCROLL_PHASE_ENDED: i64 = 4;
pub const KCG_SCROLL_PHASE_CANCELLED: i64 = 5;

pub type CGEventTapCallBack = unsafe extern "C" fn(
    proxy: *mut c_void,
    event_type: CGEventType,
    event: CGEventRef,
    user_info: *mut c_void,
) -> CGEventRef;

#[link(name = "CoreGraphics", kind = "framework")]
#[allow(clashing_extern_declarations)]
extern "C" {
    pub fn CGEventSourceCreate(state_id: CGEventSourceStateID) -> CGEventSourceRef;
    pub fn CGEventCreateKeyboardEvent(
        source: CGEventSourceRef,
        virtual_key: CGKeyCode,
        key_down: bool,
    ) -> CGEventRef;
    pub fn CGEventSetFlags(event: CGEventRef, flags: CGEventFlags);
    pub fn CGEventKeyboardSetUnicodeString(
        event: CGEventRef,
        string_length: usize,
        unicode_string: *const u16,
    );
    pub fn CGEventPost(tap: CGEventTapLocation, event: CGEventRef);
    pub fn CGEventTapCreate(
        tap: CGEventTapLocation,
        place: CGEventTapPlacement,
        options: CGEventTapOptions,
        events_of_interest: CGEventMask,
        callback: CGEventTapCallBack,
        user_info: *mut c_void,
    ) -> CGEventTapRef;
    pub fn CGEventTapEnable(tap: CGEventTapRef, enable: bool);
    pub fn CGEventGetIntegerValueField(event: CGEventRef, field: CGEventField) -> i64;
    pub fn CGEventGetFlags(event: CGEventRef) -> CGEventFlags;
}

#[link(name = "CoreFoundation", kind = "framework")]
#[allow(clashing_extern_declarations)]
extern "C" {
    pub fn CFRelease(cf: *const c_void);
    pub fn CFMachPortCreateRunLoopSource(
        allocator: *const c_void,
        port: CGEventTapRef,
        order: isize,
    ) -> CGRunLoopSourceRef;
    pub fn CFRunLoopGetCurrent() -> CGRunLoopRef;
    pub fn CFRunLoopAddSource(rl: CGRunLoopRef, source: CGRunLoopSourceRef, mode: *const c_void);
    pub fn CFRunLoopRun();
    pub fn CFRunLoopStop(rl: CGRunLoopRef);
    pub static kCFRunLoopCommonModes: *const c_void;
}

// ─── Virtual keycodes for modifier keys ───

/// kVK_Shift
pub const KVK_SHIFT: CGKeyCode = 56;
/// kVK_Command
pub const KVK_COMMAND: CGKeyCode = 55;
/// kVK_Option
pub const KVK_OPTION: CGKeyCode = 58;
/// kVK_Function
pub const KVK_FN: CGKeyCode = 63;

/// Inter-event delay to prevent event swallowing.
///
/// cliclick uses 20 ms between modifier keys; Hammerspoon defaults to 200 ms
/// between keyDown/keyUp. 5 ms is a pragmatic balance — long enough for the
/// WindowServer to process each event, short enough to be imperceptible
/// (Cmd+V ≈ 15 ms total, Cmd+Shift+Opt+V ≈ 35 ms total).
const INTER_EVENT_DELAY: Duration = Duration::from_millis(5);

/// Creates, flags, posts, and releases a single keyboard event.
unsafe fn post_event(
    source: CGEventSourceRef,
    keycode: CGKeyCode,
    key_down: bool,
    flags: CGEventFlags,
) -> Result<(), String> {
    let event = CGEventCreateKeyboardEvent(source, keycode, key_down);
    if event.is_null() {
        return Err("CGEventCreateKeyboardEvent returned null".into());
    }
    CGEventSetFlags(event, flags);
    CGEventPost(KCG_HID_EVENT_TAP, event);
    CFRelease(event as *const c_void);
    Ok(())
}

/// Posts a complete keyboard shortcut using Apple's recommended full key-event
/// sequence.
///
/// Sends explicit keyDown/keyUp for each modifier (in order), then for the main
/// key, then releases modifiers in reverse — the approach recommended by Apple
/// documentation and cited by Hammerspoon:
///
/// ```text
/// modifier₁↓ → modifier₂↓ → … → key↓ → key↑ → … → modifier₂↑ → modifier₁↑
/// ```
///
/// A small inter-event delay prevents event swallowing (cf. cliclick, Hammerspoon).
///
/// # Arguments
/// * `keycode` — Virtual keycode of the main key (e.g. `9` for V, `8` for C, `48` for Tab)
/// * `modifier_keycodes` — Virtual keycodes of modifier keys in press order
///   (e.g. `&[KVK_COMMAND]` or `&[KVK_COMMAND, KVK_SHIFT, KVK_OPTION]`)
/// * `flags` — Combined `CGEventFlags` for all modifiers (belt-and-suspenders;
///   the system also tracks state from keyDown/keyUp events)
pub fn post_shortcut(
    keycode: CGKeyCode,
    modifier_keycodes: &[CGKeyCode],
    flags: CGEventFlags,
) -> Result<(), String> {
    unsafe {
        let source = CGEventSourceCreate(KCG_EVENT_SOURCE_STATE_HID_SYSTEM_STATE);
        let result = (|| {
            // 1. Modifier keyDowns (in order) — flags set for robustness
            for &mod_kc in modifier_keycodes {
                post_event(source, mod_kc, true, flags)?;
                std::thread::sleep(INTER_EVENT_DELAY);
            }
            // 2. Main key down + up — flags set for robustness
            post_event(source, keycode, true, flags)?;
            std::thread::sleep(INTER_EVENT_DELAY);
            post_event(source, keycode, false, flags)?;
            std::thread::sleep(INTER_EVENT_DELAY);
            // 3. Modifier keyUps (reverse order) — flags cleared
            for &mod_kc in modifier_keycodes.iter().rev() {
                post_event(source, mod_kc, false, 0)?;
                std::thread::sleep(INTER_EVENT_DELAY);
            }
            Ok(())
        })();
        if !source.is_null() {
            CFRelease(source as *const c_void);
        }
        result
    }
}
