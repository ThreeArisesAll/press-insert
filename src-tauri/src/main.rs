#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use pi_lib::tray::TRAY_MICROPHONE_WATCHER_STOPPING;
#[cfg(target_os = "windows")]
use pi_lib::window::apply_windows_caption_color;
#[cfg(target_os = "macos")]
use pi_lib::window::make_qa_window_draggable_macos;
use pi_lib::window::{
    hide_main_window, position_capsule_bottom_center, position_qa_window, show_main_window_full,
};
use pi_lib::{
    ai_config, ai_engine, cli, clipboard, commands as pressinsert_commands, constants, coordinator,
    data_exchange, database, insert_session, license, media_protocol, observability, performance,
    pi_trigger, screenshot, shortcut, template, trackpad_gesture, tray, window,
};
#[cfg(target_os = "macos")]
use pi_lib::{services, storekit};

use performance::{Checkpoint, PerformanceMonitor};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::Manager;
#[cfg(any(target_os = "macos", windows))]
use tauri_plugin_autostart::MacosLauncher;

const DESKTOP_E2E_INITIALIZATION_SCRIPT: &str = r#"
localStorage.setItem("press-insert-desktop-e2e", "true");
localStorage.setItem("press-insert-user-guide-hide-on-startup", "true");
"#;

fn has_autostart_flag(args: &[String]) -> bool {
    args.iter()
        .any(|arg| arg == constants::startup::AUTOSTART_ARG)
}

fn has_startup_self_check_flag(args: &[String]) -> bool {
    args.iter()
        .any(|arg| arg == constants::startup::SELF_CHECK_ARGS)
}

fn is_desktop_e2e_mode(value: Option<&str>) -> bool {
    value == Some("1")
}

fn maybe_run_startup_self_check(args: &[String]) -> bool {
    if !has_startup_self_check_flag(args) {
        return false;
    }

    let result = serde_json::json!({
        "autostart": has_autostart_flag(args),
    });
    println!("{result}");
    true
}

fn cleanup_on_exit(app_handle: &tauri::AppHandle, event_name: &str, context: &str) {
    tracing::info!(event = event_name, "RunEvent received");
    if let Err(error) = window::persist_main_window_geometry(app_handle) {
        tracing::error!(context = context, error = %error, "Failed to persist main window geometry");
    }
    shortcut::shutdown_target_application_tracker();
    pi_trigger::shutdown_pi_trigger_listener();
    trackpad_gesture::shutdown_trackpad_gesture_listener();
}

// ============================================================================
// Application setup helpers
//
// Each helper corresponds to a single, named stage of the `.setup(|app| …)`
// orchestration in [`main`]. Keeping them as free functions lets the setup
// closure read as a flat, linear boot sequence while the implementation
// details live next to them.
// ============================================================================

/// Resolve (and create) the app-data directory, initialise logging and back up
/// the database if required. Must run before anything that writes logs or
/// touches the database.
fn bootstrap_observability(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    observability::init_logging()?;
    let app_data_dir = app.path().app_data_dir()?;
    std::fs::create_dir_all(&app_data_dir)?;
    observability::maybe_backup_database(&app_data_dir);
    log::info!("=== PressInsert started (with PressInsert engine) ===");
    Ok(())
}

/// Install the macOS Edit menu (cut/copy/paste) so standard text shortcuts work
/// inside webview windows. No-op on other platforms.
#[cfg(target_os = "macos")]
fn init_edit_menu(app: &tauri::App) {
    use tauri::menu::{MenuBuilder, PredefinedMenuItem, SubmenuBuilder};
    let edit_menu_result = (|| -> tauri::Result<()> {
        let cut = PredefinedMenuItem::cut(app, None)?;
        let copy = PredefinedMenuItem::copy(app, None)?;
        let paste = PredefinedMenuItem::paste(app, None)?;
        let edit = SubmenuBuilder::with_id(app, "edit", "Edit")
            .item(&cut)
            .item(&copy)
            .item(&paste)
            .build()?;
        let menu = MenuBuilder::new(app).item(&edit).build()?;
        app.set_menu(menu)?;
        Ok(())
    })();
    if let Err(e) = edit_menu_result {
        log::warn!("[main] failed to install Edit menu (cut/copy/paste): {e}");
    }
}

#[cfg(not(target_os = "macos"))]
fn init_edit_menu(_app: &tauri::App) {}

/// Bootstrap the database state and register it with Tauri's managed state.
fn bootstrap_database(
    app: &tauri::App,
    perf_monitor: &Arc<PerformanceMonitor>,
) -> Result<(), Box<dyn std::error::Error>> {
    let database_state = database::DatabaseState::new(app.handle()).map_err(|error| {
        std::io::Error::other(format!("Failed to bootstrap database: {}", error))
    })?;
    app.manage(database_state);
    perf_monitor.checkpoint(Checkpoint::DatabaseInit);
    Ok(())
}

/// Initialise window state, position the capsule/QA windows and apply the
/// platform-specific main-window effects (vibrancy on macOS, mica on Windows).
fn init_windows(
    app: &tauri::App,
    coordinator: &Arc<coordinator::Coordinator>,
    is_autostart_launch: bool,
    perf_monitor: &Arc<PerformanceMonitor>,
) -> Result<(), Box<dyn std::error::Error>> {
    window::init_window_state(app.handle(), is_autostart_launch).map_err(|error| {
        std::io::Error::other(format!("Failed to initialize window state: {}", error))
    })?;
    perf_monitor.checkpoint(Checkpoint::WindowInit);

    if let Some(capsule) = app.get_webview_window("capsule") {
        if let Err(e) = position_capsule_bottom_center(&capsule, false) {
            log::warn!("[capsule] position failed: {e}");
        }
        let _ = capsule.hide();
    }

    if let Some(qa) = app.get_webview_window("qa") {
        if let Err(e) = position_qa_window(&qa) {
            log::warn!("[qa] position failed: {e}");
        }
        #[cfg(target_os = "macos")]
        make_qa_window_draggable_macos(&qa);
        let _ = qa.hide();
    } else {
        log::info!("[qa] qa window not declared in tauri.conf.json");
    }

    if let Some(main) = app.get_webview_window("main") {
        #[cfg(target_os = "macos")]
        {
            use window_vibrancy::{apply_vibrancy, NSVisualEffectMaterial, NSVisualEffectState};
            if let Err(e) = main.set_decorations(true) {
                log::warn!("[main] enable native decorations failed: {e}");
            }
            if let Err(e) = apply_vibrancy(
                &main,
                NSVisualEffectMaterial::HudWindow,
                Some(NSVisualEffectState::Active),
                Some(20.0),
            ) {
                log::warn!("[main] vibrancy failed: {e}");
            }
        }
        #[cfg(target_os = "windows")]
        {
            use window_vibrancy::apply_mica;
            if let Err(e) = apply_mica(&main, None) {
                log::warn!("[main] mica failed: {e}");
            }
            apply_windows_caption_color(&main);
        }
        let force_show = std::env::var("PRESSINSERT_SHOW_MAIN_ON_START")
            .ok()
            .as_deref()
            == Some("1");
        let suppress_show = !force_show && coordinator.prefs().get().start_minimized;
        if suppress_show {
            log::info!("[main] start_minimized=true → skipping initial show");
        } else if let Err(e) = main.show() {
            log::warn!("[main] initial show failed: {e}");
        }
    }

    Ok(())
}

/// Request macOS Accessibility permission (prompted on first launch). No-op on
/// other platforms.
#[cfg(target_os = "macos")]
fn should_skip_accessibility_prompt(value: Option<&str>) -> bool {
    value == Some("1")
}

#[cfg(target_os = "macos")]
fn request_system_permissions() {
    let skip_prompt = std::env::var("PRESSINSERT_SKIP_ACCESSIBILITY_PROMPT").ok();
    if should_skip_accessibility_prompt(skip_prompt.as_deref()) {
        log::info!("[startup] Accessibility prompt skipped by environment");
        return;
    }
    let status = pi_lib::permissions::request_accessibility();
    log::info!("[startup] Accessibility status = {:?}", status);
}

#[cfg(not(target_os = "macos"))]
fn request_system_permissions() {}

/// Build and register the system-tray icon and its context menu.
fn init_tray(
    app: &tauri::App,
    coordinator: &Arc<coordinator::Coordinator>,
) -> Result<(), Box<dyn std::error::Error>> {
    tray::init(app, coordinator).map_err(|error| {
        std::io::Error::other(format!("Failed to initialize system tray: {}", error))
    })?;
    Ok(())
}

/// Initialise the clipboard manager and start monitoring the system clipboard.
fn init_clipboard(app: &tauri::App, perf_monitor: &Arc<PerformanceMonitor>) {
    clipboard::init_clipboard_manager(app.handle());
    let manager: tauri::State<'_, clipboard::ClipboardManager> = app.state();
    if let Err(e) = manager.start() {
        tracing::error!(error = %e, "Failed to start clipboard monitoring");
    }
    perf_monitor.checkpoint(Checkpoint::ClipboardInit);
}

/// Asynchronously register the global insert shortcut.
fn register_global_shortcut(app: &tauri::App) {
    tauri::async_runtime::spawn({
        let app_handle = app.handle().clone();
        async move {
            if let Err(e) = shortcut::register_insert_shortcut(app_handle.clone()).await {
                tracing::error!(error = %e, "Failed to register Insert shortcut");
            }
        }
    });
}

/// Start the platform-level background listeners: the pi-trigger listener, the
/// trackpad-gesture listener (macOS) and the coordinator's hotkey listener.
fn init_background_listeners(app: &tauri::App, coordinator: &Arc<coordinator::Coordinator>) {
    pi_trigger::init_pi_trigger_listener(app.handle());
    trackpad_gesture::init_trackpad_gesture_listener(app.handle());
    coordinator.start_hotkey_listener();
}

/// Show the main window when launched with `PRESSINSERT_SHOW_MAIN_ON_START=1`.
fn maybe_show_main_on_start(app: &tauri::App) {
    if std::env::var("PRESSINSERT_SHOW_MAIN_ON_START")
        .ok()
        .as_deref()
        == Some("1")
    {
        show_main_window_full(app.handle());
    }
}

/// Parse a CLI intent from this process's own args (first launch) and dispatch
/// it. Secondary launches are handled by the single-instance plugin instead.
fn dispatch_first_run_cli_intent(app: &tauri::App) {
    let first_run_args: Vec<String> = std::env::args().collect();
    if let Some(intent) = cli::parse_cli_intent(&first_run_args) {
        log::info!("[startup] first-run CLI intent={intent:?}, dispatching");
        cli::dispatch_cli_intent(app.handle(), intent);
    }
}

/// Emit performance metrics (if enabled) and warn on slow startups in debug
/// builds.
fn log_startup_performance(perf_monitor: &Arc<PerformanceMonitor>, log_performance: bool) {
    if log_performance {
        perf_monitor.log_metrics();
    }

    #[cfg(debug_assertions)]
    {
        let total = perf_monitor.total_elapsed().as_millis();
        // ponytail: 1s slow-startup threshold; raise if noisy in CI
        if total > 1000 {
            tracing::warn!(duration_ms = total, "Slow startup detected");
        }
    }
}

/// Kick off the asynchronous App Store entitlement / license validation
/// (macOS only).
#[cfg(target_os = "macos")]
fn spawn_license_validation(app: &tauri::App) {
    let app_handle = app.handle().clone();
    tauri::async_runtime::spawn(async move {
        let entitled = storekit::ffi::check_entitlement();
        let now = chrono::Utc::now().timestamp();
        let _ = services::update_license_validation(&app_handle, entitled, now);
    });
}

#[cfg(not(target_os = "macos"))]
fn spawn_license_validation(_app: &tauri::App) {}

fn main() {
    let perf_monitor = Arc::new(PerformanceMonitor::new());

    let log_performance = std::env::var("PI_PERF_LOG").is_ok();
    let desktop_e2e_mode =
        is_desktop_e2e_mode(std::env::var("PRESSINSERT_DESKTOP_E2E").ok().as_deref());
    let launch_args: Vec<String> = std::env::args().collect();
    if cfg!(debug_assertions) && maybe_run_startup_self_check(&launch_args) {
        return;
    }
    let is_autostart_launch = has_autostart_flag(&launch_args);

    let shortcut_state = insert_session::ShortcutGlobalState::new();
    let pending_template_job_store = pi_trigger::PendingTemplateJobStore::new();

    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if let Some(intent) = cli::parse_cli_intent(&args) {
                log::info!(
                    "[single-instance] another instance launched with intent={intent:?}, dispatching"
                );
                // The macOS single-instance listener blocks its Tokio worker in
                // accept after this callback. Spawn CLI work from the main thread
                // so it cannot remain stranded in that worker's local task slot.
                let handle = app.clone();
                if let Err(error) = app.run_on_main_thread(move || {
                    cli::dispatch_cli_intent(&handle, intent);
                }) {
                    log::error!("[single-instance] failed to dispatch CLI intent: {error}");
                }
                return;
            }
            if let Some(coord) = app
                .try_state::<Arc<coordinator::Coordinator>>()
                .map(|s| Arc::clone(&*s))
            {
                if coord.prefs().get().start_minimized {
                    log::info!(
                        "[single-instance] start_minimized=true → skipping show on relaunch"
                    );
                    return;
                }
            }
            if cfg!(debug_assertions) && args.iter().any(|a| a == constants::startup::DEV_BACKEND_QUIT_ARG) {
                tracing::info!("Dev-only backend quit requested via secondary instance");
                app.exit(0);
                return;
            }
            if args.iter().any(|a| a == constants::startup::AUTOSTART_ARG) {
                return;
            }
            log::info!(
                "[single-instance] another instance launched, focusing existing main window"
            );
            if let Err(error) =
                window::restore_main_window_for_interaction(app, "[single-instance]")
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

    if desktop_e2e_mode {
        builder = builder.append_invoke_initialization_script(DESKTOP_E2E_INITIALIZATION_SCRIPT);
    }

    builder = builder
        .register_uri_scheme_protocol(media_protocol::SCHEME, media_protocol::handle_request);

    let app = builder
        .manage(shortcut_state)
        .manage(pending_template_job_store)
        .manage(ai_engine::AiEngineState::new())
        .manage(Arc::clone(&perf_monitor))
        .manage(pressinsert_commands::MicrophoneMonitorState::new(None))
        .manage(pressinsert_commands::TrayMicrophoneMenuState::new(
            Vec::new(),
        ));

    let app = app
        .setup(move |app| {
            // ── Boot sequence ───────────────────────────────────────────────
            bootstrap_observability(app)?;
            init_edit_menu(app);

            let coordinator = Arc::new(coordinator::Coordinator::try_new().map_err(|error| {
                std::io::Error::other(format!("Failed to initialize voice storage: {error:#}"))
            })?);
            app.manage(Arc::clone(&coordinator));
            coordinator.bind_app(app.handle().clone());
            if let Err(error) = coordinator.sync_active_providers_from_preferences() {
                log::warn!("[startup] failed to reconcile active providers: {error}");
            }
            bootstrap_database(app, &perf_monitor)?;
            init_windows(app, &coordinator, is_autostart_launch, &perf_monitor)?;
            if desktop_e2e_mode {
                shortcut::configure_desktop_e2e_target(app.handle());
            }
            request_system_permissions();
            shortcut::init_target_application_tracker(app.handle());
            init_tray(app, &coordinator)?;
            if desktop_e2e_mode {
                clipboard::init_clipboard_manager(app.handle());
                perf_monitor.checkpoint(Checkpoint::ClipboardInit);
                if std::env::var("PRESSINSERT_E2E_ENABLE_DIRECT_INSERT")
                    .ok()
                    .as_deref()
                    == Some("1")
                {
                    pi_trigger::init_pi_trigger_listener(app.handle());
                    log::info!(
                        "[startup] Desktop E2E mode: Direct Insert listener enabled; other background input systems are disabled"
                    );
                } else {
                    log::info!("[startup] Desktop E2E mode: background input systems are disabled");
                }
            } else {
                init_clipboard(app, &perf_monitor);
                register_global_shortcut(app);
                init_background_listeners(app, &coordinator);
            }

            // ── Post-init ──────────────────────────────────────────────────
            maybe_show_main_on_start(app);
            dispatch_first_run_cli_intent(app);
            log_startup_performance(&perf_monitor, log_performance);
            spawn_license_validation(app);

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            database::create_library,
            database::get_libraries,
            database::update_library,
            database::update_library_position,
            database::delete_library,
            database::save_content_file_path,
            database::probe_video_codec,
            database::generate_video_thumbnail,
            database::check_file_exists,
            database::get_file_info,
            database::open_in_system,
            database::read_content_file_data_url,
            database::create_content,
            database::get_contents,
            database::get_contents_bulk,
            database::update_content,
            database::set_content_tags,
            database::update_contents_positions,
            database::update_content_starred,
            database::update_content_rapid_id,
            database::update_content_rapid_alias,
            database::delete_content,
            database::clear_library_contents,
            database::transfer_content_to_library,
            database::save_page_thumbnail_from_path,
            database::update_content_thumbnail,
            database::find_lost_files,
            screenshot::commands::capture_and_save_url_thumbnail,
            database::get_setting,
            database::set_setting,
            ai_config::get_ai_engine_config,
            ai_config::set_ai_engine_config,
            ai_engine::ai_start_task,
            ai_engine::ai_cancel_task,
            ai_engine::ai_validate_provider,
            pi_trigger::resolve_pi_direct_insert_template_values,
            pi_trigger::check_pending_template_requests,
            data_exchange::export_custom_libraries_to_file,
            data_exchange::detect_import_json_format,
            data_exchange::import_custom_libraries_json,
            template::extract_template_variables,
            template::render_template_text,
            window::commands::set_window_behavior,
            window::commands::get_window_behavior,
            clipboard::start_clipboard_monitoring,
            clipboard::stop_clipboard_monitoring,
            clipboard::is_clipboard_monitoring_enabled,
            clipboard::get_clipboard_max_items,
            clipboard::get_clipboard_text,
            clipboard::set_clipboard_text,
            clipboard::get_clipboard_image,
            license::commands::activate_license_command,
            license::commands::validate_license_command,
            license::commands::get_license_info_command,
            #[cfg(debug_assertions)]
            license::commands::dev_toggle_premium_command,
            #[cfg(target_os = "macos")]
            storekit::commands::purchase_pro_command,
            #[cfg(target_os = "macos")]
            storekit::commands::restore_purchases_command,
            #[cfg(target_os = "macos")]
            storekit::commands::check_storekit_entitlement_command,
            shortcut::register_insert_shortcut,
            shortcut::unregister_insert_shortcut,
            shortcut::show_insert_window,
            shortcut::hide_insert_window,
            shortcut::get_insert_target_focus_anchor_context,
            shortcut::multi_token_perform_insert,
            // — commands defined directly in the `commands` module root —
            pressinsert_commands::get_supported_language_variants,
            // — credentials —
            pressinsert_commands::credentials::get_credentials,
            pressinsert_commands::credentials::read_credential,
            pressinsert_commands::credentials::set_credential,
            // — dictation —
            pressinsert_commands::dictation::stop_dictation,
            pressinsert_commands::dictation::cancel_dictation,
            // — dictionary —
            pressinsert_commands::dictionary::list_vocab,
            pressinsert_commands::dictionary::add_vocab,
            pressinsert_commands::dictionary::remove_vocab,
            pressinsert_commands::dictionary::set_vocab_enabled,
            pressinsert_commands::dictionary::list_correction_rules,
            pressinsert_commands::dictionary::add_correction_rule,
            pressinsert_commands::dictionary::remove_correction_rule,
            pressinsert_commands::dictionary::set_correction_rule_enabled,
            pressinsert_commands::dictionary::list_vocab_presets,
            pressinsert_commands::dictionary::save_vocab_presets,
            // — history —
            pressinsert_commands::history::list_history,
            pressinsert_commands::history::delete_history_entry,
            pressinsert_commands::history::clear_history,
            pressinsert_commands::history::read_audio_recording,
            // — hotkeys —
            pressinsert_commands::hotkeys::validate_shortcut_binding,
            pressinsert_commands::hotkeys::set_dictation_hotkey,
            pressinsert_commands::hotkeys::set_translation_hotkey,
            pressinsert_commands::hotkeys::validate_combo_hotkey,
            pressinsert_commands::hotkeys::set_combo_hotkey,
            // — misc —
            pressinsert_commands::misc::check_network,
            pressinsert_commands::misc::get_hotkey_status,
            pressinsert_commands::misc::get_hotkey_capability,
            pressinsert_commands::misc::set_shortcut_recording_active,
            pressinsert_commands::misc::get_windows_ime_status,
            pressinsert_commands::misc::list_microphone_devices,
            pressinsert_commands::misc::start_microphone_level_monitor,
            pressinsert_commands::misc::stop_microphone_level_monitor,
            pressinsert_commands::misc::get_video_extension_config,
            // — permissions_cmds —
            pressinsert_commands::permissions_cmds::check_accessibility_permission,
            pressinsert_commands::permissions_cmds::request_accessibility_permission,
            pressinsert_commands::permissions_cmds::check_microphone_permission,
            pressinsert_commands::permissions_cmds::request_microphone_permission,
            pressinsert_commands::permissions_cmds::open_system_settings,
            // — providers —
            pressinsert_commands::providers::validate_provider_credentials,
            pressinsert_commands::providers::list_provider_models,
            // — qa —
            pressinsert_commands::qa::get_qa_hotkey_label,
            pressinsert_commands::qa::set_qa_hotkey,
            pressinsert_commands::qa::qa_window_dismiss,
            pressinsert_commands::qa::qa_window_pin,
            // — settings —
            pressinsert_commands::settings::get_settings,
            pressinsert_commands::settings::get_default_style_system_prompts,
            pressinsert_commands::settings::set_settings,
            // — style_packs —
            pressinsert_commands::style_packs::list_style_packs,
            pressinsert_commands::style_packs::create_style_pack_from_template,
            pressinsert_commands::style_packs::save_style_pack,
            pressinsert_commands::style_packs::preview_style_pack_runtime,
            pressinsert_commands::style_packs::set_active_style_pack,
            pressinsert_commands::style_packs::set_style_pack_enabled,
            pressinsert_commands::style_packs::reset_builtin_style_pack,
            pressinsert_commands::style_packs::delete_style_pack,
            pressinsert_commands::style_packs::import_style_pack_from_zip,
            pressinsert_commands::style_packs::export_style_pack_to_zip,
            pressinsert_commands::style_packs::set_default_polish_mode,
            pressinsert_commands::style_packs::set_style_enabled,
        ])
        .build(tauri::generate_context!())
        .unwrap_or_else(|error| {
            // `eprintln!` is the primary output: if `.build()` failed before
            // `.setup()` ran (i.e. a Tauri-internal error), the tracing
            // subscriber has not been initialised yet and `tracing::error!`
            // would be a silent no-op.
            eprintln!("Fatal: failed to build tauri application: {error}");

            // If tracing *was* initialised (setup callback ran partway), also
            // emit a structured log record.
            tracing::error!(error = %error, "Error while building tauri application");

            // Drain the non-blocking file-log channel so the message above is
            // actually written to disk before the process is killed.
            observability::flush_logs();
            use std::io::Write;
            let _ = std::io::stderr().flush();

            // No hook/listener cleanup is needed here: all `?` operators in
            // `.setup()` (bootstrap_database, init_windows, init_tray) run
            // *before* `init_background_listeners`, so if `.build()` fails no
            // global hotkey hooks, pi-trigger listeners, or trackpad-gesture
            // listeners have been registered yet.
            std::process::exit(1);
        });

    app.run(move |app_handle, event| match event {
        tauri::RunEvent::Ready if !desktop_e2e_mode => {
            let coordinator = app_handle.state::<Arc<coordinator::Coordinator>>();
            coordinator.start_qa_hotkey_listener();
            coordinator.start_combo_hotkey_listener();
            coordinator.start_translation_hotkey_listener();
        }
        tauri::RunEvent::ExitRequested { .. } => {
            window::set_quitting(app_handle);
            cleanup_on_exit(app_handle, "ExitRequested", "during exit request");
        }
        tauri::RunEvent::Exit => {
            TRAY_MICROPHONE_WATCHER_STOPPING.store(true, Ordering::Relaxed);
            let coordinator = app_handle.state::<Arc<coordinator::Coordinator>>();
            coordinator.stop_hotkey_listener();
            coordinator.stop_qa_hotkey_listener();
            coordinator.stop_combo_hotkey_listener();
            coordinator.stop_translation_hotkey_listener();
            cleanup_on_exit(app_handle, "Exit", "during exit");
        }
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen {
            has_visible_windows,
            ..
        } if !has_visible_windows => {
            let _ = window::restore_main_window_for_interaction(app_handle, "Reopen");
        }
        tauri::RunEvent::WindowEvent {
            label,
            event: tauri::WindowEvent::CloseRequested { ref api, .. },
            ..
        } if label == "main" => {
            api.prevent_close();
            hide_main_window(app_handle);
        }
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    #[cfg(target_os = "macos")]
    use super::should_skip_accessibility_prompt;
    use super::{
        has_autostart_flag, has_startup_self_check_flag, is_desktop_e2e_mode,
        maybe_run_startup_self_check,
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

    #[cfg(target_os = "macos")]
    #[test]
    fn skips_accessibility_prompt_only_for_explicit_opt_out() {
        assert!(should_skip_accessibility_prompt(Some("1")));
        assert!(!should_skip_accessibility_prompt(Some("true")));
        assert!(!should_skip_accessibility_prompt(None));
    }

    #[test]
    fn enables_desktop_e2e_mode_only_for_explicit_opt_in() {
        assert!(is_desktop_e2e_mode(Some("1")));
        assert!(!is_desktop_e2e_mode(Some("true")));
        assert!(!is_desktop_e2e_mode(None));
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
}
