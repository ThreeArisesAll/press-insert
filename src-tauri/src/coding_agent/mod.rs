//! Headless Claude Code invocation subsystem ("Quick Agent" backend).
//!
//! - [`args`]: constructs `claude -p` arguments.
//! - [`stream`]: parses stream-json output into [`stream::CodingAgentEvent`].
//! - [`guard`]: high-risk command classification + `--settings` guard JSON.
//! - [`detect`]: parses `claude --version` / `claude mcp list`.
//!
//! This module only handles "running headless Claude and emitting events" — it doesn't touch
//! audio recording / ASR / frontend. Those are wired by the coordinator (mirroring the existing QA pipeline).

pub mod args;
pub mod commands;
pub mod detect;
pub mod guard;
pub mod stream;

use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;

pub use args::{build_claude_args, CodingAgentPermissionMode, CodingAgentRequest};
pub use detect::McpServerStatus;
pub use stream::{parse_stream_json_line, CodingAgentEvent};

/// Automation preamble for headless Claude.
///
/// Headless `claude -p` is single-run without multi-turn conversation fallback: if the model
/// stops mid-way to ask questions or only provides a plan/half-finished result, this run is
/// wasted. So before handing the user's real request to it, wrap with a goal-driven (/goal-style)
/// automation directive requiring it to complete the task in one shot and return only the final
/// result. All "let Claude work" entry points via [`run_claude_agent`] should use this to
/// construct the prompt.
pub fn autonomous_prompt(task: &str) -> String {
    format!(
        "【自动化任务 · 一次性完成】这是一次无人值守的单次无头运行，没有多轮对话机会，\
你无法事后追问或补充。请把下面的需求当成一个必须在本次运行内彻底达成的目标（等价于先 /goal \
设定目标与完成标准，再自主执行直到达成）：\n\
- 先想清楚目标和「完成」的判定标准，再开始动手；\n\
- 自主、连续地一口气执行到完全完成，不要中途停下来提问或等待确认；遇到歧义按最合理的方式继续；\n\
- 不要只给计划、思路或半成品，也不要留「后续步骤」给别人——要交付最终可用的结果；\n\
- 任务较长也要想办法在这一次运行内拆解并跑完；\n\
- 全部完成后，只输出最终结果本身，不要解释过程、不要前后缀、不要引号。\n\n\
需求：\n{task}"
    )
}

/// Runner deposits events to this sink (coordinator / command layer forwards to Tauri event).
pub type CodingAgentEventSink = tokio::sync::mpsc::UnboundedSender<CodingAgentEvent>;

#[derive(Debug, thiserror::Error)]
pub enum CodingAgentError {
    #[error("Executable not found: {0}")]
    ExecutableNotFound(String),
    #[error("Failed to spawn agent process: {0}")]
    Spawn(String),
    #[error("Agent process exited abnormally (code={0:?})")]
    ProcessExit(Option<i32>),
    #[error("Agent run timed out ({0}s)")]
    Timeout(u64),
    #[error("Cancelled")]
    Cancelled,
    #[error("IO error: {0}")]
    Io(String),
}

/// Augment PATH / HOME for GUI process: macOS processes launched from Finder don't inherit
/// the login shell environment. `claude` is commonly installed at `~/.local/bin` and Homebrew
/// at `/opt/homebrew/bin`.
fn augment_env(cmd: &mut Command) {
    let mut path = std::env::var("PATH").unwrap_or_default();
    if let Some(home_os) = std::env::var_os("HOME") {
        let home = home_os.to_string_lossy().to_string();
        let extras = [
            format!("{home}/.local/bin"),
            "/opt/homebrew/bin".to_string(),
            "/usr/local/bin".to_string(),
        ];
        for extra in extras {
            if !path.split(':').any(|p| p == extra) {
                path = if path.is_empty() {
                    extra
                } else {
                    format!("{extra}:{path}")
                };
            }
        }
        cmd.env("HOME", home);
    }
    cmd.env("PATH", path);
}

fn augmented_command(exe: &str) -> Command {
    let mut cmd = Command::new(exe);
    augment_env(&mut cmd);
    cmd
}

/// `git stash create`: creates a commit object representing the current working state,
/// **without modifying working directory or entering stash list**. Returns the snapshot's commit
/// SHA for `git stash apply <sha>` rollback if issues occur. Returns `None` if no changes.
pub fn create_git_snapshot(cwd: &Path) -> Option<String> {
    let out = std::process::Command::new("git")
        .arg("-C")
        .arg(cwd)
        .args(["stash", "create", "pressinsert-agent-pre-run"])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let sha = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if sha.is_empty() {
        None
    } else {
        Some(sha)
    }
}

/// Detects `claude` version (`None` means not installed or cannot run).
pub async fn detect_claude(exe: &str) -> Option<String> {
    let out = augmented_command(exe)
        .arg("--version")
        .output()
        .await
        .ok()?;
    if !out.status.success() {
        return None;
    }
    detect::parse_claude_version(&String::from_utf8_lossy(&out.stdout))
}

/// List Claude Code's configured MCP servers (including health status).
pub async fn claude_mcp_list(exe: &str) -> Vec<McpServerStatus> {
    match augmented_command(exe).args(["mcp", "list"]).output().await {
        Ok(out) => detect::parse_mcp_list(&String::from_utf8_lossy(&out.stdout)),
        Err(_) => Vec::new(),
    }
}

async fn wait_cancel(cancel: &Arc<AtomicBool>) {
    loop {
        if cancel.load(Ordering::Relaxed) {
            return;
        }
        tokio::time::sleep(Duration::from_millis(150)).await;
    }
}

/// Runs Claude headless once: writes prompt to stdin, parses stream-json line by line, sends
/// events to `sink`. Supports cancellation (`cancel` set to true) and timeout (`req.timeout_secs`);
/// both kill the child process.
pub async fn run_claude_agent(
    exe: &str,
    req: CodingAgentRequest,
    sink: CodingAgentEventSink,
    cancel: Arc<AtomicBool>,
) -> Result<(), CodingAgentError> {
    let args = build_claude_args(&req);
    let mut cmd = augmented_command(exe);
    cmd.args(&args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    if let Some(cwd) = &req.cwd {
        cmd.current_dir(cwd);
    }

    let mut child = cmd.spawn().map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            CodingAgentError::ExecutableNotFound(exe.to_string())
        } else {
            CodingAgentError::Spawn(e.to_string())
        }
    })?;

    // Write prompt to stdin then close it immediately to trigger Claude to start processing.
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(req.prompt.as_bytes()).await;
        let _ = stdin.shutdown().await;
    }

    // Drain stderr in the background to prevent pipe buffer from filling up and blocking
    // the subprocess; use as summary when errors occur.
    let stderr_task = child.stderr.take().map(|s| {
        tokio::spawn(async move {
            let mut buf = String::new();
            let _ = BufReader::new(s).read_to_string(&mut buf).await;
            buf
        })
    });

    let _ = sink.send(CodingAgentEvent::Started {
        session_id: req.session_id.clone(),
    });

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| CodingAgentError::Io("子进程无 stdout".into()))?;
    let mut lines = BufReader::new(stdout).lines();

    let deadline = tokio::time::Instant::now() + Duration::from_secs(req.timeout_secs.max(1));
    let mut got_terminal = false;
    let mut outcome: Result<(), CodingAgentError> = Ok(());

    loop {
        tokio::select! {
            biased;
            _ = wait_cancel(&cancel) => {
                let _ = child.start_kill();
                let _ = sink.send(CodingAgentEvent::Cancelled { session_id: req.session_id.clone() });
                got_terminal = true;
                outcome = Err(CodingAgentError::Cancelled);
                break;
            }
            _ = tokio::time::sleep_until(deadline) => {
                let _ = child.start_kill();
                let _ = sink.send(CodingAgentEvent::Error {
                    session_id: req.session_id.clone(),
                    message: format!("Run timed out ({}s)", req.timeout_secs),
                });
                got_terminal = true;
                outcome = Err(CodingAgentError::Timeout(req.timeout_secs));
                break;
            }
            line = lines.next_line() => {
                match line {
                    Ok(Some(l)) => {
                        if let Some(ev) = parse_stream_json_line(&req.session_id, &l) {
                            if matches!(ev, CodingAgentEvent::Completed { .. } | CodingAgentEvent::Error { .. }) {
                                got_terminal = true;
                            }
                            let _ = sink.send(ev);
                        }
                    }
                    Ok(None) => break, // EOF
                    Err(e) => {
                        outcome = Err(CodingAgentError::Io(e.to_string()));
                        break;
                    }
                }
            }
        }
    }

    let status = child
        .wait()
        .await
        .map_err(|e| CodingAgentError::Io(e.to_string()))?;
    if !status.success() && outcome.is_ok() {
        // Process exited non-zero and we haven't reached terminal yet: add an Error.
        if !got_terminal {
            let stderr = match stderr_task {
                Some(t) => t.await.unwrap_or_default(),
                None => String::new(),
            };
            let summary = stderr.lines().last().unwrap_or("").trim().to_string();
            let _ = sink.send(CodingAgentEvent::Error {
                session_id: req.session_id.clone(),
                message: if summary.is_empty() {
                    format!("agent 异常退出 (code={:?})", status.code())
                } else {
                    summary
                },
            });
        }
        return Err(CodingAgentError::ProcessExit(status.code()));
    }

    outcome
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn autonomous_prompt_wraps_task_with_oneshot_directive() {
        let p = autonomous_prompt("把这段话翻译成英文：你好");
        // Original requirement must be preserved as-is.
        assert!(p.contains("把这段话翻译成英文：你好"));
        // Must contain core constraints: "one-shot completion / single headless run / don't ask questions / output only final result".
        assert!(p.contains("一次性完成"));
        assert!(p.contains("无头"));
        assert!(p.contains("不要中途停下来提问"));
        assert!(p.contains("只输出最终结果"));
        // The requirement must come after the automation directive (directive first, then requirement).
        let directive_idx = p.find("自动化任务").unwrap();
        let task_idx = p.find("把这段话翻译成英文").unwrap();
        assert!(
            directive_idx < task_idx,
            "Automation preamble must come before the requirement"
        );
    }
}
