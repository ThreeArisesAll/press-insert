//! Target-focus preparation and per-part focus safety.
//!
//! Focus changes are asynchronous on desktop platforms. This module centralizes
//! retry, confirmation, fallback, and file-payload stability waits so every
//! insert transaction applies the same safety policy.

use super::log_stage_timing;
use crate::insert_session::ForegroundWindowInfo;
use crate::shortcut::foreground::{
    ensure_focus_on_target_application, has_target_application_focus,
    TARGET_APPLICATION_FOCUS_FAILED_MESSAGE,
};
use crate::shortcut::paste::simulate_alt_tab_internal;
use crate::shortcut::types::{FocusRestorePlan, InsertFlowThresholds};

async fn ensure_focus_on_target_application_with_retry(
    target_application: &ForegroundWindowInfo,
    log_prefix: &str,
    focus_timeout_ms: u64,
    poll_interval_ms: u64,
    allow_alt_tab_fallback: bool,
) -> bool {
    if focus_timeout_ms == 0 {
        return has_target_application_focus(target_application);
    }

    let started_at = std::time::Instant::now();
    let timeout = std::time::Duration::from_millis(focus_timeout_ms);
    let poll = std::time::Duration::from_millis(poll_interval_ms.max(10));
    let mut attempt = 0usize;
    let mut alt_tab_attempted = false;

    while started_at.elapsed() < timeout {
        if has_target_application_focus(target_application) {
            if attempt > 1 {
                tracing::debug!(
                    context = log_prefix,
                    attempts = attempt,
                    "Target application focus confirmed"
                );
            }
            return true;
        }

        attempt += 1;

        if attempt > 2 {
            if let Err(error) = ensure_focus_on_target_application(target_application, log_prefix) {
                tracing::warn!(
                    context = log_prefix,
                    error = %error,
                    "Target application focus restore attempt failed"
                );
            }
        }

        let elapsed_ms = started_at.elapsed().as_millis() as u64;
        if allow_alt_tab_fallback && !alt_tab_attempted && elapsed_ms >= (focus_timeout_ms / 2) {
            tracing::debug!(
                context = log_prefix,
                "Target application focus still missing, trying Alt+Tab fallback"
            );
            if let Err(error) = simulate_alt_tab_internal() {
                tracing::error!(context = log_prefix, error = %error, "Alt+Tab fallback failed");
            }
            alt_tab_attempted = true;
        }

        let remaining = timeout.saturating_sub(started_at.elapsed());
        if remaining.is_zero() {
            break;
        }
        tokio::time::sleep(std::cmp::min(poll, remaining)).await;
    }

    if !has_target_application_focus(target_application) {
        tracing::warn!(
            context = log_prefix,
            "Target application focus not confirmed before paste"
        );
        return false;
    }

    true
}

pub(super) async fn prepare_focus_for_insert(
    target_application: &ForegroundWindowInfo,
    log_prefix: &str,
    plan: FocusRestorePlan,
    thresholds: InsertFlowThresholds,
    allow_alt_tab_fallback: bool,
) -> Result<(), String> {
    if plan.transition_wait_ms > 0 {
        tokio::time::sleep(tokio::time::Duration::from_millis(plan.transition_wait_ms)).await;
    }

    if plan.restore_focus_after_transition {
        if let Err(error) = ensure_focus_on_target_application(target_application, log_prefix) {
            tracing::warn!(
                context = log_prefix,
                error = %error,
                "Initial target application focus restore failed"
            );
        }
    }

    if plan.post_restore_wait_ms > 0 {
        tokio::time::sleep(tokio::time::Duration::from_millis(
            plan.post_restore_wait_ms,
        ))
        .await;
    }

    if plan.restore_focus_for_file_payload {
        if let Err(error) = ensure_focus_on_target_application(target_application, log_prefix) {
            tracing::warn!(
                context = log_prefix,
                error = %error,
                "File insert target application focus restore failed"
            );
        }
    }

    let focus_ready = ensure_focus_on_target_application_with_retry(
        target_application,
        log_prefix,
        thresholds.focus_confirm_timeout_ms,
        thresholds.focus_poll_interval_ms,
        allow_alt_tab_fallback,
    )
    .await;

    if !focus_ready {
        tracing::warn!(
            context = log_prefix,
            "Target application focus could not be confirmed; aborting insert"
        );
        return Err(TARGET_APPLICATION_FOCUS_FAILED_MESSAGE.to_string());
    }

    maybe_wait_for_focus_stability_for_part(
        target_application,
        plan.restore_focus_for_file_payload,
        thresholds,
        &format!("{} Focus stability wait timed out, continuing", log_prefix),
        Some(log_prefix),
    )
    .await;

    Ok(())
}

pub(super) async fn maybe_wait_for_focus_stability_for_part(
    target_application: &ForegroundWindowInfo,
    is_file_part: bool,
    thresholds: InsertFlowThresholds,
    timeout_log: &str,
    stage_log_prefix: Option<&str>,
) {
    if !is_file_part {
        return;
    }

    let started_at = std::time::Instant::now();
    // Keep the polling implementation local so every file payload follows the
    // same consecutive-focus confirmation rule.
    let stable = {
        let timeout_ms = thresholds.file_focus_stability_timeout_ms;
        let poll_interval_ms = thresholds.focus_poll_interval_ms;

        if timeout_ms == 0 {
            true
        } else {
            let started_at = std::time::Instant::now();
            let timeout = std::time::Duration::from_millis(timeout_ms);
            let poll = std::time::Duration::from_millis(poll_interval_ms.max(10));
            let mut consecutive_hits = 0usize;

            while started_at.elapsed() < timeout {
                if has_target_application_focus(target_application) {
                    consecutive_hits += 1;
                    if consecutive_hits >= 2 {
                        break;
                    }
                } else {
                    consecutive_hits = 0;
                }
                tokio::time::sleep(poll).await;
            }

            consecutive_hits >= 2
        }
    };

    if !stable {
        tracing::warn!("{}", timeout_log);
    }

    if let Some(log_prefix) = stage_log_prefix {
        log_stage_timing(log_prefix, "focus_stability_wait", started_at);
    }
}

// ---------------------------------------------------------------------------
// Per-part focus verification (multi-part insert safety)
// ---------------------------------------------------------------------------

/// Confirm the frozen Insert Target still owns focus immediately before paste.
///
/// Desktop focus APIs complete asynchronously, so a restore request is followed
/// by polling. Unsupported platforms retain the original no-op behavior.
pub(super) async fn ensure_target_focus_before_paste(
    target_application: &ForegroundWindowInfo,
    log_prefix: &str,
    part_index: usize,
) -> bool {
    #[cfg(any(target_os = "macos", windows))]
    {
        if has_target_application_focus(target_application) {
            return true;
        }

        tracing::warn!(
            context = log_prefix,
            part_index,
            "focus not on target application before paste, restoring"
        );
        if let Err(error) = ensure_focus_on_target_application(target_application, log_prefix) {
            tracing::warn!(
                context = log_prefix,
                part_index,
                error = %error,
                "Target application focus restore failed before paste"
            );
        }

        poll_focus_confirmation(
            target_application,
            crate::shortcut::types::PER_PART_FOCUS_RESTORE_TIMEOUT_MS,
            crate::shortcut::types::PER_PART_FOCUS_RESTORE_POLL_MS,
        )
        .await
    }

    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = (target_application, log_prefix, part_index);
        true
    }
}

/// Poll [`has_target_application_focus`] until it returns `true` or the timeout
/// expires.
///
/// Used after [`ensure_focus_on_target_application`] to confirm that the
/// platform's asynchronous activation (macOS `activateWithOptions:`,
/// Windows `SetForegroundWindow`) has taken effect. The previous
/// implementation used a single fixed 50ms sleep which was too short for
/// macOS, where activation can take 100–200ms.
async fn poll_focus_confirmation(
    target_application: &ForegroundWindowInfo,
    timeout_ms: u64,
    poll_interval_ms: u64,
) -> bool {
    if timeout_ms == 0 {
        return has_target_application_focus(target_application);
    }

    let started_at = std::time::Instant::now();
    let timeout = std::time::Duration::from_millis(timeout_ms);
    let poll = std::time::Duration::from_millis(poll_interval_ms.max(10));

    loop {
        if has_target_application_focus(target_application) {
            return true;
        }

        let remaining = timeout.saturating_sub(started_at.elapsed());
        if remaining.is_zero() {
            break;
        }
        tokio::time::sleep(std::cmp::min(poll, remaining)).await;
    }

    has_target_application_focus(target_application)
}
