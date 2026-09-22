use crate::error::PressInsertError;
use crate::secure_storage::{KeyringSecretStore, SecretStore};
use serde::Deserialize;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use tauri::AppHandle;

const AI_ENGINE_CONFIG_KEY: &str = "pi_ai_engine_config_v1";
const AI_PROVIDER_SECRET_SERVICE: &str = "press-insert.ai-provider-api-key";
const PROVIDERS_KEY: &str = "providers";
const PROVIDER_ID_KEY: &str = "id";
const PROVIDER_API_KEY_KEY: &str = "api_key";
static AI_CONFIG_SAVE_LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug)]
struct PreparedAiConfig {
    sanitized_json: String,
    desired_secrets: Vec<(String, Option<String>)>,
    provider_ids: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct SetAiEngineConfigInput {
    pub raw_json: String,
}

pub fn provider_secret_account(provider_id: &str) -> String {
    format!("provider:{provider_id}")
}

fn extract_provider_ids(config: &Value) -> Vec<String> {
    config
        .get(PROVIDERS_KEY)
        .and_then(Value::as_array)
        .into_iter()
        .flat_map(|providers| providers.iter())
        .filter_map(|provider| {
            provider
                .get(PROVIDER_ID_KEY)
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|provider_id| !provider_id.is_empty())
                .map(ToOwned::to_owned)
        })
        .collect()
}

fn materialize_runtime_provider_secrets<S: SecretStore>(
    config: &Value,
    secret_store: &S,
) -> Result<(Value, Option<String>), String> {
    let mut runtime_config = config.clone();
    let mut sanitized_config = config.clone();

    // ponytail: mutate serde_json::Value in place. The old clone_provider_maps /
    // set_provider_maps round-tripped through Vec<HashMap<String, Value>>, which is
    // both wasteful and lossy — HashMap is unordered, so every save reshuffled
    // provider field order in the persisted config.
    let (runtime_providers, sanitized_providers) = match (
        runtime_config
            .get_mut(PROVIDERS_KEY)
            .and_then(Value::as_array_mut),
        sanitized_config
            .get_mut(PROVIDERS_KEY)
            .and_then(Value::as_array_mut),
    ) {
        (Some(rt), Some(san)) if !rt.is_empty() => (rt, san),
        _ => return Ok((runtime_config, None)),
    };

    let mut sanitized_changed = false;
    for (runtime_provider, sanitized_provider) in runtime_providers
        .iter_mut()
        .zip(sanitized_providers.iter_mut())
    {
        let provider_id = runtime_provider
            .get(PROVIDER_ID_KEY)
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("")
            .to_string();
        let legacy_api_key = runtime_provider
            .get(PROVIDER_API_KEY_KEY)
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();

        if provider_id.is_empty() {
            continue;
        }

        let secret_account = provider_secret_account(&provider_id);
        let secure_api_key =
            secret_store.get_secret(AI_PROVIDER_SECRET_SERVICE, &secret_account)?;
        let effective_api_key = match secure_api_key {
            Some(api_key) => api_key,
            None if !legacy_api_key.is_empty() => {
                secret_store.set_secret(
                    AI_PROVIDER_SECRET_SERVICE,
                    &secret_account,
                    legacy_api_key.as_str(),
                )?;
                sanitized_changed = true;
                legacy_api_key.clone()
            }
            None => String::new(),
        };

        if let Some(obj) = runtime_provider.as_object_mut() {
            obj.insert(
                PROVIDER_API_KEY_KEY.to_string(),
                Value::String(effective_api_key),
            );
        }

        let sanitized_had_key = sanitized_provider
            .get(PROVIDER_API_KEY_KEY)
            .and_then(Value::as_str)
            .is_some_and(|key| !key.is_empty());
        if sanitized_had_key {
            sanitized_changed = true;
        }
        if let Some(obj) = sanitized_provider.as_object_mut() {
            obj.insert(
                PROVIDER_API_KEY_KEY.to_string(),
                Value::String(String::new()),
            );
        }
    }

    let sanitized_json = if sanitized_changed {
        Some(serde_json::to_string(&sanitized_config).map_err(|error| error.to_string())?)
    } else {
        None
    };

    Ok((runtime_config, sanitized_json))
}

fn prepare_ai_engine_config(raw_json: &str) -> Result<PreparedAiConfig, String> {
    let runtime_config: Value =
        serde_json::from_str(raw_json).map_err(|error| error.to_string())?;
    let providers = runtime_config.get(PROVIDERS_KEY).and_then(Value::as_array);

    // Validate provider name uniqueness (trimmed, case-insensitive).
    let mut seen_names: HashMap<String, &str> = HashMap::new();
    for provider in providers.into_iter().flat_map(|arr| arr.iter()) {
        let name = provider
            .get("name")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("");
        if name.is_empty() {
            continue;
        }
        let key = name.to_lowercase();
        if let Some(existing_id) = seen_names.get(&key) {
            let this_id = provider
                .get(PROVIDER_ID_KEY)
                .and_then(Value::as_str)
                .unwrap_or("");
            return Err(format!(
                "Duplicate provider name \"{name}\": providers \"{existing_id}\" and \"{this_id}\" have the same name."
            ));
        }
        seen_names.insert(
            key,
            provider
                .get(PROVIDER_ID_KEY)
                .and_then(Value::as_str)
                .unwrap_or(""),
        );
    }

    // Validate custom function name uniqueness (trimmed, case-insensitive).
    let custom_functions = runtime_config
        .get("custom_functions")
        .and_then(Value::as_array)
        .into_iter()
        .flat_map(|arr| arr.iter());
    let mut seen_fn_names: HashMap<String, &str> = HashMap::new();
    for cf in custom_functions {
        let name = cf
            .get("name")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("");
        if name.is_empty() {
            continue;
        }
        let key = name.to_lowercase();
        if let Some(existing_id) = seen_fn_names.get(&key) {
            let this_id = cf.get("id").and_then(Value::as_str).unwrap_or("");
            return Err(format!(
                "Duplicate custom function name \"{name}\": functions \"{existing_id}\" and \"{this_id}\" have the same name."
            ));
        }
        seen_fn_names.insert(key, cf.get("id").and_then(Value::as_str).unwrap_or(""));
    }

    // Collect the desired secret state only after all validation has completed.
    // Applying it is a separate, compensating step so validation can never leave
    // partially-updated credentials behind.
    let mut provider_ids = Vec::new();
    let mut desired_secrets = Vec::new();
    let mut seen_provider_ids = HashSet::new();
    for provider in providers.into_iter().flat_map(|arr| arr.iter()) {
        let provider_id = provider
            .get(PROVIDER_ID_KEY)
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("")
            .to_string();
        let api_key = provider
            .get(PROVIDER_API_KEY_KEY)
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();

        if !api_key.is_empty() && provider_id.is_empty() {
            return Err("AI provider id is required when persisting an API key.".to_string());
        }

        if !provider_id.is_empty() {
            if !seen_provider_ids.insert(provider_id.clone()) {
                return Err(format!("Duplicate AI provider id \"{provider_id}\"."));
            }
            desired_secrets.push((
                provider_secret_account(&provider_id),
                (!api_key.is_empty()).then_some(api_key),
            ));
            provider_ids.push(provider_id);
        }
    }

    // Build sanitized config: clone, then wipe every provider api_key in place.
    let mut sanitized_config = runtime_config.clone();
    if let Some(providers) = sanitized_config
        .get_mut(PROVIDERS_KEY)
        .and_then(Value::as_array_mut)
    {
        for provider in providers {
            if let Some(obj) = provider.as_object_mut() {
                obj.insert(
                    PROVIDER_API_KEY_KEY.to_string(),
                    Value::String(String::new()),
                );
            }
        }
    }
    let sanitized_json =
        serde_json::to_string(&sanitized_config).map_err(|error| error.to_string())?;

    Ok(PreparedAiConfig {
        sanitized_json,
        desired_secrets,
        provider_ids,
    })
}

fn restore_provider_secrets<S: SecretStore>(
    snapshots: &[(String, Option<String>)],
    secret_store: &S,
) -> Vec<String> {
    let mut failures = Vec::new();
    for (account, previous_secret) in snapshots.iter().rev() {
        let result = match previous_secret {
            Some(secret) => {
                secret_store.set_secret(AI_PROVIDER_SECRET_SERVICE, account, secret.as_str())
            }
            None => secret_store.delete_secret(AI_PROVIDER_SECRET_SERVICE, account),
        };
        if let Err(error) = result {
            failures.push(format!("{account}: {error}"));
        }
    }
    failures
}

fn save_ai_engine_config<S, F>(
    previous_raw_json: Option<&str>,
    next_raw_json: &str,
    secret_store: &S,
    mut persist_setting: F,
) -> Result<(), String>
where
    S: SecretStore,
    F: FnMut(&str) -> Result<(), String>,
{
    let prepared = prepare_ai_engine_config(next_raw_json)?;
    let previous_provider_ids = previous_raw_json
        .and_then(|raw_json| serde_json::from_str::<Value>(raw_json).ok())
        .map(|config| extract_provider_ids(&config))
        .unwrap_or_default();
    let next_provider_id_set: HashSet<&str> =
        prepared.provider_ids.iter().map(String::as_str).collect();

    let mut desired_secrets = prepared.desired_secrets;
    desired_secrets.extend(
        previous_provider_ids
            .into_iter()
            .filter(|provider_id| !next_provider_id_set.contains(provider_id.as_str()))
            .map(|provider_id| (provider_secret_account(&provider_id), None)),
    );

    // Read every old value before the first mutation. A snapshot failure therefore
    // leaves both SQLite and the credential store untouched.
    let mut snapshots = Vec::with_capacity(desired_secrets.len());
    for (account, _) in &desired_secrets {
        let previous = secret_store.get_secret(AI_PROVIDER_SECRET_SERVICE, account)?;
        snapshots.push((account.clone(), previous));
    }

    let mut changed_snapshots = Vec::new();
    for ((account, desired), (_, previous)) in desired_secrets.iter().zip(&snapshots) {
        if desired == previous {
            continue;
        }
        // A credential backend may apply a write and still return an error. Include
        // the attempted account in compensation before crossing that boundary.
        changed_snapshots.push((account.clone(), previous.clone()));
        let result = match desired {
            Some(secret) => {
                secret_store.set_secret(AI_PROVIDER_SECRET_SERVICE, account, secret.as_str())
            }
            None => secret_store.delete_secret(AI_PROVIDER_SECRET_SERVICE, account),
        };
        if let Err(error) = result {
            let rollback_failures = restore_provider_secrets(&changed_snapshots, secret_store);
            return if rollback_failures.is_empty() {
                Err(format!("Failed to update AI provider credentials: {error}"))
            } else {
                Err(format!(
                    "Failed to update AI provider credentials: {error}; credential rollback also failed: {}",
                    rollback_failures.join(", ")
                ))
            };
        }
    }

    if let Err(error) = persist_setting(&prepared.sanitized_json) {
        let rollback_failures = restore_provider_secrets(&changed_snapshots, secret_store);
        return if rollback_failures.is_empty() {
            Err(format!("Failed to persist AI engine config: {error}"))
        } else {
            Err(format!(
                "Failed to persist AI engine config: {error}; credential rollback also failed: {}",
                rollback_failures.join(", ")
            ))
        };
    }

    Ok(())
}

fn get_ai_engine_config_with_store<S: SecretStore>(
    app_handle: &AppHandle,
    secret_store: &S,
) -> Result<Option<String>, String> {
    let _save_guard = AI_CONFIG_SAVE_LOCK
        .lock()
        .map_err(|_| "AI engine config save lock is poisoned".to_string())?;
    let Some(raw_json) = crate::services::get_setting(app_handle, AI_ENGINE_CONFIG_KEY)? else {
        return Ok(None);
    };

    let parsed_config: Value = match serde_json::from_str(&raw_json) {
        Ok(config) => config,
        Err(_) => return Ok(Some(raw_json)),
    };

    let (runtime_config, sanitized_json) =
        materialize_runtime_provider_secrets(&parsed_config, secret_store)?;

    if let Some(next_sanitized_json) = sanitized_json {
        crate::services::set_setting(app_handle, AI_ENGINE_CONFIG_KEY, &next_sanitized_json)?;
    }

    let runtime_json = serde_json::to_string(&runtime_config).map_err(|error| error.to_string())?;
    Ok(Some(runtime_json))
}

fn set_ai_engine_config_with_store<S: SecretStore>(
    app_handle: &AppHandle,
    input: SetAiEngineConfigInput,
    secret_store: &S,
) -> Result<(), String> {
    let _save_guard = AI_CONFIG_SAVE_LOCK
        .lock()
        .map_err(|_| "AI engine config save lock is poisoned".to_string())?;
    let previous_raw_json = crate::services::get_setting(app_handle, AI_ENGINE_CONFIG_KEY)?;
    save_ai_engine_config(
        previous_raw_json.as_deref(),
        &input.raw_json,
        secret_store,
        |sanitized_json| {
            crate::services::set_setting(app_handle, AI_ENGINE_CONFIG_KEY, sanitized_json)
        },
    )
}

/// Get the AI engine configuration from secure storage.
#[tauri::command]
pub async fn get_ai_engine_config(
    app_handle: AppHandle,
) -> Result<Option<String>, PressInsertError> {
    Ok(get_ai_engine_config_with_store(
        &app_handle,
        &KeyringSecretStore,
    )?)
}

/// Save the AI engine configuration to secure storage.
#[tauri::command]
pub async fn set_ai_engine_config(
    app_handle: AppHandle,
    input: SetAiEngineConfigInput,
) -> Result<(), PressInsertError> {
    set_ai_engine_config_with_store(&app_handle, input, &KeyringSecretStore)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        materialize_runtime_provider_secrets, prepare_ai_engine_config, save_ai_engine_config,
        AI_PROVIDER_SECRET_SERVICE,
    };
    use crate::secure_storage::SecretStore;
    use serde_json::{json, Value};
    use std::collections::{HashMap, HashSet};
    use std::sync::{Arc, Mutex};

    #[derive(Clone, Default)]
    struct MemorySecretStore {
        inner: Arc<Mutex<HashMap<(String, String), String>>>,
        operation_counts: Arc<Mutex<HashMap<(String, String), usize>>>,
        failures: Arc<Mutex<HashSet<(String, String, usize)>>>,
        failures_after_write: Arc<Mutex<HashSet<(String, String, usize)>>>,
    }

    impl MemorySecretStore {
        fn seed(&self, account: &str, secret: &str) {
            self.inner
                .lock()
                .expect("memory secret store should lock")
                .insert(
                    (AI_PROVIDER_SECRET_SERVICE.to_string(), account.to_string()),
                    secret.to_string(),
                );
        }

        fn fail_on(&self, operation: &str, account: &str, occurrence: usize) {
            self.failures
                .lock()
                .expect("failure plan should lock")
                .insert((operation.to_string(), account.to_string(), occurrence));
        }

        fn fail_after_write_on(&self, operation: &str, account: &str, occurrence: usize) {
            self.failures_after_write
                .lock()
                .expect("post-write failure plan should lock")
                .insert((operation.to_string(), account.to_string(), occurrence));
        }

        fn operation_occurrence(&self, operation: &str, account: &str) -> usize {
            let key = (operation.to_string(), account.to_string());
            let mut counts = self
                .operation_counts
                .lock()
                .expect("operation counts should lock");
            let count = counts.entry(key).or_default();
            *count += 1;
            *count
        }

        fn maybe_fail(
            &self,
            operation: &str,
            account: &str,
            occurrence: usize,
        ) -> Result<(), String> {
            if self
                .failures
                .lock()
                .expect("failure plan should lock")
                .contains(&(operation.to_string(), account.to_string(), occurrence))
            {
                Err(format!("injected {operation} failure for {account}"))
            } else {
                Ok(())
            }
        }

        fn maybe_fail_after_write(
            &self,
            operation: &str,
            account: &str,
            occurrence: usize,
        ) -> Result<(), String> {
            if self
                .failures_after_write
                .lock()
                .expect("post-write failure plan should lock")
                .contains(&(operation.to_string(), account.to_string(), occurrence))
            {
                Err(format!(
                    "injected post-write {operation} failure for {account}"
                ))
            } else {
                Ok(())
            }
        }
    }

    impl SecretStore for MemorySecretStore {
        fn get_secret(&self, service: &str, account: &str) -> Result<Option<String>, String> {
            let occurrence = self.operation_occurrence("get", account);
            self.maybe_fail("get", account, occurrence)?;
            Ok(self
                .inner
                .lock()
                .expect("memory secret store should lock")
                .get(&(service.to_string(), account.to_string()))
                .cloned())
        }

        fn set_secret(&self, service: &str, account: &str, secret: &str) -> Result<(), String> {
            let occurrence = self.operation_occurrence("set", account);
            self.maybe_fail("set", account, occurrence)?;
            self.inner
                .lock()
                .expect("memory secret store should lock")
                .insert(
                    (service.to_string(), account.to_string()),
                    secret.to_string(),
                );
            self.maybe_fail_after_write("set", account, occurrence)
        }

        fn delete_secret(&self, service: &str, account: &str) -> Result<(), String> {
            let occurrence = self.operation_occurrence("delete", account);
            self.maybe_fail("delete", account, occurrence)?;
            self.inner
                .lock()
                .expect("memory secret store should lock")
                .remove(&(service.to_string(), account.to_string()));
            self.maybe_fail_after_write("delete", account, occurrence)
        }
    }

    #[test]
    fn materialize_runtime_provider_secrets_migrates_legacy_api_keys() {
        let secret_store = MemorySecretStore::default();
        let config = json!({
            "version": 1,
            "providers": [
                {
                    "id": "provider-1",
                    "name": "Primary",
                    "api_key": "legacy-secret",
                }
            ],
        });

        let (runtime_config, sanitized_json) =
            materialize_runtime_provider_secrets(&config, &secret_store)
                .expect("legacy config should materialize");

        assert_eq!(
            runtime_config["providers"][0]["api_key"],
            Value::String("legacy-secret".to_string())
        );
        assert_eq!(
            secret_store
                .get_secret(AI_PROVIDER_SECRET_SERVICE, "provider:provider-1")
                .expect("secret read should succeed"),
            Some("legacy-secret".to_string())
        );

        let persisted = sanitized_json.expect("migration should persist sanitized config");
        let persisted_value: Value =
            serde_json::from_str(&persisted).expect("sanitized config should parse");
        assert_eq!(
            persisted_value["providers"][0]["api_key"],
            Value::String(String::new())
        );
    }

    #[test]
    fn prepare_ai_engine_config_clears_provider_api_keys_without_side_effects() {
        let raw_json = json!({
            "version": 1,
            "providers": [
                {
                    "id": "provider-1",
                    "name": "Primary",
                    "api_key": "runtime-secret",
                }
            ],
        })
        .to_string();

        let prepared =
            prepare_ai_engine_config(&raw_json).expect("config should prepare successfully");
        let sanitized_value: Value =
            serde_json::from_str(&prepared.sanitized_json).expect("sanitized config should parse");

        assert_eq!(prepared.provider_ids, vec!["provider-1".to_string()]);
        assert_eq!(
            sanitized_value["providers"][0]["api_key"],
            Value::String(String::new())
        );
        assert_eq!(
            prepared.desired_secrets,
            vec![(
                "provider:provider-1".to_string(),
                Some("runtime-secret".to_string())
            )]
        );
    }

    #[test]
    fn save_ai_engine_config_updates_and_removes_secrets_after_validation() {
        let secret_store = MemorySecretStore::default();
        secret_store.seed("provider:provider-1", "first");
        secret_store.seed("provider:provider-2", "second");
        let previous = json!({
            "providers": [
                { "id": "provider-1", "api_key": "" },
                { "id": "provider-2", "api_key": "" },
            ]
        })
        .to_string();
        let next = json!({
            "providers": [
                { "id": "provider-2", "api_key": "updated" },
            ]
        })
        .to_string();
        let mut persisted = None;

        save_ai_engine_config(Some(&previous), &next, &secret_store, |value| {
            persisted = Some(value.to_string());
            Ok(())
        })
        .expect("config should save");

        assert_eq!(
            secret_store
                .get_secret(AI_PROVIDER_SECRET_SERVICE, "provider:provider-1")
                .expect("first secret read should succeed"),
            None
        );
        assert_eq!(
            secret_store
                .get_secret(AI_PROVIDER_SECRET_SERVICE, "provider:provider-2")
                .expect("second secret read should succeed"),
            Some("updated".to_string())
        );
        let persisted: Value = serde_json::from_str(&persisted.unwrap()).unwrap();
        assert_eq!(persisted["providers"][0]["api_key"], "");
    }

    #[test]
    fn provider_secret_account_formats_correctly() {
        assert_eq!(super::provider_secret_account("openai"), "provider:openai");
    }

    #[test]
    fn provider_secret_account_handles_empty_string() {
        assert_eq!(super::provider_secret_account(""), "provider:");
    }

    #[test]
    fn provider_secret_account_handles_special_characters() {
        assert_eq!(
            super::provider_secret_account("my-provider_v2.0"),
            "provider:my-provider_v2.0"
        );
    }

    #[test]
    fn extract_provider_ids_returns_ids_from_normal_providers() {
        let config = json!({
            "providers": [
                { "id": "openai" },
                { "id": "anthropic" },
            ]
        });
        let ids = super::extract_provider_ids(&config);
        assert_eq!(ids, vec!["openai", "anthropic"]);
    }

    #[test]
    fn extract_provider_ids_returns_empty_for_empty_providers() {
        let config = json!({ "providers": [] });
        let ids = super::extract_provider_ids(&config);
        assert!(ids.is_empty());
    }

    #[test]
    fn extract_provider_ids_returns_empty_when_providers_key_missing() {
        let config = json!({ "version": 1 });
        let ids = super::extract_provider_ids(&config);
        assert!(ids.is_empty());
    }

    #[test]
    fn extract_provider_ids_skips_provider_without_id() {
        let config = json!({
            "providers": [
                { "name": "no-id" },
                { "id": "openai" },
            ]
        });
        let ids = super::extract_provider_ids(&config);
        assert_eq!(ids, vec!["openai"]);
    }

    #[test]
    fn extract_provider_ids_skips_empty_and_whitespace_ids() {
        let config = json!({
            "providers": [
                { "id": "" },
                { "id": "   " },
                { "id": "openai" },
            ]
        });
        let ids = super::extract_provider_ids(&config);
        assert_eq!(ids, vec!["openai"]);
    }

    #[test]
    fn extract_provider_ids_trims_whitespace_from_ids() {
        let config = json!({
            "providers": [
                { "id": "  openai  " },
            ]
        });
        let ids = super::extract_provider_ids(&config);
        assert_eq!(ids, vec!["openai"]);
    }

    #[test]
    fn split_config_rejects_duplicate_provider_names() {
        let raw_json = json!({
            "version": 1,
            "providers": [
                { "id": "provider-1", "name": "Primary AI" },
                { "id": "provider-2", "name": "primary ai" },
            ],
        })
        .to_string();

        let result = prepare_ai_engine_config(&raw_json);
        assert!(result.is_err());
        let error = result.unwrap_err();
        assert!(
            error.to_lowercase().contains("duplicate"),
            "Expected duplicate error, got: {error}"
        );
    }

    #[test]
    fn split_config_allows_unique_provider_names() {
        let raw_json = json!({
            "version": 1,
            "providers": [
                { "id": "provider-1", "name": "Primary AI" },
                { "id": "provider-2", "name": "Secondary AI" },
            ],
        })
        .to_string();

        let result = prepare_ai_engine_config(&raw_json);
        assert!(result.is_ok(), "Expected successful save, got: {result:?}");
    }

    #[test]
    fn split_config_allows_same_name_after_trim() {
        let raw_json = json!({
            "version": 1,
            "providers": [
                { "id": "provider-1", "name": "OpenAI" },
                { "id": "provider-2", "name": "  OpenAI  " },
            ],
        })
        .to_string();

        let result = prepare_ai_engine_config(&raw_json);
        assert!(result.is_err());
        let error = result.unwrap_err();
        assert!(error.to_lowercase().contains("duplicate"));
    }

    #[test]
    fn split_config_allows_single_provider() {
        let raw_json = json!({
            "version": 1,
            "providers": [
                { "id": "provider-1", "name": "Single Provider", "api_key": "" },
            ],
        })
        .to_string();

        let result = prepare_ai_engine_config(&raw_json);
        assert!(
            result.is_ok(),
            "Single provider should succeed, got: {result:?}"
        );
    }

    #[test]
    fn split_config_skips_empty_names_in_duplicate_check() {
        let raw_json = json!({
            "version": 1,
            "providers": [
                { "id": "provider-1", "name": "" },
                { "id": "provider-2", "name": "" },
            ],
        })
        .to_string();

        let result = prepare_ai_engine_config(&raw_json);
        assert!(
            result.is_ok(),
            "Empty names should not trigger duplicate, got: {result:?}"
        );
    }

    #[test]
    fn split_config_rejects_duplicate_custom_function_names() {
        let raw_json = json!({
            "version": 1,
            "providers": [],
            "custom_functions": [
                { "id": "fn-1", "name": "Summarize" },
                { "id": "fn-2", "name": "summarize" },
            ],
        })
        .to_string();

        let result = prepare_ai_engine_config(&raw_json);
        assert!(result.is_err());
        let error = result.unwrap_err();
        assert!(
            error.to_lowercase().contains("duplicate"),
            "Expected duplicate error, got: {error}"
        );
    }

    #[test]
    fn split_config_allows_unique_custom_function_names() {
        let raw_json = json!({
            "version": 1,
            "providers": [],
            "custom_functions": [
                { "id": "fn-1", "name": "Summarize" },
                { "id": "fn-2", "name": "Translate" },
            ],
        })
        .to_string();

        let result = prepare_ai_engine_config(&raw_json);
        assert!(
            result.is_ok(),
            "Unique custom function names should succeed, got: {result:?}"
        );
    }

    #[test]
    fn split_config_rejects_duplicate_custom_function_names_after_trim() {
        let raw_json = json!({
            "version": 1,
            "providers": [],
            "custom_functions": [
                { "id": "fn-1", "name": "MyFunc" },
                { "id": "fn-2", "name": "  MyFunc  " },
            ],
        })
        .to_string();

        let result = prepare_ai_engine_config(&raw_json);
        assert!(result.is_err());
        let error = result.unwrap_err();
        assert!(error.to_lowercase().contains("duplicate"));
    }

    #[test]
    fn split_config_allows_same_custom_function_name_as_provider_name() {
        let raw_json = json!({
            "version": 1,
            "providers": [
                { "id": "provider-1", "name": "OpenAI" },
            ],
            "custom_functions": [
                { "id": "fn-1", "name": "OpenAI" },
            ],
        })
        .to_string();

        let result = prepare_ai_engine_config(&raw_json);
        assert!(
            result.is_ok(),
            "Custom function and provider in different namespaces should not conflict, got: {result:?}"
        );
    }

    #[test]
    fn save_rolls_back_changed_secrets_when_a_later_secret_write_fails() {
        let secret_store = MemorySecretStore::default();
        secret_store.seed("provider:provider-1", "old-1");
        secret_store.seed("provider:provider-2", "old-2");
        secret_store.fail_on("set", "provider:provider-2", 1);
        let next = json!({
            "providers": [
                { "id": "provider-1", "api_key": "new-1" },
                { "id": "provider-2", "api_key": "new-2" },
            ]
        })
        .to_string();
        let mut persisted = false;

        let error = save_ai_engine_config(None, &next, &secret_store, |_| {
            persisted = true;
            Ok(())
        })
        .expect_err("second secret write should fail");

        assert!(error.contains("Failed to update AI provider credentials"));
        assert!(!persisted);
        assert_eq!(
            secret_store
                .get_secret(AI_PROVIDER_SECRET_SERVICE, "provider:provider-1")
                .unwrap(),
            Some("old-1".to_string())
        );
        assert_eq!(
            secret_store
                .get_secret(AI_PROVIDER_SECRET_SERVICE, "provider:provider-2")
                .unwrap(),
            Some("old-2".to_string())
        );
    }

    #[test]
    fn save_rolls_back_secret_when_backend_writes_then_returns_error() {
        let secret_store = MemorySecretStore::default();
        secret_store.seed("provider:provider-1", "old-1");
        secret_store.fail_after_write_on("set", "provider:provider-1", 1);
        let next = json!({
            "providers": [{ "id": "provider-1", "api_key": "new-1" }]
        })
        .to_string();

        save_ai_engine_config(None, &next, &secret_store, |_| Ok(()))
            .expect_err("post-write secret error should fail the save");

        assert_eq!(
            secret_store
                .get_secret(AI_PROVIDER_SECRET_SERVICE, "provider:provider-1")
                .unwrap(),
            Some("old-1".to_string())
        );
    }

    #[test]
    fn save_rolls_back_prior_updates_when_removed_secret_delete_fails() {
        let secret_store = MemorySecretStore::default();
        secret_store.seed("provider:provider-1", "old-1");
        secret_store.seed("provider:removed", "keep-me");
        secret_store.fail_on("delete", "provider:removed", 1);
        let previous = json!({
            "providers": [
                { "id": "provider-1", "api_key": "" },
                { "id": "removed", "api_key": "" },
            ]
        })
        .to_string();
        let next = json!({
            "providers": [{ "id": "provider-1", "api_key": "new-1" }]
        })
        .to_string();

        save_ai_engine_config(Some(&previous), &next, &secret_store, |_| Ok(()))
            .expect_err("removed secret deletion should fail");

        assert_eq!(
            secret_store
                .get_secret(AI_PROVIDER_SECRET_SERVICE, "provider:provider-1")
                .unwrap(),
            Some("old-1".to_string())
        );
        assert_eq!(
            secret_store
                .get_secret(AI_PROVIDER_SECRET_SERVICE, "provider:removed")
                .unwrap(),
            Some("keep-me".to_string())
        );
    }

    #[test]
    fn save_rolls_back_updated_and_removed_secrets_when_setting_write_fails() {
        let secret_store = MemorySecretStore::default();
        secret_store.seed("provider:provider-1", "old-1");
        secret_store.seed("provider:removed", "keep-me");
        let previous = json!({
            "providers": [
                { "id": "provider-1", "api_key": "" },
                { "id": "removed", "api_key": "" },
            ]
        })
        .to_string();
        let next = json!({
            "providers": [{ "id": "provider-1", "api_key": "new-1" }]
        })
        .to_string();

        let error = save_ai_engine_config(Some(&previous), &next, &secret_store, |_| {
            Err("injected sqlite failure".to_string())
        })
        .expect_err("setting write should fail");

        assert!(error.contains("Failed to persist AI engine config"));
        assert_eq!(
            secret_store
                .get_secret(AI_PROVIDER_SECRET_SERVICE, "provider:provider-1")
                .unwrap(),
            Some("old-1".to_string())
        );
        assert_eq!(
            secret_store
                .get_secret(AI_PROVIDER_SECRET_SERVICE, "provider:removed")
                .unwrap(),
            Some("keep-me".to_string())
        );
    }

    #[test]
    fn save_reports_primary_and_rollback_failures() {
        let secret_store = MemorySecretStore::default();
        secret_store.seed("provider:provider-1", "old-1");
        secret_store.seed("provider:provider-2", "old-2");
        secret_store.fail_on("set", "provider:provider-2", 1);
        secret_store.fail_on("set", "provider:provider-1", 2);
        let next = json!({
            "providers": [
                { "id": "provider-1", "api_key": "new-1" },
                { "id": "provider-2", "api_key": "new-2" },
            ]
        })
        .to_string();

        let error = save_ai_engine_config(None, &next, &secret_store, |_| Ok(()))
            .expect_err("secret write and rollback should fail");

        assert!(error.contains("Failed to update AI provider credentials"));
        assert!(error.contains("credential rollback also failed"));
        assert!(error.contains("provider:provider-1"));
    }

    #[test]
    fn save_does_not_mutate_secrets_when_snapshot_read_fails() {
        let secret_store = MemorySecretStore::default();
        secret_store.seed("provider:provider-1", "old-1");
        secret_store.seed("provider:provider-2", "old-2");
        secret_store.fail_on("get", "provider:provider-2", 1);
        let next = json!({
            "providers": [
                { "id": "provider-1", "api_key": "new-1" },
                { "id": "provider-2", "api_key": "new-2" },
            ]
        })
        .to_string();

        save_ai_engine_config(None, &next, &secret_store, |_| Ok(()))
            .expect_err("snapshot read should fail");

        assert_eq!(
            secret_store
                .get_secret(AI_PROVIDER_SECRET_SERVICE, "provider:provider-1")
                .unwrap(),
            Some("old-1".to_string())
        );
        assert_eq!(
            secret_store
                .get_secret(AI_PROVIDER_SECRET_SERVICE, "provider:provider-2")
                .unwrap(),
            Some("old-2".to_string())
        );
    }

    #[test]
    fn prepare_rejects_duplicate_provider_ids() {
        let raw_json = json!({
            "providers": [
                { "id": "duplicate", "api_key": "first" },
                { "id": "duplicate", "api_key": "second" },
            ]
        })
        .to_string();

        let error = prepare_ai_engine_config(&raw_json)
            .expect_err("duplicate provider ids should be rejected");

        assert!(error.contains("Duplicate AI provider id"));
    }
}
