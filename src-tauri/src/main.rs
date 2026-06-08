//! Press Insert - Tauri Desktop Application
//! Main entry point for the application.

// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

// All modules live in the library crate (lib.rs); the binary just re-uses them.
use press_insert_lib::{
    ai_config, ai_engine, autostart, clipboard, constants, data_exchange, database, license,
    machine_id, observability, performance, pi_trigger, screenshot, shortcut, template,
    trackpad_gesture, tray, window,
};

use performance::PerformanceMonitor;
use std::sync::Arc;
use tauri::Manager;
#[cfg(any(target_os = "macos", windows))]
use tauri_plugin_autostart::MacosLauncher;

// Use qualified paths for constants to avoid naming conflicts
use constants::{env, log_prefix};

fn has_autostart_flag(args: &[String]) -> bool {
    args.iter()
        .any(|arg| arg == constants::startup::AUTOSTART_ARG)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SecondaryInstanceAction {
    RestoreMainWindow,
    Ignore,
    DevBackendQuit,
}

fn has_dev_backend_quit_flag(args: &[String]) -> bool {
    cfg!(debug_assertions)
        && args
            .iter()
            .any(|arg| arg == constants::startup::DEV_BACKEND_QUIT_ARG)
}

fn get_secondary_instance_action(args: &[String]) -> SecondaryInstanceAction {
    if has_dev_backend_quit_flag(args) {
        SecondaryInstanceAction::DevBackendQuit
    } else if has_autostart_flag(args) {
        SecondaryInstanceAction::Ignore
    } else {
        SecondaryInstanceAction::RestoreMainWindow
    }
}

fn has_startup_self_check_flag(args: &[String]) -> bool {
    args.iter()
        .any(|arg| arg == constants::startup::SELF_CHECK_ARGS)
}

fn maybe_run_startup_self_check(args: &[String]) -> bool {
    if !has_startup_self_check_flag(args) {
        return false;
    }

    let result = serde_json::json!({
        "autostart": has_autostart_flag(args),
    });
    // Self-check output is consumed by the parent process, keep as println
    println!("{result}");
    true
}

fn cleanup_on_exit(app_handle: &tauri::AppHandle, event_name: &str, context: &str) {
    tracing::info!(event = event_name, "RunEvent received");
    if let Err(error) = window::persist_main_window_geometry(app_handle) {
        tracing::error!(context = context, error = %error, "Failed to persist main window geometry");
    }
    pi_trigger::shutdown_pi_trigger_listener();
    trackpad_gesture::shutdown_trackpad_gesture_listener();
}

/// Best-effort early logging to stderr before Tauri paths are available.
/// The real file-based logging is initialized in `setup()` via `observability::init_logging`.
fn init_early_logging() {
    use tracing_subscriber::EnvFilter;
    let default_level = if cfg!(debug_assertions) { "debug" } else { "info" };
    let env_filter = EnvFilter::try_from_env("PRESS_INSERT_LOG")
        .unwrap_or_else(|_| EnvFilter::new(default_level));
    tracing_subscriber::fmt()
        .with_env_filter(env_filter)
        .with_writer(std::io::stderr)
        .with_ansi(true)
        .without_time()
        .with_target(false)
        .init();
}

fn main() {
    let perf_monitor = Arc::new(PerformanceMonitor::new());

    let log_performance = std::env::var(env::PRESS_INSERT_PERF_LOG).is_ok();
    let launch_args: Vec<String> = std::env::args().collect();
    if cfg!(debug_assertions) && maybe_run_startup_self_check(&launch_args) {
        return;
    }
    let is_autostart_launch = has_autostart_flag(&launch_args);

    // Initialize structured logging (must happen before any tracing calls)
    // We need a temporary app data path; Tauri's path resolver is not available yet.
    // Use a best-effort default, then re-init in setup() with the real path.
    init_early_logging();

    // Initialize the shortcut state (lightweight operation)
    let shortcut_state = shortcut::init_shortcut_state();
    let direct_insert_template_state = pi_trigger::init_direct_insert_template_state();

    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            let action = get_secondary_instance_action(&args);
            if matches!(action, SecondaryInstanceAction::DevBackendQuit) {
                tracing::info!("Dev-only backend quit requested via secondary instance");
                app.exit(0);
                return;
            }

            if action != SecondaryInstanceAction::RestoreMainWindow {
                return;
            }

            // When a second instance is detected, transfer focus to the running instance
            if let Err(error) =
                window::restore_main_window_for_interaction(app, log_prefix::SINGLE_INSTANCE)
            {
                tracing::error!(error = %error, "Failed to restore main window for single-instance activation");
            }
        }));

    #[cfg(any(target_os = "macos", windows))]
    {
        builder = builder.plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec![constants::startup::AUTOSTART_ARG]),
        ));
    }

    let app = builder
        .manage(shortcut_state)
        .manage(direct_insert_template_state)
        .manage(ai_engine::AiEngineState::new())
        .manage(Arc::clone(&perf_monitor))
        .setup(move |app| {
            // ========================================
            // Phase 0: Observability
            // ========================================
            let app_data_dir = app
                .path()
                .app_data_dir()
                .expect("Failed to resolve app data dir");
            std::fs::create_dir_all(&app_data_dir).ok();
            observability::init_logging(&app_data_dir);
            observability::maybe_backup_database(&app_data_dir);

            // ========================================
            // Phase 1: Critical initialization
            // ========================================
            perf_monitor.checkpoint("setup_start");

            // Bootstrap database schema/migrations on startup (critical - required for all operations)
            perf_monitor.checkpoint("database_init_start");
            let database_state = database::DatabaseState::new(app.handle()).map_err(|error| {
                std::io::Error::other(format!("Failed to bootstrap database: {}", error))
            })?;
            app.manage(database_state);
            perf_monitor.checkpoint("database_init");

            // Initialize window state and tray (critical - required for UI)
            perf_monitor.checkpoint("window_init_start");
            window::init_window_state(app.handle(), is_autostart_launch).map_err(|error| {
                std::io::Error::other(format!("Failed to initialize window state: {}", error))
            })?;
            perf_monitor.checkpoint("window_init");

            perf_monitor.checkpoint("tray_init_start");
            tray::init(app).map_err(|error| {
                std::io::Error::other(format!("Failed to initialize system tray: {}", error))
            })?;
            perf_monitor.checkpoint("tray_init");

            // ========================================
            // Phase 2: Important but non-critical initialization
            // ========================================

            // Clipboard manager can be lazy loaded if configured
            perf_monitor.checkpoint("clipboard_init_start");
            clipboard::init_clipboard_manager(app.handle());
            let manager: tauri::State<'_, clipboard::ClipboardManager> = app.state();
            if let Err(e) = manager.start() {
                tracing::error!(error = %e, "Failed to start clipboard monitoring");
            }
            perf_monitor.checkpoint("clipboard_init");

            // ========================================
            // Phase 3: Background initialization
            // ========================================

            // Spawn background task for async initialization (shortcut registration, DBus, etc.)
            tauri::async_runtime::spawn({
                let app_handle = app.handle().clone();
                async move {
                    if let Err(e) = shortcut::register_insert_shortcut(app_handle.clone()).await {
                        tracing::error!(error = %e, "Failed to register Insert shortcut");
                    }
                }
            });
            perf_monitor.checkpoint("shortcut_init");

            // Initialize global *-/=- trigger listener
            pi_trigger::init_pi_trigger_listener(app.handle());

            // Initialize trackpad gesture listener (macOS: Cmd+scroll to show/hide window)
            trackpad_gesture::init_trackpad_gesture_listener(app.handle());

            // ========================================
            // Performance logging
            // ========================================
            perf_monitor.checkpoint("setup_complete");

            if log_performance {
                perf_monitor.log_metrics();
            }

            // Log performance warning in debug builds
            #[cfg(debug_assertions)]
            {
                let total = perf_monitor.total_elapsed().as_millis();
                if total > constants::performance::SLOW_STARTUP_THRESHOLD_MS {
                    tracing::warn!(duration_ms = total, "Slow startup detected");
                }
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // Library commands
            database::create_library,
            database::get_libraries,
            database::get_library,
            database::update_library,
            database::reset_database,
            database::update_library_position,
            database::delete_library,
            // Content commands
            database::save_content_image,
            database::save_content_video,
            database::save_content_audio,
            database::read_content_image_data_url,
            database::create_content,
            database::get_contents,
            database::get_contents_bulk,
            database::get_content,
            database::update_content,
            database::set_content_tags,
            database::update_content_position,
            database::update_contents_positions,
            database::update_content_starred,
            database::update_content_rapid_id,
            database::delete_content,
            database::clear_library_contents,
            database::move_content_to_library,
            database::replace_content_media,
            database::save_page_thumbnail,
            database::update_content_thumbnail,
            screenshot::commands::refresh_url_thumbnail,
            // Settings commands
            database::get_setting,
            database::set_setting,
            ai_config::get_ai_engine_config,
            ai_config::set_ai_engine_config,
            ai_engine::ai_start_task,
            ai_engine::ai_cancel_task,
            ai_engine::ai_validate_provider,
            autostart::is_autostart_enabled,
            autostart::set_autostart_enabled,
            pi_trigger::resolve_pi_direct_insert_template_values,
            // Data exchange commands
            data_exchange::export_custom_libraries_json,
            data_exchange::export_custom_libraries_to_file,
            data_exchange::detect_import_json_format,
            data_exchange::import_custom_libraries_json,
            // Template commands
            template::extract_template_variables,
            template::render_template_text,
            // Window behavior commands
            window::commands::set_window_behavior,
            window::commands::get_window_behavior,
            window::commands::show_main_window,
            window::commands::hide_main_window,
            window::commands::toggle_always_on_top,
            // Clipboard commands
            clipboard::start_clipboard_monitoring,
            clipboard::stop_clipboard_monitoring,
            clipboard::is_clipboard_monitoring_enabled,
            clipboard::get_clipboard_max_items,
            clipboard::get_clipboard_text,
            clipboard::set_clipboard_text,
            clipboard::get_clipboard_image,
            // Machine ID commands
            machine_id::get_machine_code_command,
            // License activation commands
            license::commands::activate_license_command,
            license::commands::validate_license_command,
            license::commands::check_is_premium_command,
            license::commands::get_license_info_command,
            // Shortcut commands
            shortcut::register_insert_shortcut,
            shortcut::unregister_insert_shortcut,
            shortcut::show_insert_window,
            shortcut::hide_insert_window,
            shortcut::get_foreground_window_info_cmd,
            shortcut::get_previous_focus_anchor_rect,
            shortcut::get_previous_focus_anchor_context,
            shortcut::copy_and_paste_content,
            // Combo insert commands
            shortcut::combo_write_clipboard,
            shortcut::combo_simulate_paste,
            shortcut::combo_return_to_previous_window,
            shortcut::combo_perform_insert,
            // Screenshot commands
            screenshot::capture_page_screenshot,
        ])
        .build(tauri::generate_context!())
        .unwrap_or_else(|error| {
            tracing::error!(error = %error, "Error while building tauri application");
            std::process::exit(1);
        });

    app.run(|app_handle, event| match event {
        tauri::RunEvent::ExitRequested { .. } => {
            window::set_quitting(app_handle);
            cleanup_on_exit(app_handle, "ExitRequested", "during exit request");
        }
        tauri::RunEvent::Exit => {
            cleanup_on_exit(app_handle, "Exit", "during exit");
        }
        tauri::RunEvent::Reopen { has_visible_windows, .. } => {
            if !has_visible_windows {
                let _ = window::restore_main_window_for_interaction(app_handle, "Reopen");
            }
        }
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    use super::{
        get_secondary_instance_action, has_autostart_flag, has_dev_backend_quit_flag,
        has_startup_self_check_flag, maybe_run_startup_self_check, SecondaryInstanceAction,
    };
    use crate::constants;

    #[test]
    fn detects_autostart_flag_in_args() {
        let args = vec![
            "press-insert.exe".to_string(),
            "--foo".to_string(),
            constants::startup::AUTOSTART_ARG.to_string(),
        ];
        assert!(has_autostart_flag(&args));
    }

    #[test]
    fn ignores_non_matching_args_for_autostart_detection() {
        let args = vec![
            "press-insert.exe".to_string(),
            "--autostarted".to_string(),
            "--AUTOSTART".to_string(),
        ];
        assert!(!has_autostart_flag(&args));
    }

    #[test]
    fn secondary_instance_restore_is_default_without_flags() {
        let args = vec!["press-insert.exe".to_string()];
        assert_eq!(
            get_secondary_instance_action(&args),
            SecondaryInstanceAction::RestoreMainWindow
        );
    }

    #[test]
    fn detects_startup_self_check_flag() {
        let args = vec![
            "press-insert.exe".to_string(),
            constants::startup::SELF_CHECK_ARGS.to_string(),
        ];
        assert!(has_startup_self_check_flag(&args));
    }

    #[test]
    fn startup_self_check_not_triggered_without_flag() {
        let args = vec!["press-insert.exe".to_string()];
        assert!(!maybe_run_startup_self_check(&args));
    }

    #[test]
    fn detects_dev_backend_quit_flag_in_debug_builds() {
        let args = vec![
            "press-insert.exe".to_string(),
            constants::startup::DEV_BACKEND_QUIT_ARG.to_string(),
        ];
        assert!(has_dev_backend_quit_flag(&args));
    }

    #[test]
    fn secondary_instance_action_prefers_dev_backend_quit_over_restore() {
        let args = vec![
            "press-insert.exe".to_string(),
            constants::startup::DEV_BACKEND_QUIT_ARG.to_string(),
        ];
        assert_eq!(
            get_secondary_instance_action(&args),
            SecondaryInstanceAction::DevBackendQuit
        );
    }

    #[test]
    fn secondary_instance_action_ignores_autostart_launches() {
        let args = vec![
            "press-insert.exe".to_string(),
            constants::startup::AUTOSTART_ARG.to_string(),
        ];
        assert_eq!(
            get_secondary_instance_action(&args),
            SecondaryInstanceAction::Ignore
        );
    }
}
