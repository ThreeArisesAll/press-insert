use tauri::{AppHandle, Manager};

/// Restore and activate the main window for direct user interaction.
///
/// Sequence is always: `unminimize -> show -> focus`.
/// On Windows we additionally retry focus confirmation because foreground
/// activation can be temporarily denied during restore transitions.
pub fn restore_main_window_for_interaction(
    app_handle: &AppHandle,
    log_prefix: &str,
) -> Result<(), String> {
    let window = app_handle
        .get_webview_window("main")
        .ok_or("Main window not found".to_string())?;

    let _ = window.unminimize();
    window.show().map_err(|e| e.to_string())?;

    {
        const FOCUS_RETRY_COUNT: usize = 10;
        const FOCUS_RETRY_WAIT_MS: u64 = 35;
        const FOCUS_BOOST_START_ATTEMPT: usize = 4;
        const FOCUS_BOOST_SETTLE_MS: u64 = 20;
        let original_always_on_top = window.is_always_on_top().unwrap_or(false);
        let mut focus_boost_active = false;

        for attempt in 0..FOCUS_RETRY_COUNT {
            if window.is_minimized().unwrap_or(false) {
                let _ = window.unminimize();
            }
            let _ = window.show();

            if !original_always_on_top
                && !focus_boost_active
                && attempt >= FOCUS_BOOST_START_ATTEMPT
            {
                if let Err(error) = window.set_always_on_top(true) {
                    eprintln!(
                        "{} Failed to enable temporary always-on-top focus boost: {}",
                        log_prefix, error
                    );
                } else {
                    focus_boost_active = true;
                }
            }

            if let Err(error) = window.set_focus() {
                eprintln!("{} Failed to focus main window: {}", log_prefix, error);
            }

            match window.is_focused() {
                Ok(true) => {
                    if focus_boost_active {
                        std::thread::sleep(std::time::Duration::from_millis(FOCUS_BOOST_SETTLE_MS));
                        if let Err(e) = window.set_always_on_top(false) {
                            eprintln!(
                                "{} Failed to revert always-on-top after focus boost: {}",
                                log_prefix, e
                            );
                        }
                    }
                    return Ok(());
                }
                Ok(false) => {}
                Err(error) => {
                    eprintln!(
                        "{} Failed to query main window focus state: {}",
                        log_prefix, error
                    );
                }
            }

            if attempt + 1 < FOCUS_RETRY_COUNT {
                std::thread::sleep(std::time::Duration::from_millis(FOCUS_RETRY_WAIT_MS));
            }
        }

        if focus_boost_active {
            if let Err(e) = window.set_always_on_top(false) {
                eprintln!(
                    "{} Failed to revert always-on-top after focus boost timeout: {}",
                    log_prefix, e
                );
            }
        }

        eprintln!(
            "{} Main window focus not confirmed after restore retries",
            log_prefix
        );
        Ok(())
    }
}
