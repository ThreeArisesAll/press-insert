use super::*;

impl Database {
    /// Get the license information
    pub fn get_license(&self) -> SqliteResult<License> {
        self.conn.query_row(
            "SELECT id, license_key, machine_code, instance_id, activated_at, last_validated_at,
                    expires_at, consecutive_failures, last_failure_at, deactivated_at,
                    deactivation_pending_sync, deactivation_sync_attempts, last_deactivation_sync_error,
                    is_active
             FROM license WHERE id = 1",
            [],
            |row| {
                Ok(License {
                    id: row.get(0)?,
                    license_key: row.get(1)?,
                    machine_code: row.get(2)?,
                    instance_id: row.get(3)?,
                    activated_at: row.get(4)?,
                    last_validated_at: row.get(5)?,
                    expires_at: row.get(6)?,
                    consecutive_failures: row.get(7)?,
                    last_failure_at: row.get(8)?,
                    deactivated_at: row.get(9)?,
                    deactivation_pending_sync: row.get::<_, i32>(10)? == 1,
                    deactivation_sync_attempts: row.get(11)?,
                    last_deactivation_sync_error: row.get(12)?,
                    is_active: row.get::<_, i32>(13)? == 1,
                })
            },
        )
    }

    /// Save license information with instance ID
    pub fn save_license_with_instance(
        &self,
        input: SaveLicenseWithInstanceInput,
    ) -> SqliteResult<License> {
        let now = chrono::Utc::now().timestamp();

        self.conn.execute(
            "UPDATE license
             SET license_key = ?1,
                 machine_code = ?2,
                 instance_id = ?3,
                 activated_at = ?4,
                 last_validated_at = ?4,
                 expires_at = NULL,
                 deactivated_at = NULL,
                 consecutive_failures = 0,
                 last_failure_at = NULL,
                 deactivation_pending_sync = 0,
                 deactivation_sync_attempts = 0,
                 last_deactivation_sync_error = NULL,
                 is_active = 1
             WHERE id = 1",
            params![
                input.license_key,
                input.machine_code,
                input.instance_id,
                now
            ],
        )?;

        self.get_license()
    }

    /// Update license instance ID without changing activation timestamps
    pub fn update_license_instance_id(&self, instance_id: Option<String>) -> SqliteResult<License> {
        self.conn.execute(
            "UPDATE license SET instance_id = ?1 WHERE id = 1",
            params![instance_id],
        )?;

        self.get_license()
    }

    /// Update license validation status
    pub fn update_license_validation(
        &self,
        input: UpdateLicenseValidationInput,
    ) -> SqliteResult<License> {
        let is_active_int = if input.is_active { 1 } else { 0 };

        self.conn.execute(
            "UPDATE license
             SET is_active = ?1,
                 last_validated_at = ?2,
                 expires_at = NULL,
                 consecutive_failures = 0,
                 last_failure_at = NULL,
                 deactivation_pending_sync = 0,
                 deactivation_sync_attempts = 0,
                 last_deactivation_sync_error = NULL
             WHERE id = 1",
            params![is_active_int, input.last_validated_at],
        )?;

        self.get_license()
    }

    /// Record a failed online validation attempt
    pub fn record_license_validation_failure(&self, last_failure_at: i64) -> SqliteResult<License> {
        self.conn.execute(
            "UPDATE license
             SET consecutive_failures = COALESCE(consecutive_failures, 0) + 1,
                 last_failure_at = ?1
             WHERE id = 1",
            params![last_failure_at],
        )?;

        self.get_license()
    }
}
