// Performance Monitoring Module
// Tracks startup and initialization timing metrics.

use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

/// Named startup checkpoints tracked by [`PerformanceMonitor`].
pub enum Checkpoint {
    DatabaseInit,
    ClipboardInit,
    WindowInit,
}

#[derive(Default)]
struct CheckpointData {
    database_init: Option<Duration>,
    clipboard_init: Option<Duration>,
    window_init: Option<Duration>,
}

/// Performance monitor for tracking application metrics
pub struct PerformanceMonitor {
    start_time: Instant,
    data: Mutex<CheckpointData>,
}

impl PerformanceMonitor {
    /// Create a new performance monitor
    pub fn new() -> Self {
        Self {
            start_time: Instant::now(),
            data: Mutex::new(CheckpointData::default()),
        }
    }

    fn lock_data(&self) -> std::sync::MutexGuard<'_, CheckpointData> {
        match self.data.lock() {
            Ok(guard) => guard,
            Err(poisoned) => {
                tracing::warn!("Performance mutex was poisoned; continuing with recovered state");
                poisoned.into_inner()
            }
        }
    }

    /// Record a checkpoint with the current elapsed time
    pub fn checkpoint(&self, cp: Checkpoint) {
        let elapsed = self.start_time.elapsed();
        let mut data = self.lock_data();
        match cp {
            Checkpoint::DatabaseInit => data.database_init = Some(elapsed),
            Checkpoint::ClipboardInit => data.clipboard_init = Some(elapsed),
            Checkpoint::WindowInit => data.window_init = Some(elapsed),
        }
    }

    /// Get the elapsed time at a specific checkpoint
    #[cfg(test)]
    pub fn time_since_checkpoint(&self, cp: Checkpoint) -> Option<Duration> {
        let data = self.lock_data();
        match cp {
            Checkpoint::DatabaseInit => data.database_init,
            Checkpoint::ClipboardInit => data.clipboard_init,
            Checkpoint::WindowInit => data.window_init,
        }
    }

    /// Get the total elapsed time since start
    #[cfg(any(debug_assertions, test))]
    pub fn total_elapsed(&self) -> Duration {
        self.start_time.elapsed()
    }

    /// Log performance metrics
    pub fn log_metrics(&self) {
        let data = self.lock_data();
        let startup = self.start_time.elapsed();
        tracing::info!(
            total_ms = startup.as_millis(),
            database_init_ms = data.database_init.map(|d| d.as_millis()).unwrap_or(0),
            clipboard_init_ms = data.clipboard_init.map(|d| d.as_millis()).unwrap_or(0),
            window_init_ms = data.window_init.map(|d| d.as_millis()).unwrap_or(0),
            "Performance Metrics"
        );
    }
}

impl Default for PerformanceMonitor {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================================
// Insert Timing Event — structured stage timing for insert operations
// ============================================================================

// InsertFlowKind is re-exported from crate::insert_types to avoid a duplicate definition.
pub use crate::insert_types::InsertFlowKind;

/// Result of the insert operation.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InsertOutcome {
    /// Content was pasted successfully
    Success,
    /// Content copied to clipboard but paste simulation failed
    ManualPaste,
    /// Insert operation failed entirely
    Failed,
}

/// Structured timing data for a single insert operation.
///
/// Each stage records the elapsed wall-clock time in milliseconds.
/// Stages that were skipped (e.g., focus stability for text content)
/// are reported as `None`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InsertTimingEvent {
    /// Which insert flow produced this event
    pub flow_kind: InsertFlowKind,
    /// Whether the operation was text or image/file content
    pub is_file_content: bool,
    /// Final outcome of the operation
    pub outcome: InsertOutcome,
    /// Total wall-clock time from operation start to completion
    pub total_ms: u64,
    /// Time to apply pre-insert window transition (hide/always-on-top toggle)
    pub window_action_ms: Option<u64>,
    /// Time to write content to the system clipboard
    pub clipboard_write_ms: Option<u64>,
    /// Time spent waiting for clipboard readiness confirmation
    pub clipboard_ready_wait_ms: Option<u64>,
    /// Time spent restoring focus to the target window (including poll loops)
    pub focus_restore_ms: Option<u64>,
    /// Time spent waiting for focus stability (image/file content only)
    pub focus_stability_wait_ms: Option<u64>,
    /// Time to simulate the Ctrl+V paste keystroke
    pub paste_dispatch_ms: Option<u64>,
    /// Time spent in post-paste window restore delay (AlwaysOnTop mode only)
    pub post_paste_restore_wait_ms: Option<u64>,
}

/// Builder for collecting stage timings during an insert operation.
///
/// Usage:
/// ```ignore
/// let mut collector = InsertTimingCollector::new(InsertFlowKind::Single, is_file_content);
/// collector.record_window_action(window_action_started_at);
/// // ... later ...
/// collector.record_clipboard_write(clipboard_write_started_at);
/// let event = collector.build(InsertOutcome::Success);
/// ```
// ponytail: 7 identical record methods generated via macro — each is
// `self.$field = Some(started_at.elapsed().as_millis() as u64)`.
macro_rules! record_method {
    ($name:ident, $field:ident) => {
        pub fn $name(&mut self, started_at: std::time::Instant) {
            self.$field = Some(started_at.elapsed().as_millis() as u64);
        }
    };
}

pub struct InsertTimingCollector {
    pub flow_kind: InsertFlowKind,
    pub is_file_content: bool,
    pub op_started_at: std::time::Instant,
    pub window_action_ms: Option<u64>,
    pub clipboard_write_ms: Option<u64>,
    pub clipboard_ready_wait_ms: Option<u64>,
    pub focus_restore_ms: Option<u64>,
    pub focus_stability_wait_ms: Option<u64>,
    pub paste_dispatch_ms: Option<u64>,
    pub post_paste_restore_wait_ms: Option<u64>,
}

impl InsertTimingCollector {
    pub fn new(flow_kind: InsertFlowKind, is_file_content: bool) -> Self {
        Self {
            flow_kind,
            is_file_content,
            op_started_at: std::time::Instant::now(),
            window_action_ms: None,
            clipboard_write_ms: None,
            clipboard_ready_wait_ms: None,
            focus_restore_ms: None,
            focus_stability_wait_ms: None,
            paste_dispatch_ms: None,
            post_paste_restore_wait_ms: None,
        }
    }

    // ponytail: 7 identical record methods generated via macro — each is
    // `self.$field = Some(started_at.elapsed().as_millis() as u64)`.
    record_method!(record_window_action, window_action_ms);
    record_method!(record_clipboard_write, clipboard_write_ms);
    record_method!(record_clipboard_ready_wait, clipboard_ready_wait_ms);
    record_method!(record_focus_restore, focus_restore_ms);
    record_method!(record_focus_stability_wait, focus_stability_wait_ms);
    record_method!(record_paste_dispatch, paste_dispatch_ms);
    record_method!(record_post_paste_restore_wait, post_paste_restore_wait_ms);

    pub fn build(self, outcome: InsertOutcome) -> InsertTimingEvent {
        let total_ms = self.op_started_at.elapsed().as_millis() as u64;
        InsertTimingEvent {
            flow_kind: self.flow_kind,
            is_file_content: self.is_file_content,
            outcome,
            total_ms,
            window_action_ms: self.window_action_ms,
            clipboard_write_ms: self.clipboard_write_ms,
            clipboard_ready_wait_ms: self.clipboard_ready_wait_ms,
            focus_restore_ms: self.focus_restore_ms,
            focus_stability_wait_ms: self.focus_stability_wait_ms,
            paste_dispatch_ms: self.paste_dispatch_ms,
            post_paste_restore_wait_ms: self.post_paste_restore_wait_ms,
        }
    }
}

/// Emit a structured insert timing event to all frontend listeners.
/// The event name is `performance://insert-timing`.
pub fn emit_insert_timing(app_handle: &AppHandle, event: InsertTimingEvent) {
    if let Err(e) = app_handle.emit(crate::events::PERFORMANCE_INSERT_TIMING, &event) {
        tracing::error!(error = %e, "Failed to emit insert timing event");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_performance_monitor_checkpoint() {
        let monitor = PerformanceMonitor::new();
        monitor.checkpoint(Checkpoint::DatabaseInit);
        assert!(monitor
            .time_since_checkpoint(Checkpoint::DatabaseInit)
            .is_some());
    }

    #[test]
    fn test_performance_monitor_total_elapsed() {
        let monitor = PerformanceMonitor::new();
        std::thread::sleep(Duration::from_millis(10));
        let elapsed = monitor.total_elapsed();
        assert!(elapsed >= Duration::from_millis(10));
    }
}
