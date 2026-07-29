// Native clipboard snapshots used while PressInsert performs synthetic paste
// operations.

#[cfg(target_os = "macos")]
#[derive(Debug, PartialEq, Eq)]
struct NativeClipboardSnapshot {
    items: Vec<Vec<(String, Vec<u8>)>>,
}

#[cfg(target_os = "macos")]
impl NativeClipboardSnapshot {
    fn capture() -> Result<Self, String> {
        use cocoa::base::nil;
        use objc::{class, msg_send, sel, sel_impl};

        let pasteboard = unsafe { msg_send![class!(NSPasteboard), generalPasteboard] };
        if pasteboard == nil {
            return Err("macOS general pasteboard is unavailable".to_string());
        }
        unsafe { Self::capture_from(pasteboard) }
    }

    unsafe fn capture_from(pasteboard: cocoa::base::id) -> Result<Self, String> {
        use cocoa::base::{id, nil};
        use objc::{msg_send, sel, sel_impl};

        let pasteboard_items: id = unsafe { msg_send![pasteboard, pasteboardItems] };
        if pasteboard_items == nil {
            return Ok(Self { items: Vec::new() });
        }

        let item_count: usize = unsafe { msg_send![pasteboard_items, count] };
        let mut items = Vec::with_capacity(item_count);

        for item_index in 0..item_count {
            let item: id = unsafe { msg_send![pasteboard_items, objectAtIndex: item_index] };
            let types: id = unsafe { msg_send![item, types] };
            if types == nil {
                return Err("macOS clipboard item types are unavailable".to_string());
            }

            let type_count: usize = unsafe { msg_send![types, count] };
            let mut formats = Vec::with_capacity(type_count);
            for type_index in 0..type_count {
                let type_name: id = unsafe { msg_send![types, objectAtIndex: type_index] };
                let utf8: *const std::os::raw::c_char = unsafe { msg_send![type_name, UTF8String] };
                if utf8.is_null() {
                    return Err("macOS clipboard type name is unreadable".to_string());
                }

                let data: id = unsafe { msg_send![item, dataForType: type_name] };
                if data == nil {
                    return Err("macOS clipboard type data is unavailable".to_string());
                }

                let length: usize = unsafe { msg_send![data, length] };
                let bytes: *const u8 = unsafe { msg_send![data, bytes] };
                if length > 0 && bytes.is_null() {
                    return Err("macOS clipboard type bytes are unreadable".to_string());
                }

                let name = unsafe { std::ffi::CStr::from_ptr(utf8) }
                    .to_string_lossy()
                    .into_owned();
                let value = if length == 0 {
                    Vec::new()
                } else {
                    unsafe { std::slice::from_raw_parts(bytes, length) }.to_vec()
                };
                formats.push((name, value));
            }

            if formats.is_empty() {
                return Err("macOS clipboard item has no readable formats".to_string());
            }
            items.push(formats);
        }

        Ok(Self { items })
    }

    fn restore(&self) -> Result<(), String> {
        use cocoa::base::nil;
        use objc::{class, msg_send, sel, sel_impl};

        let pasteboard = unsafe { msg_send![class!(NSPasteboard), generalPasteboard] };
        if pasteboard == nil {
            return Err("macOS general pasteboard is unavailable".to_string());
        }
        unsafe { self.restore_to(pasteboard) }
    }

    unsafe fn restore_to(&self, pasteboard: cocoa::base::id) -> Result<(), String> {
        use cocoa::base::{id, nil, BOOL, YES};
        use cocoa::foundation::NSString;
        use objc::{class, msg_send, sel, sel_impl};

        if self.items.is_empty() {
            let _: id = unsafe { msg_send![pasteboard, clearContents] };
            return Ok(());
        }

        let restored_items: id = unsafe { msg_send![class!(NSMutableArray), array] };
        for formats in &self.items {
            let item: id = unsafe { msg_send![class!(NSPasteboardItem), alloc] };
            let item: id = unsafe { msg_send![item, init] };

            for (type_name, bytes) in formats {
                let ns_type = unsafe { NSString::alloc(nil).init_str(type_name) };
                let data: id = unsafe {
                    msg_send![
                        class!(NSData),
                        dataWithBytes: bytes.as_ptr()
                        length: bytes.len()
                    ]
                };
                let written: BOOL = unsafe { msg_send![item, setData: data forType: ns_type] };
                unsafe {
                    let _: () = msg_send![ns_type, release];
                }
                if written != YES {
                    unsafe {
                        let _: () = msg_send![item, release];
                    }
                    return Err(format!(
                        "Failed to restore macOS clipboard type {type_name}"
                    ));
                }
            }

            unsafe {
                let _: () = msg_send![restored_items, addObject: item];
                let _: () = msg_send![item, release];
            }
        }

        let _: id = unsafe { msg_send![pasteboard, clearContents] };
        let written: BOOL = unsafe { msg_send![pasteboard, writeObjects: restored_items] };
        if written != YES {
            return Err("Failed to restore macOS clipboard items".to_string());
        }
        Ok(())
    }
}

#[cfg(windows)]
enum WindowsSnapshotCommand {
    Restore(std::sync::mpsc::SyncSender<Result<(), String>>),
}

#[cfg(windows)]
#[derive(Debug)]
struct NativeClipboardSnapshot {
    command_tx: Option<std::sync::mpsc::SyncSender<WindowsSnapshotCommand>>,
    worker: Option<std::thread::JoinHandle<()>>,
}

#[cfg(windows)]
impl NativeClipboardSnapshot {
    fn capture() -> Result<Self, String> {
        let (ready_tx, ready_rx) = std::sync::mpsc::sync_channel(1);
        let (command_tx, command_rx) = std::sync::mpsc::sync_channel(1);
        let worker = std::thread::Builder::new()
            .name("clipboard-snapshot".to_string())
            .spawn(move || windows_clipboard_snapshot_worker(ready_tx, command_rx))
            .map_err(|error| format!("Start clipboard snapshot worker: {error}"))?;

        match ready_rx.recv() {
            Ok(Ok(())) => Ok(Self {
                command_tx: Some(command_tx),
                worker: Some(worker),
            }),
            Ok(Err(error)) => {
                let _ = worker.join();
                Err(error)
            }
            Err(error) => {
                let _ = worker.join();
                Err(format!("Clipboard snapshot worker stopped early: {error}"))
            }
        }
    }

    fn restore(&mut self) -> Result<(), String> {
        let command_tx = self
            .command_tx
            .take()
            .ok_or_else(|| "Windows clipboard snapshot was already consumed".to_string())?;
        let (result_tx, result_rx) = std::sync::mpsc::sync_channel(1);
        command_tx
            .send(WindowsSnapshotCommand::Restore(result_tx))
            .map_err(|error| format!("Request clipboard restore: {error}"))?;
        let result = result_rx
            .recv()
            .map_err(|error| format!("Clipboard restore worker stopped early: {error}"))?;
        self.join_worker();
        result
    }

    fn join_worker(&mut self) {
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

#[cfg(windows)]
impl Drop for NativeClipboardSnapshot {
    fn drop(&mut self) {
        self.command_tx.take();
        self.join_worker();
    }
}

#[cfg(windows)]
fn windows_clipboard_snapshot_worker(
    ready_tx: std::sync::mpsc::SyncSender<Result<(), String>>,
    command_rx: std::sync::mpsc::Receiver<WindowsSnapshotCommand>,
) {
    use windows::Win32::System::Ole::{
        OleFlushClipboard, OleGetClipboard, OleInitialize, OleSetClipboard, OleUninitialize,
    };

    unsafe {
        if let Err(error) = OleInitialize(None) {
            let _ = ready_tx.send(Err(format!("Initialize OLE clipboard: {error}")));
            return;
        }

        let clipboard = match clipboard_win::Clipboard::new_attempts(10) {
            Ok(clipboard) => clipboard,
            Err(error) => {
                let _ = ready_tx.send(Err(format!("Open clipboard for snapshot: {error}")));
                OleUninitialize();
                return;
            }
        };
        let clipboard_is_empty = clipboard_win::count_formats() == Some(0);
        drop(clipboard);

        if clipboard_is_empty {
            if ready_tx.send(Ok(())).is_ok() {
                if let Ok(WindowsSnapshotCommand::Restore(result_tx)) = command_rx.recv() {
                    let result = match clipboard_win::Clipboard::new_attempts(10) {
                        Ok(_clipboard) => clipboard_win::raw::empty()
                            .map_err(|error| format!("Restore empty clipboard: {error}")),
                        Err(error) => Err(format!("Open empty clipboard: {error}")),
                    };
                    let _ = result_tx.send(result);
                }
            }
            OleUninitialize();
            return;
        }

        let original = match OleGetClipboard() {
            Ok(data_object) => data_object,
            Err(error) => {
                let _ = ready_tx.send(Err(format!("Capture OLE clipboard object: {error}")));
                OleUninitialize();
                return;
            }
        };

        if ready_tx.send(Ok(())).is_ok() {
            if let Ok(WindowsSnapshotCommand::Restore(result_tx)) = command_rx.recv() {
                let result = OleSetClipboard(&original)
                    .and_then(|_| OleFlushClipboard())
                    .map_err(|error| format!("Restore OLE clipboard object: {error}"));
                let _ = result_tx.send(result);
            }
        }

        drop(original);
        OleUninitialize();
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
#[derive(Debug)]
struct NativeClipboardSnapshot {
    text: Option<String>,
}

#[cfg(not(any(windows, target_os = "macos")))]
impl NativeClipboardSnapshot {
    fn capture() -> Result<Self, String> {
        let text = arboard::Clipboard::new()
            .map_err(|error| error.to_string())?
            .get_text()
            .ok();
        Ok(Self { text })
    }

    fn restore(&mut self) -> Result<(), String> {
        if let Some(text) = &self.text {
            arboard::Clipboard::new()
                .and_then(|mut clipboard| clipboard.set_text(text))
                .map_err(|error| error.to_string())?;
        }
        Ok(())
    }
}

#[derive(Debug)]
pub(crate) struct ClipboardSnapshot(NativeClipboardSnapshot);

impl ClipboardSnapshot {
    pub(crate) fn capture() -> Result<Self, String> {
        NativeClipboardSnapshot::capture().map(Self)
    }

    pub(crate) fn restore(&mut self) -> Result<(), String> {
        self.0.restore()
    }
}

#[cfg(all(test, target_os = "macos"))]
mod macos_tests {
    use super::NativeClipboardSnapshot;
    use cocoa::base::{id, nil};
    use cocoa::foundation::{NSAutoreleasePool, NSString};
    use objc::{class, msg_send, sel, sel_impl};

    #[test]
    fn round_trips_multiple_items_and_coexisting_formats() {
        unsafe {
            let pool = NSAutoreleasePool::new(nil);
            let name = NSString::alloc(nil).init_str("com.press-insert.clipboard-snapshot-test");
            let pasteboard: id = msg_send![class!(NSPasteboard), pasteboardWithName: name];
            let _: id = msg_send![pasteboard, clearContents];

            let original = NativeClipboardSnapshot {
                items: vec![
                    vec![
                        ("public.utf8-plain-text".to_string(), b"hello".to_vec()),
                        ("public.html".to_string(), b"<b>hello</b>".to_vec()),
                    ],
                    vec![("public.png".to_string(), vec![1, 2, 3, 4])],
                    vec![(
                        "public.file-url".to_string(),
                        b"file:///tmp/press-insert-test.png".to_vec(),
                    )],
                ],
            };
            original
                .restore_to(pasteboard)
                .expect("write original formats");

            let captured =
                NativeClipboardSnapshot::capture_from(pasteboard).expect("capture formats");
            NativeClipboardSnapshot {
                items: vec![vec![(
                    "public.utf8-plain-text".to_string(),
                    b"replacement".to_vec(),
                )]],
            }
            .restore_to(pasteboard)
            .expect("overwrite formats");
            captured.restore_to(pasteboard).expect("restore formats");

            let restored =
                NativeClipboardSnapshot::capture_from(pasteboard).expect("recapture formats");
            assert_eq!(restored, original);

            let _: () = msg_send![pasteboard, releaseGlobally];
            let _: () = msg_send![name, release];
            pool.drain();
        }
    }
}

#[cfg(all(test, windows))]
mod windows_tests {
    use super::NativeClipboardSnapshot;
    use clipboard_win::{formats, options::NoClear, raw, Clipboard};

    static CLIPBOARD_TEST_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

    struct RestoreOriginal(Option<NativeClipboardSnapshot>);

    impl Drop for RestoreOriginal {
        fn drop(&mut self) {
            if let Some(mut snapshot) = self.0.take() {
                let _ = snapshot.restore();
            }
        }
    }

    #[test]
    fn round_trips_text_bitmap_file_list_and_custom_format_together() {
        let _test_lock = CLIPBOARD_TEST_LOCK.lock().unwrap();
        let original = NativeClipboardSnapshot::capture().expect("capture original clipboard");
        let _restore_original = RestoreOriginal(Some(original));
        let temp_file = tempfile::NamedTempFile::new().expect("create file-list fixture");
        let temp_path = temp_file.path().to_string_lossy().to_string();
        let custom_format =
            clipboard_win::register_format("com.press-insert.clipboard-snapshot-test")
                .expect("register custom clipboard format")
                .get();

        {
            let _clipboard = Clipboard::new_attempts(10).expect("open clipboard");
            raw::empty().expect("clear clipboard");
            raw::set_string_with("__pi_test__snapshot", NoClear).expect("write text format");
            raw::set_bitmap_with(&one_pixel_bitmap(), NoClear).expect("write bitmap format");
            raw::set_file_list_with(&[temp_path.as_str()], NoClear)
                .expect("write file-list format");
            raw::set_without_clear(custom_format, &[1, 2, 3, 4]).expect("write custom format");
        }

        let mut captured = NativeClipboardSnapshot::capture().expect("capture test formats");
        {
            let _clipboard = Clipboard::new_attempts(10).expect("open clipboard");
            raw::set_string("__pi_test__replacement").expect("overwrite clipboard");
        }
        captured.restore().expect("restore test formats");

        assert_eq!(
            clipboard_win::get_clipboard_string().expect("read restored text"),
            "__pi_test__snapshot"
        );
        let _clipboard = Clipboard::new_attempts(10).expect("open clipboard");
        assert!(raw::is_format_avail(formats::CF_BITMAP));
        let mut bitmap = Vec::new();
        raw::get_bitmap(&mut bitmap).expect("read restored bitmap");
        assert!(!bitmap.is_empty());
        let mut files = Vec::new();
        raw::get_file_list(&mut files).expect("read restored file list");
        assert_eq!(files, [temp_path]);
        let mut custom_data = Vec::new();
        raw::get_vec(custom_format, &mut custom_data).expect("read restored custom format");
        assert_eq!(custom_data, [1, 2, 3, 4]);
    }

    fn one_pixel_bitmap() -> Vec<u8> {
        vec![
            0x42, 0x4d, 58, 0, 0, 0, 0, 0, 0, 0, 54, 0, 0, 0, 40, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0,
            1, 0, 24, 0, 0, 0, 0, 0, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff,
            0, 0, 0,
        ]
    }
}
