//! Adaptive clipboard polling cadence.
//!
//! MonitorCadence implements an exponential-like back-off strategy:
//! fast polling (250 ms) after activity or errors, graduating from 500 ms
//! to 1000 ms after extended idle periods.

use std::time::Duration;

const POLL_RETRY_MS: u64 = 250;
const POLL_ACTIVE_MS: u64 = 250;
const POLL_BASE_IDLE_MS: u64 = 500;
const POLL_MID_IDLE_MS: u64 = 750;
const POLL_MAX_IDLE_MS: u64 = 1000;

/// Adaptive sleep interval manager for the clipboard monitoring loop.
///
/// Resets to a short interval after activity or errors, then gradually
/// backs off from 500 ms -> 750 ms -> 1000 ms during sustained idle.
pub struct MonitorCadence {
    consecutive_idle_cycles: u32,
}

impl MonitorCadence {
    /// Create a new cadence tracker starting from zero idle cycles.
    pub fn new() -> Self {
        Self {
            consecutive_idle_cycles: 0,
        }
    }

    /// Return the fast interval (250 ms) after any clipboard change.
    pub fn sleep_after_activity(&mut self) -> Duration {
        self.consecutive_idle_cycles = 0;
        Duration::from_millis(POLL_ACTIVE_MS)
    }

    /// Return the fast retry interval (250 ms) after a recoverable error.
    pub fn sleep_after_retryable_error(&mut self) -> Duration {
        self.consecutive_idle_cycles = 0;
        Duration::from_millis(POLL_RETRY_MS)
    }

    /// Return an increasingly longer interval during consecutive idle polls.
    ///
    /// - First 4 cycles: 500 ms
    /// - Cycles 5 to 19: 750 ms
    /// - Cycles 20+: 1000 ms
    pub fn sleep_after_idle(&mut self) -> Duration {
        self.consecutive_idle_cycles = self.consecutive_idle_cycles.saturating_add(1);

        if self.consecutive_idle_cycles >= 20 {
            return Duration::from_millis(POLL_MAX_IDLE_MS);
        }

        if self.consecutive_idle_cycles >= 5 {
            return Duration::from_millis(POLL_MID_IDLE_MS);
        }

        Duration::from_millis(POLL_BASE_IDLE_MS)
    }
}
