use crate::shortcut::types::InsertPart;
use crate::ErrorContext;
use tauri::{AppHandle, Emitter, Runtime};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ClipboardRestoreOutcome {
    Restored,
    SkippedExternalChange,
    NotNeeded,
}

trait ClipboardBackend {
    type Snapshot;

    fn revision(&mut self) -> Result<u64, String>;
    fn capture(&mut self) -> Result<Self::Snapshot, String>;
    fn write_if_owned(
        &mut self,
        part: &InsertPart,
        expected_revision: u64,
    ) -> ClipboardWriteOutcome;
    fn restore_if_owned(
        &mut self,
        snapshot: &mut Self::Snapshot,
        expected_revision: u64,
    ) -> Result<ClipboardRestoreOutcome, String>;
}

enum ClipboardWriteOutcome {
    Written { revision: u64 },
    FailedWithoutChange(String),
    FailedAfterChange { revision: u64, error: String },
    OwnershipLost,
    OwnershipUnknown(String),
}

struct NativeClipboardBackend;

impl ClipboardBackend for NativeClipboardBackend {
    type Snapshot = super::clipboard_snapshot::ClipboardSnapshot;

    fn revision(&mut self) -> Result<u64, String> {
        native_clipboard_revision()
    }

    fn capture(&mut self) -> Result<Self::Snapshot, String> {
        super::clipboard_snapshot::ClipboardSnapshot::capture()
    }

    fn write_if_owned(
        &mut self,
        part: &InsertPart,
        expected_revision: u64,
    ) -> ClipboardWriteOutcome {
        write_insert_part_if_owned(part, expected_revision)
    }

    fn restore_if_owned(
        &mut self,
        snapshot: &mut Self::Snapshot,
        expected_revision: u64,
    ) -> Result<ClipboardRestoreOutcome, String> {
        snapshot
            .restore_if_owned(expected_revision)
            .map(|restored| {
                if restored {
                    ClipboardRestoreOutcome::Restored
                } else {
                    ClipboardRestoreOutcome::SkippedExternalChange
                }
            })
    }
}

struct ClipboardTransaction<B: ClipboardBackend> {
    backend: B,
    snapshot: Option<B::Snapshot>,
    expected_revision: Option<u64>,
    restore_required: bool,
}

impl<B: ClipboardBackend> ClipboardTransaction<B> {
    fn begin(mut backend: B) -> Result<Self, String> {
        const MAX_CAPTURE_ATTEMPTS: usize = 3;

        for _ in 0..MAX_CAPTURE_ATTEMPTS {
            let before = backend.revision()?;
            let snapshot = backend.capture()?;
            let after = backend.revision()?;
            if before == after {
                return Ok(Self {
                    backend,
                    snapshot: Some(snapshot),
                    expected_revision: Some(after),
                    restore_required: false,
                });
            }
        }

        Err("Clipboard changed repeatedly while preserving its original contents".to_string())
    }

    fn write(&mut self, part: &InsertPart) -> Result<(), String> {
        if self.snapshot.is_none() {
            return Err("Clipboard transaction is already complete".to_string());
        }

        let expected_revision = self.expected_revision.ok_or_else(|| {
            "Clipboard ownership could not be verified before writing insert content".to_string()
        })?;
        match self.backend.write_if_owned(part, expected_revision) {
            ClipboardWriteOutcome::Written { revision } => {
                self.expected_revision = Some(revision);
                self.restore_required = true;
                Ok(())
            }
            ClipboardWriteOutcome::FailedWithoutChange(error) => Err(error),
            ClipboardWriteOutcome::FailedAfterChange { revision, error } => {
                self.expected_revision = Some(revision);
                self.restore_required = true;
                Err(error)
            }
            ClipboardWriteOutcome::OwnershipLost => {
                self.snapshot.take();
                self.restore_required = false;
                Err("Clipboard changed outside PressInsert during insert; preserving the newer clipboard contents".to_string())
            }
            ClipboardWriteOutcome::OwnershipUnknown(error) => {
                self.expected_revision = None;
                self.restore_required = true;
                Err(error)
            }
        }
    }

    fn verify_ownership(&mut self) -> Result<(), String> {
        if self.snapshot.is_none() {
            return Err("Clipboard transaction is already complete".to_string());
        }

        let expected_revision = self.expected_revision.ok_or_else(|| {
            "Clipboard ownership could not be verified after writing insert content".to_string()
        })?;
        let current_revision = self.backend.revision()?;
        if current_revision == expected_revision {
            return Ok(());
        }

        self.snapshot.take();
        self.restore_required = false;
        Err("Clipboard changed outside PressInsert before paste; preserving the newer clipboard contents".to_string())
    }

    fn restore(&mut self) -> Result<ClipboardRestoreOutcome, String> {
        if self.snapshot.is_none() {
            return Ok(ClipboardRestoreOutcome::NotNeeded);
        }
        if !self.restore_required {
            self.snapshot.take();
            return Ok(ClipboardRestoreOutcome::NotNeeded);
        }

        let mut snapshot = self
            .snapshot
            .take()
            .expect("snapshot presence checked above");
        self.restore_required = false;

        let expected_revision = self.expected_revision.ok_or_else(|| {
            "Cannot safely restore the original clipboard because clipboard ownership is unknown"
                .to_string()
        })?;
        self.backend
            .restore_if_owned(&mut snapshot, expected_revision)
    }
}

impl<B: ClipboardBackend> Drop for ClipboardTransaction<B> {
    fn drop(&mut self) {
        let _ = self.restore();
    }
}

#[cfg(target_os = "macos")]
fn native_clipboard_revision() -> Result<u64, String> {
    crate::clipboard::manager::platform_clipboard_revision()
        .ok_or_else(|| "macOS pasteboard returned an invalid change count".to_string())
}

#[cfg(windows)]
fn native_clipboard_revision() -> Result<u64, String> {
    crate::clipboard::manager::platform_clipboard_revision()
        .ok_or_else(|| "Windows clipboard sequence number is unavailable".to_string())
}

#[cfg(not(any(windows, target_os = "macos")))]
fn native_clipboard_revision() -> Result<u64, String> {
    Err("Clipboard revision tracking is unsupported on this platform".to_string())
}

#[cfg(target_os = "macos")]
fn write_insert_part_if_owned(part: &InsertPart, expected_revision: u64) -> ClipboardWriteOutcome {
    use cocoa::base::{id, nil, BOOL, YES};
    use cocoa::foundation::{NSAutoreleasePool, NSString};
    use objc::{class, msg_send, sel, sel_impl};

    let canonical_file_path = match part {
        InsertPart::Text(_) => None,
        InsertPart::FilePath(file_path) => match canonicalize_insert_file_path(file_path) {
            Ok(path) => Some(path),
            Err(error) => return ClipboardWriteOutcome::FailedWithoutChange(error),
        },
    };

    unsafe {
        let pool = NSAutoreleasePool::new(nil);
        let pasteboard: id = msg_send![class!(NSPasteboard), generalPasteboard];
        if pasteboard == nil {
            pool.drain();
            return ClipboardWriteOutcome::FailedWithoutChange(
                "macOS general pasteboard is unavailable".to_string(),
            );
        }

        let current: i64 = msg_send![pasteboard, changeCount];
        if u64::try_from(current).ok() != Some(expected_revision) {
            pool.drain();
            return ClipboardWriteOutcome::OwnershipLost;
        }

        let objects: id = match (part, canonical_file_path.as_ref()) {
            (InsertPart::Text(text), _) => {
                let value = NSString::alloc(nil).init_str(text);
                let objects: id = msg_send![class!(NSArray), arrayWithObject: value];
                let _: () = msg_send![value, release];
                objects
            }
            (InsertPart::FilePath(_), Some(path)) => {
                let Some(path) = path.to_str() else {
                    pool.drain();
                    return ClipboardWriteOutcome::FailedWithoutChange(
                        "File path is not valid UTF-8".to_string(),
                    );
                };
                let value = NSString::alloc(nil).init_str(path);
                let url: id = msg_send![class!(NSURL), fileURLWithPath: value];
                let objects: id = msg_send![class!(NSArray), arrayWithObject: url];
                let _: () = msg_send![value, release];
                objects
            }
            (InsertPart::FilePath(_), None) => unreachable!("file path validated above"),
        };

        // NSPasteboard has no public lock/CAS primitive. Treat clearContents'
        // returned changeCount as the ownership receipt for this exact write,
        // then reject any later count instead of adopting a post-write sample.
        let receipt: i64 = msg_send![pasteboard, clearContents];
        let Ok(receipt) = u64::try_from(receipt) else {
            pool.drain();
            return ClipboardWriteOutcome::OwnershipUnknown(
                "Content may have been written but macOS pasteboard returned an invalid ownership receipt"
                .to_string(),
            );
        };
        if expected_revision.checked_add(1) != Some(receipt) {
            pool.drain();
            return ClipboardWriteOutcome::OwnershipUnknown(
                "The macOS pasteboard changed while PressInsert was claiming it; insert content was not written"
                    .to_string(),
            );
        }
        let written: BOOL = msg_send![pasteboard, writeObjects: objects];
        if written != YES {
            pool.drain();
            return ClipboardWriteOutcome::FailedAfterChange {
                revision: receipt,
                error: "Failed to write insert content to the macOS pasteboard".to_string(),
            };
        }

        let current: i64 = msg_send![pasteboard, changeCount];
        let current = u64::try_from(current).ok();
        pool.drain();
        match current {
            Some(current) if current == receipt => {
                ClipboardWriteOutcome::Written { revision: receipt }
            }
            Some(_) => ClipboardWriteOutcome::OwnershipLost,
            None => ClipboardWriteOutcome::OwnershipUnknown(
                "Content was written but macOS pasteboard ownership could not be verified"
                    .to_string(),
            ),
        }
    }
}

#[cfg(windows)]
fn write_insert_part_if_owned(part: &InsertPart, expected_revision: u64) -> ClipboardWriteOutcome {
    let canonical_file_path = match part {
        InsertPart::Text(_) => None,
        InsertPart::FilePath(file_path) => match canonicalize_insert_file_path(file_path) {
            Ok(path) => Some(path.to_string_lossy().into_owned()),
            Err(error) => return ClipboardWriteOutcome::FailedWithoutChange(error),
        },
    };

    let _clipboard = match clipboard_win::Clipboard::new_attempts(10) {
        Ok(clipboard) => clipboard,
        Err(error) => {
            return ClipboardWriteOutcome::FailedWithoutChange(format!(
                "Failed to open Windows clipboard: {error}"
            ));
        }
    };
    let current = clipboard_win::raw::seq_num().map(|revision| u64::from(revision.get()));
    if current != Some(expected_revision) {
        return ClipboardWriteOutcome::OwnershipLost;
    }

    let write_result = match (part, canonical_file_path.as_deref()) {
        (InsertPart::Text(text), _) => {
            clipboard_win::raw::set_string_with(text, clipboard_win::options::DoClear)
                .context("Failed to set clipboard text")
        }
        (InsertPart::FilePath(_), Some(path)) => {
            clipboard_win::raw::set_file_list_with(&[path], clipboard_win::options::DoClear)
                .context("Failed to set CF_HDROP clipboard data")
        }
        (InsertPart::FilePath(_), None) => unreachable!("file path validated above"),
    };
    let receipt = clipboard_win::raw::seq_num().map(|revision| u64::from(revision.get()));

    match (write_result, receipt) {
        (Ok(()), Some(revision)) if revision != expected_revision => {
            ClipboardWriteOutcome::Written { revision }
        }
        (Err(error), Some(revision)) if revision != expected_revision => {
            ClipboardWriteOutcome::FailedAfterChange { revision, error }
        }
        (Err(error), Some(_)) => ClipboardWriteOutcome::FailedWithoutChange(error),
        (Ok(()), Some(_)) => ClipboardWriteOutcome::OwnershipUnknown(
            "Content was written but the Windows clipboard sequence number did not advance"
                .to_string(),
        ),
        (Ok(()), None) => ClipboardWriteOutcome::OwnershipUnknown(
            "Content was written but Windows clipboard ownership could not be verified".to_string(),
        ),
        (Err(error), None) => ClipboardWriteOutcome::OwnershipUnknown(format!(
            "{error}; Windows clipboard ownership could not be verified"
        )),
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
fn write_insert_part_if_owned(
    _part: &InsertPart,
    _expected_revision: u64,
) -> ClipboardWriteOutcome {
    ClipboardWriteOutcome::OwnershipUnknown(
        "Clipboard revision tracking is unsupported on this platform".to_string(),
    )
}

fn canonicalize_insert_file_path(file_path: &str) -> Result<std::path::PathBuf, String> {
    if file_path.trim().is_empty() {
        return Err("File path is empty".to_string());
    }

    let path = std::path::Path::new(file_path);
    if !path.exists() {
        return Err(format!("File not found: {}", file_path));
    }
    std::fs::canonicalize(path).context("Failed to resolve file path")
}

#[cfg(all(test, windows))]
pub(crate) fn copy_file_path_to_file_list_clipboard_windows(file_path: &str) -> Result<(), String> {
    let canonical_path = canonicalize_insert_file_path(file_path)?;
    let canonical = canonical_path.to_string_lossy().to_string();
    let file_list = [canonical.as_str()];

    let _clipboard =
        clipboard_win::Clipboard::new_attempts(10).context("Failed to open Windows clipboard")?;

    clipboard_win::raw::set_file_list_with(&file_list, clipboard_win::options::DoClear)
        .context("Failed to set CF_HDROP clipboard data")?;

    Ok(())
}

pub(crate) fn is_text_clipboard_ready(expected_text: &str) -> bool {
    if expected_text.is_empty() {
        return false;
    }

    match arboard::Clipboard::new() {
        Ok(mut clipboard) => match clipboard.get_text() {
            Ok(current_text) => current_text == expected_text,
            Err(_) => false,
        },
        Err(_) => false,
    }
}

#[cfg(windows)]
pub(crate) fn is_file_list_clipboard_ready() -> bool {
    use clipboard_win::{raw, Clipboard};

    if Clipboard::new_attempts(3).is_err() {
        return false;
    }

    raw::is_format_avail(clipboard_win::formats::CF_HDROP)
}

#[cfg(target_os = "macos")]
pub(crate) fn is_file_list_clipboard_ready() -> bool {
    use cocoa::base::{id, nil, BOOL, YES};
    use objc::{class, msg_send, sel, sel_impl};

    unsafe {
        let pasteboard: id = msg_send![class!(NSPasteboard), generalPasteboard];
        if pasteboard == nil {
            return false;
        }

        let nsurl_class: id = msg_send![class!(NSURL), class];
        let classes: id = msg_send![class!(NSArray), arrayWithObject: nsurl_class];
        let options: id = msg_send![class!(NSDictionary), dictionary];

        let result: BOOL = msg_send![pasteboard, canReadObjectForClasses: classes options: options];
        result == YES
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
pub(crate) fn is_file_list_clipboard_ready() -> bool {
    true
}

pub(crate) fn is_clipboard_ready_for_insert_part(part: &InsertPart) -> bool {
    match part {
        InsertPart::Text(text) => is_text_clipboard_ready(text),
        InsertPart::FilePath(_) => is_file_list_clipboard_ready(),
    }
}

pub(crate) async fn wait_for_insert_part_clipboard_ready(
    part: &InsertPart,
    thresholds: crate::shortcut::types::InsertFlowThresholds,
) -> bool {
    wait_for_condition_with_poll(
        thresholds.clipboard_ready_timeout_ms,
        thresholds.clipboard_poll_interval_ms,
        || is_clipboard_ready_for_insert_part(part),
    )
    .await
}

async fn wait_for_condition_with_poll(
    timeout_ms: u64,
    poll_interval_ms: u64,
    mut condition: impl FnMut() -> bool,
) -> bool {
    if condition() {
        return true;
    }

    let started_at = std::time::Instant::now();
    let timeout = std::time::Duration::from_millis(timeout_ms);
    let poll = std::time::Duration::from_millis(poll_interval_ms.max(5));

    while started_at.elapsed() < timeout {
        tokio::time::sleep(poll).await;
        if condition() {
            return true;
        }
    }

    false
}

pub struct ClipboardMonitoringPauseGuard<R: Runtime> {
    resume_needed: bool,
    log_prefix: String,
    app_handle: AppHandle<R>,
    clipboard: ClipboardTransaction<NativeClipboardBackend>,
}

impl<R: Runtime> ClipboardMonitoringPauseGuard<R> {
    pub(crate) fn pause(app_handle: &AppHandle<R>, log_prefix: &str) -> Result<Self, String> {
        use tauri::Manager;
        let mut resume_needed = false;

        let clipboard = ClipboardTransaction::begin(NativeClipboardBackend).map_err(|error| {
            tracing::warn!(
                context = log_prefix,
                error = %error,
                "Failed to snapshot original clipboard"
            );
            format!("Failed to preserve original clipboard: {error}")
        })?;

        if let Some(manager) = app_handle.try_state::<crate::clipboard::ClipboardManager>() {
            match manager.pause_if_running() {
                Ok(was_running) => {
                    resume_needed = was_running;
                    if was_running {
                        tracing::debug!(context = log_prefix, "Clipboard monitoring paused");
                    }
                }
                Err(error) => {
                    tracing::error!(context = log_prefix, error = %error, "Failed to pause clipboard monitoring");
                    return Err(format!("Failed to pause clipboard monitoring: {error}"));
                }
            }
        } else {
            tracing::warn!(
                context = log_prefix,
                "Clipboard manager unavailable while pausing monitor"
            );
        }

        Ok(Self {
            resume_needed,
            log_prefix: log_prefix.to_string(),
            app_handle: app_handle.clone(),
            clipboard,
        })
    }

    pub(crate) fn write_insert_part(&mut self, part: &InsertPart) -> Result<(), String> {
        self.clipboard.write(part)
    }

    pub(crate) fn verify_insert_part_ownership(&mut self) -> Result<(), String> {
        self.clipboard.verify_ownership()
    }

    /// Restore the clipboard to its state before `pause()` was called.
    ///
    pub fn restore_clipboard(&mut self) -> Result<(), String> {
        match self.clipboard.restore() {
            Ok(ClipboardRestoreOutcome::Restored) => {
                tracing::debug!(
                    context = %self.log_prefix,
                    "Restored original clipboard formats"
                );
                Ok(())
            }
            Ok(ClipboardRestoreOutcome::SkippedExternalChange) => {
                tracing::info!(
                    context = %self.log_prefix,
                    "Skipped clipboard restore because newer external contents were detected"
                );
                Ok(())
            }
            Ok(ClipboardRestoreOutcome::NotNeeded) => Ok(()),
            Err(error) => {
                tracing::error!(
                    context = %self.log_prefix,
                    error = %error,
                    "Failed to restore original clipboard"
                );
                Err(format!(
                    "Failed to restore original clipboard; the clipboard may still contain inserted content: {error}"
                ))
            }
        }
    }

    /// Restore the original clipboard after the target consumes the synthetic
    /// paste event.
    pub async fn restore_clipboard_after_paste(&mut self, delay_ms: u64) -> Result<(), String> {
        tokio::time::sleep(tokio::time::Duration::from_millis(delay_ms)).await;
        self.restore_clipboard()
    }
}

impl<R: Runtime> Drop for ClipboardMonitoringPauseGuard<R> {
    fn drop(&mut self) {
        use tauri::Manager;
        if let Err(error) = self.restore_clipboard() {
            emit_clipboard_restore_failed_event(&self.app_handle, error);
        }

        if !self.resume_needed {
            return;
        }

        if let Some(manager) = self
            .app_handle
            .try_state::<crate::clipboard::ClipboardManager>()
        {
            manager.sync_last_hash_with_clipboard();

            if let Err(error) = manager.start() {
                tracing::error!(context = %self.log_prefix, error = %error, "Failed to resume clipboard monitoring");
            } else {
                tracing::debug!(context = %self.log_prefix, "Clipboard monitoring resumed");
            }
        } else {
            tracing::warn!(context = %self.log_prefix, "Clipboard manager unavailable while resuming monitor");
        }
    }
}

pub fn emit_clipboard_restore_failed_event<R: Runtime>(app_handle: &AppHandle<R>, message: String) {
    tracing::error!(error = %message, "Clipboard restore failed during insert cleanup");
    if let Err(error) = app_handle.emit(crate::events::CLIPBOARD_RESTORE_FAILED, message) {
        tracing::error!(
            event = crate::events::CLIPBOARD_RESTORE_FAILED,
            error = %error,
            "Failed to emit clipboard restore failure event"
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::rc::Rc;

    #[derive(Debug)]
    struct FakeClipboardState {
        content: String,
        revision: u64,
        fail_restore: bool,
        fail_revision_at_or_after: Option<u64>,
        external_after_write: Option<String>,
        external_before_restore: Option<String>,
    }

    #[derive(Clone)]
    struct FakeClipboardBackend {
        state: Rc<RefCell<FakeClipboardState>>,
    }

    impl ClipboardBackend for FakeClipboardBackend {
        type Snapshot = String;

        fn capture(&mut self) -> Result<Self::Snapshot, String> {
            Ok(self.state.borrow().content.clone())
        }

        fn write_if_owned(
            &mut self,
            part: &InsertPart,
            expected_revision: u64,
        ) -> ClipboardWriteOutcome {
            let InsertPart::Text(text) = part else {
                return ClipboardWriteOutcome::FailedWithoutChange(
                    "fake clipboard only supports text".to_string(),
                );
            };
            let mut state = self.state.borrow_mut();
            if state.revision != expected_revision {
                return ClipboardWriteOutcome::OwnershipLost;
            }
            state.content = text.clone();
            state.revision += 1;
            let revision = state.revision;
            if let Some(external_content) = state.external_after_write.take() {
                state.content = external_content;
                state.revision += 1;
            }
            if state
                .fail_revision_at_or_after
                .is_some_and(|threshold| state.revision >= threshold)
            {
                return ClipboardWriteOutcome::OwnershipUnknown(
                    "Content was written but clipboard ownership could not be verified: revision unavailable"
                        .to_string(),
                );
            }
            ClipboardWriteOutcome::Written { revision }
        }

        fn revision(&mut self) -> Result<u64, String> {
            let state = self.state.borrow();
            if state
                .fail_revision_at_or_after
                .is_some_and(|threshold| state.revision >= threshold)
            {
                return Err("revision unavailable".to_string());
            }
            Ok(state.revision)
        }

        fn restore_if_owned(
            &mut self,
            snapshot: &mut Self::Snapshot,
            expected_revision: u64,
        ) -> Result<ClipboardRestoreOutcome, String> {
            let mut state = self.state.borrow_mut();
            if let Some(external_content) = state.external_before_restore.take() {
                state.content = external_content;
                state.revision += 1;
            }
            if state.revision != expected_revision {
                return Ok(ClipboardRestoreOutcome::SkippedExternalChange);
            }
            if state.fail_restore {
                return Err("restore unavailable".to_string());
            }
            state.content = snapshot.clone();
            state.revision += 1;
            Ok(ClipboardRestoreOutcome::Restored)
        }
    }

    #[test]
    fn failed_insert_restores_original_clipboard_when_transaction_drops() {
        let state = Rc::new(RefCell::new(FakeClipboardState {
            content: "original".to_string(),
            revision: 1,
            fail_restore: false,
            fail_revision_at_or_after: None,
            external_after_write: None,
            external_before_restore: None,
        }));

        {
            let backend = FakeClipboardBackend {
                state: Rc::clone(&state),
            };
            let mut transaction = ClipboardTransaction::begin(backend).expect("capture clipboard");
            transaction
                .write(&InsertPart::Text("synthetic".to_string()))
                .expect("write synthetic content");
            assert_eq!(state.borrow().content, "synthetic");
        }

        assert_eq!(state.borrow().content, "original");
    }

    #[test]
    fn external_clipboard_change_is_not_overwritten_when_transaction_drops() {
        let state = Rc::new(RefCell::new(FakeClipboardState {
            content: "original".to_string(),
            revision: 1,
            fail_restore: false,
            fail_revision_at_or_after: None,
            external_after_write: None,
            external_before_restore: None,
        }));

        {
            let backend = FakeClipboardBackend {
                state: Rc::clone(&state),
            };
            let mut transaction = ClipboardTransaction::begin(backend).expect("capture clipboard");
            transaction
                .write(&InsertPart::Text("synthetic".to_string()))
                .expect("write synthetic content");

            let mut external = state.borrow_mut();
            external.content = "user copied this".to_string();
            external.revision += 1;
        }

        assert_eq!(state.borrow().content, "user copied this");
    }

    #[test]
    fn external_clipboard_change_aborts_before_paste_and_preserves_new_contents() {
        let state = Rc::new(RefCell::new(FakeClipboardState {
            content: "original".to_string(),
            revision: 1,
            fail_restore: false,
            fail_revision_at_or_after: None,
            external_after_write: None,
            external_before_restore: None,
        }));
        let backend = FakeClipboardBackend {
            state: Rc::clone(&state),
        };
        let mut transaction = ClipboardTransaction::begin(backend).expect("capture clipboard");
        transaction
            .write(&InsertPart::Text("synthetic".to_string()))
            .expect("write synthetic content");

        {
            let mut external = state.borrow_mut();
            external.content = "user copied this".to_string();
            external.revision += 1;
        }

        let error = transaction
            .verify_ownership()
            .expect_err("newer external clipboard contents must abort paste");
        assert!(error.contains("changed outside PressInsert"));
        drop(transaction);
        assert_eq!(state.borrow().content, "user copied this");
    }

    #[test]
    fn restore_failure_is_returned_after_insert_content_was_written() {
        let state = Rc::new(RefCell::new(FakeClipboardState {
            content: "original".to_string(),
            revision: 1,
            fail_restore: true,
            fail_revision_at_or_after: None,
            external_after_write: None,
            external_before_restore: None,
        }));
        let backend = FakeClipboardBackend {
            state: Rc::clone(&state),
        };
        let mut transaction = ClipboardTransaction::begin(backend).expect("capture clipboard");
        transaction
            .write(&InsertPart::Text("synthetic".to_string()))
            .expect("write synthetic content");

        let error = transaction
            .restore()
            .expect_err("restore failure must be observable by the caller");
        assert_eq!(error, "restore unavailable");
        assert_eq!(state.borrow().content, "synthetic");
    }

    #[test]
    fn unknown_ownership_does_not_blindly_restore_original_clipboard() {
        let state = Rc::new(RefCell::new(FakeClipboardState {
            content: "original".to_string(),
            revision: 1,
            fail_restore: false,
            fail_revision_at_or_after: Some(2),
            external_after_write: None,
            external_before_restore: None,
        }));
        let backend = FakeClipboardBackend {
            state: Rc::clone(&state),
        };
        let mut transaction = ClipboardTransaction::begin(backend).expect("capture clipboard");

        let write_error = transaction
            .write(&InsertPart::Text("synthetic".to_string()))
            .expect_err("post-write ownership check must fail");
        assert!(write_error.contains("ownership could not be verified"));

        transaction
            .restore()
            .expect_err("unknown ownership must prevent blind restore");
        assert_eq!(state.borrow().content, "synthetic");
    }

    #[test]
    fn external_change_during_write_is_not_adopted_as_transaction_ownership() {
        let state = Rc::new(RefCell::new(FakeClipboardState {
            content: "original".to_string(),
            revision: 1,
            fail_restore: false,
            fail_revision_at_or_after: None,
            external_after_write: Some("user copied during write".to_string()),
            external_before_restore: None,
        }));
        let backend = FakeClipboardBackend {
            state: Rc::clone(&state),
        };
        let mut transaction = ClipboardTransaction::begin(backend).expect("capture clipboard");

        transaction
            .write(&InsertPart::Text("synthetic".to_string()))
            .expect("write synthetic content");
        transaction
            .verify_ownership()
            .expect_err("external write must not become PressInsert ownership");
        drop(transaction);

        assert_eq!(state.borrow().content, "user copied during write");
    }

    #[test]
    fn external_change_at_restore_boundary_is_not_overwritten() {
        let state = Rc::new(RefCell::new(FakeClipboardState {
            content: "original".to_string(),
            revision: 1,
            fail_restore: false,
            fail_revision_at_or_after: None,
            external_after_write: None,
            external_before_restore: Some("user copied at restore".to_string()),
        }));
        let backend = FakeClipboardBackend {
            state: Rc::clone(&state),
        };
        let mut transaction = ClipboardTransaction::begin(backend).expect("capture clipboard");
        transaction
            .write(&InsertPart::Text("synthetic".to_string()))
            .expect("write synthetic content");

        assert_eq!(
            transaction
                .restore()
                .expect("conditionally restore clipboard"),
            ClipboardRestoreOutcome::SkippedExternalChange
        );
        assert_eq!(state.borrow().content, "user copied at restore");
    }

    #[test]
    fn multi_part_failure_restores_the_clipboard_from_before_the_first_part() {
        let state = Rc::new(RefCell::new(FakeClipboardState {
            content: "original".to_string(),
            revision: 1,
            fail_restore: false,
            fail_revision_at_or_after: None,
            external_after_write: None,
            external_before_restore: None,
        }));

        {
            let backend = FakeClipboardBackend {
                state: Rc::clone(&state),
            };
            let mut transaction = ClipboardTransaction::begin(backend).expect("capture clipboard");
            transaction
                .write(&InsertPart::Text("first".to_string()))
                .expect("write first part");
            transaction
                .write(&InsertPart::Text("second".to_string()))
                .expect("write second part");
        }

        assert_eq!(state.borrow().content, "original");
    }

    #[test]
    fn explicit_restore_is_not_repeated_when_transaction_drops() {
        let state = Rc::new(RefCell::new(FakeClipboardState {
            content: "original".to_string(),
            revision: 1,
            fail_restore: false,
            fail_revision_at_or_after: None,
            external_after_write: None,
            external_before_restore: None,
        }));
        let backend = FakeClipboardBackend {
            state: Rc::clone(&state),
        };
        let mut transaction = ClipboardTransaction::begin(backend).expect("capture clipboard");
        transaction
            .write(&InsertPart::Text("synthetic".to_string()))
            .expect("write synthetic content");
        assert_eq!(
            transaction.restore().expect("restore original clipboard"),
            ClipboardRestoreOutcome::Restored
        );

        {
            let mut external = state.borrow_mut();
            external.content = "user copied after restore".to_string();
            external.revision += 1;
        }
        drop(transaction);

        assert_eq!(state.borrow().content, "user copied after restore");
    }

    // -------------------------------------------------------------------
    // File payload validation — error paths
    // -------------------------------------------------------------------

    #[test]
    fn insert_file_path_rejects_empty_value() {
        let error = canonicalize_insert_file_path("").expect_err("empty file path should fail");
        assert!(error.contains("path is empty"));
    }

    #[test]
    fn insert_file_path_rejects_nonexistent_file() {
        let error = canonicalize_insert_file_path("/nonexistent/file.mp4")
            .expect_err("missing file should fail");
        assert!(error.contains("not found"));
    }

    // -------------------------------------------------------------------
    // is_text_clipboard_ready
    // -------------------------------------------------------------------

    #[test]
    fn is_text_clipboard_ready_returns_false_for_empty_text() {
        // Empty expected text should always return false
        assert!(!is_text_clipboard_ready(""));
    }
}
