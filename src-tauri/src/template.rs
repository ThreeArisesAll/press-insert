use serde::Deserialize;
use std::collections::{HashMap, HashSet};

const MAX_VARIABLE_NAME_LEN: usize = 32;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TemplateError {
    MissingVariables(Vec<String>),
}

impl std::fmt::Display for TemplateError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            TemplateError::MissingVariables(variables) => {
                write!(f, "Missing template values for: {}", variables.join(", "))
            }
        }
    }
}

impl std::error::Error for TemplateError {}

fn is_valid_variable_name(name: &str) -> bool {
    let mut chars = name.chars();
    let Some(first) = chars.next() else {
        return false;
    };

    if !(first.is_ascii_alphabetic()) {
        return false;
    }

    if name.len() > MAX_VARIABLE_NAME_LEN {
        return false;
    }

    chars.all(|value| value.is_ascii_alphanumeric() || value == '_')
}

/// Finds the next `{{...}}` token at or after `cursor`.
/// Returns `(start_of_token, end_after_delim, trimmed_variable_name)`.
fn next_template_token<'a>(text: &'a str, cursor: usize) -> Option<(usize, usize, &'a str)> {
    let relative_start = text[cursor..].find("{{")?;
    let start = cursor + relative_start;
    let token_start = start + 2;
    let relative_end = text[token_start..].find("}}")?;
    let token_end = token_start + relative_end;
    Some((start, token_end + 2, text[token_start..token_end].trim()))
}

pub fn extract_variables(text: &str) -> Vec<String> {
    let mut variables = Vec::new();
    let mut seen = HashSet::new();
    let mut cursor = 0usize;

    while let Some((_start, next_cursor, variable_name)) = next_template_token(text, cursor) {
        if is_valid_variable_name(variable_name) && seen.insert(variable_name.to_string()) {
            variables.push(variable_name.to_string());
        }
        cursor = next_cursor;
    }

    variables
}

/// Sanitize a template variable value by removing or replacing control
/// characters that could cause command injection or text formatting issues.
///
/// # Security rationale
///
/// Template variable values are user-provided text that gets substituted
/// into template strings and pasted into the target application. If the
/// target is a terminal, control characters like `\n` can trigger command
/// execution (e.g. `echo hello\nrm -rf /`), and `\t` can trigger
/// auto-completion. Even in non-terminal apps, stray `\r` characters can
/// cause display corruption.
///
/// # Behavior
///
/// * **Terminal targets**: `\n` → space, `\r` → removed, `\t` → space.
///   This prevents command injection via newline injection and avoids
///   triggering shell auto-completion.
/// * **Non-terminal targets**: `\r` → removed. `\n` is preserved so that
///   multi-line text (e.g. addresses, code snippets) renders correctly in
///   text editors, email clients, and chat apps.
///
/// # Parameters
///
/// * `value` — the raw template variable value as provided by the user.
/// * `target_is_terminal` — whether the paste target is a known terminal
///   application. When in doubt, pass `false` to preserve multi-line text;
///   the `\r` removal is always applied as a safe baseline.
///
/// # Examples
///
/// ```
/// # use press_insert_lib::template::sanitize_template_value;
/// assert_eq!(sanitize_template_value("hello\nworld", true),  "hello world");
/// assert_eq!(sanitize_template_value("hello\nworld", false), "hello\nworld");
/// assert_eq!(sanitize_template_value("a\rb\r", true),  "ab");
/// assert_eq!(sanitize_template_value("a\rb\r", false), "ab");
/// assert_eq!(sanitize_template_value("col1\tcol2", true),  "col1 col2");
/// assert_eq!(sanitize_template_value("col1\tcol2", false), "col1\tcol2");
/// ```
pub fn sanitize_template_value(value: &str, target_is_terminal: bool) -> String {
    if target_is_terminal {
        value
            .replace('\n', " ")
            .replace('\r', "")
            .replace('\t', " ")
    } else {
        value.replace('\r', "")
    }
}

/// Sanitize all values in a template values map.
///
/// Convenience wrapper around [`sanitize_template_value`] that applies the
/// sanitization to every value in the map, returning a new `HashMap`.
///
/// Call this before passing template values to [`render_text`] when the
/// rendered text will be pasted into a target application (i.e. not for
/// preview/render-only use cases).
pub fn sanitize_template_values(
    values: &HashMap<String, String>,
    target_is_terminal: bool,
) -> HashMap<String, String> {
    values
        .iter()
        .map(|(k, v)| (k.clone(), sanitize_template_value(v, target_is_terminal)))
        .collect()
}

pub fn render_text(text: &str, values: &HashMap<String, String>) -> Result<String, TemplateError> {
    let mut rendered = String::with_capacity(text.len());
    let mut missing = Vec::new();
    let mut missing_seen = HashSet::new();
    let mut cursor = 0usize;

    while let Some((start, next_cursor, variable_name)) = next_template_token(text, cursor) {
        rendered.push_str(&text[cursor..start]);

        if !is_valid_variable_name(variable_name) {
            rendered.push_str(&text[start..next_cursor]);
            cursor = next_cursor;
            continue;
        }

        // NOTE: Values are substituted as-is without trimming. Trimming
        // would silently discard leading/trailing whitespace that the user
        // may have entered intentionally (e.g. for column alignment). The
        // caller is responsible for sanitizing control characters via
        // [`sanitize_template_values`] before calling this function.
        if let Some(value) = values.get(variable_name) {
            rendered.push_str(value);
        } else if missing_seen.insert(variable_name.to_string()) {
            missing.push(variable_name.to_string());
        }

        cursor = next_cursor;
    }

    rendered.push_str(&text[cursor..]);

    if missing.is_empty() {
        Ok(rendered)
    } else {
        Err(TemplateError::MissingVariables(missing))
    }
}

#[derive(Debug, Deserialize)]
pub struct RenderTemplateTextInput {
    pub text: String,
    pub values: HashMap<String, String>,
}

/// Extract template variables (e.g. `{{name}}`) from text.
#[tauri::command]
pub async fn extract_template_variables(text: String) -> Result<Vec<String>, String> {
    Ok(extract_variables(&text))
}

/// Render a template text by substituting variable values.
#[tauri::command]
pub async fn render_template_text(input: RenderTemplateTextInput) -> Result<String, String> {
    render_text(&input.text, &input.values).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::{extract_variables, render_text, TemplateError};
    use std::collections::HashMap;

    #[test]
    fn extracts_unique_variables_in_order() {
        let variables = extract_variables("Hi {{name}}, ticket {{ticket_id}} for {{name}}.");
        assert_eq!(variables, vec!["name", "ticket_id"]);
    }

    #[test]
    fn ignores_invalid_or_unclosed_tokens() {
        let variables = extract_variables("{{ 123 }} {{name}} {{bad-name}} {{open");
        assert_eq!(variables, vec!["name"]);
    }

    #[test]
    fn renders_template_when_all_values_exist() {
        let mut values = HashMap::new();
        values.insert("name".to_string(), "Alice".to_string());
        values.insert("ticket_id".to_string(), "T-100".to_string());

        let rendered =
            render_text("Hi {{name}} ({{ticket_id}})", &values).expect("template should render");
        assert_eq!(rendered, "Hi Alice (T-100)");
    }

    #[test]
    fn missing_variables_are_reported_once() {
        let mut values = HashMap::new();
        values.insert("name".to_string(), "Alice".to_string());

        let error = render_text("{{name}} {{missing}} {{missing}}", &values)
            .expect_err("missing variables should fail");
        assert_eq!(
            error,
            TemplateError::MissingVariables(vec!["missing".to_string()])
        );
    }

    #[test]
    fn empty_value_is_replaced_with_empty_string() {
        let mut values = HashMap::new();
        values.insert("name".to_string(), "".to_string());

        let rendered =
            render_text("Hello {{name}}!", &values).expect("empty values should be allowed");
        assert_eq!(rendered, "Hello !");
    }

    #[test]
    fn whitespace_in_values_is_preserved() {
        // Leading/trailing whitespace in variable values must be preserved
        // (P2-1 fix). Users may intentionally enter spaces for alignment.
        let mut values = HashMap::new();
        values.insert("name".to_string(), "  Alice  ".to_string());
        values.insert("pad".to_string(), "   ".to_string());

        let rendered = render_text("Hi {{name}}, [{{pad}}]", &values)
            .expect("whitespace values should be allowed");
        assert_eq!(rendered, "Hi   Alice  , [   ]");
    }

    // ── sanitize_template_value ──

    #[test]
    fn sanitize_removes_newlines_and_tabs_for_terminal() {
        let sanitized = super::sanitize_template_value("hello\nworld\t!\rend", true);
        assert_eq!(sanitized, "hello world !end");
    }

    #[test]
    fn sanitize_preserves_newlines_and_tabs_for_non_terminal() {
        let sanitized = super::sanitize_template_value("hello\nworld\t!\rend", false);
        assert_eq!(sanitized, "hello\nworld\t!end");
    }

    #[test]
    fn sanitize_always_removes_carriage_return() {
        let terminal = super::sanitize_template_value("a\rb\r", true);
        let non_terminal = super::sanitize_template_value("a\rb\r", false);
        assert_eq!(terminal, "ab");
        assert_eq!(non_terminal, "ab");
    }

    #[test]
    fn sanitize_handles_empty_string() {
        assert_eq!(super::sanitize_template_value("", true), "");
        assert_eq!(super::sanitize_template_value("", false), "");
    }

    #[test]
    fn sanitize_handles_string_without_control_chars() {
        let value = "Hello, World!";
        assert_eq!(super::sanitize_template_value(value, true), value);
        assert_eq!(super::sanitize_template_value(value, false), value);
    }

    #[test]
    fn sanitize_replaces_multiple_newlines_with_spaces_for_terminal() {
        let sanitized = super::sanitize_template_value("line1\n\nline2", true);
        assert_eq!(sanitized, "line1  line2");
    }

    #[test]
    fn sanitize_template_values_applies_to_all_entries() {
        let mut values = HashMap::new();
        values.insert("a".to_string(), "x\ny".to_string());
        values.insert("b".to_string(), "p\rq".to_string());

        let sanitized = super::sanitize_template_values(&values, true);
        assert_eq!(sanitized.get("a"), Some(&"x y".to_string()));
        assert_eq!(sanitized.get("b"), Some(&"pq".to_string()));
    }
}
