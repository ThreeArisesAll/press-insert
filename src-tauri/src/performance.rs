// Performance Monitoring Module
// Tracks startup and initialization timing metrics.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Named startup checkpoints tracked by [`PerformanceMonitor`].
// ponytail: was mirrored 1:1 by a CheckpointData struct + two match blocks — now a HashMap key.
#[derive(Hash, Eq, PartialEq, Clone, Copy)]
pub enum Checkpoint {
    DatabaseInit,
    ClipboardInit,
    WindowInit,
}

/// Performance monitor for tracking application metrics
pub struct PerformanceMonitor {
    start_time: Instant,
    data: Mutex<HashMap<Checkpoint, Duration>>,
}

impl PerformanceMonitor {
    /// Create a new performance monitor
    pub fn new() -> Self {
        Self {
            start_time: Instant::now(),
            data: Mutex::new(HashMap::new()),
        }
    }

    fn lock_data(&self) -> std::sync::MutexGuard<'_, HashMap<Checkpoint, Duration>> {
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
        self.lock_data().insert(cp, elapsed);
    }

    /// Get the total elapsed time since start
    #[cfg(debug_assertions)]
    pub fn total_elapsed(&self) -> Duration {
        self.start_time.elapsed()
    }

    /// Log performance metrics
    pub fn log_metrics(&self) {
        let data = self.lock_data();
        let startup = self.start_time.elapsed();
        tracing::info!(
            total_ms = startup.as_millis(),
            database_init_ms = data
                .get(&Checkpoint::DatabaseInit)
                .map(|d| d.as_millis())
                .unwrap_or(0),
            clipboard_init_ms = data
                .get(&Checkpoint::ClipboardInit)
                .map(|d| d.as_millis())
                .unwrap_or(0),
            window_init_ms = data
                .get(&Checkpoint::WindowInit)
                .map(|d| d.as_millis())
                .unwrap_or(0),
            "Performance Metrics"
        );
    }
}

impl Default for PerformanceMonitor {
    fn default() -> Self {
        Self::new()
    }
}
