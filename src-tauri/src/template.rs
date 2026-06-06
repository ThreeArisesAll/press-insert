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

        let resolved = values.get(variable_name).map(|value| value.trim());

        if let Some(value) = resolved {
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
        values.insert("greeting".to_string(), "   ".to_string());

        let rendered = render_text("Hello {{name}}, {{greeting}}!", &values)
            .expect("empty values should be allowed");
        assert_eq!(rendered, "Hello , !");
    }
}
