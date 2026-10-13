use super::*;
use crate::insert_session::ForegroundWindowInfo;
use crate::shortcut::clipboard_ops::{
    ClipboardBackend, ClipboardRestoreOutcome, ClipboardWriteOutcome,
};
use crate::shortcut::foreground::InsertTarget;
use std::cell::RefCell;
use std::collections::VecDeque;
use std::rc::Rc;
use tauri::Manager;

#[derive(Debug)]
enum TestWriteFailure {
    BeforeChange(String),
}

#[derive(Debug)]
struct TestClipboardState {
    content: String,
    revision: u64,
    restore_calls: usize,
    restore_error: Option<String>,
    write_failure: Option<TestWriteFailure>,
    capture_error: Option<String>,
    revision_error: Option<String>,
    written_parts: Vec<String>,
}

impl Default for TestClipboardState {
    fn default() -> Self {
        Self {
            content: "original".to_string(),
            revision: 1,
            restore_calls: 0,
            restore_error: None,
            write_failure: None,
            capture_error: None,
            revision_error: None,
            written_parts: Vec::new(),
        }
    }
}

struct TestClipboardBackend(Rc<RefCell<TestClipboardState>>);

impl ClipboardBackend for TestClipboardBackend {
    type Snapshot = String;

    fn revision(&mut self) -> Result<u64, String> {
        let state = self.0.borrow();
        match &state.revision_error {
            Some(error) => Err(error.clone()),
            None => Ok(state.revision),
        }
    }

    fn capture(&mut self) -> Result<Self::Snapshot, String> {
        let state = self.0.borrow();
        match &state.capture_error {
            Some(error) => Err(error.clone()),
            None => Ok(state.content.clone()),
        }
    }

    fn write_if_owned(
        &mut self,
        part: &InsertPart,
        expected_revision: u64,
    ) -> ClipboardWriteOutcome {
        let mut state = self.0.borrow_mut();
        assert_eq!(state.revision, expected_revision);
        if let Some(TestWriteFailure::BeforeChange(error)) = state.write_failure.take() {
            return ClipboardWriteOutcome::FailedWithoutChange(error);
        }
        state.content = match part {
            InsertPart::Text(text) | InsertPart::FilePath(text) => text.clone(),
        };
        let written = state.content.clone();
        state.written_parts.push(written);
        state.revision += 1;
        ClipboardWriteOutcome::Written {
            revision: state.revision,
        }
    }

    fn restore_if_owned(
        &mut self,
        snapshot: &mut Self::Snapshot,
        expected_revision: u64,
    ) -> Result<ClipboardRestoreOutcome, String> {
        let mut state = self.0.borrow_mut();
        assert_eq!(state.revision, expected_revision);
        state.restore_calls += 1;
        if let Some(error) = state.restore_error.take() {
            return Err(error);
        }
        state.content = snapshot.clone();
        state.revision += 1;
        Ok(ClipboardRestoreOutcome::Restored)
    }
}

#[derive(Default)]
struct TestPlatformState {
    delays: Vec<u64>,
    paste_calls: usize,
    paste_modes: Vec<PasteHotkeyMode>,
}

struct TestPlatform {
    state: Rc<RefCell<TestPlatformState>>,
    clipboard_ready: bool,
    focus_confirmed: bool,
    paste_results: VecDeque<Result<(), String>>,
}

impl TestPlatform {
    fn succeeding(state: Rc<RefCell<TestPlatformState>>) -> Self {
        Self {
            state,
            clipboard_ready: true,
            focus_confirmed: true,
            paste_results: VecDeque::new(),
        }
    }
}

impl InsertExecutionPlatform for TestPlatform {
    async fn wait_for_clipboard_ready(
        &mut self,
        _part: &InsertPart,
        _thresholds: InsertFlowThresholds,
    ) -> bool {
        self.clipboard_ready
    }

    async fn wait_for_focus_stability(
        &mut self,
        _target: &InsertTarget,
        _part_is_file: bool,
        _thresholds: InsertFlowThresholds,
        _timeout_log: &str,
    ) {
    }

    async fn ensure_target_focus(
        &mut self,
        _target: &InsertTarget,
        _log_prefix: &str,
        _part_index: usize,
    ) -> bool {
        self.focus_confirmed
    }

    fn simulate_paste(&mut self, mode: PasteHotkeyMode) -> Result<(), String> {
        let mut state = self.state.borrow_mut();
        state.paste_calls += 1;
        state.paste_modes.push(mode);
        self.paste_results.pop_front().unwrap_or(Ok(()))
    }

    async fn delay(&mut self, delay_ms: u64) {
        self.state.borrow_mut().delays.push(delay_ms);
    }
}

#[derive(Default)]
struct TestLifecycleState {
    prepare_calls: usize,
    finalize_delays: Vec<u64>,
}

struct TestLifecycle {
    state: Rc<RefCell<TestLifecycleState>>,
    prepare_error: Option<InsertSequenceError>,
}

impl TestLifecycle {
    fn succeeding(state: Rc<RefCell<TestLifecycleState>>) -> Self {
        Self {
            state,
            prepare_error: None,
        }
    }
}

impl InsertExecutionLifecycle for TestLifecycle {
    async fn prepare(&mut self) -> Result<(), InsertSequenceError> {
        self.state.borrow_mut().prepare_calls += 1;
        match self.prepare_error.take() {
            Some(error) => Err(error),
            None => Ok(()),
        }
    }

    async fn finalize(self, delay_ms: u64) {
        self.state.borrow_mut().finalize_delays.push(delay_ms);
    }
}

fn target_application() -> ForegroundWindowInfo {
    ForegroundWindowInfo {
        window_title: Some("Target".to_string()),
        process_name: Some("PID: 424242".to_string()),
        window_handle: Some("0x1234".to_string()),
        focus_handle: Some("target-focus".to_string()),
    }
}

async fn execute_test_transaction(
    clipboard_state: Rc<RefCell<TestClipboardState>>,
    platform: &mut TestPlatform,
    lifecycle: TestLifecycle,
    parts: &[InsertPart],
) -> Result<(), InsertTransactionError> {
    let app = tauri::test::mock_app();
    let target_application = target_application();
    let target = InsertTarget::resolve_with(Some(&target_application), |_| Ok(false)).unwrap();
    execute_insert_transaction_with_adapters(
        app.app_handle(),
        TestClipboardBackend(clipboard_state),
        platform,
        lifecycle,
        InsertTransactionRequest {
            sequence_parts: parts,
            target: &target,
            log_prefix: "[test]",
            error_part_label: "test part",
            separator: "",
            sentence_end: "",
        },
    )
    .await
}

#[tokio::test]
async fn frozen_target_controls_template_text_and_paste_mode() {
    use crate::insert_types::InsertPartInput;
    use crate::shortcut::types::prepare_multi_token_insert_parts;
    use std::cell::Cell;
    use std::collections::HashMap;

    for terminal in [true, false] {
        let classifications = Cell::new(0);
        let mut application = target_application();
        let target = InsertTarget::resolve_with(Some(&application), |handle| {
            assert_eq!(handle, "0x1234");
            classifications.set(classifications.get() + 1);
            Ok(terminal)
        })
        .unwrap();
        application.window_handle = Some("0x9999".to_string());
        let values = crate::template::sanitize_template_values(
            &HashMap::from([("value".to_string(), "first\nsecond\tthird".to_string())]),
            target.is_terminal(),
        );
        let parts = prepare_multi_token_insert_parts(
            vec![InsertPartInput {
                kind: "text".to_string(),
                text: Some("{{value}}".to_string()),
                file_path: None,
            }],
            &values,
        )
        .unwrap();
        let clipboard_state = Rc::new(RefCell::new(TestClipboardState::default()));
        let platform_state = Rc::new(RefCell::new(TestPlatformState::default()));
        let lifecycle_state = Rc::new(RefCell::new(TestLifecycleState::default()));
        let mut platform = TestPlatform::succeeding(Rc::clone(&platform_state));
        let app = tauri::test::mock_app();

        execute_insert_transaction_with_adapters(
            app.app_handle(),
            TestClipboardBackend(Rc::clone(&clipboard_state)),
            &mut platform,
            TestLifecycle::succeeding(lifecycle_state),
            InsertTransactionRequest {
                sequence_parts: &parts,
                target: &target,
                log_prefix: "[test]",
                error_part_label: "test part",
                separator: "",
                sentence_end: "",
            },
        )
        .await
        .unwrap();

        assert_eq!(classifications.get(), 1);
        assert_eq!(
            target.application().window_handle.as_deref(),
            Some("0x1234")
        );
        assert_eq!(
            clipboard_state.borrow().written_parts,
            vec![if terminal {
                "first second third"
            } else {
                "first\nsecond\tthird"
            }]
        );
        assert_eq!(
            platform_state.borrow().paste_modes,
            vec![if terminal {
                PasteHotkeyMode::CtrlShiftV
            } else {
                PasteHotkeyMode::Standard
            }]
        );
        assert_eq!(clipboard_state.borrow().content, "original");
    }
}

#[tokio::test]
async fn clipboard_acquisition_failure_leaves_window_and_clipboard_untouched() {
    for capture_failure in [true, false] {
        let clipboard_state = Rc::new(RefCell::new(TestClipboardState {
            capture_error: capture_failure.then(|| "snapshot failed".to_string()),
            revision_error: (!capture_failure).then(|| "revision failed".to_string()),
            ..TestClipboardState::default()
        }));
        let platform_state = Rc::new(RefCell::new(TestPlatformState::default()));
        let lifecycle_state = Rc::new(RefCell::new(TestLifecycleState::default()));
        let mut platform = TestPlatform::succeeding(Rc::clone(&platform_state));

        let error = execute_test_transaction(
            Rc::clone(&clipboard_state),
            &mut platform,
            TestLifecycle::succeeding(Rc::clone(&lifecycle_state)),
            &[InsertPart::Text("inserted".to_string())],
        )
        .await
        .expect_err("clipboard acquisition fails before changing the window");

        assert!(matches!(
            error.sequence_error(),
            InsertSequenceError::ClipboardCopy(_)
        ));
        assert_eq!(lifecycle_state.borrow().prepare_calls, 0);
        assert!(lifecycle_state.borrow().finalize_delays.is_empty());
        assert_eq!(platform_state.borrow().paste_calls, 0);
        assert_eq!(clipboard_state.borrow().content, "original");
        assert_eq!(clipboard_state.borrow().restore_calls, 0);
    }
}

#[tokio::test]
async fn successful_transaction_finalizes_then_restores_clipboard() {
    let clipboard_state = Rc::new(RefCell::new(TestClipboardState::default()));
    let platform_state = Rc::new(RefCell::new(TestPlatformState::default()));
    let lifecycle_state = Rc::new(RefCell::new(TestLifecycleState::default()));
    let mut platform = TestPlatform::succeeding(Rc::clone(&platform_state));

    execute_test_transaction(
        Rc::clone(&clipboard_state),
        &mut platform,
        TestLifecycle::succeeding(Rc::clone(&lifecycle_state)),
        &[InsertPart::Text("inserted".to_string())],
    )
    .await
    .expect("transaction succeeds");

    let delay = get_insert_flow_thresholds(false).post_paste_restore_delay_ms;
    assert_eq!(lifecycle_state.borrow().prepare_calls, 1);
    assert_eq!(lifecycle_state.borrow().finalize_delays, vec![delay]);
    assert_eq!(platform_state.borrow().delays, vec![delay]);
    assert_eq!(clipboard_state.borrow().content, "original");
    assert_eq!(clipboard_state.borrow().restore_calls, 1);
}

#[tokio::test]
async fn clipboard_readiness_timeout_is_advisory() {
    let clipboard_state = Rc::new(RefCell::new(TestClipboardState::default()));
    let platform_state = Rc::new(RefCell::new(TestPlatformState::default()));
    let lifecycle_state = Rc::new(RefCell::new(TestLifecycleState::default()));
    let mut platform = TestPlatform::succeeding(Rc::clone(&platform_state));
    platform.clipboard_ready = false;

    execute_test_transaction(
        Rc::clone(&clipboard_state),
        &mut platform,
        TestLifecycle::succeeding(Rc::clone(&lifecycle_state)),
        &[InsertPart::Text("inserted".to_string())],
    )
    .await
    .expect("readiness timeout remains advisory");

    assert_eq!(platform_state.borrow().paste_calls, 1);
    assert_eq!(clipboard_state.borrow().content, "original");
    assert_eq!(clipboard_state.borrow().restore_calls, 1);
}

#[tokio::test]
async fn restore_failure_after_success_is_a_cleanup_clipboard_error() {
    let clipboard_state = Rc::new(RefCell::new(TestClipboardState {
        restore_error: Some("restore failed".to_string()),
        ..TestClipboardState::default()
    }));
    let platform_state = Rc::new(RefCell::new(TestPlatformState::default()));
    let lifecycle_state = Rc::new(RefCell::new(TestLifecycleState::default()));
    let mut platform = TestPlatform::succeeding(Rc::clone(&platform_state));

    let error = execute_test_transaction(
        Rc::clone(&clipboard_state),
        &mut platform,
        TestLifecycle::succeeding(Rc::clone(&lifecycle_state)),
        &[InsertPart::Text("inserted".to_string())],
    )
    .await
    .expect_err("clipboard restore fails after a successful paste");

    assert!(matches!(
        error.sequence_error(),
        InsertSequenceError::ClipboardCopy(_)
    ));
    assert!(error.cleanup_failed());
    assert!(error.to_string().contains("restore failed"));
    assert_eq!(platform_state.borrow().paste_calls, 1);
    assert_eq!(clipboard_state.borrow().content, "inserted");
    assert_eq!(clipboard_state.borrow().restore_calls, 1);
}

#[tokio::test]
async fn unavailable_file_is_skipped_during_execution() {
    let clipboard_state = Rc::new(RefCell::new(TestClipboardState::default()));
    let platform_state = Rc::new(RefCell::new(TestPlatformState::default()));
    let lifecycle_state = Rc::new(RefCell::new(TestLifecycleState::default()));
    let mut platform = TestPlatform::succeeding(Rc::clone(&platform_state));
    let parts = [
        InsertPart::FilePath("/definitely/missing/insert-plan.txt".to_string()),
        InsertPart::Text("inserted".to_string()),
    ];

    execute_test_transaction(
        Rc::clone(&clipboard_state),
        &mut platform,
        TestLifecycle::succeeding(lifecycle_state),
        &parts,
    )
    .await
    .expect("remaining text part succeeds");

    assert_eq!(platform_state.borrow().paste_calls, 1);
    assert_eq!(clipboard_state.borrow().content, "original");
}

#[tokio::test]
async fn all_unavailable_files_fail_during_execution() {
    let clipboard_state = Rc::new(RefCell::new(TestClipboardState::default()));
    let platform_state = Rc::new(RefCell::new(TestPlatformState::default()));
    let lifecycle_state = Rc::new(RefCell::new(TestLifecycleState::default()));
    let mut platform = TestPlatform::succeeding(Rc::clone(&platform_state));
    let parts = [InsertPart::FilePath(
        "/definitely/missing/insert-plan.txt".to_string(),
    )];

    let error = execute_test_transaction(
        clipboard_state,
        &mut platform,
        TestLifecycle::succeeding(lifecycle_state),
        &parts,
    )
    .await
    .expect_err("all unavailable files fail");

    assert!(matches!(
        error.sequence_error(),
        InsertSequenceError::ClipboardCopy(_)
    ));
    assert_eq!(platform_state.borrow().paste_calls, 0);
}

#[tokio::test]
async fn paste_and_restore_failures_keep_the_paste_error_kind() {
    let clipboard_state = Rc::new(RefCell::new(TestClipboardState {
        restore_error: Some("restore failed".to_string()),
        ..TestClipboardState::default()
    }));
    let platform_state = Rc::new(RefCell::new(TestPlatformState::default()));
    let lifecycle_state = Rc::new(RefCell::new(TestLifecycleState::default()));
    let mut platform = TestPlatform::succeeding(Rc::clone(&platform_state));
    platform
        .paste_results
        .push_back(Err("paste failed".to_string()));

    let error = execute_test_transaction(
        clipboard_state,
        &mut platform,
        TestLifecycle::succeeding(Rc::clone(&lifecycle_state)),
        &[InsertPart::Text("inserted".to_string())],
    )
    .await
    .expect_err("transaction fails");

    assert!(matches!(
        error.sequence_error(),
        InsertSequenceError::PasteSimulation(_)
    ));
    assert!(error.cleanup_failed());
    assert!(error.to_string().contains("paste failed"));
    assert!(error.to_string().contains("restore failed"));
    assert_eq!(platform_state.borrow().delays.len(), 1);
    assert_eq!(lifecycle_state.borrow().finalize_delays.len(), 1);
}

#[tokio::test]
async fn clipboard_write_failure_finalizes_without_restore_delay() {
    let clipboard_state = Rc::new(RefCell::new(TestClipboardState {
        write_failure: Some(TestWriteFailure::BeforeChange("write failed".to_string())),
        ..TestClipboardState::default()
    }));
    let platform_state = Rc::new(RefCell::new(TestPlatformState::default()));
    let lifecycle_state = Rc::new(RefCell::new(TestLifecycleState::default()));
    let mut platform = TestPlatform::succeeding(Rc::clone(&platform_state));

    let error = execute_test_transaction(
        Rc::clone(&clipboard_state),
        &mut platform,
        TestLifecycle::succeeding(Rc::clone(&lifecycle_state)),
        &[InsertPart::Text("inserted".to_string())],
    )
    .await
    .expect_err("transaction fails");

    assert!(matches!(
        error.sequence_error(),
        InsertSequenceError::ClipboardCopy(_)
    ));
    assert!(!error.cleanup_failed());
    assert!(platform_state.borrow().delays.is_empty());
    assert_eq!(lifecycle_state.borrow().finalize_delays.len(), 1);
    assert_eq!(clipboard_state.borrow().restore_calls, 0);
}

#[tokio::test]
async fn lifecycle_prepare_failure_restores_without_finalizing() {
    let clipboard_state = Rc::new(RefCell::new(TestClipboardState::default()));
    let platform_state = Rc::new(RefCell::new(TestPlatformState::default()));
    let lifecycle_state = Rc::new(RefCell::new(TestLifecycleState::default()));
    let mut platform = TestPlatform::succeeding(Rc::clone(&platform_state));
    let lifecycle = TestLifecycle {
        state: Rc::clone(&lifecycle_state),
        prepare_error: Some(InsertSequenceError::FocusDriftAbort(
            "focus drift".to_string(),
        )),
    };

    let error = execute_test_transaction(
        clipboard_state,
        &mut platform,
        lifecycle,
        &[InsertPart::Text("inserted".to_string())],
    )
    .await
    .expect_err("transaction fails");

    assert!(matches!(
        error.sequence_error(),
        InsertSequenceError::FocusDriftAbort(_)
    ));
    assert!(!error.cleanup_failed());
    assert!(lifecycle_state.borrow().finalize_delays.is_empty());
    assert_eq!(platform_state.borrow().paste_calls, 0);
    assert!(platform_state.borrow().delays.is_empty());
}

#[tokio::test]
async fn focus_drift_restores_written_clipboard_without_pasting() {
    let clipboard_state = Rc::new(RefCell::new(TestClipboardState::default()));
    let platform_state = Rc::new(RefCell::new(TestPlatformState::default()));
    let lifecycle_state = Rc::new(RefCell::new(TestLifecycleState::default()));
    let mut platform = TestPlatform::succeeding(Rc::clone(&platform_state));
    platform.focus_confirmed = false;

    let error = execute_test_transaction(
        Rc::clone(&clipboard_state),
        &mut platform,
        TestLifecycle::succeeding(lifecycle_state),
        &[InsertPart::Text("inserted".to_string())],
    )
    .await
    .expect_err("transaction fails");

    assert!(matches!(
        error.sequence_error(),
        InsertSequenceError::FocusDriftAbort(_)
    ));
    assert!(!error.cleanup_failed());
    assert_eq!(platform_state.borrow().paste_calls, 0);
    assert_eq!(clipboard_state.borrow().content, "original");
    assert_eq!(clipboard_state.borrow().restore_calls, 1);
}

#[tokio::test]
async fn focus_drift_and_restore_failure_remain_distinguishable() {
    let clipboard_state = Rc::new(RefCell::new(TestClipboardState {
        restore_error: Some("restore failed".to_string()),
        ..TestClipboardState::default()
    }));
    let platform_state = Rc::new(RefCell::new(TestPlatformState::default()));
    let lifecycle_state = Rc::new(RefCell::new(TestLifecycleState::default()));
    let mut platform = TestPlatform::succeeding(platform_state);
    platform.focus_confirmed = false;

    let error = execute_test_transaction(
        clipboard_state,
        &mut platform,
        TestLifecycle::succeeding(lifecycle_state),
        &[InsertPart::Text("inserted".to_string())],
    )
    .await
    .expect_err("transaction fails");

    assert!(matches!(
        error.sequence_error(),
        InsertSequenceError::FocusDriftAbort(_)
    ));
    assert!(error.cleanup_failed());
    assert!(error.to_string().contains("restore failed"));
}
