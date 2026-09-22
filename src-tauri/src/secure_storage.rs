use keyring::{Entry, Error as KeyringError};

pub trait SecretStore {
    fn get_secret(&self, service: &str, account: &str) -> Result<Option<String>, String>;
    fn set_secret(&self, service: &str, account: &str, secret: &str) -> Result<(), String>;
    fn delete_secret(&self, service: &str, account: &str) -> Result<(), String>;
}

pub struct KeyringSecretStore;

fn entry(service: &str, account: &str) -> Result<Entry, String> {
    let service =
        crate::persistence::credential_service_name(service).map_err(|error| error.to_string())?;
    keyring_entry(&service, account).map_err(|error| error.to_string())
}

#[cfg(not(test))]
fn keyring_entry(service: &str, account: &str) -> keyring::Result<Entry> {
    native_keyring_entry(service, account)
}

fn native_keyring_entry(service: &str, account: &str) -> keyring::Result<Entry> {
    Entry::new(service, account)
}

#[cfg(test)]
fn keyring_entry(_service: &str, _account: &str) -> keyring::Result<Entry> {
    Ok(Entry::new_with_credential(Box::new(
        keyring::mock::MockCredential::default(),
    )))
}

impl SecretStore for KeyringSecretStore {
    fn get_secret(&self, service: &str, account: &str) -> Result<Option<String>, String> {
        match entry(service, account)?.get_password() {
            Ok(secret) => Ok(Some(secret)),
            Err(KeyringError::NoEntry) => Ok(None),
            Err(error) => Err(error.to_string()),
        }
    }

    fn set_secret(&self, service: &str, account: &str, secret: &str) -> Result<(), String> {
        entry(service, account)?
            .set_password(secret)
            .map_err(|error| error.to_string())
    }

    fn delete_secret(&self, service: &str, account: &str) -> Result<(), String> {
        match entry(service, account)?.delete_credential() {
            Ok(()) | Err(KeyringError::NoEntry) => Ok(()),
            Err(error) => Err(error.to_string()),
        }
    }
}

#[cfg(test)]
mod tests {
    #[cfg(any(target_os = "macos", windows))]
    #[test]
    #[ignore = "opt-in native credential smoke test; may require an OS permission prompt"]
    fn native_keyring_cross_process_smoke() {
        const PHASE_ENV: &str = "PRESSINSERT_NATIVE_KEYRING_TEST_PHASE";
        const SERVICE_ENV: &str = "PRESSINSERT_NATIVE_KEYRING_TEST_SERVICE";
        const ACCOUNT_ENV: &str = "PRESSINSERT_NATIVE_KEYRING_TEST_ACCOUNT";
        const SECRET_ENV: &str = "PRESSINSERT_NATIVE_KEYRING_TEST_SECRET";

        if let Ok(phase) = std::env::var(PHASE_ENV) {
            let service = std::env::var(SERVICE_ENV).expect("native test service");
            let account = std::env::var(ACCOUNT_ENV).expect("native test account");
            let secret = std::env::var(SECRET_ENV).expect("native test secret");
            let entry =
                super::native_keyring_entry(&service, &account).expect("open native keyring");
            match phase.as_str() {
                "write" => entry.set_password(&secret).expect("write native keyring"),
                "read" => assert_eq!(entry.get_password().expect("read native keyring"), secret),
                "delete" => match entry.delete_credential() {
                    Ok(()) | Err(keyring::Error::NoEntry) => {}
                    Err(error) => panic!("delete native keyring: {error}"),
                },
                _ => panic!("unknown native keyring test phase"),
            }
            return;
        }

        let id = uuid::Uuid::new_v4().simple().to_string();
        let service = format!("com.pressinsert.test.native.{id}");
        let account = format!("account-{id}");
        let secret = format!("secret-{id}");
        let test_exe = std::env::current_exe().expect("current test executable");
        let run_phase = |phase: &str| {
            std::process::Command::new(&test_exe)
                .args([
                    "--ignored",
                    "--exact",
                    "secure_storage::tests::native_keyring_cross_process_smoke",
                    "--nocapture",
                ])
                .env(PHASE_ENV, phase)
                .env(SERVICE_ENV, &service)
                .env(ACCOUNT_ENV, &account)
                .env(SECRET_ENV, &secret)
                .status()
                .expect("run native keyring test subprocess")
        };

        let write = run_phase("write");
        let read = if write.success() {
            Some(run_phase("read"))
        } else {
            None
        };
        let delete = run_phase("delete");

        assert!(write.success(), "native keyring write subprocess failed");
        assert!(
            read.is_some_and(|status| status.success()),
            "native keyring read subprocess failed"
        );
        assert!(delete.success(), "native keyring cleanup subprocess failed");
    }
}
