//! macOS global hotkey listener via a native CGEventTap.
//!
//! Uses core-foundation + core-graphics FFI directly, mirroring the Swift
//! `PressInsertHotkey/HotkeyMonitor.swift` implementation. Emits edge events
//! (press / release / cancel / modifier) to the coordinator; toggle vs hold is
//! interpreted upstream.

use std::ffi::c_void;
use std::sync::atomic::Ordering;
use std::sync::mpsc::Sender;
use std::sync::Arc;

use super::shared::{
    install_error, reset_shared_held_state, send_or_log, start_listener_thread,
    update_shared_binding, update_shared_modifier_shortcuts, Shared, StartupTx,
};
use super::{HotkeyAdapter, HotkeyEvent};
use crate::types::{HotkeyAdapterKind, HotkeyBinding, HotkeyInstallError, HotkeyTrigger};

pub(super) fn start_adapter(
    binding: HotkeyBinding,
    tx: Sender<HotkeyEvent>,
) -> Result<Box<dyn HotkeyAdapter>, HotkeyInstallError> {
    let listener = start_listener_thread(
        binding,
        tx,
        "pressinsert-hotkey-mac-event-tap",
        "hotkey hook start timeout",
        run_listen_loop,
    )?;
    Ok(Box::new(MacHotkeyAdapter {
        shared: listener.shared,
        handles: listener.startup,
    }))
}

/// Refs needed to stop the Mac CFRunLoop / CGEventTap from outside the listener
/// thread. Filled in by `run_listen_loop` once the tap is created and the runloop
/// reference is captured; consumed by `MacHotkeyAdapter::shutdown` when the
/// monitor is dropped (so a binding swap or app shutdown doesn't leak the
/// listener thread + tap). Cf. audit 3.1.1.
struct MacShutdownHandles {
    tap: std::sync::Mutex<Option<CfMachPortRef>>,
    runloop: std::sync::Mutex<Option<CfRunLoopRef>>,
}

// SAFETY: CfMachPortRef / CfRunLoopRef are CoreFoundation handles; the only
// operations we perform on them across threads are CGEventTapEnable and
// CFRunLoopStop, both of which Apple documents as safe to call from any
// thread.
unsafe impl Send for MacShutdownHandles {}
unsafe impl Sync for MacShutdownHandles {}

struct MacHotkeyAdapter {
    shared: Arc<Shared>,
    handles: Arc<MacShutdownHandles>,
}

impl HotkeyAdapter for MacHotkeyAdapter {
    fn kind(&self) -> HotkeyAdapterKind {
        HotkeyAdapterKind::MacEventTap
    }

    fn update_binding(&self, binding: HotkeyBinding) {
        update_shared_binding(&self.shared, binding);
    }

    fn update_modifier_shortcuts(
        &self,
        qa_trigger: Option<HotkeyTrigger>,
        translation_trigger: Option<HotkeyTrigger>,
    ) {
        update_shared_modifier_shortcuts(&self.shared, qa_trigger, translation_trigger);
    }

    fn reset_held_state(&self) {
        reset_shared_held_state(&self.shared);
    }

    fn shutdown(&self) {
        // Order: first disable tap so OS no longer dispatches events to us, then stop runloop
        // so listener thread exits from CFRunLoopRun(). take() ensures idempotent.
        let tap = self.handles.tap.lock().ok().and_then(|mut g| g.take());
        if let Some(tap) = tap {
            unsafe { CGEventTapEnable(tap, false) };
        }
        let runloop = self.handles.runloop.lock().ok().and_then(|mut g| g.take());
        if let Some(rl) = runloop {
            unsafe { CFRunLoopStop(rl) };
        }
    }
}

// ── Raw CG/CF FFI ──────────────────────────────────────────────────────

#[repr(C)]
struct OpaqueCgEvent(c_void);
type CgEventRef = *mut OpaqueCgEvent;

#[repr(C)]
struct OpaqueCfMachPort(c_void);
type CfMachPortRef = *mut OpaqueCfMachPort;

#[repr(C)]
struct OpaqueCfRunLoop(c_void);
type CfRunLoopRef = *mut OpaqueCfRunLoop;

#[repr(C)]
struct OpaqueCfRunLoopSource(c_void);
type CfRunLoopSourceRef = *mut OpaqueCfRunLoopSource;

type CfStringRef = *const c_void;
type CfAllocatorRef = *const c_void;

type CgEventMask = u64;
type CgEventType = u32;
type CgEventTapLocation = u32;
type CgEventTapPlacement = u32;
type CgEventTapOptions = u32;
type CgEventField = u32;
type CgEventFlags = u64;

const SESSION_EVENT_TAP: CgEventTapLocation = 1;
const HEAD_INSERT: CgEventTapPlacement = 0;
const TAP_OPTION_DEFAULT: CgEventTapOptions = 0;

const KEY_DOWN: CgEventType = 10;
const FLAGS_CHANGED: CgEventType = 12;
const TAP_DISABLED_BY_TIMEOUT: CgEventType = 0xFFFF_FFFE;
const TAP_DISABLED_BY_USER_INPUT: CgEventType = 0xFFFF_FFFF;

const KEYBOARD_EVENT_KEYCODE: CgEventField = 9;

const FLAG_MASK_SHIFT: CgEventFlags = 0x0002_0000;
const FLAG_MASK_CONTROL: CgEventFlags = 0x0004_0000;
const FLAG_MASK_ALTERNATE: CgEventFlags = 0x0008_0000;
const FLAG_MASK_COMMAND: CgEventFlags = 0x0010_0000;
const FLAG_MASK_SECONDARY_FN: CgEventFlags = 0x0080_0000;

const ESC_KEYCODE: i64 = 53;

type CgEventTapCallBack = extern "C" fn(
    proxy: *mut c_void,
    event_type: CgEventType,
    event: CgEventRef,
    user_info: *mut c_void,
) -> CgEventRef;

#[link(name = "CoreGraphics", kind = "framework")]
#[allow(clashing_extern_declarations)]
extern "C" {
    fn CGEventTapCreate(
        tap: CgEventTapLocation,
        place: CgEventTapPlacement,
        options: CgEventTapOptions,
        events_of_interest: CgEventMask,
        callback: CgEventTapCallBack,
        user_info: *mut c_void,
    ) -> CfMachPortRef;
    fn CGEventTapEnable(tap: CfMachPortRef, enable: bool);
    fn CGEventGetIntegerValueField(event: CgEventRef, field: CgEventField) -> i64;
    fn CGEventGetFlags(event: CgEventRef) -> CgEventFlags;
}

#[link(name = "CoreFoundation", kind = "framework")]
#[allow(clashing_extern_declarations)]
extern "C" {
    fn CFMachPortCreateRunLoopSource(
        allocator: CfAllocatorRef,
        port: CfMachPortRef,
        order: isize,
    ) -> CfRunLoopSourceRef;
    fn CFRunLoopGetCurrent() -> CfRunLoopRef;
    fn CFRunLoopAddSource(rl: CfRunLoopRef, source: CfRunLoopSourceRef, mode: CfStringRef);
    fn CFRunLoopRun();
    fn CFRunLoopStop(rl: CfRunLoopRef);
    static kCFRunLoopCommonModes: CfStringRef;
}

struct CallbackContext {
    shared: Arc<Shared>,
    tx: Sender<HotkeyEvent>,
    /// (tap, runloop) refs shared with MacHotkeyAdapter. Tap re-enable on
    /// TAP_DISABLED_BY_TIMEOUT goes through handles.tap; adapter shutdown also uses these two locks.
    handles: Arc<MacShutdownHandles>,
}

unsafe impl Send for CallbackContext {}
unsafe impl Sync for CallbackContext {}

fn run_listen_loop(
    shared: Arc<Shared>,
    tx: Sender<HotkeyEvent>,
    status_tx: StartupTx<Arc<MacShutdownHandles>>,
) {
    let mask: CgEventMask = (1u64 << FLAGS_CHANGED) | (1u64 << KEY_DOWN);
    let handles = Arc::new(MacShutdownHandles {
        tap: std::sync::Mutex::new(None),
        runloop: std::sync::Mutex::new(None),
    });
    let context = Box::into_raw(Box::new(CallbackContext {
        shared,
        tx,
        handles: Arc::clone(&handles),
    }));

    unsafe {
        let tap = CGEventTapCreate(
            SESSION_EVENT_TAP,
            HEAD_INSERT,
            TAP_OPTION_DEFAULT,
            mask,
            tap_callback,
            context as *mut c_void,
        );
        if tap.is_null() {
            log::warn!(
                "[hotkey] CGEventTapCreate failed — Accessibility permission not granted. Coordinator will retry."
            );
            let _ = Box::from_raw(context);
            let _ = status_tx.send(Err(install_error(
                "accessibility_denied",
                "hotkey hook installation failed (accessibility permission not granted)",
            )));
            return;
        }
        *handles.tap.lock().unwrap() = Some(tap);

        let source = CFMachPortCreateRunLoopSource(std::ptr::null(), tap, 0);
        let runloop = CFRunLoopGetCurrent();
        *handles.runloop.lock().unwrap() = Some(runloop);
        CFRunLoopAddSource(runloop, source, kCFRunLoopCommonModes);
        CGEventTapEnable(tap, true);

        log::info!("[hotkey] CGEventTap started");
        let _ = status_tx.send(Ok(handles));
        // CFRunLoopRun blocks until CFRunLoopStop is called (triggered by MacHotkeyAdapter::shutdown).
        // After return, listener thread cleans up context and exits naturally.
        CFRunLoopRun();
        let _ = Box::from_raw(context);
    }
}

extern "C" fn tap_callback(
    _proxy: *mut c_void,
    event_type: CgEventType,
    event: CgEventRef,
    user_info: *mut c_void,
) -> CgEventRef {
    if user_info.is_null() {
        return event;
    }
    let ctx = unsafe { &*(user_info as *const CallbackContext) };

    match event_type {
        TAP_DISABLED_BY_TIMEOUT | TAP_DISABLED_BY_USER_INPUT => {
            if let Some(tap) = *ctx.handles.tap.lock().unwrap() {
                unsafe { CGEventTapEnable(tap, true) };
            }
            return event;
        }
        FLAGS_CHANGED => handle_flags_changed(ctx, event),
        KEY_DOWN => handle_key_down(ctx, event),
        _ => {}
    }
    event
}

fn handle_flags_changed(ctx: &CallbackContext, event: CgEventRef) {
    let flags = unsafe { CGEventGetFlags(event) };

    // Shift is translation mode modifier key — independent from trigger key's keycode check, any moment Shift is pressed it takes effect.
    let shift_active = (flags & FLAG_MASK_SHIFT) != 0;
    let shift_was_held = ctx.shared.translation_modifier_held.load(Ordering::SeqCst);
    if shift_active && !shift_was_held {
        ctx.shared
            .translation_modifier_held
            .store(true, Ordering::SeqCst);
        send_or_log(&ctx.tx, HotkeyEvent::TranslationModifierPressed);
    } else if !shift_active && shift_was_held {
        ctx.shared
            .translation_modifier_held
            .store(false, Ordering::SeqCst);
    }

    let keycode = unsafe { CGEventGetIntegerValueField(event, KEYBOARD_EVENT_KEYCODE) };
    handle_optional_modifier_trigger(
        ctx,
        keycode,
        flags,
        *ctx.shared.qa_trigger.read(),
        &ctx.shared.qa_trigger_held,
        HotkeyEvent::QaShortcutPressed,
    );
    handle_optional_modifier_trigger(
        ctx,
        keycode,
        flags,
        *ctx.shared.translation_trigger.read(),
        &ctx.shared.translation_trigger_held,
        HotkeyEvent::TranslationModifierPressed,
    );

    let trigger = ctx.shared.binding.read().trigger;
    if trigger == HotkeyTrigger::Custom {
        return;
    }
    let expected_keycode = trigger_to_keycode(trigger);
    if keycode != expected_keycode {
        return;
    }
    let mask = trigger_to_flag_mask(trigger);
    let is_active = (flags & mask) != 0;
    let was_held = ctx.shared.trigger_held.load(Ordering::SeqCst);

    if is_active && !was_held {
        ctx.shared.trigger_held.store(true, Ordering::SeqCst);
        send_or_log(&ctx.tx, HotkeyEvent::Pressed);
    } else if !is_active && was_held {
        ctx.shared.trigger_held.store(false, Ordering::SeqCst);
        send_or_log(&ctx.tx, HotkeyEvent::Released);
    }
}

fn handle_optional_modifier_trigger(
    ctx: &CallbackContext,
    keycode: i64,
    flags: CgEventFlags,
    trigger: Option<HotkeyTrigger>,
    held: &std::sync::atomic::AtomicBool,
    event: HotkeyEvent,
) {
    let Some(trigger) = trigger else {
        return;
    };
    if trigger == HotkeyTrigger::Custom || keycode != trigger_to_keycode(trigger) {
        return;
    }
    let active = (flags & trigger_to_flag_mask(trigger)) != 0;
    let was_held = held.load(Ordering::SeqCst);
    if active && !was_held {
        held.store(true, Ordering::SeqCst);
        send_or_log(&ctx.tx, event);
    } else if !active && was_held {
        held.store(false, Ordering::SeqCst);
    }
}

fn handle_key_down(ctx: &CallbackContext, event: CgEventRef) {
    let keycode = unsafe { CGEventGetIntegerValueField(event, KEYBOARD_EVENT_KEYCODE) };
    if keycode == ESC_KEYCODE {
        send_or_log(&ctx.tx, HotkeyEvent::Cancelled);
    }
}

fn trigger_to_keycode(trigger: HotkeyTrigger) -> i64 {
    match trigger {
        HotkeyTrigger::LeftControl => 59,
        HotkeyTrigger::RightControl => 62,
        HotkeyTrigger::LeftOption => 58,
        HotkeyTrigger::RightOption | HotkeyTrigger::RightAlt => 61,
        HotkeyTrigger::RightCommand => 54,
        HotkeyTrigger::LeftCommand => 55,
        HotkeyTrigger::Fn => 63,
        HotkeyTrigger::MediaPlayPause => 0,
        HotkeyTrigger::Custom => unreachable!("custom combo hotkeys use ComboHotkeyMonitor"),
    }
}

fn trigger_to_flag_mask(trigger: HotkeyTrigger) -> CgEventFlags {
    match trigger {
        HotkeyTrigger::LeftControl | HotkeyTrigger::RightControl => FLAG_MASK_CONTROL,
        HotkeyTrigger::RightCommand | HotkeyTrigger::LeftCommand => FLAG_MASK_COMMAND,
        HotkeyTrigger::LeftOption | HotkeyTrigger::RightOption | HotkeyTrigger::RightAlt => {
            FLAG_MASK_ALTERNATE
        }
        HotkeyTrigger::Fn => FLAG_MASK_SECONDARY_FN,
        HotkeyTrigger::MediaPlayPause => 0,
        HotkeyTrigger::Custom => unreachable!("custom combo hotkeys use ComboHotkeyMonitor"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use parking_lot::RwLock;
    use std::sync::atomic::AtomicBool;
    use std::sync::mpsc;

    fn shared(trigger: HotkeyTrigger) -> Arc<Shared> {
        Arc::new(Shared {
            binding: RwLock::new(HotkeyBinding {
                trigger,
                mode: crate::types::HotkeyMode::Toggle,
                keys: None,
            }),
            trigger_held: AtomicBool::new(false),
            qa_trigger: RwLock::new(None),
            qa_trigger_held: AtomicBool::new(false),
            translation_trigger: RwLock::new(None),
            translation_trigger_held: AtomicBool::new(false),
            translation_modifier_held: AtomicBool::new(false),
        })
    }

    fn callback_context(shared: Arc<Shared>) -> (CallbackContext, mpsc::Receiver<HotkeyEvent>) {
        let (tx, rx) = mpsc::channel();
        (
            CallbackContext {
                shared,
                tx,
                handles: Arc::new(MacShutdownHandles {
                    tap: std::sync::Mutex::new(None),
                    runloop: std::sync::Mutex::new(None),
                }),
            },
            rx,
        )
    }

    fn drain(rx: &mpsc::Receiver<HotkeyEvent>) -> Vec<HotkeyEvent> {
        rx.try_iter().collect()
    }

    #[test]
    fn mac_optional_modifier_edges_are_deduped_from_mock_flags() {
        let shared = shared(HotkeyTrigger::RightControl);
        let (ctx, rx) = callback_context(Arc::clone(&shared));

        handle_optional_modifier_trigger(
            &ctx,
            trigger_to_keycode(HotkeyTrigger::RightCommand),
            trigger_to_flag_mask(HotkeyTrigger::RightCommand),
            Some(HotkeyTrigger::RightCommand),
            &shared.qa_trigger_held,
            HotkeyEvent::QaShortcutPressed,
        );
        handle_optional_modifier_trigger(
            &ctx,
            trigger_to_keycode(HotkeyTrigger::RightCommand),
            trigger_to_flag_mask(HotkeyTrigger::RightCommand),
            Some(HotkeyTrigger::RightCommand),
            &shared.qa_trigger_held,
            HotkeyEvent::QaShortcutPressed,
        );
        handle_optional_modifier_trigger(
            &ctx,
            trigger_to_keycode(HotkeyTrigger::RightCommand),
            0,
            Some(HotkeyTrigger::RightCommand),
            &shared.qa_trigger_held,
            HotkeyEvent::QaShortcutPressed,
        );
        handle_optional_modifier_trigger(
            &ctx,
            trigger_to_keycode(HotkeyTrigger::RightCommand),
            trigger_to_flag_mask(HotkeyTrigger::RightCommand),
            Some(HotkeyTrigger::RightCommand),
            &shared.qa_trigger_held,
            HotkeyEvent::QaShortcutPressed,
        );

        assert_eq!(
            drain(&rx),
            vec![
                HotkeyEvent::QaShortcutPressed,
                HotkeyEvent::QaShortcutPressed,
            ]
        );
    }
}
