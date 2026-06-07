use rusqlite::Connection;
use tauri::AppHandle;

use super::events;
use super::DATA_TRANSFER_LICENSE_REQUIRED_MESSAGE;
use crate::ErrorContext;

pub(super) fn is_license_activated_for_data_transfer(conn: &Connection) -> Result<bool, String> {
    conn.execute("INSERT OR IGNORE INTO license (id) VALUES (1)", [])
        .context("Failed to initialize license state")?;

    let is_active: i64 = conn
        .query_row("SELECT is_active FROM license WHERE id = 1", [], |row| {
            row.get(0)
        })
        .context("Failed to read license state")?;

    Ok(is_active == 1)
}

pub(super) fn ensure_data_transfer_license_active(
    app_handle: &AppHandle,
    operation: &str,
) -> Result<(), String> {
    let is_active = match crate::database::with_database(app_handle, |db| {
        is_license_activated_for_data_transfer(db.conn())
    }) {
        Ok(value) => value,
        Err(error) => {
            events::emit_failed(app_handle, operation, "LICENSE_CHECK_FAILED", &error);
            return Err(error);
        }
    };

    if !is_active {
        let error = DATA_TRANSFER_LICENSE_REQUIRED_MESSAGE.to_string();
        events::emit_failed(app_handle, operation, "LICENSE_REQUIRED", &error);
        return Err(error);
    }

    Ok(())
}
