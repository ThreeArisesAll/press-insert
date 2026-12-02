//! Insert-flow orchestrator — the central conductor that ties clipboard
//! operations, paste simulation, and focus management into a single
//! end-to-end sequence.
//!
//! The pipeline:
//! 1. [`crate::shortcut::insert_plan::create_insert_plan`] — pure planning.
//! 2. For each planned part: validate execution-time availability, copy
//!    to clipboard, confirm it's ready, paste, apply inter-part delay.
//! 3. Finalize the caller lifecycle, apply the restore delay, and restore the
//!    original clipboard contents.
//!
//! The subsystem entry point is [`execute_insert_transaction`].

mod focus;
mod transaction;
mod window_lifecycle;

pub use transaction::InsertSequenceError;
#[allow(unused_imports)]
pub(crate) use transaction::{
    execute_insert_transaction, InsertExecutionLifecycle, InsertTransactionError,
    InsertTransactionRequest,
};
#[allow(unused_imports)]
pub(crate) use window_lifecycle::{
    activate_main_window_input_flow, apply_pre_insert_window_transition,
    confirm_main_window_cleared_for_insert, execute_main_window_insert_transaction,
};

/// Record elapsed time for a named insert-flow stage.
///
/// Keeping timing at the orchestrator seam gives focus and window modules one
/// stable diagnostic format without coupling either module to the other.
pub(crate) fn log_stage_timing(log_prefix: &str, stage_name: &str, started_at: std::time::Instant) {
    tracing::debug!(
        context = log_prefix,
        stage = stage_name,
        elapsed_ms = started_at.elapsed().as_millis() as u64,
        "Stage timing"
    );
}
