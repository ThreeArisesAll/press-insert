use crate::error::PressInsertError;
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

fn split_runtime_and_sanitized_config<S: SecretStore>(
    raw_json: &str,
    secret_store: &S,
) -> Result<(String, Vec<String>), String> {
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

    // Persist provider secrets to the secret store; collect live provider ids.
    // Separate pass from validation so a duplicate-name error can't leave half-written secrets.
    let mut provider_ids = Vec::new();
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
