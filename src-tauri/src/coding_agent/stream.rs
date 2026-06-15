//! Parses line-by-line JSON output of `claude -p --output-format stream-json`.
//!
//! Event types of interest (others ignored):
//! - `stream_event` → `content_block_delta` → `text_delta`: character-by-character deltas.
//! - `tool_use` blocks in `assistant` messages: tool invocation hints.
//! - `result`: terminal, includes `result` text, `total_cost_usd`, `duration_ms`, `is_error`.

/// Agent event forwarded to the frontend. `kind` acts as the tag; frontend dispatches by `kind`.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum CodingAgentEvent {
    /// Process started.
    Started { session_id: String },
    /// Character-by-character text delta.
    Delta { session_id: String, text: String },
    /// Agent invoked a tool (e.g., Bash / Edit).
    ToolUse { session_id: String, name: String },
    /// Final result of the run.
    Completed {
        session_id: String,
        text: String,
        cost_usd: Option<f64>,
        duration_ms: Option<u64>,
    },
    /// User cancelled.
    Cancelled { session_id: String },
    /// Run error (timeout, process abnormal, parse failure, etc.).
    Error { session_id: String, message: String },
}

/// Parse a single line of stream-json. Unrelated lines return `None` (defensive: returns `None`
/// on parse failure instead of panicking).
pub fn parse_stream_json_line(session_id: &str, line: &str) -> Option<CodingAgentEvent> {
    let line = line.trim();
    if line.is_empty() {
        return None;
    }
    let v: serde_json::Value = serde_json::from_str(line).ok()?;
    match v.get("type")?.as_str()? {
        "stream_event" => {
            let event = v.get("event")?;
            if event.get("type")?.as_str()? != "content_block_delta" {
                return None;
            }
            let delta = event.get("delta")?;
            if delta.get("type")?.as_str()? != "text_delta" {
                return None;
            }
            let text = delta.get("text")?.as_str()?.to_string();
            Some(CodingAgentEvent::Delta {
                session_id: session_id.to_string(),
                text,
            })
        }
        "assistant" => {
            let content = v.get("message")?.get("content")?.as_array()?;
            for block in content {
                if block.get("type").and_then(|t| t.as_str()) == Some("tool_use") {
                    if let Some(name) = block.get("name").and_then(|n| n.as_str()) {
                        return Some(CodingAgentEvent::ToolUse {
                            session_id: session_id.to_string(),
                            name: name.to_string(),
                        });
                    }
                }
            }
            None
        }
        "result" => {
            let is_error = v.get("is_error").and_then(|b| b.as_bool()).unwrap_or(false);
            let text = v
                .get("result")
                .and_then(|r| r.as_str())
                .unwrap_or_default()
                .to_string();
            if is_error {
                Some(CodingAgentEvent::Error {
                    session_id: session_id.to_string(),
                    message: if text.is_empty() {
                        "Agent returned error".to_string()
                    } else {
                        text
                    },
                })
            } else {
                Some(CodingAgentEvent::Completed {
                    session_id: session_id.to_string(),
                    text,
                    cost_usd: v.get("total_cost_usd").and_then(|c| c.as_f64()),
                    duration_ms: v.get("duration_ms").and_then(|d| d.as_u64()),
                })
            }
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_text_delta() {
        let line = r#"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"你好"}}}"#;
        assert_eq!(
            parse_stream_json_line("s1", line),
            Some(CodingAgentEvent::Delta {
                session_id: "s1".into(),
                text: "你好".into()
            })
        );
    }

    #[test]
    fn ignores_non_text_deltas() {
        let line = r#"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"input_json_delta","partial_json":"{"}}}"#;
        assert_eq!(parse_stream_json_line("s1", line), None);
    }

    #[test]
    fn parses_tool_use() {
        let line = r#"{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash","input":{}}]}}"#;
        assert_eq!(
            parse_stream_json_line("s1", line),
            Some(CodingAgentEvent::ToolUse {
                session_id: "s1".into(),
                name: "Bash".into()
            })
        );
    }

    #[test]
    fn parses_successful_result_with_cost() {
        let line = r#"{"type":"result","subtype":"success","is_error":false,"result":"done","total_cost_usd":0.0123,"duration_ms":1500,"session_id":"abc"}"#;
        assert_eq!(
            parse_stream_json_line("s1", line),
            Some(CodingAgentEvent::Completed {
                session_id: "s1".into(),
                text: "done".into(),
                cost_usd: Some(0.0123),
                duration_ms: Some(1500),
            })
        );
    }

    #[test]
    fn parses_error_result() {
        let line = r#"{"type":"result","is_error":true,"result":"boom"}"#;
        assert_eq!(
            parse_stream_json_line("s1", line),
            Some(CodingAgentEvent::Error {
                session_id: "s1".into(),
                message: "boom".into()
            })
        );
    }

    #[test]
    fn ignores_system_init_and_garbage() {
        assert_eq!(
            parse_stream_json_line("s1", r#"{"type":"system","subtype":"init"}"#),
            None
        );
        assert_eq!(parse_stream_json_line("s1", "not json"), None);
        assert_eq!(parse_stream_json_line("s1", ""), None);
    }
}
