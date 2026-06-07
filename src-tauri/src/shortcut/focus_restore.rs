//! Focus-restore plan — determines how and when to restore focus to the
//! previous foreground application window after an insert operation.
//!
//! The public entry point is [`build_focus_restore_plan`], which generates a
//! [`FocusRestorePlan`] based on the insert flow kind, window behavior mode,
//! and whether the payload includes a file.
//!
//! The resulting plan is consumed by
//! [`crate::shortcut::insert_flow::prepare_focus_for_insert`].

use crate::shortcut::types::{FocusRestorePlan, InsertFlowKind};
use crate::window::WindowBehaviorMode;

/// Determine the focus-restore plan based on insert flow kind, window behavior
/// mode, and whether the payload includes a file.
///
/// - **Single insert**: no transition wait, no focus restore after transition,
///   but optionally restores focus for file payloads.
/// - **Combo + AlwaysOnTop**: waits after hiding, restores focus, waits for
///   stabilization, then optionally restores focus for file payloads.
/// - **Combo + other modes**: waits after transition without immediate focus
///   restore, optionally restores focus for file payloads.
pub(crate) fn build_focus_restore_plan(
    flow_kind: InsertFlowKind,
    behavior_mode: &WindowBehaviorMode,
    has_file_payload: bool,
) -> FocusRestorePlan {
    match flow_kind {
        InsertFlowKind::Single => FocusRestorePlan {
            transition_wait_ms: 0,
            restore_focus_after_transition: false,
            post_restore_wait_ms: 0,
            restore_focus_for_file_payload: has_file_payload,
        },
        InsertFlowKind::Combo
            if matches!(
                behavior_mode,
                crate::window::WindowBehaviorMode::AlwaysOnTop
            ) =>
        {
            FocusRestorePlan {
                transition_wait_ms: crate::shortcut::types::COMBO_AOT_HIDE_WAIT_MS,
                restore_focus_after_transition: true,
                post_restore_wait_ms: crate::shortcut::types::COMBO_FOCUS_STABILIZE_WAIT_MS,
                restore_focus_for_file_payload: has_file_payload,
            }
        }
        InsertFlowKind::Combo => FocusRestorePlan {
            transition_wait_ms: crate::shortcut::types::COMBO_TRANSITION_WAIT_MS,
            restore_focus_after_transition: false,
            post_restore_wait_ms: 0,
            restore_focus_for_file_payload: has_file_payload,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::shortcut::types::{
        COMBO_AOT_HIDE_WAIT_MS, COMBO_FOCUS_STABILIZE_WAIT_MS, COMBO_TRANSITION_WAIT_MS,
    };

    #[test]
    fn single_text_has_no_extra_waits() {
        assert_eq!(
            build_focus_restore_plan(InsertFlowKind::Single, &WindowBehaviorMode::Normal, false),
            FocusRestorePlan {
                transition_wait_ms: 0,
                restore_focus_after_transition: false,
                post_restore_wait_ms: 0,
                restore_focus_for_file_payload: false,
            }
        );
    }

    #[test]
    fn single_file_requests_file_focus_nudge() {
        assert_eq!(
            build_focus_restore_plan(
                InsertFlowKind::Single,
                &WindowBehaviorMode::AlwaysOnTop,
                true,
            ),
            FocusRestorePlan {
                transition_wait_ms: 0,
                restore_focus_after_transition: false,
                post_restore_wait_ms: 0,
                restore_focus_for_file_payload: true,
            }
        );
    }

    #[test]
    fn combo_always_on_top_waits_and_restores_once() {
        assert_eq!(
            build_focus_restore_plan(
                InsertFlowKind::Combo,
                &WindowBehaviorMode::AlwaysOnTop,
                false,
            ),
            FocusRestorePlan {
                transition_wait_ms: COMBO_AOT_HIDE_WAIT_MS,
                restore_focus_after_transition: true,
                post_restore_wait_ms: COMBO_FOCUS_STABILIZE_WAIT_MS,
                restore_focus_for_file_payload: false,
            }
        );
    }

    #[test]
    fn combo_non_aot_waits_without_immediate_restore() {
        assert_eq!(
            build_focus_restore_plan(InsertFlowKind::Combo, &WindowBehaviorMode::Minimize, false,),
            FocusRestorePlan {
                transition_wait_ms: COMBO_TRANSITION_WAIT_MS,
                restore_focus_after_transition: false,
                post_restore_wait_ms: 0,
                restore_focus_for_file_payload: false,
            }
        );
    }

    #[test]
    fn combo_file_keeps_file_focus_nudge() {
        assert_eq!(
            build_focus_restore_plan(InsertFlowKind::Combo, &WindowBehaviorMode::Normal, true),
            FocusRestorePlan {
                transition_wait_ms: COMBO_TRANSITION_WAIT_MS,
                restore_focus_after_transition: false,
                post_restore_wait_ms: 0,
                restore_focus_for_file_payload: true,
            }
        );
    }
}
