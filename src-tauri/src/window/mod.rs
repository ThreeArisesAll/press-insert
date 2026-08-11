pub mod activation;
pub mod behavior;
pub mod commands;
pub mod focus;
pub mod geometry;
pub mod init;
pub mod positioning;
pub mod qa;

// Re-export all public items to maintain crate::window::X access paths
#[cfg(target_os = "windows")]
pub use activation::apply_windows_caption_color;
pub use activation::{hide_main_window, show_main_window_full, wait_for_app_activation};
pub use behavior::{
    get_stored_window_behavior, set_quitting, set_window_behavior_mode, SetWindowBehaviorInput,
    WindowBehaviorMode, WindowState,
};
pub use focus::restore_main_window_for_interaction;
pub use geometry::persist_main_window_geometry;
pub use init::init_window_state;
#[cfg(target_os = "windows")]
pub(crate) use positioning::foreground_window_monitor;
pub use positioning::position_capsule_bottom_center;
#[cfg(target_os = "macos")]
pub use qa::make_qa_window_draggable_macos;
pub use qa::position_qa_window;
#[cfg(target_os = "windows")]
pub(crate) use qa::refocus_qa_window;
#[cfg(target_os = "macos")]
pub(crate) use qa::restore_main_window_key_if_active;
pub(crate) use qa::{hide_qa_window, show_qa_window};

#[cfg(test)]
mod tests {
    use crate::window::behavior::{
        get_startup_window_presentation, parse_persisted_window_behavior,
        StartupWindowPresentation, WindowBehaviorMode,
    };
    use crate::window::geometry::{
        is_window_geometry_within_monitor, should_restore_window_geometry, MonitorBounds,
        PersistedWindowGeometry,
    };

    #[test]
    fn default_window_behavior_mode_is_normal() {
        assert_eq!(WindowBehaviorMode::default(), WindowBehaviorMode::Normal);
    }

    #[test]
    fn parse_window_behavior_mode_from_str() {
        assert_eq!(
            WindowBehaviorMode::parse("normal"),
            Some(WindowBehaviorMode::Normal)
        );
        assert_eq!(
            WindowBehaviorMode::parse("minimize"),
            Some(WindowBehaviorMode::Minimize)
        );
        assert_eq!(
            WindowBehaviorMode::parse("always-on-top"),
            Some(WindowBehaviorMode::AlwaysOnTop)
        );
        assert_eq!(WindowBehaviorMode::parse("invalid"), None);
    }

    #[test]
    fn window_behavior_mode_as_str_matches_serialized_value() {
        assert_eq!(WindowBehaviorMode::Normal.as_str(), "normal");
        assert_eq!(WindowBehaviorMode::Minimize.as_str(), "minimize");
        assert_eq!(WindowBehaviorMode::AlwaysOnTop.as_str(), "always-on-top");
    }

    #[test]
    fn parse_persisted_window_behavior_accepts_plain_strings() {
        assert_eq!(
            parse_persisted_window_behavior("normal"),
            Some(WindowBehaviorMode::Normal)
        );
        assert_eq!(
            parse_persisted_window_behavior("minimize"),
            Some(WindowBehaviorMode::Minimize)
        );
        assert_eq!(
            parse_persisted_window_behavior("always-on-top"),
            Some(WindowBehaviorMode::AlwaysOnTop)
        );
    }

    #[test]
    fn parse_persisted_window_behavior_accepts_legacy_json_strings() {
        assert_eq!(
            parse_persisted_window_behavior("\"normal\""),
            Some(WindowBehaviorMode::Normal)
        );
        assert_eq!(
            parse_persisted_window_behavior("\"always-on-top\""),
            Some(WindowBehaviorMode::AlwaysOnTop)
        );
    }

    #[test]
    fn window_geometry_restore_requires_geometry_to_fit_monitor_bounds() {
        let geometry = PersistedWindowGeometry {
            x: -1400,
            y: 80,
            width: 1000,
            height: 700,
        };
        let monitor = MonitorBounds {
            x: -1920,
            y: 0,
            width: 1920,
            height: 1080,
        };

        assert!(is_window_geometry_within_monitor(&geometry, &monitor));
    }

    #[test]
    fn window_geometry_restore_rejects_out_of_bounds_positions() {
        let geometry = PersistedWindowGeometry {
            x: 1850,
            y: 200,
            width: 400,
            height: 300,
        };
        let monitors = [MonitorBounds {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
        }];

        assert!(!should_restore_window_geometry(&geometry, &monitors));
    }

    #[test]
    fn window_geometry_restore_rejects_zero_sized_windows() {
        let geometry = PersistedWindowGeometry {
            x: 200,
            y: 160,
            width: 0,
            height: 720,
        };
        let monitors = [MonitorBounds {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
        }];

        assert!(!should_restore_window_geometry(&geometry, &monitors));
    }

    #[test]
    fn startup_window_presentation_hides_background_launches() {
        assert_eq!(
            get_startup_window_presentation(&WindowBehaviorMode::Minimize, true),
            StartupWindowPresentation {
                always_on_top: false,
                visible: false,
            }
        );
        assert_eq!(
            get_startup_window_presentation(&WindowBehaviorMode::AlwaysOnTop, true),
            StartupWindowPresentation {
                always_on_top: true,
                visible: false,
            }
        );
    }

    #[test]
    fn startup_window_presentation_shows_interactive_launches_once() {
        assert_eq!(
            get_startup_window_presentation(&WindowBehaviorMode::Normal, false),
            StartupWindowPresentation {
                always_on_top: false,
                visible: true,
            }
        );
        assert_eq!(
            get_startup_window_presentation(&WindowBehaviorMode::Minimize, false),
            StartupWindowPresentation {
                always_on_top: false,
                visible: true,
            }
        );
        assert_eq!(
            get_startup_window_presentation(&WindowBehaviorMode::AlwaysOnTop, false),
            StartupWindowPresentation {
                always_on_top: true,
                visible: true,
            }
        );
    }
}
