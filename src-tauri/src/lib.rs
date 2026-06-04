//! Press Insert – shared library crate
//!
//! This module re-exports the internal modules so that integration tests
//! (under `tests/`) can reference them as `press_insert_lib::shortcut`, etc.

pub mod ai_config;
pub mod ai_engine;
pub mod autostart;
pub mod clipboard;
pub mod constants;
pub mod data_exchange;
pub mod database;
pub mod file_utils;
pub mod insert_session;
pub mod license;
pub mod machine_id;
pub mod performance;
pub mod pi_trigger;
pub mod screenshot;
pub mod secure_storage;
pub mod shortcut;
pub mod template;
pub mod trackpad_gesture;
pub mod tray;
pub mod window;
