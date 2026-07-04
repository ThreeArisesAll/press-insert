//! Trigger-pattern parsing from raw keyboard input buffers.
//!
//! Given a character buffer (accumulated keystrokes), detects trigger
//! expressions like `*-123+456` or `=-789` at the rightmost edge, parses
//! the rapid-ID list, and returns the IDs with the token length consumed.
//!
//! * [`extract_trigger_from_buffer`] — the main entry point: find a trigger
//!   prefix, parse the following expression.
//! * [`append_buffer_char_with_limit`] — append a character while respecting
//!   the max buffer length ([`PI_TRIGGER_MAX_BUFFER_LEN`]).

use super::types::{PI_TRIGGER_MAX_BUFFER_LEN, TRIGGER_PREFIXES};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Idle interval after which the input buffer is cleared on the next keystroke.
///
/// Shared by macOS and Windows to keep platform behaviour symmetric. A user
/// who types `*-123`, walks away, and returns to type `+456\n` should not
/// trigger an insert based on the stale prefix.
pub(crate) const BUFFER_IDLE_RESET: Duration = Duration::from_secs(8);

pub(crate) fn extract_trigger_from_buffer(buffer: &str) -> Option<(Vec<i64>, usize)> {
    // Find the rightmost occurrence of any trigger prefix in the buffer.
    let (token_index, prefix_len) = TRIGGER_PREFIXES
        .iter()
        .filter_map(|&prefix| buffer.rfind(prefix).map(|idx| (idx, prefix.len())))
        .max_by_key(|(idx, _)| *idx)?;

    let token = &buffer[token_index..];
    if token.len() <= prefix_len {
        return None;
    }

    let expression = &token[prefix_len..];
    let ids = parse_trigger_expression(expression)?;
    Some((ids, token.chars().count()))
}

fn parse_trigger_expression(expression: &str) -> Option<Vec<i64>> {
    let normalized_expression = normalize_trigger_expression(expression);
    let mut ids = Vec::new();
    for segment in normalized_expression.split('+') {
        let trimmed_segment = segment.trim();
        if trimmed_segment.is_empty() || !trimmed_segment.chars().all(|ch| ch.is_ascii_digit()) {
            return None;
        }

        let parsed = trimmed_segment.parse::<i64>().ok()?;
        if parsed <= 0 {
            return None;
        }
        ids.push(parsed);
    }

    if ids.is_empty() {
        return None;
    }
    Some(ids)
}

fn normalize_trigger_expression(expression: &str) -> String {
    expression
        .chars()
        .map(|ch| match ch {
            '=' | '＋' => '+',
            _ => ch,
        })
        .collect()
}

pub(crate) fn append_buffer_char_with_limit(buffer: &mut String, ch: char) {
    buffer.push(ch);
    while buffer.len() > PI_TRIGGER_MAX_BUFFER_LEN {
        let Some(first_char_len) = buffer.chars().next().map(|c| c.len_utf8()) else {
            break;
        };
        buffer.drain(..first_char_len);
    }
}

#[cfg(test)]
pub(crate) fn extract_trigger_from_runtime_chars(chars: &str) -> Option<(Vec<i64>, usize)> {
    let mut buffer = String::new();

    for ch in chars.chars() {
        append_buffer_char_with_limit(&mut buffer, ch);
    }

    extract_trigger_from_buffer(&buffer)
}

pub(crate) fn clear_runtime_input_buffer<T>(
    runtime: &T,
    input_buffer: impl Fn(&T) -> &Mutex<String>,
) {
    if let Ok(mut buffer) = input_buffer(runtime).lock() {
        buffer.clear();
    }
}

/// Update the last-input timestamp to now. Called on every keystroke so
/// [`reset_buffer_if_idle`] can detect idle gaps.
pub(crate) fn touch_last_input<T>(
    runtime: &T,
    last_input_at: impl Fn(&T) -> &Mutex<Option<Instant>>,
) {
    if let Ok(mut guard) = last_input_at(runtime).lock() {
        *guard = Some(Instant::now());
    }
}

/// Clear the input buffer if the last keystroke happened more than
/// [`BUFFER_IDLE_RESET`] ago. Called at the top of each keypress handler
/// before appending new input.
pub(crate) fn reset_buffer_if_idle<T>(
    runtime: &T,
    last_input_at: impl Fn(&T) -> &Mutex<Option<Instant>>,
    input_buffer: impl Fn(&T) -> &Mutex<String>,
) {
    let should_reset = if let Ok(guard) = last_input_at(runtime).lock() {
        guard
            .map(|instant| instant.elapsed() > BUFFER_IDLE_RESET)
            .unwrap_or(false)
    } else {
        false
    };

    if should_reset {
        clear_runtime_input_buffer(runtime, input_buffer);
    }
}

#[cfg(test)]
mod tests {
    use super::{extract_trigger_from_buffer, extract_trigger_from_runtime_chars};

    #[test]
    fn extract_trigger_parses_single_id() {
        assert_eq!(extract_trigger_from_buffer("*-123"), Some((vec![123], 5)));
    }

    #[test]
    fn extract_trigger_parses_combo_ids() {
        assert_eq!(
            extract_trigger_from_buffer("hello *-3+12+99"),
            Some((vec![3, 12, 99], 9))
        );
    }

    #[test]
    fn extract_trigger_parses_inline_suffix_without_whitespace_boundary() {
        assert_eq!(extract_trigger_from_buffer("333*-56"), Some((vec![56], 4)));
        assert_eq!(
            extract_trigger_from_buffer("333*-56+20"),
            Some((vec![56, 20], 7))
        );
    }

    #[test]
    fn extract_trigger_rejects_invalid_combo_expression() {
        assert_eq!(extract_trigger_from_buffer("*-3++4"), None);
        assert_eq!(extract_trigger_from_buffer("*-3+"), None);
        assert_eq!(extract_trigger_from_buffer("*-3+a"), None);
    }

    #[test]
    fn extract_trigger_accepts_runtime_plus_aliases() {
        assert_eq!(
            extract_trigger_from_buffer("*-56=20"),
            Some((vec![56, 20], 7))
        );
        assert_eq!(
            extract_trigger_from_buffer("*-56＋20"),
            Some((vec![56, 20], 7))
        );
    }

    #[test]
    fn runtime_buffer_capture_extracts_direct_insert_combo_expression() {
        assert_eq!(
            extract_trigger_from_runtime_chars("*-56+20"),
            Some((vec![56, 20], 7))
        );
    }

    #[test]
    fn runtime_buffer_capture_extracts_inline_suffix_expression() {
        assert_eq!(
            extract_trigger_from_runtime_chars("333*-56"),
            Some((vec![56], 4))
        );
        assert_eq!(
            extract_trigger_from_runtime_chars("333*-56+20"),
            Some((vec![56, 20], 7))
        );
    }

    #[test]
    fn extract_trigger_uses_the_last_suffix_token_in_mixed_text() {
        assert_eq!(
            extract_trigger_from_buffer("keep*-12 and replace*-34+55"),
            Some((vec![34, 55], 7))
        );
    }

    #[test]
    fn extract_trigger_rejects_non_numeric_id() {
        assert_eq!(extract_trigger_from_buffer("*-abc"), None);
    }

    #[test]
    fn extract_trigger_rejects_non_positive_id() {
        assert_eq!(extract_trigger_from_buffer("*-0"), None);
    }

    #[test]
    fn extract_trigger_rejects_invalid_combo_segments() {
        assert_eq!(extract_trigger_from_buffer("*-12+"), None);
        assert_eq!(extract_trigger_from_buffer("*-12++3"), None);
        assert_eq!(extract_trigger_from_buffer("*-12+a"), None);
    }

    #[test]
    fn extract_trigger_uses_only_the_suffix_token_length() {
        assert_eq!(extract_trigger_from_buffer("ab*-42"), Some((vec![42], 4)));
    }

    // =- trigger prefix tests

    #[test]
    fn extract_trigger_parses_equals_prefix_single_id() {
        assert_eq!(extract_trigger_from_buffer("=-123"), Some((vec![123], 5)));
    }

    #[test]
    fn extract_trigger_parses_equals_prefix_combo_ids() {
        assert_eq!(
            extract_trigger_from_buffer("hello =-3+12+99"),
            Some((vec![3, 12, 99], 9))
        );
    }

    #[test]
    fn extract_trigger_parses_equals_prefix_inline_suffix() {
        assert_eq!(extract_trigger_from_buffer("333=-56"), Some((vec![56], 4)));
        assert_eq!(
            extract_trigger_from_buffer("333=-56+20"),
            Some((vec![56, 20], 7))
        );
    }

    #[test]
    fn extract_trigger_rejects_equals_prefix_invalid_expression() {
        assert_eq!(extract_trigger_from_buffer("=-3++4"), None);
        assert_eq!(extract_trigger_from_buffer("=-3+"), None);
        assert_eq!(extract_trigger_from_buffer("=-3+a"), None);
        assert_eq!(extract_trigger_from_buffer("=-abc"), None);
        assert_eq!(extract_trigger_from_buffer("=-0"), None);
    }

    #[test]
    fn extract_trigger_accepts_equals_prefix_runtime_plus_aliases() {
        assert_eq!(
            extract_trigger_from_buffer("=-56=20"),
            Some((vec![56, 20], 7))
        );
        assert_eq!(
            extract_trigger_from_buffer("=-56＋20"),
            Some((vec![56, 20], 7))
        );
    }

    #[test]
    fn extract_trigger_prefers_last_prefix_in_mixed_text() {
        // Both *- and =- present; last one wins
        assert_eq!(
            extract_trigger_from_buffer("*-12 and =-34+55"),
            Some((vec![34, 55], 7))
        );
        assert_eq!(
            extract_trigger_from_buffer("=-12 and *-34+55"),
            Some((vec![34, 55], 7))
        );
    }

    #[test]
    fn runtime_buffer_capture_extracts_equals_prefix_combo() {
        assert_eq!(
            extract_trigger_from_runtime_chars("=-56+20"),
            Some((vec![56, 20], 7))
        );
    }

    #[test]
    fn runtime_buffer_capture_extracts_equals_prefix_inline_suffix() {
        assert_eq!(
            extract_trigger_from_runtime_chars("333=-56"),
            Some((vec![56], 4))
        );
        assert_eq!(
            extract_trigger_from_runtime_chars("333=-56+20"),
            Some((vec![56, 20], 7))
        );
    }

    #[test]
    fn append_buffer_char_with_limit_handles_multibyte_overflow_without_panic() {
        use super::append_buffer_char_with_limit;
        let mut buffer = String::new();
        let chinese_char = '中';
        let char_len = chinese_char.len_utf8();
        let target_len = crate::pi_trigger::types::PI_TRIGGER_MAX_BUFFER_LEN;
        let chars_to_fill = target_len / char_len + 1;
        for _ in 0..chars_to_fill {
            append_buffer_char_with_limit(&mut buffer, chinese_char);
        }
        assert!(buffer.len() <= target_len);
        assert!(buffer.chars().all(|c| c == chinese_char));
    }

    #[test]
    fn append_buffer_char_with_limit_preserves_trailing_trigger_on_overflow() {
        use super::append_buffer_char_with_limit;
        let mut buffer = String::new();
        let filler = '中';
        let filler_len = filler.len_utf8();
        let max = crate::pi_trigger::types::PI_TRIGGER_MAX_BUFFER_LEN;
        while buffer.len() + filler_len <= max {
            buffer.push(filler);
        }
        append_buffer_char_with_limit(&mut buffer, '*');
        append_buffer_char_with_limit(&mut buffer, '-');
        append_buffer_char_with_limit(&mut buffer, '7');
        assert!(buffer.len() <= max);
        assert_eq!(buffer.chars().last(), Some('7'));
    }
}
