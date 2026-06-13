//! Press Insert - Tauri Desktop Application
//! Main entry point for the application.

// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

// All modules live in the library crate (lib.rs); the binary just re-uses them.
#[cfg(target_os = "windows")]
use press_insert_lib::apply_windows_caption_color;
use press_insert_lib::{
    ai_config,
    ai_engine,
    asr,
    autostart,
    // PressInsert helper functions (pub in lib.rs)
    build_tray_menu,
    cli,
    clipboard,
    coding_agent,
    commands as pressinsert_commands,
    constants,
    coordinator,
    data_exchange,
    database,
    dispatch_cli_intent,
    handle_microphone_tray_menu_event,
    handle_style_tray_menu_event,
    hide_main_window,
    init_file_logger,
    insert_session,
    license,
    machine_id,
    make_qa_window_draggable_macos,
    observability,
    performance,
    pi_trigger,
    position_capsule_bottom_center,
    position_qa_window,
    refresh_tray_microphone_menu,
    screenshot,
    shortcut,
    show_main_window_full,
    start_tray_microphone_watcher,
    template,
    trackpad_gesture,
    tray,
    window,
    TRAY_MICROPHONE_WATCHER_STOPPING,
};

use performance::PerformanceMonitor;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::tray::{MouseButton, TrayIconBuilder, TrayIconEvent};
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
#[allow(dead_code)]
enum SecondaryInstanceAction {
    RestoreMainWindow,
    Ignore,
    DevBackendQuit,
}

#[allow(dead_code)]
fn has_dev_backend_quit_flag(args: &[String]) -> bool {
    cfg!(debug_assertions)
        && args
            .iter()
            .any(|arg| arg == constants::startup::DEV_BACKEND_QUIT_ARG)
}

#[allow(dead_code)]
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

/// PressInsert: 重启应用（供更新器调用）。
/// 实现逻辑在 lib.rs 的 `restart_app_impl` 中；
/// 本函数仅提供 `#[tauri::command]` 包装，避免 lib.rs 中 proc macro 重复定义问题。
#[tauri::command]
fn restart_app(app: tauri::AppHandle) {
    press_insert_lib::restart_app_impl(app);
}

fn main() {
    let perf_monitor = Arc::new(PerformanceMonitor::new());

    let log_performance = std::env::var(env::PRESS_INSERT_PERF_LOG).is_ok();
    let launch_args: Vec<String> = std::env::args().collect();
    if cfg!(debug_assertions) && maybe_run_startup_self_check(&launch_args) {
        return;
    }
    let is_autostart_launch = has_autostart_flag(&launch_args);

    // Initialize the shortcut state (lightweight operation)
    let shortcut_state = shortcut::init_shortcut_state();
    let direct_insert_template_state = pi_trigger::init_direct_insert_template_state();

    // ── PressInsert: 初始化 ASR 运行时和 Coordinator ──
    #[cfg(target_os = "windows")]
    let foundry_local_runtime = Arc::new(asr::local::FoundryLocalRuntime::new());
    #[cfg(any(target_os = "windows", target_os = "macos"))]
    let sherpa_onnx_runtime = Arc::new(asr::local::SherpaOnnxRuntime::new());
    #[cfg(any(target_os = "windows", target_os = "macos"))]
    let sherpa_download_manager =
        Arc::new(asr::local::sherpa_download::SherpaDownloadManager::new());
    #[cfg(target_os = "windows")]
    let coordinator = Arc::new(coordinator::Coordinator::new_with_local_runtimes(
        Arc::clone(&foundry_local_runtime),
        Arc::clone(&sherpa_onnx_runtime),
    ));
    #[cfg(all(target_os = "macos", not(target_os = "windows")))]
    let coordinator = Arc::new(coordinator::Coordinator::new_with_sherpa_runtime(
        Arc::clone(&sherpa_onnx_runtime),
    ));
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let coordinator = Arc::new(coordinator::Coordinator::new());
    #[cfg(target_os = "windows")]
    if let Err(error) = coordinator.sync_active_asr_provider_from_preferences() {
        log::warn!("[startup] sync active ASR provider from preferences failed: {error}");
    }
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        // PressInsert: 自动更新插件
        .plugin(tauri_plugin_updater::Builder::new().build())
        // 合并 single-instance：Press Insert + PressInsert 的二级实例处理逻辑
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            // PressInsert: CLI intent dispatch（如 --toggle-dictation）
            if let Some(intent) = cli::parse_cli_intent(&args) {
                log::info!(
                    "[single-instance] another instance launched with intent={intent:?}, dispatching"
                );
                dispatch_cli_intent(app, intent);
                return;
            }
            // 静默启动模式下跳过主窗口显示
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
            // Press Insert: DevBackendQuit
            if cfg!(debug_assertions) && args.iter().any(|a| a == constants::startup::DEV_BACKEND_QUIT_ARG) {
                tracing::info!("Dev-only backend quit requested via secondary instance");
                app.exit(0);
                return;
            }
            // Press Insert: Ignore autostart relaunch
            if args.iter().any(|a| a == constants::startup::AUTOSTART_ARG) {
                return;
            }
            // Default: restore main window
            log::info!(
                "[single-instance] another instance launched, focusing existing main window"
            );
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
        // PressInsert state management
        .manage(coordinator.clone())
        .manage(pressinsert_commands::MicrophoneMonitorState::new(None))
        .manage(pressinsert_commands::TrayMicrophoneMenuState::new(
            Vec::new(),
        ));

    #[cfg(target_os = "windows")]
    let app = app.manage(foundry_local_runtime.clone());

    #[cfg(any(target_os = "windows", target_os = "macos"))]
    let app = app
        .manage(sherpa_download_manager.clone())
        .manage(sherpa_onnx_runtime.clone());

    let app = app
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

            // PressInsert: 初始化文件日志
            init_file_logger();
            log::info!("=== Press Insert 启动 (含 PressInsert 引擎) ===");

            // ========================================
            // Phase 1: Critical initialization
            // ========================================
            perf_monitor.checkpoint("setup_start");

            // Initialize the coordinator's AppHandle for event emission
            let coord_state = app.state::<insert_session::ShortcutGlobalState>();
            coord_state.set_app_handle(app.handle().clone());

            // PressInsert: 绑定 coordinator 到 AppHandle
            coordinator.bind_app(app.handle().clone());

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

            // ── PressInsert: Capsule 窗口定位 ──
            if let Some(capsule) = app.get_webview_window("capsule") {
                if let Err(e) = position_capsule_bottom_center(&capsule, false) {
                    log::warn!("[capsule] position failed: {e}");
                }
                let _ = capsule.hide();
            }

            // ── PressInsert: QA 浮窗定位 ──
            if let Some(qa) = app.get_webview_window("qa") {
                if let Err(e) = position_qa_window(&qa) {
                    log::warn!("[qa] position failed: {e}");
                }
                #[cfg(target_os = "macos")]
                make_qa_window_draggable_macos(&qa);
                let _ = qa.hide();
            } else {
                log::info!("[qa] qa 窗口未在 tauri.conf.json 中声明");
            }

            // ── Less Computer 浮窗（macOS 专属：依赖 NSWindow 审批卡 UI）──
            if let Some(lc) = app.get_webview_window("less-computer") {
                let _ = lc.hide();
            }

            // ── 主窗口磨砂效果（macOS 专属：依赖 NSVisualEffectView）──
            if let Some(main) = app.get_webview_window("main") {
                #[cfg(target_os = "macos")]
                {
                    use window_vibrancy::{
                        apply_vibrancy, NSVisualEffectMaterial, NSVisualEffectState,
                    };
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
                // PressInsert: 静默启动 / 强制显示
                let force_show = std::env::var("PRESSINSERT_SHOW_MAIN_ON_START")
                    .ok()
                    .as_deref()
                    == Some("1");
                let suppress_show = !force_show && coordinator.prefs().get().start_minimized;
                if suppress_show {
                    log::info!("[main] start_minimized=true → 跳过初始 show");
                } else {
                    #[cfg(target_os = "linux")]
                    {
                        // Linux Wayland workaround
                        let main_clone = main.clone();
                        let _ = main_clone.set_focus();
                        tauri::async_runtime::spawn(async move {
                            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
                            let _ = main_clone.set_focus();
                            if let Ok(orig) = main_clone.inner_size() {
                                let bumped = tauri::PhysicalSize::new(
                                    orig.width.saturating_add(1),
                                    orig.height,
                                );
                                let _ = main_clone.set_size(bumped);
                                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
                                let _ = main_clone.set_size(orig);
                                tokio::time::sleep(std::time::Duration::from_millis(500)).await;
                                if let Ok(after) = main_clone.inner_size() {
                                    let dw = if after.width > orig.width {
                                        after.width - orig.width
                                    } else {
                                        orig.width - after.width
                                    };
                                    let dh = if after.height > orig.height {
                                        after.height - orig.height
                                    } else {
                                        orig.height - after.height
                                    };
                                    if dw <= 1 && dh <= 1 && (dw > 0 || dh > 0) {
                                        let _ = main_clone.set_size(orig);
                                    }
                                }
                            }
                        });
                    }
                    if let Err(e) = main.show() {
                        log::warn!("[main] initial show failed: {e}");
                    }
                }
            }

            // PressInsert: macOS Accessibility 权限
            #[cfg(target_os = "macos")]
            {
                let status = press_insert_lib::permissions::request_accessibility();
                log::info!("[startup] Accessibility status = {:?}", status);
            }

            // PressInsert: Linux fcitx5 插件自动安装
            #[cfg(target_os = "linux")]
            press_insert_lib::linux_fcitx::ensure_plugin_installed(app.handle());

            // ========================================
            // Press Insert Tray (existing)
            // ========================================
            perf_monitor.checkpoint("tray_init_start");
            tray::init(app).map_err(|error| {
                std::io::Error::other(format!("Failed to initialize system tray: {}", error))
            })?;
            perf_monitor.checkpoint("tray_init");

            // ── PressInsert: 托盘菜单 + 麦克风监听 ──
            let tray_menu = build_tray_menu(app.handle(), &coordinator)?;
            let menu = tray_menu.menu;
            {
                let state = app.state::<pressinsert_commands::TrayMicrophoneMenuState>();
                *state.lock() = tray_menu.microphone_items;
            }
            if let Some(icon) = app.default_window_icon() {
                // NOTE: 若与 press-insert tray 冲突，可改为更新现有 tray
                let _tray = TrayIconBuilder::with_id("main-tray")
                    .icon(icon.clone())
                    .icon_as_template(false)
                    .menu(&menu)
                    .show_menu_on_left_click(false)
                    .on_menu_event(move |app, event| match event.id.as_ref() {
                        "toggle" => show_main_window_full(app),
                        "quit" => app.exit(0),
                        id => {
                            if handle_style_tray_menu_event(app, id) {
                                return;
                            }
                            handle_microphone_tray_menu_event(app, id);
                        }
                    })
                    .on_tray_icon_event(move |tray, event| match event {
                        TrayIconEvent::Enter { .. } => {
                            if let Err(err) = refresh_tray_microphone_menu(tray.app_handle()) {
                                log::warn!("[tray] refresh microphone menu on hover failed: {err}");
                            }
                        }
                        TrayIconEvent::Click {
                            button: MouseButton::Left,
                            ..
                        } => show_main_window_full(tray.app_handle()),
                        _ => {}
                    })
                    .build(app)?;
                start_tray_microphone_watcher(app.handle().clone());
            } else {
                log::warn!("[startup] default window icon missing; tray icon disabled");
            }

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

            // ── PressInsert: 启动热键监听 ──
            coordinator.start_hotkey_listener();

            // PressInsert: 再次检查 PRESSINSERT_SHOW_MAIN_ON_START
            if std::env::var("PRESSINSERT_SHOW_MAIN_ON_START")
                .ok()
                .as_deref()
                == Some("1")
            {
                show_main_window_full(app.handle());
            }

            // PressInsert: 首次启动 CLI intent dispatch
            let first_run_args: Vec<String> = std::env::args().collect();
            if let Some(intent) = cli::parse_cli_intent(&first_run_args) {
                log::info!("[startup] first-run CLI intent={intent:?}, dispatching");
                dispatch_cli_intent(app.handle(), intent);
            }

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
            // ── Press Insert: Library commands ──
            database::create_library,
            database::get_libraries,
            database::get_library,
            database::update_library,
            database::reset_database,
            database::update_library_position,
            database::delete_library,
            // ── Press Insert: Content commands ──
            database::save_content_file,
            database::save_content_file_path,
            database::check_file_exists,
            database::get_file_info,
            database::read_content_file_data_url,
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
            // ── Press Insert: Settings commands ──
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
            // ── Press Insert: Data exchange commands ──
            data_exchange::export_custom_libraries_json,
            data_exchange::export_custom_libraries_to_file,
            data_exchange::detect_import_json_format,
            data_exchange::import_custom_libraries_json,
            // ── Press Insert: Template commands ──
            template::extract_template_variables,
            template::render_template_text,
            // ── Press Insert: Window behavior commands ──
            window::commands::set_window_behavior,
            window::commands::get_window_behavior,
            window::commands::show_main_window,
            window::commands::hide_main_window,
            window::commands::toggle_always_on_top,
            // ── Press Insert: Clipboard commands ──
            clipboard::start_clipboard_monitoring,
            clipboard::stop_clipboard_monitoring,
            clipboard::is_clipboard_monitoring_enabled,
            clipboard::get_clipboard_max_items,
            clipboard::get_clipboard_text,
            clipboard::set_clipboard_text,
            clipboard::get_clipboard_image,
            // ── Press Insert: Machine ID / License commands ──
            machine_id::get_machine_code_command,
            license::commands::activate_license_command,
            license::commands::validate_license_command,
            license::commands::check_is_premium_command,
            license::commands::get_license_info_command,
            // ── Press Insert: Shortcut commands ──
            shortcut::register_insert_shortcut,
            shortcut::unregister_insert_shortcut,
            shortcut::show_insert_window,
            shortcut::hide_insert_window,
            shortcut::get_foreground_window_info_cmd,
            shortcut::get_previous_focus_anchor_rect,
            shortcut::get_previous_focus_anchor_context,
            shortcut::copy_and_paste_content,
            // ── Press Insert: Combo insert commands ──
            shortcut::combo_write_clipboard,
            shortcut::combo_simulate_paste,
            shortcut::combo_return_to_previous_window,
            shortcut::combo_perform_insert,
            // ── Press Insert: Screenshot commands ──
            screenshot::capture_page_screenshot,
            // ═══════════════════════════════════════
            // ── PressInsert: Settings & Preferences ──
            pressinsert_commands::get_settings,
            pressinsert_commands::get_default_style_system_prompts,
            pressinsert_commands::set_settings,
            pressinsert_commands::get_update_channel,
            pressinsert_commands::set_update_channel,
            pressinsert_commands::fetch_latest_beta_release,
            pressinsert_commands::app_check_update_with_channel,
            pressinsert_commands::check_network,
            // ── PressInsert: Hotkey & IME status ──
            pressinsert_commands::get_hotkey_status,
            pressinsert_commands::get_hotkey_capability,
            pressinsert_commands::set_shortcut_recording_active,
            pressinsert_commands::get_windows_ime_status,
            pressinsert_commands::list_microphone_devices,
            pressinsert_commands::start_microphone_level_monitor,
            pressinsert_commands::stop_microphone_level_monitor,
            // ── PressInsert: Credentials & History ──
            pressinsert_commands::get_credentials,
            pressinsert_commands::set_credential,
            pressinsert_commands::list_history,
            pressinsert_commands::delete_history_entry,
            pressinsert_commands::clear_history,
            pressinsert_commands::read_audio_recording,
            // ── PressInsert: Marketplace ──
            pressinsert_commands::marketplace_list,
            pressinsert_commands::marketplace_detail,
            pressinsert_commands::marketplace_install,
            pressinsert_commands::marketplace_upload,
            pressinsert_commands::marketplace_like,
            pressinsert_commands::marketplace_my_likes,
            pressinsert_commands::marketplace_my_packs,
            pressinsert_commands::marketplace_delete,
            // ── PressInsert: GitHub OAuth ──
            pressinsert_commands::github_device_flow_start,
            pressinsert_commands::github_device_flow_poll,
            // ── PressInsert: Dictionary & Correction ──
            pressinsert_commands::list_vocab,
            pressinsert_commands::add_vocab,
            pressinsert_commands::remove_vocab,
            pressinsert_commands::set_vocab_enabled,
            pressinsert_commands::list_correction_rules,
            pressinsert_commands::add_correction_rule,
            pressinsert_commands::remove_correction_rule,
            pressinsert_commands::set_correction_rule_enabled,
            pressinsert_commands::list_vocab_presets,
            pressinsert_commands::save_vocab_presets,
            // ── PressInsert: Dictation ──
            pressinsert_commands::start_dictation,
            pressinsert_commands::stop_dictation,
            pressinsert_commands::cancel_dictation,
            pressinsert_commands::handle_window_hotkey_event,
            #[cfg(debug_assertions)]
            pressinsert_commands::inject_hotkey_click_for_dev,
            pressinsert_commands::repolish,
            // ── PressInsert: Style packs ──
            pressinsert_commands::list_style_packs,
            pressinsert_commands::create_style_pack_from_template,
            pressinsert_commands::save_style_pack,
            pressinsert_commands::preview_style_pack_runtime,
            pressinsert_commands::set_active_style_pack,
            pressinsert_commands::set_style_pack_enabled,
            pressinsert_commands::reset_builtin_style_pack,
            pressinsert_commands::delete_style_pack,
            pressinsert_commands::import_style_pack_from_zip,
            pressinsert_commands::export_style_pack_to_zip,
            pressinsert_commands::set_default_polish_mode,
            pressinsert_commands::set_style_enabled,
            // ── PressInsert: Permissions ──
            pressinsert_commands::check_accessibility_permission,
            pressinsert_commands::request_accessibility_permission,
            pressinsert_commands::check_microphone_permission,
            pressinsert_commands::request_microphone_permission,
            pressinsert_commands::open_system_settings,
            pressinsert_commands::trigger_microphone_prompt,
            // ── PressInsert: Provider credentials ──
            pressinsert_commands::read_credential,
            pressinsert_commands::set_active_asr_provider,
            pressinsert_commands::set_active_llm_provider,
            pressinsert_commands::validate_provider_credentials,
            pressinsert_commands::list_provider_models,
            // ── PressInsert: Hotkey configuration ──
            pressinsert_commands::get_qa_hotkey_label,
            pressinsert_commands::set_qa_hotkey,
            pressinsert_commands::validate_shortcut_binding,
            pressinsert_commands::set_dictation_hotkey,
            pressinsert_commands::set_translation_hotkey,
            pressinsert_commands::set_switch_style_hotkey,
            pressinsert_commands::set_open_app_hotkey,
            pressinsert_commands::qa_window_dismiss,
            pressinsert_commands::qa_window_pin,
            pressinsert_commands::less_computer_window_dismiss,
            pressinsert_commands::less_computer_window_resize,
            pressinsert_commands::less_computer_approve,
            pressinsert_commands::validate_combo_hotkey,
            pressinsert_commands::set_combo_hotkey,
            // ── PressInsert: Coding Agent ──
            coding_agent::commands::coding_agent_detect,
            coding_agent::commands::coding_agent_run_test,
            coding_agent::commands::coding_agent_cancel_test,
            coding_agent::commands::coding_agent_command_risk,
            // ── PressInsert: Local ASR (Qwen engine removed; stubs only) ──
            pressinsert_commands::local_asr_get_settings,
            pressinsert_commands::local_asr_storage_settings,
            pressinsert_commands::local_asr_set_models_base_dir,
            pressinsert_commands::local_asr_set_active_model,
            pressinsert_commands::local_asr_set_mirror,
            pressinsert_commands::local_asr_list_models,
            pressinsert_commands::local_asr_fetch_remote_info,
            pressinsert_commands::local_asr_download_model,
            pressinsert_commands::local_asr_cancel_download,
            pressinsert_commands::local_asr_delete_model,
            pressinsert_commands::local_asr_model_dir,
            pressinsert_commands::local_asr_reveal_model_dir,
            pressinsert_commands::local_asr_reveal_models_root,
            pressinsert_commands::local_asr_test_model,
            pressinsert_commands::local_asr_engine_status,
            pressinsert_commands::local_asr_release_engine,
            pressinsert_commands::local_asr_preload,
            pressinsert_commands::local_asr_set_keep_loaded_secs,
            // ── PressInsert: Foundry Local ASR (Windows) ──
            #[cfg(target_os = "windows")]
            pressinsert_commands::foundry_local_asr_status,
            #[cfg(target_os = "windows")]
            pressinsert_commands::foundry_local_asr_catalog,
            #[cfg(target_os = "windows")]
            pressinsert_commands::foundry_local_asr_set_model,
            #[cfg(target_os = "windows")]
            pressinsert_commands::foundry_local_asr_set_language_hint,
            #[cfg(target_os = "windows")]
            pressinsert_commands::foundry_local_asr_set_runtime_source,
            #[cfg(target_os = "windows")]
            pressinsert_commands::foundry_local_asr_prepare,
            #[cfg(target_os = "windows")]
            pressinsert_commands::foundry_local_asr_cancel_prepare,
            #[cfg(target_os = "windows")]
            pressinsert_commands::foundry_local_asr_release,
            #[cfg(target_os = "windows")]
            pressinsert_commands::foundry_local_asr_model_dir,
            #[cfg(target_os = "windows")]
            pressinsert_commands::foundry_local_asr_delete_model,
            #[cfg(target_os = "windows")]
            pressinsert_commands::foundry_local_asr_reveal_model_dir,
            // ── PressInsert: Sherpa ONNX ASR (macOS + Windows) ──
            #[cfg(any(target_os = "windows", target_os = "macos"))]
            pressinsert_commands::sherpa_onnx_asr_status,
            #[cfg(any(target_os = "windows", target_os = "macos"))]
            pressinsert_commands::sherpa_onnx_asr_catalog,
            #[cfg(any(target_os = "windows", target_os = "macos"))]
            pressinsert_commands::sherpa_onnx_asr_fetch_remote_info,
            #[cfg(any(target_os = "windows", target_os = "macos"))]
            pressinsert_commands::sherpa_onnx_asr_download_model,
            #[cfg(any(target_os = "windows", target_os = "macos"))]
            pressinsert_commands::sherpa_onnx_asr_cancel_download,
            #[cfg(any(target_os = "windows", target_os = "macos"))]
            pressinsert_commands::sherpa_onnx_asr_set_model,
            #[cfg(any(target_os = "windows", target_os = "macos"))]
            pressinsert_commands::sherpa_onnx_asr_set_language_hint,
            #[cfg(any(target_os = "windows", target_os = "macos"))]
            pressinsert_commands::sherpa_onnx_asr_prepare,
            #[cfg(any(target_os = "windows", target_os = "macos"))]
            pressinsert_commands::sherpa_onnx_asr_cancel_prepare,
            #[cfg(any(target_os = "windows", target_os = "macos"))]
            pressinsert_commands::sherpa_onnx_asr_release,
            #[cfg(any(target_os = "windows", target_os = "macos"))]
            pressinsert_commands::sherpa_onnx_asr_model_dir,
            #[cfg(any(target_os = "windows", target_os = "macos"))]
            pressinsert_commands::sherpa_onnx_asr_delete_model,
            #[cfg(any(target_os = "windows", target_os = "macos"))]
            pressinsert_commands::sherpa_onnx_asr_reveal_model_dir,
            // ── PressInsert: Misc ──
            pressinsert_commands::export_error_log,
            restart_app,
        ])
        .build(tauri::generate_context!())
        .unwrap_or_else(|error| {
            tracing::error!(error = %error, "Error while building tauri application");
            std::process::exit(1);
        });

    app.run(|app_handle, event| match event {
        // ── PressInsert: Ready → 启动所有热键监听 ──
        tauri::RunEvent::Ready => {
            let coordinator = app_handle.state::<Arc<coordinator::Coordinator>>();
            coordinator.start_qa_hotkey_listener();
            coordinator.start_coding_agent_hotkey_listener();
            coordinator.start_combo_hotkey_listener();
            coordinator.start_translation_hotkey_listener();
            coordinator.start_switch_style_hotkey_listener();
            coordinator.start_open_app_hotkey_listener();
        }
        // ── Press Insert + PressInsert: Exit ──
        tauri::RunEvent::ExitRequested { .. } => {
            window::set_quitting(app_handle);
            cleanup_on_exit(app_handle, "ExitRequested", "during exit request");
        }
        tauri::RunEvent::Exit => {
            TRAY_MICROPHONE_WATCHER_STOPPING.store(true, Ordering::Relaxed);
            let coordinator = app_handle.state::<Arc<coordinator::Coordinator>>();
            coordinator.stop_hotkey_listener();
            coordinator.stop_qa_hotkey_listener();
            coordinator.stop_coding_agent_hotkey_listener();
            coordinator.stop_combo_hotkey_listener();
            coordinator.stop_translation_hotkey_listener();
            coordinator.stop_switch_style_hotkey_listener();
            coordinator.stop_open_app_hotkey_listener();
            cleanup_on_exit(app_handle, "Exit", "during exit");
        }
        tauri::RunEvent::Reopen {
            has_visible_windows,
            ..
        } => {
            if !has_visible_windows {
                let _ = window::restore_main_window_for_interaction(app_handle, "Reopen");
            }
        }
        // ── PressInsert: 主窗口关闭 → 隐藏而非退出 ──
        tauri::RunEvent::WindowEvent { label, event, .. } => {
            if label == "main" {
                if let tauri::WindowEvent::CloseRequested { ref api, .. } = event {
                    api.prevent_close();
                    hide_main_window(app_handle);
                }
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
