use tauri::AppHandle;

use super::events;
use super::DATA_TRANSFER_LICENSE_REQUIRED_MESSAGE;
use crate::services::is_premium_entitled;

pub(super) fn ensure_data_transfer_license_active(
    app_handle: &AppHandle,
    operation: &str,
) -> Result<(), String> {
    if !is_premium_entitled(app_handle) {
        let error = DATA_TRANSFER_LICENSE_REQUIRED_MESSAGE.to_string();
        events::emit_failed(app_handle, operation, "LICENSE_REQUIRED", &error);
        return Err(error);
    }

    Ok(())
}
