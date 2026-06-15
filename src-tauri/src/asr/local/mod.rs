//! Local ASR engine entry point.
//!
//! Current local engines:
//! - **Windows**: Foundry Local Whisper (`foundry_*`), and sherpa-onnx-local
//!   experimental provider (`sherpa*`, offline batch + online streaming)

pub mod download;
pub use download::Mirror;
pub mod foundry;
pub mod foundry_native;
pub mod foundry_provider;
pub mod foundry_runtime;
pub mod sherpa;
pub mod sherpa_download;
pub mod sherpa_provider;
pub mod sherpa_runtime;

#[allow(unused_imports)]
pub use foundry_provider::FoundryLocalWhisperAsr;
#[allow(unused_imports)]
pub use foundry_runtime::FoundryLocalRuntime;
#[allow(unused_imports)]
pub use sherpa_provider::SherpaOnnxAsr;
#[allow(unused_imports)]
pub use sherpa_runtime::SherpaOnnxRuntime;
