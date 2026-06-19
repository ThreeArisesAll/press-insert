use crate::secure_storage::{KeyringSecretStore, SecretStore};
use serde::Deserialize;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use tauri::AppHandle;

const AI_ENGINE_CONFIG_KEY: &str = "pi_ai_engine_config_v1";
const AI_PROVIDER_SECRET_SERVICE: &str = "press-insert.ai-provider-api-key";
const PROVIDERS_KEY: &str = "providers";
const PROVIDER_ID_KEY: &str = "id";
const PROVIDER_API_KEY_KEY: &str = "api_key";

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

fn clone_provider_maps(config: &Value) -> Vec<HashMap<String, Value>> {
    config
        .get(PROVIDERS_KEY)
        .and_then(Value::as_array)
        .into_iter()
        .flat_map(|providers| providers.iter())
        .filter_map(|provider| {
            provider.as_object().map(|provider_object| {
                provider_object
                    .iter()
                    .map(|(key, value)| (key.clone(), value.clone()))
                    .collect::<HashMap<String, Value>>()
            })
        })
        .collect()
}

fn set_provider_maps(config: &mut Value, provider_maps: Vec<HashMap<String, Value>>) {
    let provider_values = provider_maps
        .into_iter()
        .map(|provider_map| {
            let provider_object = provider_map.into_iter().collect();
            Value::Object(provider_object)
        })
        .collect();

    if let Some(config_object) = config.as_object_mut() {
        config_object.insert(PROVIDERS_KEY.to_string(), Value::Array(provider_values));
    }
}

fn materialize_runtime_provider_secrets<S: SecretStore>(
    config: &Value,
    secret_store: &S,
) -> Result<(Value, Option<String>), String> {
    let mut runtime_config = config.clone();
    let mut sanitized_config = config.clone();
    let runtime_provider_maps = clone_provider_maps(&runtime_config);
    let sanitized_provider_maps = clone_provider_maps(&sanitized_config);

    if runtime_provider_maps.is_empty() {
        return Ok((runtime_config, None));
    }

    let mut next_runtime_provider_maps = Vec::with_capacity(runtime_provider_maps.len());
    let mut next_sanitized_provider_maps = Vec::with_capacity(sanitized_provider_maps.len());
    let mut sanitized_changed = false;

    for (mut runtime_provider, mut sanitized_provider) in runtime_provider_maps
        .into_iter()
        .zip(sanitized_provider_maps.into_iter())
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
            next_runtime_provider_maps.push(runtime_provider);
            next_sanitized_provider_maps.push(sanitized_provider);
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

        runtime_provider.insert(
            PROVIDER_API_KEY_KEY.to_string(),
            Value::String(effective_api_key),
        );

        let sanitized_api_key = sanitized_provider
            .get(PROVIDER_API_KEY_KEY)
            .and_then(Value::as_str)
            .unwrap_or("");
        if !sanitized_api_key.is_empty() {
            sanitized_changed = true;
        }
        sanitized_provider.insert(
            PROVIDER_API_KEY_KEY.to_string(),
            Value::String(String::new()),
        );

        next_runtime_provider_maps.push(runtime_provider);
        next_sanitized_provider_maps.push(sanitized_provider);
    }

    set_provider_maps(&mut runtime_config, next_runtime_provider_maps);
    set_provider_maps(&mut sanitized_config, next_sanitized_provider_maps);

    let sanitized_json = if sanitized_changed {
        Some(serde_json::to_string(&sanitized_config).map_err(|error| error.to_string())?)
    } else {
        None
    };

    Ok((runtime_config, sanitized_json))
}

fn split_runtime_and_sanitized_config<S: SecretStore>(
    raw_json: &str,
    secret_store: &S,
) -> Result<(String, Vec<String>), String> {
    let runtime_config: Value =
        serde_json::from_str(raw_json).map_err(|error| error.to_string())?;
    let runtime_provider_maps = clone_provider_maps(&runtime_config);

    // Validate provider name uniqueness (trimmed, case-insensitive).
    let mut seen_names: HashMap<String, &str> = HashMap::new();
    for provider in &runtime_provider_maps {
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

    let mut sanitized_provider_maps = Vec::with_capacity(runtime_provider_maps.len());
    let mut provider_ids = Vec::new();

    for runtime_provider in runtime_provider_maps {
        let provider_id = runtime_provider
            .get(PROVIDER_ID_KEY)
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("")
            .to_string();
        let api_key = runtime_provider
            .get(PROVIDER_API_KEY_KEY)
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();

        if !api_key.is_empty() && provider_id.is_empty() {
            return Err("AI provider id is required when persisting an API key.".to_string());
        }

        if !provider_id.is_empty() {
            let secret_account = provider_secret_account(&provider_id);
            if api_key.is_empty() {
                secret_store.delete_secret(AI_PROVIDER_SECRET_SERVICE, &secret_account)?;
            } else {
                secret_store.set_secret(
                    AI_PROVIDER_SECRET_SERVICE,
                    &secret_account,
                    api_key.as_str(),
                )?;
            }
            provider_ids.push(provider_id);
        }

        let mut sanitized_provider = runtime_provider;
        sanitized_provider.insert(
            PROVIDER_API_KEY_KEY.to_string(),
            Value::String(String::new()),
        );
        sanitized_provider_maps.push(sanitized_provider);
    }

    let mut sanitized_config = runtime_config.clone();
    set_provider_maps(&mut sanitized_config, sanitized_provider_maps);
    let sanitized_json =
        serde_json::to_string(&sanitized_config).map_err(|error| error.to_string())?;

    Ok((sanitized_json, provider_ids))
}

fn delete_removed_provider_secrets<S: SecretStore>(
    previous_provider_ids: &[String],
    next_provider_ids: &[String],
    secret_store: &S,
) -> Result<(), String> {
    let next_provider_id_set: HashSet<&str> =
        next_provider_ids.iter().map(String::as_str).collect();

    for previous_provider_id in previous_provider_ids {
        if next_provider_id_set.contains(previous_provider_id.as_str()) {
            continue;
        }

        secret_store.delete_secret(
            AI_PROVIDER_SECRET_SERVICE,
            &provider_secret_account(previous_provider_id),
        )?;
    }

    Ok(())
}

fn get_ai_engine_config_with_store<S: SecretStore>(
    app_handle: &AppHandle,
    secret_store: &S,
) -> Result<Option<String>, String> {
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
    let previous_provider_ids = crate::services::get_setting(app_handle, AI_ENGINE_CONFIG_KEY)?
        .and_then(|raw_json| serde_json::from_str::<Value>(&raw_json).ok())
        .map(|config| extract_provider_ids(&config))
        .unwrap_or_default();

    let (sanitized_json, next_provider_ids) =
        split_runtime_and_sanitized_config(&input.raw_json, secret_store)?;

    delete_removed_provider_secrets(&previous_provider_ids, &next_provider_ids, secret_store)?;

    crate::services::set_setting(app_handle, AI_ENGINE_CONFIG_KEY, &sanitized_json)
}

/// Get the AI engine configuration from secure storage.
#[tauri::command]
pub async fn get_ai_engine_config(app_handle: AppHandle) -> Result<Option<String>, String> {
    get_ai_engine_config_with_store(&app_handle, &KeyringSecretStore)
}

/// Save the AI engine configuration to secure storage.
#[tauri::command]
pub async fn set_ai_engine_config(
    app_handle: AppHandle,
    input: SetAiEngineConfigInput,
) -> Result<(), String> {
    set_ai_engine_config_with_store(&app_handle, input, &KeyringSecretStore)
}

#[cfg(test)]
mod tests {
    use super::{
        delete_removed_provider_secrets, materialize_runtime_provider_secrets,
        split_runtime_and_sanitized_config, AI_PROVIDER_SECRET_SERVICE,
    };
    use crate::secure_storage::SecretStore;
    use serde_json::{json, Value};
    use std::collections::HashMap;
    use std::sync::{Arc, Mutex};

    #[derive(Clone, Default)]
    struct MemorySecretStore {
        inner: Arc<Mutex<HashMap<(String, String), String>>>,
    }

    impl SecretStore for MemorySecretStore {
        fn get_secret(&self, service: &str, account: &str) -> Result<Option<String>, String> {
            Ok(self
                .inner
                .lock()
                .expect("memory secret store should lock")
                .get(&(service.to_string(), account.to_string()))
                .cloned())
        }

        fn set_secret(&self, service: &str, account: &str, secret: &str) -> Result<(), String> {
            self.inner
                .lock()
                .expect("memory secret store should lock")
                .insert(
                    (service.to_string(), account.to_string()),
                    secret.to_string(),
                );
            Ok(())
        }

        fn delete_secret(&self, service: &str, account: &str) -> Result<(), String> {
            self.inner
                .lock()
                .expect("memory secret store should lock")
                .remove(&(service.to_string(), account.to_string()));
            Ok(())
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
    fn split_runtime_and_sanitized_config_clears_provider_api_keys_for_storage() {
        let secret_store = MemorySecretStore::default();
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

        let (sanitized_json, provider_ids) =
            split_runtime_and_sanitized_config(&raw_json, &secret_store)
                .expect("config should split successfully");
        let sanitized_value: Value =
            serde_json::from_str(&sanitized_json).expect("sanitized config should parse");

        assert_eq!(provider_ids, vec!["provider-1".to_string()]);
        assert_eq!(
            sanitized_value["providers"][0]["api_key"],
            Value::String(String::new())
        );
        assert_eq!(
            secret_store
                .get_secret(AI_PROVIDER_SECRET_SERVICE, "provider:provider-1")
                .expect("secret read should succeed"),
            Some("runtime-secret".to_string())
        );
    }

    #[test]
    fn delete_removed_provider_secrets_only_deletes_missing_ids() {
        let secret_store = MemorySecretStore::default();
        secret_store
            .set_secret(AI_PROVIDER_SECRET_SERVICE, "provider:provider-1", "first")
            .expect("first secret should be stored");
        secret_store
            .set_secret(AI_PROVIDER_SECRET_SERVICE, "provider:provider-2", "second")
            .expect("second secret should be stored");

        delete_removed_provider_secrets(
            &["provider-1".to_string(), "provider-2".to_string()],
            &["provider-2".to_string()],
            &secret_store,
        )
        .expect("removed provider secrets should be deleted");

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
            Some("second".to_string())
        );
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
    fn clone_provider_maps_clones_all_providers() {
        let config = json!({
            "providers": [
                { "id": "openai", "name": "OpenAI" },
                { "id": "anthropic", "name": "Anthropic" },
            ]
        });
        let maps = super::clone_provider_maps(&config);
        assert_eq!(maps.len(), 2);
        assert_eq!(maps[0].get("id").unwrap(), &json!("openai"));
        assert_eq!(maps[1].get("id").unwrap(), &json!("anthropic"));
    }

    #[test]
    fn clone_provider_maps_returns_empty_for_empty_providers() {
        let config = json!({ "providers": [] });
        let maps = super::clone_provider_maps(&config);
        assert!(maps.is_empty());
    }

    #[test]
    fn clone_provider_maps_returns_empty_when_providers_key_missing() {
        let config = json!({ "version": 1 });
        let maps = super::clone_provider_maps(&config);
        assert!(maps.is_empty());
    }

    #[test]
    fn clone_provider_maps_preserves_all_fields() {
        let config = json!({
            "providers": [
                { "id": "openai", "api_key": "secret", "extra": 42 },
            ]
        });
        let maps = super::clone_provider_maps(&config);
        assert_eq!(maps.len(), 1);
        assert_eq!(maps[0].get("id").unwrap(), &json!("openai"));
        assert_eq!(maps[0].get("api_key").unwrap(), &json!("secret"));
        assert_eq!(maps[0].get("extra").unwrap(), &json!(42));
    }

    #[test]
    fn set_provider_maps_replaces_providers_in_config() {
        let mut config = json!({
            "version": 1,
            "providers": [{ "id": "old" }],
        });
        let mut new_map = HashMap::new();
        new_map.insert("id".to_string(), json!("new"));
        super::set_provider_maps(&mut config, vec![new_map]);
        assert_eq!(config["providers"][0]["id"], json!("new"));
        assert_eq!(config["version"], json!(1));
    }

    #[test]
    fn set_provider_maps_with_empty_maps_clears_providers() {
        let mut config = json!({
            "providers": [{ "id": "old" }],
        });
        super::set_provider_maps(&mut config, vec![]);
        assert_eq!(config["providers"], json!([]));
    }

    #[test]
    fn set_provider_maps_is_noop_when_config_is_not_object() {
        let mut config = json!("not an object");
        let mut new_map = HashMap::new();
        new_map.insert("id".to_string(), json!("test"));
        super::set_provider_maps(&mut config, vec![new_map]);
        assert_eq!(config, json!("not an object"));
    }

    #[test]
    fn split_config_rejects_duplicate_provider_names() {
        let secret_store = MemorySecretStore::default();
        let raw_json = json!({
            "version": 1,
            "providers": [
                { "id": "provider-1", "name": "Primary AI" },
                { "id": "provider-2", "name": "primary ai" },
            ],
        })
        .to_string();

        let result = split_runtime_and_sanitized_config(&raw_json, &secret_store);
        assert!(result.is_err());
        let error = result.unwrap_err();
        assert!(
            error.to_lowercase().contains("duplicate"),
            "Expected duplicate error, got: {error}"
        );
    }

    #[test]
    fn split_config_allows_unique_provider_names() {
        let secret_store = MemorySecretStore::default();
        let raw_json = json!({
            "version": 1,
            "providers": [
                { "id": "provider-1", "name": "Primary AI" },
                { "id": "provider-2", "name": "Secondary AI" },
            ],
        })
        .to_string();

        let result = split_runtime_and_sanitized_config(&raw_json, &secret_store);
        assert!(result.is_ok(), "Expected successful save, got: {result:?}");
    }

    #[test]
    fn split_config_allows_same_name_after_trim() {
        let secret_store = MemorySecretStore::default();
        let raw_json = json!({
            "version": 1,
            "providers": [
                { "id": "provider-1", "name": "OpenAI" },
                { "id": "provider-2", "name": "  OpenAI  " },
            ],
        })
        .to_string();

        let result = split_runtime_and_sanitized_config(&raw_json, &secret_store);
        assert!(result.is_err());
        let error = result.unwrap_err();
        assert!(error.to_lowercase().contains("duplicate"));
    }

    #[test]
    fn split_config_allows_single_provider() {
        let secret_store = MemorySecretStore::default();
        let raw_json = json!({
            "version": 1,
            "providers": [
                { "id": "provider-1", "name": "Single Provider", "api_key": "" },
            ],
        })
        .to_string();

        let result = split_runtime_and_sanitized_config(&raw_json, &secret_store);
        assert!(
            result.is_ok(),
            "Single provider should succeed, got: {result:?}"
        );
    }

    #[test]
    fn split_config_skips_empty_names_in_duplicate_check() {
        let secret_store = MemorySecretStore::default();
        let raw_json = json!({
            "version": 1,
            "providers": [
                { "id": "provider-1", "name": "" },
                { "id": "provider-2", "name": "" },
            ],
        })
        .to_string();

        let result = split_runtime_and_sanitized_config(&raw_json, &secret_store);
        assert!(
            result.is_ok(),
            "Empty names should not trigger duplicate, got: {result:?}"
        );
    }

    #[test]
    fn split_config_rejects_duplicate_custom_function_names() {
        let secret_store = MemorySecretStore::default();
        let raw_json = json!({
            "version": 1,
            "providers": [],
            "custom_functions": [
                { "id": "fn-1", "name": "Summarize" },
                { "id": "fn-2", "name": "summarize" },
            ],
        })
        .to_string();

        let result = split_runtime_and_sanitized_config(&raw_json, &secret_store);
        assert!(result.is_err());
        let error = result.unwrap_err();
        assert!(
            error.to_lowercase().contains("duplicate"),
            "Expected duplicate error, got: {error}"
        );
    }

    #[test]
    fn split_config_allows_unique_custom_function_names() {
        let secret_store = MemorySecretStore::default();
        let raw_json = json!({
            "version": 1,
            "providers": [],
            "custom_functions": [
                { "id": "fn-1", "name": "Summarize" },
                { "id": "fn-2", "name": "Translate" },
            ],
        })
        .to_string();

        let result = split_runtime_and_sanitized_config(&raw_json, &secret_store);
        assert!(
            result.is_ok(),
            "Unique custom function names should succeed, got: {result:?}"
        );
    }

    #[test]
    fn split_config_rejects_duplicate_custom_function_names_after_trim() {
        let secret_store = MemorySecretStore::default();
        let raw_json = json!({
            "version": 1,
            "providers": [],
            "custom_functions": [
                { "id": "fn-1", "name": "MyFunc" },
                { "id": "fn-2", "name": "  MyFunc  " },
            ],
        })
        .to_string();

        let result = split_runtime_and_sanitized_config(&raw_json, &secret_store);
        assert!(result.is_err());
        let error = result.unwrap_err();
        assert!(error.to_lowercase().contains("duplicate"));
    }

    #[test]
    fn split_config_allows_same_custom_function_name_as_provider_name() {
        let secret_store = MemorySecretStore::default();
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

        let result = split_runtime_and_sanitized_config(&raw_json, &secret_store);
        assert!(
            result.is_ok(),
            "Custom function and provider in different namespaces should not conflict, got: {result:?}"
        );
    }
}
