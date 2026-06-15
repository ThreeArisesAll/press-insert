use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use super::*;

/// Less Computer floating window Tauri event name (subscribed by frontend LessComputerPanel).
const LESS_COMPUTER_EVENT: &str = "less-computer:event";

/// Less Computer inline approval: token → oneshot sender registry for pending user decisions.
///
/// Headless `claude -p` has no mid-run `--permission-prompt-tool` channel (v2.1.165 not supported),
/// so guard interception happens after "entire round completed, guard deny takes effect". This
/// registry is the approval UI's live circuit: backend sends `approval` event and hangs a oneshot
/// receiver here, waiting for frontend `less_computer_approve` command to parse user decision
/// (true=Approve / false=Deny).
static LESS_COMPUTER_APPROVALS: std::sync::OnceLock<
    std::sync::Mutex<std::collections::HashMap<String, tokio::sync::oneshot::Sender<bool>>>,
> = std::sync::OnceLock::new();

fn less_computer_approvals(
) -> &'static std::sync::Mutex<std::collections::HashMap<String, tokio::sync::oneshot::Sender<bool>>>
{
    LESS_COMPUTER_APPROVALS.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()))
}

/// Called by the frontend `less_computer_approve` command: resolves a pending approval by token.
/// Silently ignored when the token does not exist (already timed out / already resolved).
pub(crate) fn resolve_less_computer_approval(token: &str, approved: bool) {
    let sender = less_computer_approvals()
        .lock()
        .ok()
        .and_then(|mut m| m.remove(token));
    if let Some(tx) = sender {
        let _ = tx.send(approved);
        log::info!("[less-computer] approval token={token} approved={approved}");
    } else {
        log::info!("[less-computer] 审批 token={token} 已失效（超时/重复）");
    }
}

/// Emit an event to Less Computer floating window (macOS only; frontend renders chat structure by `kind`).
fn emit_less_computer(inner: &Arc<Inner>, payload: serde_json::Value) {
    if let Some(app) = inner.app.lock().clone() {
        let _ = app.emit_to("less-computer", LESS_COMPUTER_EVENT, payload);
    }
}

/// Less Computer wrap-up: treats transcript as instruction for headless Claude, results
/// displayed via capsule (not inserted at cursor).
pub(crate) async fn run_voice_agent_transcript(
    inner: &Arc<Inner>,
    _session_id: SessionId,
    transcript: String,
    elapsed: u64,
) -> Result<(), String> {
    log::info!(
        "[coord] Cloud Agent voice: instruction {} chars",
        transcript.chars().count()
    );
    // Capsule retains "processing" feedback (familiar small recording bar state machine for users);
    // chat floating window carries the full conversation.
    emit_capsule(
        inner,
        CapsuleState::Polishing,
        0.0,
        elapsed,
        Some("Claude processing...".to_string()),
        None,
    );

    // Chat floating window: show window + drop user bubble (voice instruction transcription).
    // macOS only (gated inside the helper).
    if let Some(app) = inner.app.lock().clone() {
        crate::show_less_computer_window(&app);
        // Full-screen rainbow border was lit when key was pressed (handle_less_computer_pressed);
        // don't repeat here.
    }
    // Continuous conversation: if floating window already has an in-progress session,
    // this round uses `claude --continue` to continue context; otherwise it's a fresh session.
    // dismiss close-window resets the flag to false.
    let continue_session = inner
        .less_computer_conversation
        .swap(true, Ordering::SeqCst);
    emit_less_computer(
        inner,
        serde_json::json!({ "kind": "user", "text": transcript, "fresh": !continue_session }),
    );

    let prefs = inner.prefs.get();
    // Working directory: user's configured workdir, otherwise $HOME. --add-dir scopes file access to it.
    let cwd = prefs
        .coding_agent_workdir
        .clone()
        .filter(|d| !d.trim().is_empty())
        .map(std::path::PathBuf::from)
        .or_else(|| std::env::var("HOME").ok().map(std::path::PathBuf::from));
    // Git snapshot before running (only valid if cwd is a git repo; no-op for non-repo),
    // useful for rolling back file changes.
    if let Some(dir) = &cwd {
        if let Some(sha) = crate::coding_agent::create_git_snapshot(dir) {
            log::info!("[less-computer] pre-run git snapshot {sha} (git stash apply can rollback)");
        }
    }

    // Guardrails: the voice → shell fully-automated path forbids bypassPermissions (no human review,
    // effects apply immediately). Even if user set bypass in preferences, downgrade to acceptEdits
    // (still has deny guardrails).
    let mode = match coding_agent_mode_from_pref(&prefs.coding_agent_permission_mode) {
        crate::coding_agent::CodingAgentPermissionMode::BypassPermissions => {
            log::warn!(
                "[less-computer] voice Agent path forbids bypassPermissions, downgraded to acceptEdits (guardrails preserved)"
            );
            crate::coding_agent::CodingAgentPermissionMode::AcceptEdits
        }
        other => other,
    };
    let model = prefs
        .coding_agent_model
        .clone()
        .filter(|m| !m.trim().is_empty())
        .or_else(|| Some("sonnet".to_string()));
    let prompt = crate::coding_agent::autonomous_prompt(&transcript);

    // Round 1: default guardrails (high-risk all deny). After running, if guard interception is
    // detected, show approval card; if user Approves, remove that high-risk mode from deny in
    // round 2 and add to allowed, re-run once.
    let outcome = run_less_computer_once(
        inner,
        &prompt,
        cwd.as_deref(),
        mode,
        model.as_deref(),
        &[],
        continue_session,
    )
    .await;

    let final_outcome = match maybe_request_approval(inner, &outcome).await {
        Some(approved_pattern) => {
            log::info!("[less-computer] approval granted, re-running with high-risk mode allowed: {approved_pattern}");
            run_less_computer_once(
                inner,
                &prompt,
                cwd.as_deref(),
                mode,
                model.as_deref(),
                &[approved_pattern],
                continue_session,
            )
            .await
        }
        None => outcome,
    };

    inner.state.lock().phase = SessionPhase::Idle;
    // Work complete: turn off full-screen rainbow border (chat floating window persists,
    // waiting for user to read/close).
    if let Some(app) = inner.app.lock().clone() {
        crate::hide_less_computer_glow(&app);
    }

    match final_outcome {
        LessComputerOutcome::Done { text, cost_usd } => {
            let text = text.trim().to_string();
            if text.is_empty() {
                let msg = "Claude 无结果（确认已登录 claude 且额度充足）".to_string();
                emit_less_computer(
                    inner,
                    serde_json::json!({ "kind": "error", "message": msg }),
                );
                emit_capsule(inner, CapsuleState::Error, 0.0, elapsed, Some(msg), None);
                schedule_capsule_idle(inner, CAPSULE_AUTO_HIDE_DELAY_MS);
                return Err("voice agent empty".to_string());
            }
            log::info!("[coord] Cloud Agent 语音：返回 {} 字", text.chars().count());
            emit_less_computer(
                inner,
                serde_json::json!({ "kind": "completed", "text": text, "costUsd": cost_usd }),
            );
            emit_capsule(inner, CapsuleState::Done, 0.0, elapsed, Some(text), None);
            schedule_capsule_idle(inner, CAPSULE_AUTO_HIDE_DELAY_MS);
            Ok(())
        }
        LessComputerOutcome::Failed { message } => {
            log::warn!("[coord] Cloud Agent voice failed: {message}");
            emit_less_computer(
                inner,
                serde_json::json!({ "kind": "error", "message": message }),
            );
            emit_capsule(
                inner,
                CapsuleState::Error,
                0.0,
                elapsed,
                Some(message),
                None,
            );
            schedule_capsule_idle(inner, CAPSULE_AUTO_HIDE_DELAY_MS);
            Err("voice agent failed".to_string())
        }
        LessComputerOutcome::Cancelled => {
            log::info!("[coord] Cloud Agent 语音已取消");
            emit_less_computer(inner, serde_json::json!({ "kind": "cancelled" }));
            emit_capsule(inner, CapsuleState::Cancelled, 0.0, elapsed, None, None);
            schedule_capsule_idle(inner, CAPSULE_AUTO_HIDE_DELAY_MS);
            Err("voice agent cancelled".to_string())
        }
    }
}

/// Result of one round of headless Less Computer execution.
enum LessComputerOutcome {
    Done { text: String, cost_usd: Option<f64> },
    Failed { message: String },
    Cancelled,
}

/// Runs one round of headless Claude ("allow + guardrails"), streaming Delta/ToolUse
/// in real-time to the chat floating window, converging to [`LessComputerOutcome`].
/// `extra_allow_patterns` are high-risk substrings approved by user after inline approval
/// (e.g., "git push --force"): removed from deny list + added to allowed as `Bash(<pat>:*)`.
async fn run_less_computer_once(
    inner: &Arc<Inner>,
    prompt: &str,
    cwd: Option<&std::path::Path>,
    mode: crate::coding_agent::CodingAgentPermissionMode,
    model: Option<&str>,
    extra_allow_patterns: &[String],
    continue_session: bool,
) -> LessComputerOutcome {
    // Guardrail deny: default all; patterns approved via approval UI are removed from deny.
    // The approval UI only returns the single matched high-risk substring, but equivalent
    // variants exist for the same risk (e.g., --force / -f). Release by entire "risk-equivalent
    // group": releasing only the clicked one would still block equivalent variants (deny takes
    // precedence over allow). See guard::risk_equivalent_patterns.
    let mut deny = crate::coding_agent::guard::default_deny_rules();
    let approved_patterns: Vec<String> = extra_allow_patterns
        .iter()
        .flat_map(|p| {
            let group = crate::coding_agent::guard::risk_equivalent_patterns(p);
            if group.is_empty() {
                vec![p.clone()]
            } else {
                group.into_iter().map(|s| s.to_string()).collect()
            }
        })
        .collect();
    let allow_rules: Vec<String> = approved_patterns
        .iter()
        .map(|p| format!("Bash({p}:*)"))
        .collect();
    if !allow_rules.is_empty() {
        deny.retain(|d| !allow_rules.iter().any(|a| a == d));
    }
    let settings_json = serde_json::json!({
        "permissions": { "defaultMode": mode.as_cli_arg(), "deny": deny }
    });
    let settings_path = std::env::temp_dir().join(format!(
        "pressinsert-less-computer-guard-{}.json",
        uuid::Uuid::new_v4()
    ));
    // fail-closed: if serialization or write fails, abort immediately rather than handing
    // an invalid path to `claude -p --settings` (missing file = completely bare run).
    // Prefer not running over running unguarded.
    let settings_bytes = match serde_json::to_vec_pretty(&settings_json) {
        Ok(b) => b,
        Err(e) => {
            log::warn!("[less-computer] guardrail config serialization failed: {e}");
            return LessComputerOutcome::Failed {
                message:
                    "Guardrail config write failed, aborted (refusing to run without guardrails)"
                        .into(),
            };
        }
    };
    if let Err(e) = std::fs::write(&settings_path, settings_bytes) {
        log::warn!("[less-computer] guardrail config write failed: {e}");
        return LessComputerOutcome::Failed {
            message: "Guardrail config write failed, aborted (refusing to run without guardrails)"
                .into(),
        };
    }

    let mut req = crate::coding_agent::CodingAgentRequest::new("less-computer", prompt.to_string());
    req.cwd = cwd.map(|p| p.to_path_buf());
    req.model = model.map(|m| m.to_string());
    req.permission_mode = mode;
    // Only set after guardrail write succeeds: write failure already fail-closed above,
    // won't run with invalid path.
    req.settings_json_path = Some(settings_path.clone());
    // Remove WebFetch: without outbound whitelist it is a prompt injection SSRF surface
    // (inducing fetches of internal/metadata endpoints). Keep WebSearch (uses search engine,
    // doesn't directly grab arbitrary URLs).
    req.allowed_tools = vec![
        "Bash".into(),
        "Read".into(),
        "Edit".into(),
        "Write".into(),
        "Glob".into(),
        "Grep".into(),
        "WebSearch".into(),
    ];
    req.allowed_tools.extend(allow_rules);
    // Real tasks (launching apps, multi-step operations, file reads/writes) often exceed 120s/$0.5
    // → frequent "operation timed out". Relax to 5 min/$2, giving multi-step tasks enough runway;
    // still have hard budget cap as fallback, won't run infinitely or burn money.
    req.max_budget_usd = Some(2.0);
    req.timeout_secs = 300;
    // Continuous conversation needs session persistence: this round saves (for next --continue),
    // round 2+ carries --continue to continue context.
    req.session_persistence = true;
    req.continue_session = continue_session;

    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let cancel = Arc::new(AtomicBool::new(false));
    let cancel_for_runner = Arc::clone(&cancel);
    let run = async_runtime::spawn(async move {
        crate::coding_agent::run_claude_agent("claude", req, tx, cancel_for_runner).await
    });
    let cancel_for_watcher = Arc::clone(&cancel);
    let inner_for_cancel = Arc::clone(inner);
    let cancel_watcher = async_runtime::spawn(async move {
        loop {
            if cancel_for_watcher.load(Ordering::Relaxed) {
                return;
            }
            if inner_for_cancel.state.lock().cancelled {
                cancel_for_watcher.store(true, Ordering::Relaxed);
                return;
            }
            tokio::time::sleep(std::time::Duration::from_millis(120)).await;
        }
    });

    let mut final_text = String::new();
    let mut cost_usd: Option<f64> = None;
    let mut error_msg: Option<String> = None;
    let mut cancelled = false;
    while let Some(ev) = rx.recv().await {
        use crate::coding_agent::CodingAgentEvent as E;
        match ev {
            E::Started { .. } => {
                emit_less_computer(inner, serde_json::json!({ "kind": "started" }));
            }
            E::Delta { text, .. } => {
                emit_less_computer(inner, serde_json::json!({ "kind": "delta", "text": text }));
            }
            E::ToolUse { name, .. } => {
                emit_less_computer(inner, serde_json::json!({ "kind": "tool", "name": name }));
            }
            E::Completed {
                text, cost_usd: c, ..
            } => {
                final_text = text;
                cost_usd = c;
            }
            E::Error { message, .. } => error_msg = Some(message),
            E::Cancelled { .. } => cancelled = true,
        }
    }
    let run_result = run.await;
    cancel.store(true, Ordering::Relaxed);
    let _ = cancel_watcher.await;
    let _ = std::fs::remove_file(&settings_path);

    if cancelled
        || matches!(
            &run_result,
            Ok(Err(crate::coding_agent::CodingAgentError::Cancelled))
        )
    {
        return LessComputerOutcome::Cancelled;
    }

    let trimmed = final_text.trim().to_string();
    if !trimmed.is_empty() {
        LessComputerOutcome::Done {
            text: trimmed,
            cost_usd,
        }
    } else {
        let message = error_msg
            .or_else(|| match run_result {
                Ok(Err(e)) => Some(e.to_string()),
                _ => None,
            })
            .unwrap_or_else(|| {
                "Claude returned no result (verify claude is logged in and quota is sufficient)"
                    .to_string()
            });
        LessComputerOutcome::Failed { message }
    }
}

// Guardrail interception detection + inline approval (best-effort).
//
// Headless `claude -p` (v2.1.165) has no mid-run `--permission-prompt-tool` channel, so
// we can only judge after "one round completed" whether guardrails blocked a high-risk action:
// scan final text for high-risk patterns + permission/denied/blocked keywords. On hit, emit
// `approval` event and hang a oneshot waiting for user decision (frontend Approve/Deny →
// `less_computer_approve` command parses).
//
// Returns `Some(pattern)` if user Approved a high-risk pattern → caller should allow that
// pattern and re-run another round; `None` means no approval needed / user Denied / timeout.
// **Note** this is "re-run with allowance" not true mid-run continuation — there's no clean
// mid-run round-trip under headless; see report for details.
async fn maybe_request_approval(
    inner: &Arc<Inner>,
    outcome: &LessComputerOutcome,
) -> Option<String> {
    let text = match outcome {
        LessComputerOutcome::Done { text, .. } => text.as_str(),
        LessComputerOutcome::Failed { message } => message.as_str(),
        LessComputerOutcome::Cancelled => return None,
    };
    let lowered = text.to_lowercase();
    // Must see both "deny/permission/blocked" semantics + some known high-risk pattern to
    // consider it a guardrail block, avoiding misidentifying normal mentions of "rm" in
    // responses as approval requests.
    let mentions_block = [
        "denied",
        "permission",
        "not allowed",
        "blocked",
        "拒绝",
        "权限",
        "被拦",
    ]
    .iter()
    .any(|kw| lowered.contains(kw));
    if !mentions_block {
        return None;
    }
    let hit = crate::coding_agent::guard::HIGH_RISK_PATTERNS
        .iter()
        .find(|(pat, _)| lowered.contains(*pat))?;
    let (pattern, reason) = (hit.0.to_string(), hit.1.to_string());

    // Hang oneshot to wait for user decision.
    let token = uuid::Uuid::new_v4().to_string();
    let (tx, rx) = tokio::sync::oneshot::channel::<bool>();
    if let Ok(mut map) = less_computer_approvals().lock() {
        map.insert(token.clone(), tx);
    }
    emit_less_computer(
        inner,
        serde_json::json!({
            "kind": "approval",
            "token": token,
            "command": pattern,
            "reason": reason,
        }),
    );

    // Wait for user to click Approve/Deny; 90s no-response treated as Deny and cleans up registry.
    let approved = match tokio::time::timeout(std::time::Duration::from_secs(90), rx).await {
        Ok(Ok(v)) => v,
        _ => {
            less_computer_approvals()
                .lock()
                .ok()
                .map(|mut m| m.remove(&token));
            false
        }
    };
    if approved {
        Some(pattern)
    } else {
        None
    }
}

/// Maps the permission mode string from prefs to enum; unknown values fall back to acceptEdits
/// (grant+guardrails default).
fn coding_agent_mode_from_pref(s: &str) -> crate::coding_agent::CodingAgentPermissionMode {
    use crate::coding_agent::CodingAgentPermissionMode as M;
    match s.trim() {
        "plan" => M::Plan,
        "default" => M::Default,
        "bypassPermissions" => M::BypassPermissions,
        _ => M::AcceptEdits,
    }
}
