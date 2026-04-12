#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use std::path::PathBuf;

#[test]
fn main_window_starts_hidden_in_tauri_config() {
    let config_path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tauri.conf.json");
    let raw = fs::read_to_string(config_path).expect("tauri.conf.json must be readable");
    let parsed: serde_json::Value =
        serde_json::from_str(&raw).expect("tauri.conf.json must be valid JSON");

    let windows = parsed
        .get("app")
        .and_then(|app| app.get("windows"))
        .and_then(|windows| windows.as_array())
        .expect("app.windows must be an array");

    let main_window = windows
        .iter()
        .find(|window| window.get("label").and_then(|label| label.as_str()) == Some("main"))
        .expect("main window config must exist");

    let is_visible = main_window
        .get("visible")
        .and_then(|visible| visible.as_bool())
        .expect("main window must define boolean visible field");

    assert!(
        !is_visible,
        "main window must stay hidden at startup for silent autostart behavior"
    );
}
