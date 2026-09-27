#[cfg(target_os = "windows")]
pub(crate) fn ensure_microphone_permission() -> Result<(), String> {
    if crate::permissions::windows_microphone_access_explicitly_denied() {
        return Err("Microphone permission required, current status: Denied".to_string());
    }
    Ok(())
}

#[cfg(not(target_os = "windows"))]
pub(crate) fn ensure_microphone_permission() -> Result<(), String> {
    use crate::permissions::{self, PermissionStatus};

    let status = permissions::check_microphone();
    if !matches!(
        status,
        PermissionStatus::Granted | PermissionStatus::NotApplicable
    ) {
        let requested = permissions::request_microphone();
        if !matches!(
            requested,
            PermissionStatus::Granted | PermissionStatus::NotApplicable
        ) {
            return Err(format!(
                "Microphone permission required, current status: {requested:?}"
            ));
        }
    }
    Ok(())
}
