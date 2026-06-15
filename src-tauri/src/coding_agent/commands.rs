//! Tauri commands for "Claude Console": installation detection / MCP list, guardified streaming
//! test run, and cancellation.
//!
//! These commands don't touch audio recording / coordinator — they are the minimum viable
//! vertical slice of the "Quick Agent" engine.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use once_cell::sync::Lazy;
use parking_lot::Mutex;
use serde::Serialize;
use tauri::{AppHandle, Emitter};

use super::detect::{has_computer_use_mcp, McpServerStatus};
use super::guard::build_guard_settings_json;
use super::{
    claude_mcp_list, create_git_snapshot, detect_claude, run_claude_agent,
    CodingAgentPermissionMode, CodingAgentRequest,
};

/// Cancel flag for the current test run (only one run at a time).
static TEST_CANCEL: Lazy<Mutex<Option<Arc<AtomicBool>>>> = Lazy::new(|| Mutex::new(None));

/// Test run counter, gives each run a unique session id (avoids relying on timestamps).
static TEST_COUNTER: Lazy<Mutex<u64>> = Lazy::new(|| Mutex::new(0));

fn next_session_id() -> String {
    let mut c = TEST_COUNTER.lock();
    *c = c.wrapping_add(1);
    format!("console-{}", *c)
}

fn normalize_exe(exe: Option<String>) -> String {
    exe.map(|e| e.trim().to_string())
        .filter(|e| !e.is_empty())
        .unwrap_or_else(|| "claude".to_string())
}

/// Claude Code detection result (sent to frontend, camelCase).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeDetectionWire {
    /// Whether a runnable claude is detected.
    pub installed: bool,
    /// Version string (e.g. "2.1.161").
    pub version: Option<String>,
    /// The actual executable filename/path used.
    pub exe: String,
    /// List of configured MCP servers (including health status).
    pub mcp_servers: Vec<McpServerStatus>,
    /// Whether a desktop-control (computer use) MCP is detected.
    pub has_computer_use: bool,
}

/// Detects if claude is installed, its version, and configured MCP servers (i.e. "computer use" skill detection).
#[tauri::command]
pub async fn coding_agent_detect(exe: Option<String>) -> ClaudeDetectionWire {
    let exe = normalize_exe(exe);
    let version = detect_claude(&exe).await;
    let mcp_servers = if version.is_some() {
        claude_mcp_list(&exe).await
    } else {
        Vec::new()
    };
    let has_computer_use = has_computer_use_mcp(&mcp_servers);
    ClaudeDetectionWire {
        installed: version.is_some(),
        version,
        exe,
        mcp_servers,
        has_computer_use,
    }
}

/// Run claude headlessly with guards, emitting event stream to frontend `coding-agent:test`.
///
/// Security: attaches `--settings` (acceptEdits + high-risk deny), `--max-budget-usd` cost cap;
/// if workdir is a git repo, creates a `git stash create` snapshot before running (can rollback).
#[tauri::command]
pub async fn coding_agent_run_test(
    app: AppHandle,
    prompt: String,
    exe: Option<String>,
    permission_mode: Option<CodingAgentPermissionMode>,
    workdir: Option<String>,
    model: Option<String>,
    max_budget_usd: Option<f64>,
) -> Result<(), String> {
    let prompt = prompt.trim().to_string();
    if prompt.is_empty() {
        return Err("Empty instruction".into());
    }
    let exe = normalize_exe(exe);
    let mode = permission_mode.unwrap_or_default();

    let cwd = workdir
        .map(|w| w.trim().to_string())
        .filter(|w| !w.is_empty())
        .map(std::path::PathBuf::from);

    // Git snapshot before running (only if it's a git repo; non-repo returns None, no side effects).
    if let Some(dir) = &cwd {
        if let Some(sha) = create_git_snapshot(dir) {
            log::info!("[coding-agent] Git snapshot {sha} created before run (revert with git stash apply)");
        }
    }

    // Write guard settings to a temporary file.
    let settings_json = build_guard_settings_json(mode.as_cli_arg(), &[]);
    let settings_path = std::env::temp_dir().join(format!(
        "pressinsert-claude-guard-{}.json",
        uuid::Uuid::new_v4()
    ));
    std::fs::write(
        &settings_path,
        serde_json::to_vec_pretty(&settings_json).map_err(|e| e.to_string())?,
    )
    .map_err(|e| format!("Failed to write guard config: {e}"))?;

    let mut req = CodingAgentRequest::new(next_session_id(), prompt);
    req.cwd = cwd;
    // Console test defaults to sonnet: ~an order of magnitude cheaper than user's default Opus, sufficient for verifying connectivity and streaming.
    req.model = model
        .filter(|m| !m.trim().is_empty())
        .or_else(|| Some("sonnet".to_string()));
    req.permission_mode = mode;
    req.max_budget_usd = max_budget_usd.or(Some(0.5));
    req.timeout_secs = 120;
    req.settings_json_path = Some(settings_path.clone());
    req.session_persistence = false;
    // "Allow + guardrail": allows lightweight actions and resumable edits; high-risk ones are blocked by the deny list.
    req.allowed_tools = vec![
        "Bash".into(),
        "Read".into(),
        "Edit".into(),
        "Write".into(),
        "Glob".into(),
        "Grep".into(),
        // Remove WebFetch: console prompt can also be injected to induce SSRF (consistent with the voice path).
        "WebSearch".into(),
    ];

    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let cancel = Arc::new(AtomicBool::new(false));
    *TEST_CANCEL.lock() = Some(cancel.clone());

    let exe_for_task = exe.clone();
    let handle = tauri::async_runtime::spawn(async move {
        run_claude_agent(&exe_for_task, req, tx, cancel).await
    });

    // Collect and forward: runner ending drops the sink, rx receives None and exits.
    while let Some(ev) = rx.recv().await {
        let _ = app.emit("coding-agent:test", &ev);
    }

    let run_result = handle.await;
    *TEST_CANCEL.lock() = None;
    let _ = std::fs::remove_file(&settings_path);

    match run_result {
        Ok(Ok(())) => Ok(()),
        Ok(Err(e)) => Err(e.to_string()),
        Err(join_err) => Err(format!("agent 任务异常: {join_err}")),
    }
}

/// Cancels the currently running test.
#[tauri::command]
pub fn coding_agent_cancel_test() {
    if let Some(flag) = TEST_CANCEL.lock().clone() {
        flag.store(true, Ordering::Relaxed);
    }
}

/// Locally pre-check if a single command is high-risk, returning the reason
/// (for console to warn users before running).
#[tauri::command]
pub fn coding_agent_command_risk(command: String) -> Option<String> {
    super::guard::is_high_risk_command(&command).map(|r| r.to_string())
}
