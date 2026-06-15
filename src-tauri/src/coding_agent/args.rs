//! Constructs arguments for headless Claude Code (`claude -p`) invocation.
//!
//! Pure logic: translates a [`CodingAgentRequest`] into a `claude` command-line argument list.
//! The prompt itself **does not** go into argv (to avoid leaking into process list);
//! the runner writes it to stdin.

use std::path::PathBuf;

/// Claude Code permission mode, corresponding to CLI `--permission-mode` values (verified for local v2.1.161).
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CodingAgentPermissionMode {
    /// Read-only/plan mode: does not modify files.
    Plan,
    /// Default: requires confirmation for each action (in headless mode most are denied, rarely used).
    Default,
    /// Allows resumable edits/actions (default for this project's "allow + guardrail" approach).
    AcceptEdits,
    /// Skips all permission checks — advanced zone only, never use as default.
    BypassPermissions,
}

impl CodingAgentPermissionMode {
    /// String to pass to `--permission-mode`.
    pub fn as_cli_arg(self) -> &'static str {
        match self {
            Self::Plan => "plan",
            Self::Default => "default",
            Self::AcceptEdits => "acceptEdits",
            Self::BypassPermissions => "bypassPermissions",
        }
    }
}

impl Default for CodingAgentPermissionMode {
    fn default() -> Self {
        Self::AcceptEdits
    }
}

/// Complete request for one headless agent run.
#[derive(Debug, Clone)]
pub struct CodingAgentRequest {
    /// Session identifier, used to discard late-arriving events.
    pub session_id: String,
    /// Final instruction to send to Claude (written to stdin, not in argv).
    pub prompt: String,
    /// Working directory; also used as `--add-dir` to limit file scope.
    pub cwd: Option<PathBuf>,
    pub model: Option<String>,
    pub fallback_model: Option<String>,
    pub permission_mode: CodingAgentPermissionMode,
    pub allowed_tools: Vec<String>,
    pub disallowed_tools: Vec<String>,
    /// Hard cost cap per run (`--max-budget-usd`).
    pub max_budget_usd: Option<f64>,
    /// Run timeout in seconds.
    pub timeout_secs: u64,
    /// Extra system prompt (`--append-system-prompt`).
    pub extra_system_prompt: Option<String>,
    /// Guard settings JSON file path (`--settings`).
    pub settings_json_path: Option<PathBuf>,
    /// Whether to preserve session (false adds `--no-session-persistence`, faster for quick tasks).
    pub session_persistence: bool,
    /// Continue from the most recent session (`--continue`). Used for PressInsert Computer Use
    /// continuous dialogue: from round 2 onwards it carries context.
    pub continue_session: bool,
}

impl CodingAgentRequest {
    /// Minimal constructor: only session id and prompt; rest use conservative defaults.
    pub fn new(session_id: impl Into<String>, prompt: impl Into<String>) -> Self {
        Self {
            session_id: session_id.into(),
            prompt: prompt.into(),
            cwd: None,
            model: None,
            fallback_model: None,
            permission_mode: CodingAgentPermissionMode::default(),
            allowed_tools: Vec::new(),
            disallowed_tools: Vec::new(),
            max_budget_usd: None,
            timeout_secs: 300,
            extra_system_prompt: None,
            settings_json_path: None,
            session_persistence: true,
            continue_session: false,
        }
    }
}

/// Builds command-line arguments for `claude` (excluding the executable itself and the prompt).
///
/// Always uses headless streaming: `-p --output-format stream-json --verbose --include-partial-messages`,
/// so the frontend receives word-by-word deltas.
pub fn build_claude_args(req: &CodingAgentRequest) -> Vec<String> {
    let mut args: Vec<String> = vec![
        "-p".into(),
        "--output-format".into(),
        "stream-json".into(),
        "--verbose".into(),
        "--include-partial-messages".into(),
        "--permission-mode".into(),
        req.permission_mode.as_cli_arg().into(),
    ];

    if let Some(model) = &req.model {
        args.push("--model".into());
        args.push(model.clone());
    }
    if let Some(fm) = &req.fallback_model {
        args.push("--fallback-model".into());
        args.push(fm.clone());
    }
    if let Some(cwd) = &req.cwd {
        args.push("--add-dir".into());
        args.push(cwd.to_string_lossy().into_owned());
    }
    if !req.allowed_tools.is_empty() {
        args.push("--allowedTools".into());
        args.push(req.allowed_tools.join(","));
    }
    if !req.disallowed_tools.is_empty() {
        args.push("--disallowedTools".into());
        args.push(req.disallowed_tools.join(","));
    }
    if let Some(budget) = req.max_budget_usd {
        args.push("--max-budget-usd".into());
        args.push(format!("{budget}"));
    }
    if let Some(path) = &req.settings_json_path {
        args.push("--settings".into());
        args.push(path.to_string_lossy().into_owned());
    }
    if let Some(sp) = &req.extra_system_prompt {
        args.push("--append-system-prompt".into());
        args.push(sp.clone());
    }
    if !req.session_persistence {
        args.push("--no-session-persistence".into());
    }
    if req.continue_session {
        args.push("--continue".into());
    }

    args
}

#[cfg(test)]
mod tests {
    use super::*;

    fn arg_value<'a>(args: &'a [String], flag: &str) -> Option<&'a str> {
        args.iter()
            .position(|a| a == flag)
            .and_then(|i| args.get(i + 1))
            .map(|s| s.as_str())
    }

    #[test]
    fn default_args_are_headless_streaming() {
        let req = CodingAgentRequest::new("s1", "hello");
        let args = build_claude_args(&req);
        assert!(args.contains(&"-p".to_string()));
        assert_eq!(arg_value(&args, "--output-format"), Some("stream-json"));
        assert!(args.contains(&"--verbose".to_string()));
        assert!(args.contains(&"--include-partial-messages".to_string()));
        // Prompt must not appear in argv.
        assert!(!args.iter().any(|a| a.contains("hello")));
    }

    #[test]
    fn permission_mode_maps_to_cli_string() {
        assert_eq!(CodingAgentPermissionMode::Plan.as_cli_arg(), "plan");
        assert_eq!(
            CodingAgentPermissionMode::AcceptEdits.as_cli_arg(),
            "acceptEdits"
        );
        assert_eq!(
            CodingAgentPermissionMode::BypassPermissions.as_cli_arg(),
            "bypassPermissions"
        );
        let mut req = CodingAgentRequest::new("s", "p");
        req.permission_mode = CodingAgentPermissionMode::Plan;
        assert_eq!(
            arg_value(&build_claude_args(&req), "--permission-mode"),
            Some("plan")
        );
    }

    #[test]
    fn default_permission_mode_is_accept_edits() {
        assert_eq!(
            CodingAgentPermissionMode::default(),
            CodingAgentPermissionMode::AcceptEdits
        );
    }

    #[test]
    fn optional_flags_are_emitted_when_set() {
        let mut req = CodingAgentRequest::new("s", "p");
        req.model = Some("sonnet".into());
        req.fallback_model = Some("haiku".into());
        req.max_budget_usd = Some(0.5);
        req.cwd = Some(PathBuf::from("/tmp/work"));
        req.allowed_tools = vec!["Bash(git *)".into(), "Edit".into()];
        req.disallowed_tools = vec!["Bash(rm -rf:*)".into()];
        req.settings_json_path = Some(PathBuf::from("/tmp/guard.json"));
        req.extra_system_prompt = Some("be terse".into());
        req.session_persistence = false;

        let args = build_claude_args(&req);
        assert_eq!(arg_value(&args, "--model"), Some("sonnet"));
        assert_eq!(arg_value(&args, "--fallback-model"), Some("haiku"));
        assert_eq!(arg_value(&args, "--max-budget-usd"), Some("0.5"));
        assert_eq!(arg_value(&args, "--add-dir"), Some("/tmp/work"));
        assert_eq!(arg_value(&args, "--allowedTools"), Some("Bash(git *),Edit"));
        assert_eq!(
            arg_value(&args, "--disallowedTools"),
            Some("Bash(rm -rf:*)")
        );
        assert_eq!(arg_value(&args, "--settings"), Some("/tmp/guard.json"));
        assert_eq!(arg_value(&args, "--append-system-prompt"), Some("be terse"));
        assert!(args.contains(&"--no-session-persistence".to_string()));
    }

    #[test]
    fn optional_flags_absent_by_default() {
        let req = CodingAgentRequest::new("s", "p");
        let args = build_claude_args(&req);
        assert!(arg_value(&args, "--model").is_none());
        assert!(arg_value(&args, "--max-budget-usd").is_none());
        assert!(!args.contains(&"--no-session-persistence".to_string()));
    }
}
