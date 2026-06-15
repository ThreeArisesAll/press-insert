//! Rust-only backend unit harness.
//!
//! This test crate compiles pure Rust backend modules by source path without linking
//! the full Tauri `pressinsert_lib`, avoiding Windows CI DLL interception before the
//! test harness starts.
//! Cargo compiles these path-included modules with `cfg(test)`, so each module's own
//! `#[cfg(test)]` unit tests execute here (see hotkey / recorder / insertion).

#![allow(dead_code, unused_variables)]

mod asr {
    pub mod local {
        pub mod foundry {
            pub const DEFAULT_MODEL_ALIAS: &str = "whisper-large-v3-turbo";
            pub const PROVIDER_ID: &str = "foundry-local-whisper";
        }

        pub mod foundry_native {
            pub fn normalize_runtime_source_str(value: &str) -> String {
                match value.trim() {
                    "nuget" | "ort-nightly" => value.trim().to_string(),
                    _ => "auto".to_string(),
                }
            }
        }

        pub mod sherpa {
            pub const DEFAULT_MODEL_ALIAS: &str = "sense-voice-small-zh";
            pub const PROVIDER_ID: &str = "sherpa-onnx-local";

            pub fn is_sherpa_onnx_local(id: &str) -> bool {
                id == PROVIDER_ID
            }
        }
    }
}

#[path = "../../src/coordinator_state.rs"]
mod coordinator_state;
#[path = "../../src/hotkey.rs"]
mod hotkey;
#[cfg(not(target_os = "macos"))]
#[path = "../../src/insertion.rs"]
mod insertion;
#[path = "../../src/recorder.rs"]
mod recorder;
#[path = "../../src/shortcut_binding.rs"]
mod shortcut_binding;
#[path = "../../src/types.rs"]
mod types;
