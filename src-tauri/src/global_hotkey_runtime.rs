//! Shared `global-hotkey` runtime.
//!
//! `global-hotkey` installs a process-level Carbon event handler on macOS and
//! exposes one process-level event receiver. PressInsert has two logical users of
//! that crate (QA and custom dictation combos), so they must share one manager
//! and one dispatcher instead of racing on `GlobalHotKeyEvent::receiver()`.

use std::collections::HashMap;
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::Arc;

use global_hotkey::hotkey::HotKey;
use global_hotkey::{GlobalHotKeyEvent, GlobalHotKeyManager};
use parking_lot::Mutex;
use std::sync::OnceLock;

static RUNTIME: OnceLock<Result<Arc<GlobalHotkeyRuntime>, String>> = OnceLock::new();

pub struct GlobalHotkeyRuntime {
    manager: GlobalHotKeyManager,
    routes: Mutex<HashMap<u32, Sender<GlobalHotKeyEvent>>>,
}

// global-hotkey 0.6 does not mark its manager Send/Sync on all platforms even
// though it wraps OS-level handles. Coordinator stores monitors across threads,
// matching the existing qa/combo monitor safety model.
unsafe impl Send for GlobalHotkeyRuntime {}
unsafe impl Sync for GlobalHotkeyRuntime {}

pub struct RegisteredHotkey {
    runtime: Arc<GlobalHotkeyRuntime>,
    hotkey: HotKey,
}

impl GlobalHotkeyRuntime {
    pub fn shared() -> Result<Arc<Self>, String> {
        RUNTIME
            .get_or_init(|| match GlobalHotKeyManager::new() {
                Ok(manager) => {
                    let runtime = Arc::new(Self {
                        manager,
                        routes: Mutex::new(HashMap::new()),
                    });
                    start_dispatcher(Arc::clone(&runtime));
                    Ok(runtime)
                }
                Err(e) => Err(e.to_string()),
            })
            .as_ref()
            .map(Arc::clone)
            .map_err(|e| e.clone())
    }

    pub fn register(
        self: &Arc<Self>,
        hotkey: HotKey,
    ) -> Result<(RegisteredHotkey, Receiver<GlobalHotKeyEvent>), String> {
        self.manager.register(hotkey).map_err(|e| e.to_string())?;
        let (tx, rx) = mpsc::channel();
        self.routes.lock().insert(hotkey.id(), tx);
        Ok((
            RegisteredHotkey {
                runtime: Arc::clone(self),
                hotkey,
            },
            rx,
        ))
    }

    fn unregister(&self, hotkey: HotKey) {
        self.routes.lock().remove(&hotkey.id());
        if let Err(e) = self.manager.unregister(hotkey) {
            log::warn!("[global-hotkey] unregister failed: {e}");
        }
    }

    fn dispatch(&self, event: GlobalHotKeyEvent) {
        let tx = self.routes.lock().get(&event.id()).cloned();
        if let Some(tx) = tx {
            let _ = tx.send(event);
        }
    }
}

impl Drop for RegisteredHotkey {
    fn drop(&mut self) {
        self.runtime.unregister(self.hotkey);
    }
}

impl RegisteredHotkey {
    pub fn hotkey(&self) -> HotKey {
        self.hotkey
    }
}

fn start_dispatcher(runtime: Arc<GlobalHotkeyRuntime>) {
    std::thread::Builder::new()
        .name("press-insert-global-hotkey-dispatch".into())
        .spawn(move || {
            let receiver = GlobalHotKeyEvent::receiver();
            while let Ok(event) = receiver.recv() {
                runtime.dispatch(event);
            }
        })
        .expect("spawn global hotkey dispatcher");
}
