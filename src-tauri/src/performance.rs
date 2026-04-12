// Performance Monitoring Module
// Tracks startup and initialization timing metrics.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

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
