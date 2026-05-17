use rusqlite::Connection;
use std::time::Duration;
use tauri::{AppHandle, Manager};

use super::events;
use super::DATA_TRANSFER_LICENSE_REQUIRED_MESSAGE;

pub(super) fn open_db_connection(app_handle: &AppHandle) -> Result<Connection, String> {
    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data directory: {}", e))?;
    std::fs::create_dir_all(&app_data_dir)
        .map_err(|e| format!("Failed to create app data directory: {}", e))?;

    let db_path = app_data_dir.join("press_insert.db");
    let conn = Connection::open(&db_path)
        .map_err(|e| format!("Failed to open database ({}): {}", db_path.display(), e))?;
    configure_data_exchange_connection(&conn)?;
    Ok(conn)
}

pub(super) fn is_license_activated_for_data_transfer(conn: &Connection) -> Result<bool, String> {
    conn.execute("INSERT OR IGNORE INTO license (id) VALUES (1)", [])
        .map_err(|e| format!("Failed to initialize license state: {}", e))?;

    let is_active: i64 = conn
        .query_row("SELECT is_active FROM license WHERE id = 1", [], |row| {
            row.get(0)
        })
        .map_err(|e| format!("Failed to read license state: {}", e))?;

    Ok(is_active == 1)
}

pub(super) fn ensure_data_transfer_license_active(
    app_handle: &AppHandle,
    operation: &str,
) -> Result<(), String> {
    let conn = match open_db_connection(app_handle) {
        Ok(conn) => conn,
        Err(error) => {
            events::emit_failed(app_handle, operation, "LICENSE_CHECK_FAILED", &error);
            return Err(error);
        }
    };

    let is_active = match is_license_activated_for_data_transfer(&conn) {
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

fn configure_data_exchange_connection(conn: &Connection) -> Result<(), String> {
    conn.execute("PRAGMA foreign_keys = ON", [])
        .map_err(|e| format!("Failed to enable foreign keys: {}", e))?;
    conn.busy_timeout(Duration::from_secs(5))
        .map_err(|e| format!("Failed to configure database busy timeout: {}", e))?;

    match conn.query_row("PRAGMA journal_mode = WAL", [], |row| {
        row.get::<_, String>(0)
    }) {
        Ok(mode) => {
            if !mode.eq_ignore_ascii_case("wal") {
                eprintln!(
                    "[data_exchange] WAL mode not active, current journal_mode={}",
                    mode
                );
            }
        }
        Err(error) => {
            eprintln!("[data_exchange] Failed to enable WAL mode: {}", error);
        }
    }
    if let Err(error) = conn.execute("PRAGMA synchronous = NORMAL", []) {
        eprintln!(
            "[data_exchange] Failed to set synchronous NORMAL: {}",
            error
        );
    }

    Ok(())
}
