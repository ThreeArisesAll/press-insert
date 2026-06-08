// Performance Monitoring Module
// Tracks startup and initialization timing metrics.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

/// Performance metrics collected during runtime
#[derive(Debug, Clone)]
pub struct PerformanceMetrics {
    pub startup_time_ms: u128,
    pub database_init_ms: u128,
    pub clipboard_init_ms: u128,
    pub window_init_ms: u128,
    pub memory_usage_mb: Option<u64>,
}

/// Performance monitor for tracking application metrics
pub struct PerformanceMonitor {
    start_time: Instant,
    checkpoints: Arc<Mutex<HashMap<String, Duration>>>,
}

impl PerformanceMonitor {
    /// Create a new performance monitor
    pub fn new() -> Self {
        Self {
            start_time: Instant::now(),
            checkpoints: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    fn lock_checkpoints(&self) -> std::sync::MutexGuard<'_, HashMap<String, Duration>> {
        match self.checkpoints.lock() {
            Ok(guard) => guard,
            Err(poisoned) => {
                eprintln!(
                    "[performance] Checkpoints mutex was poisoned; continuing with recovered state"
                );
                poisoned.into_inner()
            }
        }
    }

    /// Record a checkpoint with the current elapsed time
    pub fn checkpoint(&self, name: &str) {
        let elapsed = self.start_time.elapsed();
        let mut checkpoints = self.lock_checkpoints();
        checkpoints.insert(name.to_string(), elapsed);
    }

    /// Get the elapsed time since a specific checkpoint
    #[cfg(test)]
    pub fn time_since_checkpoint(&self, name: &str) -> Option<Duration> {
        let checkpoints = self.lock_checkpoints();
        checkpoints.get(name).copied()
    }

    /// Get the total elapsed time since start
    #[cfg(any(debug_assertions, test))]
    pub fn total_elapsed(&self) -> Duration {
        self.start_time.elapsed()
    }

    /// Collect all performance metrics
    pub fn collect_metrics(&self) -> PerformanceMetrics {
        let checkpoints = self.lock_checkpoints();
        let startup = self.start_time.elapsed();

        PerformanceMetrics {
            startup_time_ms: startup.as_millis(),
            database_init_ms: checkpoints
                .get("database_init")
                .map(|d| d.as_millis())
                .unwrap_or(0),
            clipboard_init_ms: checkpoints
                .get("clipboard_init")
                .map(|d| d.as_millis())
                .unwrap_or(0),
            window_init_ms: checkpoints
                .get("window_init")
                .map(|d| d.as_millis())
                .unwrap_or(0),
            memory_usage_mb: self.get_memory_usage(),
        }
    }

    /// Get current memory usage (platform-specific)
    #[cfg(target_os = "windows")]
    fn get_memory_usage(&self) -> Option<u64> {
        // On Windows, we could use the windows API to get memory info
        // For now, return None as a placeholder
        None
    }

    #[cfg(target_os = "macos")]
    fn get_memory_usage(&self) -> Option<u64> {
        // On macOS, we could use libc functions
        None
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    fn get_memory_usage(&self) -> Option<u64> {
        None
    }

    /// Log performance metrics
    pub fn log_metrics(&self) {
        let metrics = self.collect_metrics();
        eprintln!("=== Performance Metrics ===");
        eprintln!("Total startup time: {} ms", metrics.startup_time_ms);
        eprintln!("Database init: {} ms", metrics.database_init_ms);
        eprintln!("Clipboard init: {} ms", metrics.clipboard_init_ms);
        eprintln!("Window init: {} ms", metrics.window_init_ms);
        if let Some(mem) = metrics.memory_usage_mb {
            eprintln!("Memory usage: {} MB", mem);
        }
        eprintln!("===========================");
    }
}

impl Default for PerformanceMonitor {
    fn default() -> Self {
        Self::new()
    }
}

/// Configuration for startup diagnostics
#[derive(Debug, Clone)]
pub struct StartupConfig {
    pub log_performance: bool,
}

impl Default for StartupConfig {
    fn default() -> Self {
        Self {
            log_performance: cfg!(debug_assertions),
        }
    }
}

// ============================================================================
// Insert Timing Event — structured stage timing for insert operations
// ============================================================================

/// Type of insert operation that was performed.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InsertFlowKind {
    /// Single content insert via Quick Insert
    Single,
    /// Multi-part insert via Combo Insert
    Combo,
}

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
    pub outcome: InsertOutcomeEvent,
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

/// Simplified outcome for the serialized event.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InsertOutcomeEvent {
    Success,
    ManualPaste,
    Failed,
}

impl From<InsertOutcome> for InsertOutcomeEvent {
    fn from(value: InsertOutcome) -> Self {
        match value {
            InsertOutcome::Success => InsertOutcomeEvent::Success,
            InsertOutcome::ManualPaste => InsertOutcomeEvent::ManualPaste,
            InsertOutcome::Failed => InsertOutcomeEvent::Failed,
        }
    }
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

    pub fn record_window_action(&mut self, started_at: std::time::Instant) {
        self.window_action_ms = Some(started_at.elapsed().as_millis() as u64);
    }

    pub fn record_clipboard_write(&mut self, started_at: std::time::Instant) {
        self.clipboard_write_ms = Some(started_at.elapsed().as_millis() as u64);
    }

    pub fn record_clipboard_ready_wait(&mut self, started_at: std::time::Instant) {
        self.clipboard_ready_wait_ms = Some(started_at.elapsed().as_millis() as u64);
    }

    pub fn record_focus_restore(&mut self, started_at: std::time::Instant) {
        self.focus_restore_ms = Some(started_at.elapsed().as_millis() as u64);
    }

    pub fn record_focus_stability_wait(&mut self, started_at: std::time::Instant) {
        self.focus_stability_wait_ms = Some(started_at.elapsed().as_millis() as u64);
    }

    pub fn record_paste_dispatch(&mut self, started_at: std::time::Instant) {
        self.paste_dispatch_ms = Some(started_at.elapsed().as_millis() as u64);
    }

    pub fn record_post_paste_restore_wait(&mut self, started_at: std::time::Instant) {
        self.post_paste_restore_wait_ms = Some(started_at.elapsed().as_millis() as u64);
    }

    pub fn build(self, outcome: InsertOutcome) -> InsertTimingEvent {
        let total_ms = self.op_started_at.elapsed().as_millis() as u64;
        InsertTimingEvent {
            flow_kind: self.flow_kind,
            is_file_content: self.is_file_content,
            outcome: outcome.into(),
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
        eprintln!("[performance] Failed to emit insert timing event: {}", e);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_performance_monitor_checkpoint() {
        let monitor = PerformanceMonitor::new();
        monitor.checkpoint("test");
        assert!(monitor.time_since_checkpoint("test").is_some());
    }

    #[test]
    fn test_performance_monitor_total_elapsed() {
        let monitor = PerformanceMonitor::new();
        std::thread::sleep(Duration::from_millis(10));
        let elapsed = monitor.total_elapsed();
        assert!(elapsed >= Duration::from_millis(10));
    }

    #[test]
    fn test_startup_config_default() {
        let config = StartupConfig::default();
        let expected = cfg!(debug_assertions);
        assert_eq!(config.log_performance, expected);
    }
}
