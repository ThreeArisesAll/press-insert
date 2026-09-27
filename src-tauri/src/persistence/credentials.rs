//! Credential storage — system credential vault (macOS Keychain / Windows Credential Manager).
//!
//! Normal read/write goes through the system credential vault; legacy plaintext JSON
//! is only used as a migration source. To maintain multi-provider schema and active
//! provider state, credentials are stored as a v1 JSON payload; payload is split into
//! multiple entries to respect Windows single-credential 2560-byte limit.
//!
//! v1 schema:
//!   {
//!     "version": 1,
//!     "active": { "asr": "<id>", "llm": "<id>" },
//!     "providers": {
//!       "asr": { "<id>": { "appKey", "accessKey", "resourceId", "apiKey", "baseURL", "model", "vocabularyId" } },
//!       "llm": { "<id>": { "displayName", "apiKey", "baseURL", "model", "temperature", "extraHeaders" } }
//!     }
//!   }
//!
//! Account names like "ark.api_key"/"volcengine.app_key" route to active provider per Swift semantics.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use anyhow::{anyhow, Context, Result};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};

// shared module is used indirectly via data_dir and atomic_write in other submodules;

#[cfg(not(target_os = "windows"))]
const LEGACY_CREDS_DIR: &str = ".pressinsert";
const LEGACY_CREDS_FILE: &str = "credentials.json";

const KEYRING_CREDENTIALS_ACCOUNT: &str = "credentials.v1";
const KEYRING_CREDENTIALS_CHUNK_PREFIX: &str = "credentials.v1.chunk.";
// Windows Credential Manager caps one credential blob at 2560 bytes. keyring stores
// passwords as UTF-16 on Windows, so keep each JSON chunk comfortably below that.
const KEYRING_CHUNK_MAX_UTF16_UNITS: usize = 1000;

static CREDENTIALS_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

pub(crate) fn credentials_lock() -> &'static Mutex<()> {
    CREDENTIALS_LOCK.get_or_init(|| Mutex::new(()))
}

/// Process-wide credentials cache.
///
/// Without this cache every `CredentialsVault::get_*` / `snapshot` call hits
/// `load_credentials()` → `load_keyring_credentials()` which reads the
/// manifest entry plus every chunk entry from the OS keyring. On macOS each
/// distinct keychain entry has its own ACL — so an ad-hoc-signed binary (or
/// any binary whose ACL grants haven't been set up yet) prompts on every read
/// of every entry. A single dictation cycle reads credentials 5–10 times,
/// times (1 manifest + N chunks) entries → tens of "PressInsert wants to use
/// the keychain" prompts per recording.
///
/// With this cache the first read populates `Some(CredsRoot)` and every
/// subsequent read in the same process is silent. `save_credentials` keeps
/// the cache in sync after writes so Settings → Recording credential edits
/// take effect immediately.
///
/// Cross-process changes (e.g. user edits via `security` CLI, or another
/// instance of the app — single-instance is enforced but defense in depth)
/// will be invisible until the next process launch. Acceptable trade-off
/// per the credential vault contract: the keyring is owned by this app.
static CREDENTIALS_CACHE: OnceLock<Mutex<Option<CredsRoot>>> = OnceLock::new();

fn credentials_cache() -> &'static Mutex<Option<CredsRoot>> {
    CREDENTIALS_CACHE.get_or_init(|| Mutex::new(None))
}

fn store_credentials_cache(root: &CredsRoot) {
    *credentials_cache().lock() = Some(root.clone());
}

#[derive(Debug, Serialize, Deserialize, Default, Clone, PartialEq)]
#[allow(non_snake_case)]
struct CredsRoot {
    #[serde(default = "credsroot_default_version")]
    version: u32,
    #[serde(default)]
    active: CredsActive,
    #[serde(default)]
    providers: CredsProviders,
}

fn credsroot_default_version() -> u32 {
    1
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
struct CredsActive {
    #[serde(default = "creds_default_asr")]
    asr: String,
    #[serde(default = "creds_default_llm")]
    llm: String,
}

impl Default for CredsActive {
    fn default() -> Self {
        Self {
            asr: creds_default_asr(),
            llm: creds_default_llm(),
        }
    }
}

fn creds_default_asr() -> String {
    "volcengine".into()
}
fn creds_default_llm() -> String {
    "ark".into()
}

#[derive(Debug, Serialize, Deserialize, Default, Clone, PartialEq)]
struct CredsProviders {
    #[serde(default)]
    asr: HashMap<String, CredsAsrEntry>,
    #[serde(default)]
    llm: HashMap<String, CredsLlmEntry>,
}

#[derive(Debug, Serialize, Deserialize, Default, Clone, PartialEq)]
#[allow(non_snake_case)]
struct CredsAsrEntry {
    #[serde(skip_serializing_if = "Option::is_none")]
    apiKey: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    baseURL: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    model: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    appKey: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    accessKey: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    resourceId: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    vocabularyId: Option<String>,
}

impl CredsAsrEntry {
    fn is_empty(&self) -> bool {
        self.apiKey.as_deref().unwrap_or("").is_empty()
            && self.baseURL.as_deref().unwrap_or("").is_empty()
            && self.model.as_deref().unwrap_or("").is_empty()
            && self.appKey.as_deref().unwrap_or("").is_empty()
            && self.accessKey.as_deref().unwrap_or("").is_empty()
            && self.resourceId.as_deref().unwrap_or("").is_empty()
            && self.vocabularyId.as_deref().unwrap_or("").is_empty()
    }
}

#[derive(Debug, Serialize, Deserialize, Default, Clone, PartialEq)]
#[allow(non_snake_case)]
struct CredsLlmEntry {
    #[serde(skip_serializing_if = "Option::is_none")]
    displayName: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    apiKey: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    baseURL: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    model: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    temperature: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    extraHeaders: Option<HashMap<String, String>>,
}

impl CredsLlmEntry {
    fn is_empty(&self) -> bool {
        self.displayName.as_deref().unwrap_or("").is_empty()
            && self.apiKey.as_deref().unwrap_or("").is_empty()
            && self.baseURL.as_deref().unwrap_or("").is_empty()
            && self.model.as_deref().unwrap_or("").is_empty()
            && self.temperature.is_none()
            && self
                .extraHeaders
                .as_ref()
                .map(|h| h.is_empty())
                .unwrap_or(true)
    }
}

fn credentials_path() -> Result<PathBuf> {
    if let Some(dir) = super::shared::e2e_data_dir_override()? {
        return Ok(dir.join("legacy-credentials.json"));
    }
    // macOS: ~/.pressinsert/credentials.json (same origin as Swift)
    // Windows: %APPDATA%\PressInsert\credentials.json (Windows has no standard HOME env var)
    #[cfg(target_os = "windows")]
    {
        let appdata = std::env::var("APPDATA").context("APPDATA not set")?;
        return Ok(PathBuf::from(appdata)
            .join("PressInsert")
            .join(LEGACY_CREDS_FILE));
    }
    #[cfg(not(target_os = "windows"))]
    {
        let home = std::env::var("HOME").context("HOME not set")?;
        Ok(PathBuf::from(home)
            .join(LEGACY_CREDS_DIR)
            .join(LEGACY_CREDS_FILE))
    }
}

fn keyring_entry() -> Result<keyring::Entry> {
    keyring_entry_for(KEYRING_CREDENTIALS_ACCOUNT)
}

fn keyring_entry_for(account: &str) -> Result<keyring::Entry> {
    let service = super::shared::credential_service_name(CredentialsVault::SERVICE_NAME)?;
    create_keyring_entry(&service, account).context("open system credential vault")
}

#[cfg(not(test))]
fn create_keyring_entry(service: &str, account: &str) -> keyring::Result<keyring::Entry> {
    keyring::Entry::new(service, account)
}

#[cfg(test)]
fn create_keyring_entry(_service: &str, _account: &str) -> keyring::Result<keyring::Entry> {
    Ok(keyring::Entry::new_with_credential(Box::new(
        keyring::mock::MockCredential::default(),
    )))
}

fn clean_credentials(root: &CredsRoot) -> CredsRoot {
    let mut cleaned = root.clone();
    cleaned.providers.asr.retain(|_, v| !v.is_empty());
    cleaned.providers.llm.retain(|_, v| !v.is_empty());
    cleaned
}

fn read_legacy_credentials_file(path: &Path) -> Option<CredsRoot> {
    if !path.exists() {
        return None;
    }
    let bytes = match fs::read(path) {
        Ok(b) => b,
        Err(e) => {
            log::warn!("[vault] read legacy {} failed: {}", path.display(), e);
            return None;
        }
    };
    match serde_json::from_slice::<CredsRoot>(&bytes) {
        Ok(root) => Some(root),
        Err(e) => {
            log::warn!("[vault] parse legacy {} failed: {}", path.display(), e);
            None
        }
    }
}

fn remove_legacy_credentials_file() -> Result<()> {
    let Ok(path) = credentials_path() else {
        return Ok(());
    };
    if path.exists() {
        fs::remove_file(&path)
            .with_context(|| format!("remove legacy credentials file {}", path.display()))?;
    }
    Ok(())
}

#[derive(Debug, Serialize, Deserialize)]
struct CredsChunkManifest {
    pressinsert_credentials_storage: String,
    version: u32,
    /// Old version (v1 early): each save generated a new UUID as the chunk account name prefix,
    /// which caused macOS Keychain "Always Allow" to expire after each save → repeated ACL popups.
    /// Now save always uses stable chunk.{index} names; this field is only for backward compatibility with old manifest reads.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    generation: Option<String>,
    chunks: usize,
}

/// Old format (generation=Some): `credentials.v1.chunk.<UUID>.{index}`
/// New format (generation=None): `credentials.v1.chunk.{index}` —— stable name, ACL valid long-term
fn chunk_account(generation: Option<&str>, index: usize) -> String {
    match generation {
        Some(gen) => format!("{KEYRING_CREDENTIALS_CHUNK_PREFIX}{gen}.{index}"),
        None => format!("{KEYRING_CREDENTIALS_CHUNK_PREFIX}{index}"),
    }
}

fn chunk_json_payload(json: &str) -> Vec<String> {
    let mut chunks = Vec::new();
    let mut current = String::new();
    let mut current_units = 0usize;
    for ch in json.chars() {
        let units = ch.len_utf16();
        if !current.is_empty() && current_units + units > KEYRING_CHUNK_MAX_UTF16_UNITS {
            chunks.push(std::mem::take(&mut current));
            current_units = 0;
        }
        current.push(ch);
        current_units += units;
    }
    if !current.is_empty() || json.is_empty() {
        chunks.push(current);
    }
    chunks
}

fn read_chunk_manifest(json: &str) -> Option<CredsChunkManifest> {
    let manifest = serde_json::from_str::<CredsChunkManifest>(json).ok()?;
    if manifest.pressinsert_credentials_storage == "chunked" && manifest.version == 1 {
        Some(manifest)
    } else {
        None
    }
}

fn get_keyring_password(account: &str) -> Result<Option<String>> {
    match keyring_entry_for(account)?.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => {
            Err(anyhow!(e)).with_context(|| format!("read system credential vault {account}"))
        }
    }
}

fn delete_keyring_password(account: &str) {
    match keyring_entry_for(account).and_then(|entry| {
        entry
            .delete_credential()
            .with_context(|| format!("delete system credential vault {account}"))
    }) {
        Ok(()) | Err(_) => {}
    }
}

fn load_keyring_credentials() -> Result<Option<CredsRoot>> {
    let Some(json_or_manifest) = get_keyring_password(KEYRING_CREDENTIALS_ACCOUNT)? else {
        return Ok(None);
    };

    let manifest = read_chunk_manifest(&json_or_manifest)
        .ok_or_else(|| anyhow!("invalid system credential vault manifest"))?;
    let mut json = String::new();
    for index in 0..manifest.chunks {
        let account = chunk_account(manifest.generation.as_deref(), index);
        let chunk = get_keyring_password(&account)?
            .ok_or_else(|| anyhow!("missing system credential vault chunk {index}"))?;
        json.push_str(&chunk);
    }

    serde_json::from_str::<CredsRoot>(&json)
        .map(Some)
        .context("decode system credential vault payload")
}

fn load_legacy_keyring_credentials() -> CredsRoot {
    match load_legacy_keyring_credentials_for_update() {
        Ok(root) => root,
        Err(e) => {
            log::warn!("[vault] read legacy vault credentials failed: {e}");
            CredsRoot::default()
        }
    }
}

fn load_legacy_keyring_credentials_for_update() -> Result<CredsRoot> {
    let mut root = CredsRoot::default();
    for account in CredentialAccount::all() {
        let legacy_account = account.keyring_account();
        match get_keyring_password(legacy_account) {
            Ok(Some(value)) => write_account(&mut root, *account, Some(value)),
            Ok(None) => {}
            Err(e) => return Err(e.context(format!("read legacy vault {legacy_account}"))),
        }
    }
    Ok(clean_credentials(&root))
}

fn remove_legacy_keyring_credentials() {
    for account in CredentialAccount::all() {
        delete_keyring_password(account.keyring_account());
    }
}

fn load_legacy_credentials() -> Option<CredsRoot> {
    credentials_path()
        .ok()
        .and_then(|p| read_legacy_credentials_file(&p))
}

fn legacy_vault_has_credentials(root: &CredsRoot) -> bool {
    !root.providers.asr.is_empty() || !root.providers.llm.is_empty()
}

fn remove_matching_legacy_file(persisted: &CredsRoot) {
    let Some(legacy) = load_legacy_credentials() else {
        return;
    };
    if clean_credentials(&legacy) != clean_credentials(persisted) {
        log::warn!("[vault] preserving legacy credentials file because vault contents differ");
        return;
    }
    if let Err(error) = remove_legacy_credentials_file() {
        log::warn!("[vault] remove verified legacy credentials file failed: {error}");
    }
}

fn load_legacy_sources_without_migration() -> CredsRoot {
    if let Some(legacy) = load_legacy_credentials() {
        return legacy;
    }

    let legacy_vault = load_legacy_keyring_credentials();
    if legacy_vault_has_credentials(&legacy_vault) {
        return legacy_vault;
    }

    CredsRoot::default()
}

fn migrate_legacy_sources() -> CredsRoot {
    match migrate_legacy_sources_for_update() {
        Ok(root) => root,
        Err(e) => {
            log::warn!("[vault] legacy credential migration failed: {e}");
            load_legacy_sources_without_migration()
        }
    }
}

fn migrate_legacy_sources_for_update() -> Result<CredsRoot> {
    if let Some(legacy) = load_legacy_credentials() {
        return migrate_legacy_root(
            legacy,
            save_credentials,
            load_keyring_credentials,
            remove_legacy_credentials_file,
        );
    }

    let legacy_vault = load_legacy_keyring_credentials_for_update()?;
    if legacy_vault_has_credentials(&legacy_vault) {
        return migrate_legacy_root(
            legacy_vault,
            save_credentials,
            load_keyring_credentials,
            || {
                remove_legacy_keyring_credentials();
                Ok(())
            },
        );
    }

    Ok(CredsRoot::default())
}

fn migrate_legacy_root<Save, Reload, Remove>(
    legacy: CredsRoot,
    save: Save,
    reload: Reload,
    remove_source: Remove,
) -> Result<CredsRoot>
where
    Save: FnOnce(&CredsRoot) -> Result<()>,
    Reload: FnOnce() -> Result<Option<CredsRoot>>,
    Remove: FnOnce() -> Result<()>,
{
    save(&legacy)?;
    let persisted = reload()?.context("credential vault was empty after legacy migration write")?;
    if clean_credentials(&persisted) != clean_credentials(&legacy) {
        return Err(anyhow!(
            "credential vault verification mismatch after legacy migration write"
        ));
    }
    remove_source()?;
    Ok(legacy)
}

fn load_credentials() -> CredsRoot {
    if let Some(cached) = credentials_cache().lock().as_ref().cloned() {
        return cached;
    }
    match load_keyring_credentials() {
        Ok(Some(root)) => {
            // Do not call remove_legacy_keyring_credentials() here — internally it performs
            // a keyring delete for each old account, and each delete still triggers ACL check
            // on macOS Keychain. On first successful load, legacy entries have usually already
            // been cleaned up by migrate_legacy_sources_for_update; running it again here
            // would only repeatedly trigger "PressInsert wants to delete X" popups dozens of times.
            remove_matching_legacy_file(&root);
            store_credentials_cache(&root);
            root
        }
        Ok(None) => {
            // No existing chunked manifest → go through migrate (if there is legacy, writes and returns
            // the migrated root). migrate_legacy_sources internal save_credentials already refreshes
            // the cache; here we add an explicit cache for the "no legacy, no manifest" path
            // with default root, so it also enters the cache.
            let root = migrate_legacy_sources();
            store_credentials_cache(&root);
            root
        }
        Err(e) => {
            // **Do NOT cache fallback on keyring error path**. Keychain may be temporarily unreadable
            // (user hasn't clicked Allow on first popup / DataProtection error / login keychain not
            // yet unlocked); if we write legacy fallback to cache here, we will never re-read keyring
            // for the entire process lifetime and will serve stale data. Let next call retry keyring.
            // pr_agent feedback on PR #394.
            log::warn!("[vault] system credential read failed: {e}");
            load_legacy_sources_without_migration()
        }
    }
}

fn load_credentials_for_update() -> Result<CredsRoot> {
    if let Some(cached) = credentials_cache().lock().as_ref().cloned() {
        return Ok(cached);
    }
    match load_keyring_credentials() {
        Ok(Some(root)) => {
            // Same as load_credentials: no longer trying to delete legacy keyring entries
            // on every update, to avoid repeatedly triggering macOS Keychain ACL popups.
            remove_matching_legacy_file(&root);
            store_credentials_cache(&root);
            Ok(root)
        }
        Ok(None) => {
            // migrate_legacy_sources_for_update internally calls save_credentials on actual migrate,
            // which refreshes cache; if it only returns default root (no legacy), we add explicit
            // cache here as defensive supplement.
            let root = migrate_legacy_sources_for_update()?;
            store_credentials_cache(&root);
            Ok(root)
        }
        // Error path not cached — same as load_credentials comment; let next read retry keyring.
        Err(e) => Err(e),
    }
}

fn save_credentials(root: &CredsRoot) -> Result<()> {
    let cleaned = clean_credentials(root);
    let json = serde_json::to_string(&cleaned).context("encode credentials failed")?;
    let previous_manifest = get_keyring_password(KEYRING_CREDENTIALS_ACCOUNT)
        .ok()
        .flatten()
        .and_then(|value| read_chunk_manifest(&value));
    let chunks = chunk_json_payload(&json);

    // Write all chunks first (stable names), then manifest — ensures partial-write cannot
    // leave manifest pointing to incomplete chunks. Stable names let macOS Keychain ACL
    // stay valid long-term after first Allow, no more UUID rotation repeated popups
    // (this is a rollback from PR #277 early UUID-rotation design).
    for (index, chunk) in chunks.iter().enumerate() {
        let account = chunk_account(None, index);
        keyring_entry_for(&account)?
            .set_password(chunk)
            .with_context(|| format!("write system credential vault chunk {index}"))?;
    }

    let manifest = CredsChunkManifest {
        pressinsert_credentials_storage: "chunked".to_string(),
        version: 1,
        generation: None,
        chunks: chunks.len(),
    };
    let manifest_json =
        serde_json::to_string(&manifest).context("encode credential manifest failed")?;
    keyring_entry()?
        .set_password(&manifest_json)
        .context("write system credential vault manifest")?;

    // Clean up old chunks:
    // 1) Old manifest used UUID generation → delete all chunks from that generation (migrate to stable name)
    // 2) Old manifest also stable name but had more chunks than this write → delete excess idx
    if let Some(previous) = previous_manifest {
        match previous.generation.as_deref() {
            Some(prev_gen) => {
                for index in 0..previous.chunks {
                    delete_keyring_password(&chunk_account(Some(prev_gen), index));
                }
            }
            None => {
                for index in chunks.len()..previous.chunks {
                    delete_keyring_password(&chunk_account(None, index));
                }
            }
        }
    }

    // Immediately refresh process cache after successful write — subsequent reads in same process
    // no longer go to Keychain. See CREDENTIALS_CACHE doc.
    store_credentials_cache(&cleaned);
    Ok(())
}

fn lookup_account_for_provider(
    root: &CredsRoot,
    account: CredentialAccount,
    provider: Option<&str>,
) -> Option<String> {
    let asr = root.providers.asr.get(provider.unwrap_or(&root.active.asr));
    let llm = root.providers.llm.get(provider.unwrap_or(&root.active.llm));
    let pick = |s: &Option<String>| s.as_ref().filter(|v| !v.is_empty()).cloned();
    match account {
        CredentialAccount::VolcengineAppKey => {
            asr.and_then(|e| pick(&e.appKey).or_else(|| pick(&e.apiKey)))
        }
        CredentialAccount::VolcengineAccessKey => asr.and_then(|e| pick(&e.accessKey)),
        CredentialAccount::VolcengineResourceId => asr.and_then(|e| pick(&e.resourceId)),
        CredentialAccount::ArkApiKey => llm.and_then(|e| pick(&e.apiKey)),
        CredentialAccount::ArkModelId => llm.and_then(|e| pick(&e.model)),
        CredentialAccount::ArkEndpoint => llm.and_then(|e| pick(&e.baseURL)),
        CredentialAccount::AsrApiKey => asr.and_then(|e| pick(&e.apiKey)),
        CredentialAccount::AsrEndpoint => asr.and_then(|e| pick(&e.baseURL)),
        CredentialAccount::AsrModel => asr.and_then(|e| pick(&e.model)),
        CredentialAccount::AsrVocabularyId => asr.and_then(|e| pick(&e.vocabularyId)),
    }
}

fn lookup_account(root: &CredsRoot, account: CredentialAccount) -> Option<String> {
    lookup_account_for_provider(root, account, None)
}

fn write_account_for_provider(
    root: &mut CredsRoot,
    account: CredentialAccount,
    value: Option<String>,
    provider: Option<&str>,
) {
    let asr_id = provider.unwrap_or(&root.active.asr).to_string();
    let llm_id = provider.unwrap_or(&root.active.llm).to_string();
    let normalized = value.and_then(|v| if v.is_empty() { None } else { Some(v) });
    match account {
        CredentialAccount::VolcengineAppKey => {
            let entry = root.providers.asr.entry(asr_id).or_default();
            entry.appKey = normalized;
        }
        CredentialAccount::VolcengineAccessKey => {
            let entry = root.providers.asr.entry(asr_id).or_default();
            entry.accessKey = normalized;
        }
        CredentialAccount::VolcengineResourceId => {
            let entry = root.providers.asr.entry(asr_id).or_default();
            entry.resourceId = normalized;
        }
        CredentialAccount::ArkApiKey => {
            let entry = root.providers.llm.entry(llm_id).or_default();
            entry.apiKey = normalized;
        }
        CredentialAccount::ArkModelId => {
            let entry = root.providers.llm.entry(llm_id).or_default();
            entry.model = normalized;
        }
        CredentialAccount::ArkEndpoint => {
            let entry = root.providers.llm.entry(llm_id).or_default();
            entry.baseURL = normalized;
        }
        CredentialAccount::AsrApiKey => {
            let entry = root.providers.asr.entry(asr_id).or_default();
            entry.apiKey = normalized;
        }
        CredentialAccount::AsrEndpoint => {
            let entry = root.providers.asr.entry(asr_id).or_default();
            entry.baseURL = normalized;
        }
        CredentialAccount::AsrModel => {
            let entry = root.providers.asr.entry(asr_id).or_default();
            entry.model = normalized;
        }
        CredentialAccount::AsrVocabularyId => {
            let entry = root.providers.asr.entry(asr_id).or_default();
            entry.vocabularyId = normalized;
        }
    }
}

fn write_account(root: &mut CredsRoot, account: CredentialAccount, value: Option<String>) {
    write_account_for_provider(root, account, value, None);
}

// ───────────────────────── public API ─────────────────────────

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum CredentialAccount {
    VolcengineAppKey,
    VolcengineAccessKey,
    VolcengineResourceId,
    ArkApiKey,
    ArkModelId,
    ArkEndpoint,
    /// Active ASR provider's API key (used by Whisper-compatible providers).
    AsrApiKey,
    /// Active ASR provider's base URL.
    AsrEndpoint,
    /// Active ASR provider's model name.
    AsrModel,
    /// Active ASR provider's optional hotword vocabulary ID.
    AsrVocabularyId,
}

impl CredentialAccount {
    /// Account names match the Swift `CredentialAccount` constants exactly so
    /// existing Keychain entries written by the macOS Swift app remain
    /// readable after upgrade.
    pub fn keyring_account(&self) -> &'static str {
        match self {
            CredentialAccount::VolcengineAppKey => "volcengine.app_key",
            CredentialAccount::VolcengineAccessKey => "volcengine.access_key",
            CredentialAccount::VolcengineResourceId => "volcengine.resource_id",
            CredentialAccount::ArkApiKey => "ark.api_key",
            CredentialAccount::ArkModelId => "ark.model_id",
            CredentialAccount::ArkEndpoint => "ark.endpoint",
            CredentialAccount::AsrApiKey => "asr.api_key",
            CredentialAccount::AsrEndpoint => "asr.endpoint",
            CredentialAccount::AsrModel => "asr.model",
            CredentialAccount::AsrVocabularyId => "asr.vocabulary_id",
        }
    }

    pub fn all() -> &'static [CredentialAccount] {
        &[
            CredentialAccount::VolcengineAppKey,
            CredentialAccount::VolcengineAccessKey,
            CredentialAccount::VolcengineResourceId,
            CredentialAccount::ArkApiKey,
            CredentialAccount::ArkModelId,
            CredentialAccount::ArkEndpoint,
            CredentialAccount::AsrApiKey,
            CredentialAccount::AsrEndpoint,
            CredentialAccount::AsrModel,
            CredentialAccount::AsrVocabularyId,
        ]
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CredentialsSnapshot {
    pub volcengine_app_key: Option<String>,
    pub volcengine_access_key: Option<String>,
    pub volcengine_resource_id: Option<String>,
    pub asr_api_key: Option<String>,
    pub asr_endpoint: Option<String>,
    pub asr_model: Option<String>,
    pub asr_vocabulary_id: Option<String>,
    pub ark_api_key: Option<String>,
    pub ark_model_id: Option<String>,
    pub ark_endpoint: Option<String>,
}

/// Credential storage — system credential vault; old JSON files only used as migration source.
pub struct CredentialsVault;

impl CredentialsVault {
    /// System credential vault service name; on macOS corresponds to Keychain service.
    pub const SERVICE_NAME: &'static str = "com.pressinsert.app";

    pub fn get_for_provider(account: CredentialAccount, provider: &str) -> Result<Option<String>> {
        let _guard = credentials_lock().lock();
        Ok(lookup_account_for_provider(
            &load_credentials(),
            account,
            Some(provider),
        ))
    }

    pub fn set_for_provider(account: CredentialAccount, value: &str, provider: &str) -> Result<()> {
        let _guard = credentials_lock().lock();
        let mut root = load_credentials_for_update()?;
        write_account_for_provider(&mut root, account, Some(value.to_string()), Some(provider));
        save_credentials(&root)
    }

    pub fn remove_for_provider(account: CredentialAccount, provider: &str) -> Result<()> {
        let _guard = credentials_lock().lock();
        let mut root = load_credentials_for_update()?;
        write_account_for_provider(&mut root, account, None, Some(provider));
        save_credentials(&root)
    }

    pub fn get_active_asr() -> String {
        let _guard = credentials_lock().lock();
        load_credentials().active.asr
    }

    /// Return the selected ASR provider and its scoped credential values from one vault read.
    /// This prevents a provider switch from mixing one provider ID with another provider's slots.
    pub(crate) fn active_asr_snapshot() -> (String, CredentialsSnapshot) {
        let _guard = credentials_lock().lock();
        let root = load_credentials();
        active_asr_snapshot_from_root(&root)
    }

    pub fn set_active_providers(asr: &str, llm: &str) -> Result<()> {
        let _guard = credentials_lock().lock();
        let mut root = load_credentials_for_update()?;
        root.active.asr = asr.to_string();
        root.active.llm = llm.to_string();
        save_credentials(&root)
    }

    pub fn get_active_llm() -> String {
        let _guard = credentials_lock().lock();
        load_credentials().active.llm
    }

    /// Return the selected LLM provider and its scoped credential values from one vault read.
    /// This prevents a provider switch from mixing one provider ID with another provider's slots.
    pub(crate) fn active_llm_snapshot() -> (String, CredentialsSnapshot) {
        let _guard = credentials_lock().lock();
        let root = load_credentials();
        (root.active.llm.clone(), snapshot_from_root(&root))
    }
}

fn active_asr_snapshot_from_root(root: &CredsRoot) -> (String, CredentialsSnapshot) {
    (root.active.asr.clone(), snapshot_from_root(root))
}

fn snapshot_from_root(root: &CredsRoot) -> CredentialsSnapshot {
    CredentialsSnapshot {
        volcengine_app_key: lookup_account(root, CredentialAccount::VolcengineAppKey),
        volcengine_access_key: lookup_account(root, CredentialAccount::VolcengineAccessKey),
        volcengine_resource_id: lookup_account(root, CredentialAccount::VolcengineResourceId),
        asr_api_key: lookup_account(root, CredentialAccount::AsrApiKey),
        asr_endpoint: lookup_account(root, CredentialAccount::AsrEndpoint),
        asr_model: lookup_account(root, CredentialAccount::AsrModel),
        asr_vocabulary_id: lookup_account(root, CredentialAccount::AsrVocabularyId),
        ark_api_key: lookup_account(root, CredentialAccount::ArkApiKey),
        ark_model_id: lookup_account(root, CredentialAccount::ArkModelId),
        ark_endpoint: lookup_account(root, CredentialAccount::ArkEndpoint),
    }
}

#[cfg(test)]
mod tests {
    use super::{
        active_asr_snapshot_from_root, chunk_json_payload, lookup_account_for_provider,
        migrate_legacy_root, write_account_for_provider, CredentialAccount, CredsRoot,
        KEYRING_CHUNK_MAX_UTF16_UNITS,
    };

    #[test]
    fn credential_payload_chunks_stay_under_windows_blob_limit() {
        let payload = format!(
            "{}{}{}",
            "a".repeat(KEYRING_CHUNK_MAX_UTF16_UNITS + 25),
            "😀".repeat(20),
            "b".repeat(KEYRING_CHUNK_MAX_UTF16_UNITS + 25)
        );
        let chunks = chunk_json_payload(&payload);
        assert!(chunks.len() > 1);
        assert_eq!(chunks.concat(), payload);
        assert!(chunks
            .iter()
            .all(|chunk| chunk.encode_utf16().count() <= KEYRING_CHUNK_MAX_UTF16_UNITS));
    }

    #[test]
    fn legacy_source_is_retained_when_vault_readback_is_empty() {
        let source = tempfile::NamedTempFile::new().expect("create legacy source");
        let source_path = source.path().to_path_buf();
        let result = migrate_legacy_root(
            CredsRoot::default(),
            |_| Ok(()),
            || Ok(None),
            || {
                std::fs::remove_file(&source_path)?;
                Ok(())
            },
        );

        assert!(result.is_err());
        assert!(source.path().exists());
    }

    #[test]
    fn legacy_source_is_removed_after_verified_vault_readback() {
        let source = tempfile::NamedTempFile::new().expect("create legacy source");
        let source_path = source.path().to_path_buf();
        let expected = CredsRoot::default();
        let persisted = expected.clone();
        let result = migrate_legacy_root(
            expected,
            |_| Ok(()),
            move || Ok(Some(persisted)),
            || {
                std::fs::remove_file(&source_path)?;
                Ok(())
            },
        );

        assert!(result.is_ok());
        assert!(!source.path().exists());
    }

    #[test]
    fn scoped_credential_write_does_not_follow_changed_active_provider() {
        let mut root = CredsRoot::default();
        write_account_for_provider(
            &mut root,
            CredentialAccount::AsrModel,
            Some("old-provider-model".into()),
            Some("whisper"),
        );
        root.active.asr = "groq".into();

        assert_eq!(
            lookup_account_for_provider(&root, CredentialAccount::AsrModel, Some("whisper")),
            Some("old-provider-model".into())
        );
        assert_eq!(
            lookup_account_for_provider(&root, CredentialAccount::AsrModel, Some("groq")),
            None
        );
    }

    #[test]
    fn active_asr_snapshot_keeps_provider_and_scoped_credentials_together() {
        let mut root = CredsRoot::default();
        for (provider, key, endpoint, model, vocabulary_id) in [
            (
                "whisper",
                "whisper-key",
                "https://whisper.example/v1",
                "whisper-1",
                "whisper-vocabulary",
            ),
            (
                "groq",
                "groq-key",
                "https://groq.example/v1",
                "whisper-large-v3",
                "groq-vocabulary",
            ),
        ] {
            for (account, value) in [
                (CredentialAccount::AsrApiKey, key),
                (CredentialAccount::AsrEndpoint, endpoint),
                (CredentialAccount::AsrModel, model),
                (CredentialAccount::AsrVocabularyId, vocabulary_id),
            ] {
                write_account_for_provider(&mut root, account, Some(value.into()), Some(provider));
            }
        }

        for (provider, key, endpoint, model, vocabulary_id) in [
            (
                "whisper",
                "whisper-key",
                "https://whisper.example/v1",
                "whisper-1",
                "whisper-vocabulary",
            ),
            (
                "groq",
                "groq-key",
                "https://groq.example/v1",
                "whisper-large-v3",
                "groq-vocabulary",
            ),
        ] {
            root.active.asr = provider.into();
            let (selected, credentials) = active_asr_snapshot_from_root(&root);
            assert_eq!(selected, provider);
            assert_eq!(credentials.asr_api_key.as_deref(), Some(key));
            assert_eq!(credentials.asr_endpoint.as_deref(), Some(endpoint));
            assert_eq!(credentials.asr_model.as_deref(), Some(model));
            assert_eq!(
                credentials.asr_vocabulary_id.as_deref(),
                Some(vocabulary_id)
            );
        }
    }

    #[test]
    fn active_provider_credentials_survive_switches_and_restart() {
        let mut root = CredsRoot::default();
        for (provider, model) in [("whisper", "whisper-1"), ("groq", "whisper-large-v3-turbo")] {
            write_account_for_provider(
                &mut root,
                CredentialAccount::AsrModel,
                Some(model.into()),
                Some(provider),
            );
        }
        for (provider, model) in [("deepseek", "deepseek-v4"), ("openai", "gpt-5")] {
            write_account_for_provider(
                &mut root,
                CredentialAccount::ArkModelId,
                Some(model.into()),
                Some(provider),
            );
        }

        for (asr_provider, llm_provider, asr_model, llm_model) in [
            ("whisper", "deepseek", "whisper-1", "deepseek-v4"),
            ("groq", "openai", "whisper-large-v3-turbo", "gpt-5"),
            ("whisper", "deepseek", "whisper-1", "deepseek-v4"),
        ] {
            root.active.asr = asr_provider.into();
            root.active.llm = llm_provider.into();
            assert_eq!(
                lookup_account_for_provider(&root, CredentialAccount::AsrModel, None).as_deref(),
                Some(asr_model)
            );
            assert_eq!(
                lookup_account_for_provider(&root, CredentialAccount::ArkModelId, None).as_deref(),
                Some(llm_model)
            );
        }

        let restarted: CredsRoot =
            serde_json::from_str(&serde_json::to_string(&root).unwrap()).unwrap();
        assert_eq!(restarted.active.asr, "whisper");
        assert_eq!(restarted.active.llm, "deepseek");
        assert_eq!(
            lookup_account_for_provider(&restarted, CredentialAccount::AsrModel, None).as_deref(),
            Some("whisper-1")
        );
        assert_eq!(
            lookup_account_for_provider(&restarted, CredentialAccount::ArkModelId, None).as_deref(),
            Some("deepseek-v4")
        );
    }
}
