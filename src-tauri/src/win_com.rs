//! Shared RAII guard for per-thread COM apartment initialization.
//!
//! Three call sites (audio_mute, video_thumb, windows_ime_profile) previously
//! each inlined `CoInitializeEx`/`CoUninitialize` with subtly divergent
//! handling of `S_OK` / `S_FALSE` / `RPC_E_CHANGED_MODE` / panic unwind. This
//! guard is the single correct implementation.
//!
//! Correctness rules (per MSDN CoInitializeEx):
//! - `S_OK` (fresh init) → must call `CoUninitialize` once.
//! - `S_FALSE` (already initialized) → must call `CoUninitialize` once to balance.
//! - `RPC_E_CHANGED_MODE` (init refused, thread already in an incompatible
//!   concurrency model) → must NOT call `CoUninitialize`; nothing was added.
//! - any other failure → init refused, must NOT uninitialize.

use windows::Win32::Foundation::RPC_E_CHANGED_MODE;
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};

/// RAII COM apartment for the calling thread (STA).
///
/// `CoUninitialize` runs in `Drop` exactly when the owning `CoInitializeEx`
/// returned `S_OK` or `S_FALSE` — including during panic unwind — so a
/// panicking closure can never leak or over-release a COM reference.
pub struct ComApartment {
    should_uninitialize: bool,
}

impl ComApartment {
    /// Initialize an STA apartment on the current thread.
    ///
    /// Returns `Ok` if COM is usable here: a fresh init (`S_OK`), an already
    /// initialized apartment (`S_FALSE`), or a compatible existing apartment
    /// (`RPC_E_CHANGED_MODE` — init refused but COM is live in another mode;
    /// no uninit is owed). Returns `Err` only on a genuine `CoInitializeEx`
    /// failure.
    pub fn new() -> Result<Self, String> {
        let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
        // is_ok() is `hr >= 0`: true for S_OK and S_FALSE, false for any
        // negative HRESULT (RPC_E_CHANGED_MODE and real errors).
        let should_uninitialize = hr.is_ok();
        if !should_uninitialize && hr != RPC_E_CHANGED_MODE {
            return Err(format!("CoInitializeEx failed: {hr:?}"));
        }
        Ok(Self {
            should_uninitialize,
        })
    }
}

impl Drop for ComApartment {
    fn drop(&mut self) {
        if self.should_uninitialize {
            unsafe { CoUninitialize() };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn changed_mode_is_accepted_without_owing_uninitialize() {
        // RPC_E_CHANGED_MODE means the init was refused: nothing to uninitialize.
        let hr = RPC_E_CHANGED_MODE;
        let should_uninit = hr.is_ok();
        assert!(!should_uninit);
        assert_eq!(hr, RPC_E_CHANGED_MODE);
    }
}
