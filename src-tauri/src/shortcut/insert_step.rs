//! Insert sequence step types and planning logic.
//!
//! Defines the [`InsertStep`] enum representing a single planned action
//! (paste or skip), and the [`plan_insert_sequence`] function that
//! transforms a list of [`InsertPart`] values into an ordered list of
//! [`InsertStep`] values.
//!
//! The pipeline:
//! 1. [`plan_insert_sequence`] — pure planning: batch consecutive text parts,
//!    skip unavailable files.
//! 2. Each [`InsertStep`] in the plan is executed by
//!    [`crate::shortcut::insert_flow::execute_insert_sequence`].

use crate::shortcut::types::{
    detect_skippable_file_payload_error, should_skip_insert_part_copy_error, InsertPart,
};

// ---------------------------------------------------------------------------
// Text part joining
// ---------------------------------------------------------------------------

/// Merge text fragments with an optional auto-append space between them.
///
/// Consecutive parts are joined directly; when `auto_append_space` is true,
/// a single space is inserted between two parts only if neither already has
/// adjacent whitespace. Pure-whitespace parts are skipped entirely to avoid
/// trailing/double spaces.
pub(crate) fn join_combo_text_parts(parts: &[String], auto_append_space: bool) -> String {
    let mut combined = String::new();

    for part in parts {
        if part.trim().is_empty() {
            continue;
        }

        if !combined.is_empty()
            && auto_append_space
            && !combined.ends_with(|c: char| c.is_whitespace())
            && !part.starts_with(|c: char| c.is_whitespace())
        {
            combined.push(' ');
        }

        combined.push_str(part);
    }

    combined
}

// ---------------------------------------------------------------------------
// InsertStep enum
// ---------------------------------------------------------------------------

/// A single step in the planned insert sequence.
///
/// The planner batches consecutive text parts into a single [`InsertStep::Paste`]
/// and replaces file parts whose payloads are unavailable with
/// [`InsertStep::Skip`]. The executor iterates over these steps, applying
/// inter-part delays between consecutive [`InsertStep::Paste`] steps.
#[derive(Debug, PartialEq)]
pub(crate) enum InsertStep {
    /// Paste this part (may be a merged-text part or a file part).
    Paste {
        part: InsertPart,
        /// 1-based index of the first original part this step covers.
        part_index: usize,
    },
    /// Skip this part because its file payload is unavailable.
    Skip {
        /// 1-based index of the skipped part.
        part_index: usize,
    },
}

// ---------------------------------------------------------------------------
// Sequence planner (pure logic, no IO)
// ---------------------------------------------------------------------------

/// Pure-function planner for [`crate::shortcut::insert_flow::execute_insert_sequence`].
///
/// Walks `sequence_parts` and produces an ordered list of [`InsertStep`]
/// values that describe what the executor should do:
///
/// - Consecutive `InsertPart::Text` parts are merged into a single
///   `InsertStep::Paste` whose `part` is the joined text (via
///   [`join_combo_text_parts`]).
/// - File parts whose payloads are unavailable (as determined by
///   [`detect_skippable_file_payload_error`] and
///   [`should_skip_insert_part_copy_error`]) become `InsertStep::Skip`.
/// - All other parts become `InsertStep::Paste`.
///
/// This function has no side effects and is fully unit-testable.
pub(crate) fn plan_insert_sequence(
    sequence_parts: &[InsertPart],
    auto_append_space: bool,
) -> Vec<InsertStep> {
    let mut steps: Vec<InsertStep> = Vec::new();
    let mut pending_text_parts: Vec<String> = Vec::new();
    let mut pending_text_start_index: Option<usize> = None;

    let flush_pending_text = |steps: &mut Vec<InsertStep>,
                              pending_text_parts: &mut Vec<String>,
                              pending_text_start_index: &mut Option<usize>,
                              auto_append_space: bool| {
        if pending_text_parts.is_empty() {
            return;
        }
        let flush_index = pending_text_start_index.unwrap_or(0);
        let merged = join_combo_text_parts(pending_text_parts, auto_append_space);
        steps.push(InsertStep::Paste {
            part: InsertPart::Text(merged),
            part_index: flush_index,
        });
        pending_text_parts.clear();
        *pending_text_start_index = None;
    };

    for (index, part) in sequence_parts.iter().enumerate() {
        let part_index = index + 1;

        if let InsertPart::Text(text) = part {
            if pending_text_start_index.is_none() {
                pending_text_start_index = Some(part_index);
            }
            pending_text_parts.push(text.clone());
            continue;
        }

        if let Some(error) = detect_skippable_file_payload_error(part) {
            if should_skip_insert_part_copy_error(part, &error) {
                flush_pending_text(
                    &mut steps,
                    &mut pending_text_parts,
                    &mut pending_text_start_index,
                    auto_append_space,
                );
                steps.push(InsertStep::Skip { part_index });
                continue;
            }
        }

        flush_pending_text(
            &mut steps,
            &mut pending_text_parts,
            &mut pending_text_start_index,
            auto_append_space,
        );
        steps.push(InsertStep::Paste {
            part: part.clone(),
            part_index,
        });
    }

    flush_pending_text(
        &mut steps,
        &mut pending_text_parts,
        &mut pending_text_start_index,
        auto_append_space,
    );

    steps
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    // -------------------------------------------------------------------
    // join_combo_text_parts tests
    // -------------------------------------------------------------------

    #[test]
    fn join_combo_text_parts_matches_frontend_spacing_rules() {
        let with_space = join_combo_text_parts(&["Alpha".into(), "Beta".into()], true);
        let without_space = join_combo_text_parts(&["Alpha".into(), "Beta".into()], false);
        let prefixed_space = join_combo_text_parts(&["Alpha".into(), " Beta".into()], true);

        assert_eq!(with_space, "Alpha Beta");
        assert_eq!(without_space, "AlphaBeta");
        assert_eq!(prefixed_space, "Alpha Beta");
    }

    #[test]
    fn join_combo_text_parts_skips_pure_whitespace_parts() {
        assert_eq!(
            join_combo_text_parts(&["hello".into(), " ".into()], true),
            "hello"
        );
        assert_eq!(
            join_combo_text_parts(&["hello".into(), " ".into(), "world".into()], true),
            "hello world"
        );
        assert_eq!(
            join_combo_text_parts(&["hello ".into(), "world".into()], true),
            "hello world"
        );
    }

    // -------------------------------------------------------------------
    // plan_insert_sequence tests
    // -------------------------------------------------------------------

    #[test]
    fn empty_input() {
        let steps = plan_insert_sequence(&[], false);
        assert!(steps.is_empty());
    }

    #[test]
    fn single_text() {
        let parts = [InsertPart::Text("hello".to_string())];
        let steps = plan_insert_sequence(&parts, false);
        assert_eq!(steps.len(), 1);
        assert_eq!(
            steps[0],
            InsertStep::Paste {
                part: InsertPart::Text("hello".to_string()),
                part_index: 1,
            }
        );
    }

    #[test]
    fn consecutive_text_parts_are_merged() {
        let parts = [
            InsertPart::Text("hello".to_string()),
            InsertPart::Text("world".to_string()),
        ];
        let steps = plan_insert_sequence(&parts, false);
        assert_eq!(steps.len(), 1);
        match &steps[0] {
            InsertStep::Paste { part, part_index } => {
                assert_eq!(*part_index, 1);
                match part {
                    InsertPart::Text(merged) => assert_eq!(merged, "helloworld"),
                    _ => panic!("expected Text part"),
                }
            }
            InsertStep::Skip { .. } => panic!("expected Paste step"),
        }
    }

    #[test]
    fn consecutive_text_parts_merged_with_space() {
        let parts = [
            InsertPart::Text("hello".to_string()),
            InsertPart::Text("world".to_string()),
        ];
        let steps = plan_insert_sequence(&parts, true);
        assert_eq!(steps.len(), 1);
        match &steps[0] {
            InsertStep::Paste { part, part_index } => {
                assert_eq!(*part_index, 1);
                match part {
                    InsertPart::Text(merged) => assert_eq!(merged, "hello world"),
                    _ => panic!("expected Text part"),
                }
            }
            InsertStep::Skip { .. } => panic!("expected Paste step"),
        }
    }

    #[test]
    fn text_then_image_separates_steps() {
        // Use /dev/null which exists on macOS — it won't be skipped
        let parts = [
            InsertPart::Text("hello".to_string()),
            InsertPart::FilePath("/dev/null".to_string()),
        ];
        let steps = plan_insert_sequence(&parts, false);
        assert_eq!(steps.len(), 2);
        match &steps[0] {
            InsertStep::Paste { part_index, .. } => assert_eq!(*part_index, 1),
            InsertStep::Skip { .. } => panic!("expected Paste"),
        }
        match &steps[1] {
            InsertStep::Paste { part_index, .. } => assert_eq!(*part_index, 2),
            InsertStep::Skip { .. } => panic!("expected Paste"),
        }
    }

    #[test]
    fn image_then_text_separates_steps() {
        let parts = [
            InsertPart::FilePath("/dev/null".to_string()),
            InsertPart::Text("hello".to_string()),
        ];
        let steps = plan_insert_sequence(&parts, false);
        assert_eq!(steps.len(), 2);
        match &steps[0] {
            InsertStep::Paste { part_index, .. } => assert_eq!(*part_index, 1),
            InsertStep::Skip { .. } => panic!("expected Paste"),
        }
        match &steps[1] {
            InsertStep::Paste { part_index, .. } => assert_eq!(*part_index, 2),
            InsertStep::Skip { .. } => panic!("expected Paste"),
        }
    }

    #[test]
    fn all_skipped_files() {
        let parts = [
            InsertPart::FilePath("/nonexistent/a.png".to_string()),
            InsertPart::FilePath("/nonexistent/b.mp4".to_string()),
        ];
        let steps = plan_insert_sequence(&parts, false);
        assert_eq!(steps.len(), 2);
        assert!(steps.iter().all(|s| matches!(s, InsertStep::Skip { .. })));
    }

    #[test]
    fn flushes_pending_text_before_skip() {
        let parts = [
            InsertPart::Text("hello".to_string()),
            InsertPart::FilePath("/nonexistent/img.png".to_string()),
        ];
        let steps = plan_insert_sequence(&parts, false);
        assert_eq!(steps.len(), 2);
        match &steps[0] {
            InsertStep::Paste { part_index, .. } => assert_eq!(*part_index, 1),
            InsertStep::Skip { .. } => panic!("expected Paste for text"),
        }
        match &steps[1] {
            InsertStep::Skip { part_index } => assert_eq!(*part_index, 2),
            InsertStep::Paste { .. } => panic!("expected Skip for unavailable image"),
        }
    }

    #[test]
    fn trailing_text_is_flushed() {
        let parts = [
            InsertPart::FilePath("/dev/null".to_string()),
            InsertPart::Text("trailing".to_string()),
        ];
        let steps = plan_insert_sequence(&parts, false);
        assert_eq!(steps.len(), 2);
        match &steps[1] {
            InsertStep::Paste { part_index, part } => {
                assert_eq!(*part_index, 2);
                match part {
                    InsertPart::Text(t) => assert_eq!(t, "trailing"),
                    _ => panic!("expected Text part"),
                }
            }
            InsertStep::Skip { .. } => panic!("expected Paste for trailing text"),
        }
    }

    #[test]
    fn mixed_text_image_text_with_skip() {
        let parts = [
            InsertPart::Text("a".to_string()),
            InsertPart::Text("b".to_string()),
            InsertPart::FilePath("/nonexistent/img.png".to_string()),
            InsertPart::Text("c".to_string()),
        ];
        let steps = plan_insert_sequence(&parts, false);
        // Expected: [Paste("ab"), Skip(3), Paste("c")]
        assert_eq!(steps.len(), 3);
        match &steps[0] {
            InsertStep::Paste { part_index, .. } => assert_eq!(*part_index, 1),
            InsertStep::Skip { .. } => panic!("expected Paste"),
        }
        match &steps[1] {
            InsertStep::Skip { part_index } => assert_eq!(*part_index, 3),
            InsertStep::Paste { .. } => panic!("expected Skip"),
        }
        match &steps[2] {
            InsertStep::Paste { part_index, .. } => assert_eq!(*part_index, 4),
            InsertStep::Skip { .. } => panic!("expected Paste"),
        }
    }
}
