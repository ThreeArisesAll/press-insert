#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::process::Command;

fn run_startup_self_check(extra_args: &[&str]) -> serde_json::Value {
    let output = Command::new(env!("CARGO_BIN_EXE_press-insert"))
        .arg("--self-check-startup-args")
        .args(extra_args)
        .output()
        .expect("self-check process should run");

    assert!(
        output.status.success(),
        "self-check process failed: status={:?}, stderr={}",
        output.status.code(),
        String::from_utf8_lossy(&output.stderr)
    );

    let stdout = String::from_utf8(output.stdout).expect("stdout should be utf-8");
    serde_json::from_str(stdout.trim()).expect("stdout should be valid json")
}

#[test]
fn self_check_reports_autostart_false_without_flag() {
    let result = run_startup_self_check(&[]);
    assert_eq!(
        result.get("autostart").and_then(|value| value.as_bool()),
        Some(false)
    );
}

#[test]
fn self_check_reports_autostart_true_with_flag() {
    let result = run_startup_self_check(&["--autostart"]);
    assert_eq!(
        result.get("autostart").and_then(|value| value.as_bool()),
        Some(true)
    );
}
