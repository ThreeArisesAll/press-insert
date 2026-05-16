use super::*;

impl Database {
    /// Get a setting value by key
    pub fn get_setting(&self, key: &str) -> SqliteResult<Option<String>> {
        let mut stmt = self
            .conn
            .prepare("SELECT value FROM settings WHERE key = ?1")?;

        let result = stmt.query_row(params![key], |row| row.get::<_, String>(0));

        match result {
            Ok(value) => Ok(Some(value)),
            Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
            Err(e) => Err(e),
        }
    }

    /// Set a setting value
    pub fn set_setting(&self, input: SetSettingInput) -> SqliteResult<()> {
        self.conn.execute(
            "INSERT OR REPLACE INTO settings (key, value) VALUES (?1, ?2)",
            params![input.key, input.value],
        )?;

        Ok(())
    }
}

pub async fn get_setting(app_handle: AppHandle, key: String) -> Result<Option<String>, String> {
    crate::database::with_database(&app_handle, |db| {
        db.get_setting(&key)
            .map_err(|error| format!("Failed to get setting '{}': {}", key, error))
    })
}

pub async fn set_setting(app_handle: AppHandle, input: SetSettingInput) -> Result<(), String> {
    crate::database::with_database(&app_handle, |db| {
        db.set_setting(input)
            .map_err(|error| format!("Failed to set setting: {}", error))
    })
}
