//! Trigger-pattern parsing from raw keyboard input buffers.
//!
//! Given a character buffer (accumulated keystrokes), detects trigger
//! expressions like `*-123+456`, `--789` or `=-abc` at the rightmost edge,
//! parses the rapid-ID list, and returns the IDs with the token length consumed.
//!
//! * [`extract_trigger_from_buffer`] — the main entry point: find a trigger
//!   prefix, parse the following expression.
//! * [`append_buffer_char_with_limit`] — append a character while respecting
//!   the max buffer length ([`PI_TRIGGER_MAX_BUFFER_LEN`]).

use super::types::{PI_TRIGGER_MAX_BUFFER_LEN, TRIGGER_PREFIXES};
use crate::insert_types::RapidToken;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Idle interval after which the input buffer is cleared on the next keystroke.
///
/// Shared by macOS and Windows to keep platform behaviour symmetric. A user
/// who types `*-123`, walks away, and returns to type `+456\n` should not
/// trigger an insert based on the stale prefix.
pub(crate) const BUFFER_IDLE_RESET: Duration = Duration::from_secs(8);

pub(super) enum TriggerKey {
    Text(char),
    Backspace,
    Submit,
    Reset,
    Shift,
}

/// Keep only text typed consecutively at the current caret position.
pub(super) fn apply_trigger_key(
    buffer: &mut String,
    key: TriggerKey,
) -> Option<(Vec<RapidToken>, usize)> {
    match key {
        TriggerKey::Text(ch) => append_buffer_char_with_limit(buffer, ch),
        TriggerKey::Backspace => {
            buffer.pop();
        }
        TriggerKey::Submit => {
            let trigger = extract_trigger_from_buffer(buffer);
            buffer.clear();
            return trigger;
        }
        TriggerKey::Reset => buffer.clear(),
        TriggerKey::Shift => {}
    }
    None
}

pub(crate) fn extract_trigger_from_buffer(buffer: &str) -> Option<(Vec<RapidToken>, usize)> {
    // Prefer the complete valid suffix: a later `--` can be part of an alias.
    // Earlier triggers followed by ordinary text or a new *-/=- are invalid,
    // so scanning still selects the final complete Rapid expression.
    buffer.char_indices().find_map(|(token_index, _)| {
        let token = &buffer[token_index..];
        let prefix = TRIGGER_PREFIXES
            .iter()
            .find(|prefix| token.starts_with(**prefix))?;
        let tokens = parse_trigger_expression(&token[prefix.len()..])?;
        Some((tokens, token.chars().count()))
    })
}

fn parse_trigger_expression(expression: &str) -> Option<Vec<RapidToken>> {
    let mut tokens = Vec::new();
    // ponytail: `+` and `,` are the only separators; `=`/`＋` were dropped.
    for segment in expression.split(['+', ',']) {
        let trimmed_segment = segment.trim();
        if trimmed_segment.is_empty() {
            return None;
        }

        // All-digits segment → Rapid ID
        if trimmed_segment.chars().all(|ch| ch.is_ascii_digit()) {
            let parsed = trimmed_segment.parse::<i64>().ok()?;
            if parsed <= 0 {
                return None;
            }
            tokens.push(RapidToken::Id(parsed));
            continue;
        }

        // Otherwise → Rapid Alias candidate
        // Must be [a-zA-Z0-9_-] with at least 1 ASCII letter
        if !trimmed_segment
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_')
        {
            return None;
        }
        if !trimmed_segment.chars().any(|ch| ch.is_ascii_alphabetic()) {
            return None;
        }
        tokens.push(RapidToken::Alias(trimmed_segment.to_lowercase()));
    }

    Some(tokens)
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

pub(crate) fn clear_runtime_input_buffer(input_buffer: &Mutex<String>) {
    if let Ok(mut buffer) = input_buffer.lock() {
        buffer.clear();
    }
}

/// Update the last-input timestamp to now. Called on every keystroke so
/// [`reset_buffer_if_idle`] can detect idle gaps.
pub(crate) fn touch_last_input(last_input_at: &Mutex<Option<Instant>>) {
    if let Ok(mut guard) = last_input_at.lock() {
        *guard = Some(Instant::now());
    }
}

/// Clear the input buffer if the last keystroke happened more than
/// [`BUFFER_IDLE_RESET`] ago. Called at the top of each keypress handler
/// before appending new input.
pub(crate) fn reset_buffer_if_idle(
    last_input_at: &Mutex<Option<Instant>>,
    input_buffer: &Mutex<String>,
) {
    let should_reset = last_input_at
        .lock()
        .map(|guard| {
            guard
                .map(|instant| instant.elapsed() > BUFFER_IDLE_RESET)
                .unwrap_or(false)
        })
        .unwrap_or(false);

    if should_reset {
        clear_runtime_input_buffer(input_buffer);
    }
}

#[cfg(test)]
mod tests {
    use super::{
        append_buffer_char_with_limit, apply_trigger_key, extract_trigger_from_buffer, TriggerKey,
    };
    use crate::insert_types::RapidToken;

    #[test]
    fn interrupted_trigger_cannot_delete_text_and_fresh_input_still_triggers() {
        let mut buffer = String::from("KEEP*-1");
        apply_trigger_key(&mut buffer, TriggerKey::Reset);
        assert_eq!(apply_trigger_key(&mut buffer, TriggerKey::Submit), None);
        for ch in "*-12".chars() {
            apply_trigger_key(&mut buffer, TriggerKey::Text(ch));
        }
        apply_trigger_key(&mut buffer, TriggerKey::Backspace);
        apply_trigger_key(&mut buffer, TriggerKey::Shift);
        assert_eq!(
            apply_trigger_key(&mut buffer, TriggerKey::Submit),
            Some((vec![RapidToken::Id(1)], 3))
        );
        assert_eq!(apply_trigger_key(&mut buffer, TriggerKey::Submit), None);
    }

    #[test]
    fn extract_trigger_parses_single_id() {
        assert_eq!(
            extract_trigger_from_buffer("*-123"),
            Some((vec![RapidToken::Id(123)], 5))
        );
    }

    #[test]
    fn extract_trigger_parses_multi_token_ids() {
        assert_eq!(
            extract_trigger_from_buffer("hello *-3+12+99"),
            Some((
                vec![RapidToken::Id(3), RapidToken::Id(12), RapidToken::Id(99)],
                9
            ))
        );
    }

    #[test]
    fn extract_trigger_parses_inline_suffix_without_whitespace_boundary() {
        assert_eq!(
            extract_trigger_from_buffer("333*-56"),
            Some((vec![RapidToken::Id(56)], 4))
        );
        assert_eq!(
            extract_trigger_from_buffer("333*-56+20"),
            Some((vec![RapidToken::Id(56), RapidToken::Id(20)], 7))
        );
    }

    #[test]
    fn extract_trigger_rejects_invalid_multi_token_expression() {
        assert_eq!(extract_trigger_from_buffer("*-3++4"), None);
        assert_eq!(extract_trigger_from_buffer("*-3+"), None);
        // Spaces inside segments are invalid
        assert_eq!(extract_trigger_from_buffer("*-3+hello world"), None);
    }

    #[test]
    fn extract_trigger_accepts_runtime_plus_aliases() {
        // `=` and fullwidth `＋` are no longer separators — they make the
        // segment invalid (non-alphanumeric char), so the expression rejects.
        assert_eq!(extract_trigger_from_buffer("*-56=20"), None);
        assert_eq!(extract_trigger_from_buffer("*-56＋20"), None);
        // Comma is a valid Rapid ID expression separator
        assert_eq!(
            extract_trigger_from_buffer("*-56,20"),
            Some((vec![RapidToken::Id(56), RapidToken::Id(20)], 7))
        );
        assert_eq!(
            extract_trigger_from_buffer("--56,20,99"),
            Some((
                vec![RapidToken::Id(56), RapidToken::Id(20), RapidToken::Id(99)],
                10
            ))
        );
    }

    #[test]
    fn runtime_buffer_capture_extracts_direct_insert_multi_token_expression() {
        let mut buffer = String::new();
        for ch in "*-56+20".chars() {
            append_buffer_char_with_limit(&mut buffer, ch);
        }
        assert_eq!(
            extract_trigger_from_buffer(&buffer),
            Some((vec![RapidToken::Id(56), RapidToken::Id(20)], 7))
        );
    }

    #[test]
    fn extract_trigger_uses_the_last_suffix_token_in_mixed_text() {
        assert_eq!(
            extract_trigger_from_buffer("keep*-12 and replace*-34+55"),
            Some((vec![RapidToken::Id(34), RapidToken::Id(55)], 7))
        );
    }

    #[test]
    fn extract_trigger_rejects_non_positive_id() {
        assert_eq!(extract_trigger_from_buffer("*-0"), None);
    }

    #[test]
    fn extract_trigger_uses_only_the_suffix_token_length() {
        assert_eq!(
            extract_trigger_from_buffer("ab*-42"),
            Some((vec![RapidToken::Id(42)], 4))
        );
    }

    // -- Rapid Alias tests --

    #[test]
    fn extract_trigger_parses_single_alias() {
        assert_eq!(
            extract_trigger_from_buffer("*-hello"),
            Some((vec![RapidToken::Alias("hello".to_string())], 7))
        );
    }

    #[test]
    fn extract_trigger_parses_alias_with_digits_and_separators() {
        assert_eq!(
            extract_trigger_from_buffer("*-my-alias_1"),
            Some((vec![RapidToken::Alias("my-alias_1".to_string())], 12))
        );
    }

    #[test]
    fn extract_trigger_parses_mixed_id_and_alias() {
        assert_eq!(
            extract_trigger_from_buffer("*-3+hello+99"),
            Some((
                vec![
                    RapidToken::Id(3),
                    RapidToken::Alias("hello".to_string()),
                    RapidToken::Id(99),
                ],
                12
            ))
        );
    }

    #[test]
    fn extract_trigger_lowercases_alias() {
        assert_eq!(
            extract_trigger_from_buffer("*-HelloWorld"),
            Some((vec![RapidToken::Alias("helloworld".to_string())], 12))
        );
    }

    #[test]
    fn extract_trigger_rejects_alias_without_letter() {
        // Pure digits are parsed as ID, not alias
        // "---" has no letter → invalid
        assert_eq!(extract_trigger_from_buffer("*-___"), None);
        assert_eq!(extract_trigger_from_buffer("*---"), None);
    }

    #[test]
    fn extract_trigger_rejects_alias_with_invalid_chars() {
        assert_eq!(extract_trigger_from_buffer("*-hello@world"), None);
        assert_eq!(extract_trigger_from_buffer("*-hello world"), None);
    }

    // -- trigger prefix tests

    #[test]
    fn extract_trigger_parses_dash_prefix_single_id() {
        assert_eq!(
            extract_trigger_from_buffer("--123"),
            Some((vec![RapidToken::Id(123)], 5))
        );
    }

    #[test]
    fn extract_trigger_parses_equals_prefix_single_id() {
        assert_eq!(
            extract_trigger_from_buffer("=-123"),
            Some((vec![RapidToken::Id(123)], 5))
        );
    }

    #[test]
    fn extract_trigger_parses_equals_prefix_alias_and_multi_token() {
        assert_eq!(
            extract_trigger_from_buffer("=-hello"),
            Some((vec![RapidToken::Alias("hello".to_string())], 7))
        );
        assert_eq!(
            extract_trigger_from_buffer("=-3+hello,99"),
            Some((
                vec![
                    RapidToken::Id(3),
                    RapidToken::Alias("hello".to_string()),
                    RapidToken::Id(99),
                ],
                12
            ))
        );
    }

    #[test]
    fn extract_trigger_prefers_last_prefix_across_all_three() {
        // `=-` is the rightmost prefix → it wins over earlier `*-` / `--`.
        assert_eq!(
            extract_trigger_from_buffer("*-12 and =-34+55"),
            Some((vec![RapidToken::Id(34), RapidToken::Id(55)], 7))
        );
        assert_eq!(
            extract_trigger_from_buffer("--12 and =-34,55"),
            Some((vec![RapidToken::Id(34), RapidToken::Id(55)], 7))
        );
    }

    #[test]
    fn extract_trigger_prefers_last_prefix_in_mixed_text() {
        // Both *- and -- present; last one wins
        assert_eq!(
            extract_trigger_from_buffer("*-12 and --34+55"),
            Some((vec![RapidToken::Id(34), RapidToken::Id(55)], 7))
        );
        assert_eq!(
            extract_trigger_from_buffer("--12 and *-34+55"),
            Some((vec![RapidToken::Id(34), RapidToken::Id(55)], 7))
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

#[cfg(test)]
mod regression_tests {
    use super::*;
    #[test]
    fn aliases_keep_internal_and_leading_dashes_for_all_prefixes() {
        for prefix in TRIGGER_PREFIXES {
            for alias in ["my--alias", "-alias", "--alias", "a---b", "my--ALIAS"] {
                let expression = format!("{prefix}{alias}");
                assert_eq!(
                    extract_trigger_from_buffer(&expression),
                    Some((
                        vec![RapidToken::Alias(alias.to_lowercase())],
                        expression.chars().count()
                    ))
                );
                let expression = format!("{prefix}1+{alias},2");
                assert_eq!(
                    extract_trigger_from_buffer(&expression),
                    Some((
                        vec![
                            RapidToken::Id(1),
                            RapidToken::Alias(alias.to_lowercase()),
                            RapidToken::Id(2)
                        ],
                        expression.chars().count()
                    ))
                );
            }
        }
        assert_eq!(
            extract_trigger_from_buffer("先前*-x--y next=-my--alias"),
            Some((vec![RapidToken::Alias("my--alias".into())], 11))
        );
    }
    #[test]
    fn regression_valid_alias_containing_dash_prefix_must_keep_entire_token() {
        assert_eq!(
            extract_trigger_from_buffer("*-my--alias"),
            Some((vec![RapidToken::Alias("my--alias".into())], 11))
        );
    }
    #[test]
    fn regression_multi_token_must_not_drop_tokens_before_alias_dash_prefix() {
        assert_eq!(
            extract_trigger_from_buffer("*-1+my--alias"),
            Some((
                vec![RapidToken::Id(1), RapidToken::Alias("my--alias".into())],
                13
            ))
        );
    }
}
