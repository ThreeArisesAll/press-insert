//! Centralized constants for the Press Insert application.

/// Environment variable names
pub mod env {
    pub const PRESS_INSERT_PERF_LOG: &str = "PRESS_INSERT_PERF_LOG";
}

/// Log context prefixes for tracing
pub mod log_prefix {
    pub const MAIN: &str = "[Main]";
    pub const SINGLE_INSTANCE: &str = "[single-instance]";
}

/// Startup argument flags
pub mod startup {
    pub const AUTOSTART_ARG: &str = "--autostart";
    pub const SELF_CHECK_ARGS: &str = "--self-check-startup-args";
    pub const DEV_BACKEND_QUIT_ARG: &str = "--dev-backend-quit";
}

/// Performance thresholds
#[cfg(debug_assertions)]
pub mod performance {
    pub const SLOW_STARTUP_THRESHOLD_MS: u128 = 1000;
}
