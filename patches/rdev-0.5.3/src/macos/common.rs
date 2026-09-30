#![allow(clippy::upper_case_acronyms)]
use crate::macos::keyboard::Keyboard;
use crate::rdev::{Button, Event, EventType};
use cocoa::base::id;
use core_graphics::event::{CGEvent, CGEventFlags, CGEventTapLocation, CGEventType, EventField};
use core_graphics::sys::CGEventRef as RawCGEventRef;
use foreign_types::ForeignType;
use lazy_static::lazy_static;
use std::convert::TryInto;
use std::os::raw::c_void;
use std::sync::Mutex;
use std::time::SystemTime;

use crate::macos::keycodes::key_from_code;

pub type CFMachPortRef = *const c_void;
pub type CFIndex = u64;
pub type CFAllocatorRef = id;
pub type CFRunLoopSourceRef = id;
pub type CFRunLoopRef = id;
pub type CFRunLoopMode = id;
pub type CGEventTapProxy = id;
// NOTE: core-graphics::event::CGEvent is a Rust wrapper with unspecified layout,
// which triggers `improper_ctypes_definitions` when used in extern "C" signatures.
// However, the QCallback type must match the C CGEventTapCallBack signature.
// The grab.rs and listen.rs files already suppress this warning with
// `#![allow(improper_ctypes_definitions)]`.
pub type CGEventRef = CGEvent;

// https://developer.apple.com/documentation/coregraphics/cgeventtapplacement?language=objc
pub type CGEventTapPlacement = u32;
#[allow(non_upper_case_globals)]
pub const kCGHeadInsertEventTap: u32 = 0;

// https://developer.apple.com/documentation/coregraphics/cgeventtapoptions?language=objc
#[allow(non_upper_case_globals)]
#[repr(u32)]
pub enum CGEventTapOption {
    #[cfg(feature = "unstable_grab")]
    Default = 0,
    ListenOnly = 1,
}

pub static mut LAST_FLAGS: CGEventFlags = CGEventFlags::CGEventFlagNull;

#[cfg(test)]
mod pointer_tests {
    use super::*;
    use core_graphics::event::CGMouseButton;
    use core_graphics::event_source::{CGEventSource, CGEventSourceStateID};
    use core_graphics::geometry::CGPoint;

    #[test]
    fn middle_and_extra_buttons_reach_the_event_listener() {
        let source = CGEventSource::new(CGEventSourceStateID::Private).unwrap();
        let event = CGEvent::new_mouse_event(
            source,
            CGEventType::OtherMouseDown,
            CGPoint::new(0.0, 0.0),
            CGMouseButton::Center,
        )
        .unwrap();
        let mut keyboard = Keyboard::new().unwrap();
        for (number, button) in [(2, Button::Middle), (4, Button::Unknown(4))] {
            event.set_integer_value_field(EventField::MOUSE_EVENT_BUTTON_NUMBER, number);
            assert_ne!(
                kCGEventMaskForAllEvents & (1 << CGEventType::OtherMouseDown as u64),
                0
            );
            let down =
                unsafe { convert(CGEventType::OtherMouseDown, &event, &mut keyboard) }.unwrap();
            assert_eq!(down.event_type, EventType::ButtonPress(button));
            let up = unsafe { convert(CGEventType::OtherMouseUp, &event, &mut keyboard) }.unwrap();
            assert_eq!(up.event_type, EventType::ButtonRelease(button));
        }
    }
}

lazy_static! {
    pub static ref KEYBOARD_STATE: Mutex<Keyboard> = Mutex::new(Keyboard::new().unwrap());
}

// https://developer.apple.com/documentation/coregraphics/cgeventmask?language=objc
pub type CGEventMask = u64;
#[allow(non_upper_case_globals)]
pub const kCGEventMaskForAllEvents: u64 = (1 << CGEventType::LeftMouseDown as u64)
    + (1 << CGEventType::LeftMouseUp as u64)
    + (1 << CGEventType::RightMouseDown as u64)
    + (1 << CGEventType::RightMouseUp as u64)
    + (1 << CGEventType::OtherMouseDown as u64)
    + (1 << CGEventType::OtherMouseUp as u64)
    + (1 << CGEventType::MouseMoved as u64)
    + (1 << CGEventType::LeftMouseDragged as u64)
    + (1 << CGEventType::RightMouseDragged as u64)
    + (1 << CGEventType::KeyDown as u64)
    + (1 << CGEventType::KeyUp as u64)
    + (1 << CGEventType::FlagsChanged as u64)
    + (1 << CGEventType::ScrollWheel as u64);

#[cfg(target_os = "macos")]
#[link(name = "Cocoa", kind = "framework")]
#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    #[allow(improper_ctypes)]
    pub fn CGEventTapCreate(
        tap: CGEventTapLocation,
        place: CGEventTapPlacement,
        options: CGEventTapOption,
        eventsOfInterest: CGEventMask,
        callback: QCallback,
        user_info: id,
    ) -> CFMachPortRef;
    pub fn CFMachPortCreateRunLoopSource(
        allocator: CFAllocatorRef,
        tap: CFMachPortRef,
        order: CFIndex,
    ) -> CFRunLoopSourceRef;
    pub fn CFRunLoopAddSource(rl: CFRunLoopRef, source: CFRunLoopSourceRef, mode: CFRunLoopMode);
    pub fn CFRunLoopGetCurrent() -> CFRunLoopRef;
    pub fn CGEventTapEnable(tap: CFMachPortRef, enable: bool);
    pub fn CFRunLoopRun();

    pub static kCFRunLoopCommonModes: CFRunLoopMode;

    /// Retrieves the Unicode string associated with a keyboard CGEvent.
    /// This is thread-safe and layout-aware — it respects the current keyboard
    /// layout and modifier state without requiring TIS APIs on the main thread.
    fn CGEventKeyboardGetUnicodeString(
        event: RawCGEventRef,
        max_length: libc::c_ulong,
        actual_length: *mut libc::c_ulong,
        unicode_string: *mut u16,
    );
}

/// Extract the layout-aware Unicode character(s) from a CGEvent using
/// `CGEventKeyboardGetUnicodeString`. This API is thread-safe and does not
/// require the main thread, unlike TISCopyCurrentKeyboardInputSource /
/// UCKeyTranslate which crash with `dispatch_assert_queue` on macOS 15+.
///
/// Returns `Some(String)` if one or more Unicode characters were produced,
/// or `None` if the event does not produce a character (e.g. modifier keys,
/// function keys) or if the conversion fails.
unsafe fn get_unicode_from_cg_event(cg_event: &CGEvent) -> Option<String> {
    const MAX_UNICODE_LEN: usize = 4;
    let mut buffer = [0u16; MAX_UNICODE_LEN];
    let mut actual_length: libc::c_ulong = 0;

    CGEventKeyboardGetUnicodeString(
        cg_event.as_ptr(),
        MAX_UNICODE_LEN as libc::c_ulong,
        &mut actual_length,
        buffer.as_mut_ptr(),
    );

    if actual_length == 0 {
        return None;
    }

    String::from_utf16(&buffer[..actual_length as usize]).ok()
}
#[allow(improper_ctypes_definitions)]
pub type QCallback = unsafe extern "C" fn(
    proxy: CGEventTapProxy,
    _type: CGEventType,
    cg_event: CGEventRef,
    user_info: *mut c_void,
) -> CGEventRef;

pub unsafe fn convert(
    _type: CGEventType,
    cg_event: &CGEvent,
    _keyboard_state: &mut Keyboard,
) -> Option<Event> {
    let option_type = match _type {
        CGEventType::LeftMouseDown => Some(EventType::ButtonPress(Button::Left)),
        CGEventType::LeftMouseUp => Some(EventType::ButtonRelease(Button::Left)),
        CGEventType::RightMouseDown => Some(EventType::ButtonPress(Button::Right)),
        CGEventType::RightMouseUp => Some(EventType::ButtonRelease(Button::Right)),
        CGEventType::OtherMouseDown | CGEventType::OtherMouseUp => {
            let number = cg_event.get_integer_value_field(EventField::MOUSE_EVENT_BUTTON_NUMBER);
            let button = if number == 2 {
                Button::Middle
            } else {
                Button::Unknown(number.try_into().ok()?)
            };
            Some(if matches!(_type, CGEventType::OtherMouseDown) {
                EventType::ButtonPress(button)
            } else {
                EventType::ButtonRelease(button)
            })
        }
        CGEventType::MouseMoved => {
            let point = cg_event.location();
            Some(EventType::MouseMove {
                x: point.x,
                y: point.y,
            })
        }
        CGEventType::KeyDown => {
            let code = cg_event.get_integer_value_field(EventField::KEYBOARD_EVENT_KEYCODE);
            Some(EventType::KeyPress(key_from_code(code.try_into().ok()?)))
        }
        CGEventType::KeyUp => {
            let code = cg_event.get_integer_value_field(EventField::KEYBOARD_EVENT_KEYCODE);
            Some(EventType::KeyRelease(key_from_code(code.try_into().ok()?)))
        }
        CGEventType::FlagsChanged => {
            let code = cg_event.get_integer_value_field(EventField::KEYBOARD_EVENT_KEYCODE);
            let code = code.try_into().ok()?;
            let flags = cg_event.get_flags();
            if flags < LAST_FLAGS {
                LAST_FLAGS = flags;
                Some(EventType::KeyRelease(key_from_code(code)))
            } else {
                LAST_FLAGS = flags;
                Some(EventType::KeyPress(key_from_code(code)))
            }
        }
        CGEventType::ScrollWheel => {
            let delta_y =
                cg_event.get_integer_value_field(EventField::SCROLL_WHEEL_EVENT_POINT_DELTA_AXIS_1);
            let delta_x =
                cg_event.get_integer_value_field(EventField::SCROLL_WHEEL_EVENT_POINT_DELTA_AXIS_2);
            Some(EventType::Wheel { delta_x, delta_y })
        }
        _ => None,
    };
    if let Some(event_type) = option_type {
        // Use CGEventKeyboardGetUnicodeString to obtain layout-aware Unicode
        // characters for KeyPress events. This CoreGraphics API is thread-safe
        // and does not require TIS APIs on the main thread, avoiding the
        // dispatch_assert_queue crash on macOS 15+ that plagued the previous
        // create_string_for_key / UCKeyTranslate approach.
        let name = match &event_type {
            EventType::KeyPress(_) => get_unicode_from_cg_event(cg_event),
            _ => None,
        };
        return Some(Event {
            event_type,
            time: SystemTime::now(),
            name,
        });
    }
    None
}
