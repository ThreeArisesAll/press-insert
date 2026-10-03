//! Style pack store (`style-packs.json` + `style-pack-assets/`).

use std::fs;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};

use anyhow::{anyhow, Context, Result};
use chrono::Utc;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::preferences::PreferencesStore;
use super::shared::{atomic_write, data_dir, ensure_dir, read_or_default};
use crate::types::{
    builtin_style_pack_for_mode, builtin_style_pack_id, builtin_style_packs,
    default_active_style_pack_id, CustomStylePrompts, PolishMode, StylePack, StylePackExample,
    StylePackKind, UserPreferences, BUILTIN_STYLE_PACK_LIGHT_ID,
};

const STYLE_PACKS_FILE: &str = "style-packs.json";
const STYLE_PACK_ASSETS_DIR: &str = "style-pack-assets";

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StylePackArchiveManifest {
    schema_version: u32,
    id: String,
    name: String,
    description: String,
    author: Option<String>,
    version: String,
    base_mode: PolishMode,
    tags: Vec<String>,
    prompt_file: String,
    examples_file: String,
    icon_file: Option<String>,
    recommended_model: Option<String>,
    compatible_app_version: Option<String>,
}

pub struct StylePackStore {
    path: PathBuf,
    asset_root: PathBuf,
    state: Mutex<Vec<StylePack>>,
}

impl StylePackStore {
    pub fn new(prefs: &PreferencesStore) -> Result<Self> {
        let dir = data_dir()?;
        ensure_dir(&dir)?;
        let path = dir.join(STYLE_PACKS_FILE);
        let asset_root = dir.join(STYLE_PACK_ASSETS_DIR);
        ensure_dir(&asset_root)?;

        let mut packs = if path.exists() {
            read_or_default::<Vec<StylePack>>(&path).unwrap_or_else(|error| {
                log::warn!(
                    "[style-packs] load {} failed, using builtin defaults: {}",
                    path.display(),
                    error
                );
                Vec::new()
            })
        } else {
            Vec::new()
        };

        // Startup-only normalization, before the coordinator publishes runtime writers.
        let _initialization = prefs.lock_updates();
        let mut prefs_snapshot = prefs.get();
        let mut changed = migrate_style_packs_from_preferences(&mut packs, &prefs_snapshot);
        if ensure_at_least_one_style_pack_enabled(&mut packs) {
            changed = true;
        }
        let active_pref_for_log = prefs_snapshot.active_style_pack_id.clone();
        let enabled_modes_for_log = prefs_snapshot.enabled_modes.clone();
        if sync_style_pack_preferences(&mut prefs_snapshot, &packs) {
            prefs.write(prefs_snapshot)?;
        }
        if changed {
            write_style_packs_file(&path, &packs)?;
        }
        log::info!(
            "[style-pack] store ready: file={} packs={} changed={} active_pref={} enabled_modes={:?}",
            path.display(),
            packs.len(),
            changed,
            active_pref_for_log,
            enabled_modes_for_log
        );

        Ok(Self {
            path,
            asset_root,
            state: Mutex::new(packs),
        })
    }

    pub fn list(&self) -> Result<Vec<StylePack>> {
        Ok(self.snapshot())
    }

    /// Capture the accepted packs before a coordinated preferences update.
    pub(crate) fn snapshot(&self) -> Vec<StylePack> {
        self.state.lock().clone()
    }

    /// Restore pack metadata after a coordinated preferences update fails.
    /// Assets are retained until the caller accepts the complete update.
    pub(crate) fn restore(&self, snapshot: Vec<StylePack>) -> Result<()> {
        let mut packs = self.state.lock();
        write_style_packs_file(&self.path, &snapshot)?;
        *packs = snapshot;
        Ok(())
    }

    /// Remove assets only after a pack removal or compensation has been accepted.
    pub(crate) fn cleanup_assets(&self, id: &str) -> Result<()> {
        let packs = self.state.lock();
        if packs.iter().any(|pack| pack.id == id) {
            return Err(anyhow!("cannot clean assets of installed style pack {id}"));
        }
        remove_style_pack_assets(&self.asset_root, id)
    }

    pub fn list_with_active(&self, active_style_pack_id: &str) -> Result<Vec<StylePack>> {
        let mut packs = self.list()?;
        for pack in &mut packs {
            pack.active = pack.id == active_style_pack_id;
        }
        Ok(packs)
    }

    pub fn get(&self, id: &str) -> Result<StylePack> {
        self.state
            .lock()
            .iter()
            .find(|pack| pack.id == id)
            .cloned()
            .ok_or_else(|| anyhow!("style pack {} not found", id))
    }

    pub fn get_or_default_active(&self, active_style_pack_id: &str) -> Result<StylePack> {
        let packs = self.state.lock().clone();
        if let Some(pack) = packs
            .iter()
            .find(|pack| pack.id == active_style_pack_id && pack.enabled)
            .cloned()
        {
            return Ok(pack);
        }
        if let Some(pack) = packs
            .iter()
            .find(|pack| pack.id == BUILTIN_STYLE_PACK_LIGHT_ID && pack.enabled)
            .cloned()
        {
            return Ok(pack);
        }
        packs
            .into_iter()
            .find(|pack| pack.enabled)
            .ok_or_else(|| anyhow!("no enabled style pack available"))
    }

    /// Runtime readers must wait for the whole metadata/preferences commit,
    /// including compensation, before taking their independent copies.
    pub(crate) fn active_snapshot(
        &self,
        prefs: &PreferencesStore,
    ) -> (UserPreferences, Result<StylePack>) {
        let _commit = prefs.lock_updates();
        let prefs = prefs.get();
        let pack = self.get_or_default_active(&prefs.active_style_pack_id);
        (prefs, pack)
    }

    /// Creates a new custom style pack from template ("+" button path).
    /// Unlike ZIP import: no manifest.json, no assets, pure blank template.
    /// Caller is responsible for high-level wiring like setting `prefs.active_style_pack_id`
    /// (this function only handles persistence).
    pub fn create_from_template(&self, template: StylePack) -> Result<StylePack> {
        let mut packs = self.state.lock();
        let mut candidate = packs.clone();
        let base_id = if template.id.trim().is_empty() {
            format!("custom-{}", Uuid::new_v4().simple())
        } else {
            template.id.clone()
        };
        let assigned_id = unique_custom_style_pack_id(&candidate, &base_id, &self.asset_root);
        let now = Utc::now().to_rfc3339();
        let mut pack = template;
        pack.id = assigned_id;
        pack.kind = StylePackKind::Custom;
        pack.created_at = Some(now.clone());
        pack.updated_at = Some(now);
        pack.active = false;
        pack.enabled = true;
        candidate.push(pack.clone());
        write_style_packs_file(&self.path, &candidate)?;
        *packs = candidate;
        log::info!(
            "[style-pack] created from template id={} base_mode={:?} prompt_chars={} examples={}",
            pack.id,
            pack.base_mode,
            pack.prompt.chars().count(),
            pack.examples.len()
        );
        Ok(pack)
    }

    pub fn upsert(&self, incoming: StylePack) -> Result<StylePack> {
        let mut packs = self.state.lock();
        let mut candidate = packs.clone();
        let index = candidate
            .iter()
            .position(|pack| pack.id == incoming.id)
            .ok_or_else(|| anyhow!("style pack {} not found", incoming.id))?;
        let existing = candidate[index].clone();
        let updated = merge_style_pack_update(existing, incoming)?;
        candidate[index] = updated.clone();
        write_style_packs_file(&self.path, &candidate)?;
        *packs = candidate;
        log::info!(
            "[style-pack] saved id={} kind={:?} base_mode={:?} prompt_chars={} examples={} tags={} version={}",
            updated.id,
            updated.kind,
            updated.base_mode,
            updated.prompt.chars().count(),
            updated.examples.len(),
            updated.tags.len(),
            updated.version
        );
        Ok(updated)
    }

    pub fn set_enabled(&self, id: &str, enabled: bool) -> Result<StylePack> {
        let mut packs = self.state.lock();
        let mut candidate = packs.clone();
        let index = candidate
            .iter()
            .position(|pack| pack.id == id)
            .ok_or_else(|| anyhow!("style pack {} not found", id))?;
        candidate[index].enabled = enabled;
        candidate[index].updated_at = Some(Utc::now().to_rfc3339());
        if ensure_at_least_one_style_pack_enabled(&mut candidate) {
            candidate[index].updated_at = Some(Utc::now().to_rfc3339());
        }
        let updated = candidate[index].clone();
        write_style_packs_file(&self.path, &candidate)?;
        *packs = candidate;
        log::info!(
            "[style-pack] set_enabled id={} enabled={} base_mode={:?}",
            updated.id,
            updated.enabled,
            updated.base_mode
        );
        Ok(updated)
    }

    pub fn reset_builtin(&self, id: &str) -> Result<StylePack> {
        let mode = builtin_mode_from_style_pack_id(id)
            .ok_or_else(|| anyhow!("style pack {} is not a builtin pack", id))?;
        let mut packs = self.state.lock();
        let mut candidate = packs.clone();
        let index = candidate
            .iter()
            .position(|pack| pack.id == id)
            .ok_or_else(|| anyhow!("style pack {} not found", id))?;
        let existing = candidate[index].clone();
        let mut reset = builtin_style_pack_for_mode(mode);
        reset.enabled = existing.enabled;
        reset.created_at = existing
            .created_at
            .or_else(|| Some(Utc::now().to_rfc3339()));
        reset.updated_at = Some(Utc::now().to_rfc3339());
        candidate[index] = reset.clone();
        write_style_packs_file(&self.path, &candidate)?;
        *packs = candidate;
        log::info!(
            "[style-pack] reset_builtin id={} base_mode={:?} prompt_chars={} examples={}",
            reset.id,
            reset.base_mode,
            reset.prompt.chars().count(),
            reset.examples.len()
        );
        Ok(reset)
    }

    pub fn remove_custom(&self, id: &str) -> Result<()> {
        let mut packs = self.state.lock();
        let mut candidate = packs.clone();
        let index = candidate
            .iter()
            .position(|pack| pack.id == id)
            .ok_or_else(|| anyhow!("style pack {} not found", id))?;
        if candidate[index].kind == StylePackKind::Builtin {
            return Err(anyhow!("builtin style pack cannot be deleted"));
        }
        let removed = candidate.remove(index);
        ensure_at_least_one_style_pack_enabled(&mut candidate);
        write_style_packs_file(&self.path, &candidate)?;
        *packs = candidate;
        log::info!(
            "[style-pack] removed custom id={} base_mode={:?}",
            removed.id,
            removed.base_mode
        );
        Ok(())
    }

    pub fn import_from_zip(&self, zip_path: &Path) -> Result<StylePack> {
        let file = fs::File::open(zip_path)
            .with_context(|| format!("open style pack zip failed: {}", zip_path.display()))?;
        let mut archive = zip::ZipArchive::new(file).context("open style pack zip archive")?;
        let manifest: StylePackArchiveManifest =
            read_zip_json_entry(&mut archive, "manifest.json")?;
        let prompt = read_zip_string_entry(&mut archive, &manifest.prompt_file)?;
        let examples =
            read_zip_json_entry::<Vec<StylePackExample>>(&mut archive, &manifest.examples_file)?;

        let mut packs = self.state.lock();
        let mut candidate = packs.clone();
        let now = Utc::now().to_rfc3339();
        let pack_id = unique_custom_style_pack_id(&candidate, &manifest.id, &self.asset_root);
        let icon_path = if let Some(icon_file) = manifest.icon_file.as_deref() {
            extract_style_pack_icon(&mut archive, &self.asset_root, &pack_id, icon_file)?
        } else {
            None
        };
        let pack = StylePack {
            id: pack_id,
            name: manifest.name.trim().to_string(),
            description: manifest.description.trim().to_string(),
            author: manifest
                .author
                .and_then(|value| normalize_optional_text(Some(value))),
            version: normalize_version(&manifest.version),
            kind: StylePackKind::Custom,
            base_mode: manifest.base_mode,
            prompt,
            examples,
            tags: normalize_tags(&manifest.tags),
            icon_path,
            created_at: Some(now.clone()),
            updated_at: Some(now),
            enabled: true,
            active: false,
            recommended_model: manifest
                .recommended_model
                .and_then(|value| normalize_optional_text(Some(value))),
            compatible_app_version: manifest
                .compatible_app_version
                .and_then(|value| normalize_optional_text(Some(value))),
        };
        candidate.insert(0, pack.clone());
        if let Err(error) = write_style_packs_file(&self.path, &candidate) {
            if pack.icon_path.is_some() {
                remove_style_pack_assets(&self.asset_root, &pack.id).with_context(|| {
                    format!("style pack persistence failed ({error:#}); clean imported assets")
                })?;
            }
            return Err(error);
        }
        *packs = candidate;
        log::info!(
            "[style-pack] imported custom pack source={} installed_id={} manifest_id={} base_mode={:?} prompt_chars={} examples={} tags={} icon={}",
            zip_path.display(),
            pack.id,
            manifest.id,
            pack.base_mode,
            pack.prompt.chars().count(),
            pack.examples.len(),
            pack.tags.len(),
            pack.icon_path.is_some()
        );
        Ok(pack)
    }

    pub fn export_to_zip(&self, id: &str, target_path: &Path) -> Result<()> {
        let pack = self.get(id)?;
        if let Some(parent) = target_path.parent() {
            ensure_dir(parent)?;
        }
        let file = fs::File::create(target_path)
            .with_context(|| format!("create style pack zip failed: {}", target_path.display()))?;
        let mut zip = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);

        let icon_file = pack
            .icon_path
            .as_deref()
            .and_then(|path| Path::new(path).file_name())
            .and_then(|file_name| file_name.to_str())
            .map(|name| format!("assets/{name}"));

        let manifest = StylePackArchiveManifest {
            schema_version: 1,
            id: pack.id.clone(),
            name: pack.name.clone(),
            description: pack.description.clone(),
            author: pack.author.clone(),
            version: pack.version.clone(),
            base_mode: pack.base_mode,
            tags: pack.tags.clone(),
            prompt_file: "prompt.md".into(),
            examples_file: "examples.json".into(),
            icon_file: icon_file.clone(),
            recommended_model: pack.recommended_model.clone(),
            compatible_app_version: pack.compatible_app_version.clone(),
        };

        zip.start_file("manifest.json", options)
            .context("write style pack manifest entry")?;
        zip.write_all(
            serde_json::to_string_pretty(&manifest)
                .context("encode style pack manifest")?
                .as_bytes(),
        )
        .context("write style pack manifest body")?;

        zip.start_file("prompt.md", options)
            .context("write style pack prompt entry")?;
        zip.write_all(pack.prompt.as_bytes())
            .context("write style pack prompt body")?;

        zip.start_file("examples.json", options)
            .context("write style pack examples entry")?;
        zip.write_all(
            serde_json::to_string_pretty(&pack.examples)
                .context("encode style pack examples")?
                .as_bytes(),
        )
        .context("write style pack examples body")?;

        if let (Some(source_icon_path), Some(zip_icon_path)) = (&pack.icon_path, &icon_file) {
            let icon_source = Path::new(source_icon_path);
            if icon_source.exists() {
                zip.start_file(zip_icon_path, options)
                    .context("write style pack icon entry")?;
                let bytes = fs::read(icon_source).with_context(|| {
                    format!("read style pack icon failed: {}", icon_source.display())
                })?;
                zip.write_all(&bytes)
                    .context("write style pack icon body")?;
            }
        }

        zip.finish().context("finalize style pack zip")?;
        log::info!(
            "[style-pack] exported id={} target={} base_mode={:?} prompt_chars={} examples={} icon={}",
            pack.id,
            target_path.display(),
            pack.base_mode,
            pack.prompt.chars().count(),
            pack.examples.len(),
            pack.icon_path.is_some()
        );
        Ok(())
    }
}

fn write_style_packs_file(path: &Path, packs: &[StylePack]) -> Result<()> {
    let json = serde_json::to_vec_pretty(packs).context("encode style packs failed")?;
    atomic_write(path, &json)
}

fn migrate_style_packs_from_preferences(
    packs: &mut Vec<StylePack>,
    prefs: &UserPreferences,
) -> bool {
    let mut changed = false;
    let legacy_prompts = prefs.style_system_prompts.clone();
    for builtin in builtin_style_packs() {
        if let Some(index) = packs.iter().position(|pack| pack.id == builtin.id) {
            let pack = &mut packs[index];
            if pack.kind != StylePackKind::Builtin {
                pack.kind = StylePackKind::Builtin;
                changed = true;
            }
            if pack.name.trim().is_empty() {
                pack.name = builtin.name.clone();
                changed = true;
            }
            if pack.description.trim().is_empty() {
                pack.description = builtin.description.clone();
                changed = true;
            }
            if pack.prompt.trim().is_empty() {
                pack.prompt = builtin.prompt.clone();
                changed = true;
            }
            if pack.examples.is_empty() {
                pack.examples = builtin.examples.clone();
                changed = true;
            }
            if pack.tags.is_empty() {
                pack.tags = builtin.tags.clone();
                changed = true;
            }
            if pack.version.trim().is_empty() {
                pack.version = builtin.version.clone();
                changed = true;
            }
            if pack.author.is_none() {
                pack.author = builtin.author.clone();
                changed = true;
            }
            if pack.compatible_app_version.is_none() {
                pack.compatible_app_version = builtin.compatible_app_version.clone();
                changed = true;
            }
            if pack.created_at.is_none() {
                pack.created_at = Some(Utc::now().to_rfc3339());
                changed = true;
            }
            if pack.base_mode != builtin.base_mode {
                pack.base_mode = builtin.base_mode;
                changed = true;
            }
        } else {
            let mut pack = builtin.clone();
            pack.prompt = legacy_prompts.for_mode(pack.base_mode).to_string();
            pack.enabled = prefs.enabled_modes.contains(&pack.base_mode);
            pack.created_at = Some(Utc::now().to_rfc3339());
            pack.updated_at = Some(Utc::now().to_rfc3339());
            packs.push(pack);
            changed = true;
        }
    }
    packs.sort_by(|left, right| {
        style_pack_sort_key(left)
            .cmp(&style_pack_sort_key(right))
            .then_with(|| left.name.cmp(&right.name))
    });
    changed
}

fn style_pack_sort_key(pack: &StylePack) -> (u8, u8) {
    let kind_rank = match pack.kind {
        StylePackKind::Builtin => 0,
        StylePackKind::Custom => 1,
    };
    let mode_rank = match pack.base_mode {
        PolishMode::Raw => 0,
        PolishMode::Light => 1,
        PolishMode::Structured => 2,
        PolishMode::Formal => 3,
    };
    (kind_rank, mode_rank)
}

fn ensure_at_least_one_style_pack_enabled(packs: &mut [StylePack]) -> bool {
    if packs.iter().any(|pack| pack.enabled) {
        return false;
    }
    if let Some(pack) = packs
        .iter_mut()
        .find(|pack| pack.id == default_active_style_pack_id())
    {
        pack.enabled = true;
        pack.updated_at = Some(Utc::now().to_rfc3339());
        return true;
    }
    if let Some(first) = packs.first_mut() {
        first.enabled = true;
        first.updated_at = Some(Utc::now().to_rfc3339());
        return true;
    }
    false
}

pub fn sync_style_pack_preferences(prefs: &mut UserPreferences, packs: &[StylePack]) -> bool {
    let previous_active_style_pack_id = prefs.active_style_pack_id.clone();
    let previous_default_mode = prefs.default_mode;
    let previous_enabled_modes = prefs.enabled_modes.clone();
    let enabled: Vec<&StylePack> = packs.iter().filter(|pack| pack.enabled).collect();
    let active = packs
        .iter()
        .find(|pack| pack.id == prefs.active_style_pack_id && pack.enabled)
        .or_else(|| {
            packs
                .iter()
                .find(|pack| pack.id == builtin_style_pack_id(prefs.default_mode) && pack.enabled)
        })
        .or_else(|| enabled.first().copied());

    let Some(active_pack) = active else {
        return false;
    };

    let mut changed = false;
    if prefs.active_style_pack_id != active_pack.id {
        prefs.active_style_pack_id = active_pack.id.clone();
        changed = true;
    }
    if prefs.default_mode != active_pack.base_mode {
        prefs.default_mode = active_pack.base_mode;
        changed = true;
    }

    let next_enabled_modes = enabled_modes_from_style_packs(packs);
    if prefs.enabled_modes != next_enabled_modes {
        prefs.enabled_modes = next_enabled_modes;
        changed = true;
    }

    if sync_builtin_style_prompt_preferences(prefs, packs) {
        changed = true;
    }

    if changed {
        log::info!(
            "[style-pack] sync_prefs active:{}->{} default_mode:{:?}->{:?} enabled_modes:{:?}->{:?}",
            previous_active_style_pack_id,
            prefs.active_style_pack_id,
            previous_default_mode,
            prefs.default_mode,
            previous_enabled_modes,
            prefs.enabled_modes
        );
    }

    changed
}

fn sync_builtin_style_prompt_preferences(prefs: &mut UserPreferences, packs: &[StylePack]) -> bool {
    let mut changed = false;
    let mut saw_builtin = false;
    for mode in [
        PolishMode::Raw,
        PolishMode::Light,
        PolishMode::Structured,
        PolishMode::Formal,
    ] {
        let Some(pack) = packs
            .iter()
            .find(|pack| pack.kind == StylePackKind::Builtin && pack.base_mode == mode)
        else {
            continue;
        };
        saw_builtin = true;
        let next_prompt = pack.prompt.clone();
        let current_prompt = prefs.style_system_prompts.for_mode(mode);
        if current_prompt == next_prompt {
            continue;
        }
        match mode {
            PolishMode::Raw => prefs.style_system_prompts.raw = next_prompt,
            PolishMode::Light => prefs.style_system_prompts.light = next_prompt,
            PolishMode::Structured => prefs.style_system_prompts.structured = next_prompt,
            PolishMode::Formal => prefs.style_system_prompts.formal = next_prompt,
        }
        changed = true;
    }

    if saw_builtin && prefs.custom_style_prompts != CustomStylePrompts::default() {
        prefs.custom_style_prompts = CustomStylePrompts::default();
        changed = true;
    }

    changed
}

pub fn enabled_modes_from_style_packs(packs: &[StylePack]) -> Vec<PolishMode> {
    let mut modes = Vec::new();
    for mode in [
        PolishMode::Raw,
        PolishMode::Light,
        PolishMode::Structured,
        PolishMode::Formal,
    ] {
        if packs
            .iter()
            .any(|pack| pack.enabled && pack.base_mode == mode)
        {
            modes.push(mode);
        }
    }
    modes
}

fn builtin_mode_from_style_pack_id(id: &str) -> Option<PolishMode> {
    [
        PolishMode::Raw,
        PolishMode::Light,
        PolishMode::Structured,
        PolishMode::Formal,
    ]
    .into_iter()
    .find(|&mode| builtin_style_pack_id(mode) == id)
}

fn merge_style_pack_update(existing: StylePack, incoming: StylePack) -> Result<StylePack> {
    if existing.id != incoming.id {
        return Err(anyhow!("style pack id cannot be changed"));
    }
    let mut updated = existing;
    updated.name = normalize_required_text(&incoming.name, "style pack name")?;
    updated.description = incoming.description.trim().to_string();
    updated.author = normalize_optional_text(incoming.author);
    updated.version = normalize_version(&incoming.version);
    updated.prompt = incoming.prompt;
    updated.examples = normalize_examples(incoming.examples);
    updated.tags = normalize_tags(&incoming.tags);
    updated.recommended_model = normalize_optional_text(incoming.recommended_model);
    updated.compatible_app_version = normalize_optional_text(incoming.compatible_app_version);
    updated.updated_at = Some(Utc::now().to_rfc3339());
    Ok(updated)
}

fn normalize_examples(examples: Vec<StylePackExample>) -> Vec<StylePackExample> {
    examples
        .into_iter()
        .filter_map(|example| {
            let input = example.input.trim().to_string();
            let output = example.output.trim().to_string();
            if input.is_empty() && output.is_empty() {
                return None;
            }
            Some(StylePackExample {
                title: normalize_optional_text(example.title),
                input,
                output,
            })
        })
        .collect()
}

fn normalize_tags(tags: &[String]) -> Vec<String> {
    let mut normalized = Vec::new();
    for tag in tags {
        let trimmed = tag.trim();
        if trimmed.is_empty() || normalized.iter().any(|existing| existing == trimmed) {
            continue;
        }
        normalized.push(trimmed.to_string());
    }
    normalized
}

fn normalize_optional_text(value: Option<String>) -> Option<String> {
    value.and_then(|text| {
        let trimmed = text.trim();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        }
    })
}

fn normalize_required_text(value: &str, field: &str) -> Result<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(anyhow!("{field} is empty"));
    }
    Ok(trimmed.to_string())
}

fn normalize_version(value: &str) -> String {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        "1.0.0".into()
    } else {
        trimmed.to_string()
    }
}

fn unique_custom_style_pack_id(
    existing: &[StylePack],
    requested_id: &str,
    asset_root: &Path,
) -> String {
    let is_taken =
        |id: &str| existing.iter().any(|pack| pack.id == id) || asset_root.join(id).exists();
    let base = sanitize_style_pack_id(requested_id);
    if !is_taken(&base) {
        return base;
    }
    let mut index = 2usize;
    loop {
        let candidate = format!("{base}-{index}");
        if !is_taken(&candidate) {
            return candidate;
        }
        index = index.saturating_add(1);
    }
}

fn sanitize_style_pack_id(requested_id: &str) -> String {
    let mut output = String::new();
    for ch in requested_id.trim().chars() {
        if ch.is_ascii_alphanumeric() {
            output.push(ch.to_ascii_lowercase());
        } else if matches!(ch, '-' | '_' | '.') {
            output.push(ch);
        } else if matches!(ch, ' ' | '/' | '\\') {
            output.push('-');
        }
    }
    let compact = output.trim_matches('-').trim_matches('.').trim_matches('_');
    if compact.is_empty() {
        format!("custom-{}", Uuid::new_v4().simple())
    } else if compact.starts_with("builtin.") {
        format!("custom.{compact}")
    } else {
        compact.to_string()
    }
}

fn read_zip_json_entry<T: for<'de> Deserialize<'de>>(
    archive: &mut zip::ZipArchive<fs::File>,
    entry_name: &str,
) -> Result<T> {
    let text = read_zip_string_entry(archive, entry_name)?;
    serde_json::from_str(&text)
        .with_context(|| format!("decode style pack zip entry failed: {entry_name}"))
}

fn read_zip_string_entry(
    archive: &mut zip::ZipArchive<fs::File>,
    entry_name: &str,
) -> Result<String> {
    let mut file = archive
        .by_name(entry_name)
        .with_context(|| format!("missing style pack zip entry: {entry_name}"))?;
    let mut buffer = String::new();
    file.read_to_string(&mut buffer)
        .with_context(|| format!("read style pack zip entry failed: {entry_name}"))?;
    Ok(buffer)
}

fn extract_style_pack_icon(
    archive: &mut zip::ZipArchive<fs::File>,
    asset_root: &Path,
    pack_id: &str,
    entry_name: &str,
) -> Result<Option<String>> {
    let mut file = archive
        .by_name(entry_name)
        .with_context(|| format!("missing style pack icon entry: {entry_name}"))?;
    let file_name = Path::new(entry_name)
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| anyhow!("invalid style pack icon file name"))?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes)
        .with_context(|| format!("read style pack icon failed: {entry_name}"))?;
    ensure_dir(asset_root)?;
    let target_dir = asset_root.join(pack_id);
    fs::create_dir(&target_dir).with_context(|| {
        format!(
            "create style pack asset directory failed: {}",
            target_dir.display()
        )
    })?;
    let target_path = target_dir.join(file_name);
    if let Err(error) = fs::write(&target_path, &bytes) {
        remove_style_pack_assets(asset_root, pack_id).with_context(|| {
            format!("style pack icon write failed ({error}); clean imported assets")
        })?;
        return Err(error)
            .with_context(|| format!("write style pack icon failed: {}", target_path.display()));
    }
    Ok(Some(target_path.to_string_lossy().to_string()))
}

fn remove_style_pack_assets(asset_root: &Path, id: &str) -> Result<()> {
    let mut components = Path::new(id).components();
    if !id
        .chars()
        .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.'))
        || !matches!(components.next(), Some(Component::Normal(_)))
        || components.next().is_some()
    {
        return Err(anyhow!("invalid style pack asset id {id}"));
    }
    let dir = asset_root.join(id);
    match fs::remove_dir_all(&dir) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error)
            .with_context(|| format!("remove style pack assets failed: {}", dir.display())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::settings::{edit_style_settings, SettingsWriter};
    use crate::types::PreferencesSnapshot;
    use parking_lot::MutexGuard;

    const CUSTOM_ID: &str = "custom.fixture";

    fn fixture() -> (tempfile::TempDir, StylePackStore) {
        let dir = tempfile::tempdir().expect("temporary style pack directory");
        let asset_root = dir.path().join(STYLE_PACK_ASSETS_DIR);
        let custom_assets = asset_root.join(CUSTOM_ID);
        fs::create_dir_all(&custom_assets).expect("create fixture assets");
        let icon_path = custom_assets.join("icon.png");
        fs::write(&icon_path, b"accepted fixture icon").expect("write fixture icon");
        let mut packs = builtin_style_packs();
        for pack in &mut packs {
            pack.enabled = false;
        }
        packs
            .iter_mut()
            .find(|pack| pack.id == BUILTIN_STYLE_PACK_LIGHT_ID)
            .expect("builtin light pack")
            .prompt = "accepted custom builtin prompt".into();
        packs.push(StylePack {
            id: CUSTOM_ID.into(),
            name: "Fixture".into(),
            prompt: "accepted fixture prompt".into(),
            kind: StylePackKind::Custom,
            enabled: true,
            icon_path: Some(icon_path.to_string_lossy().into_owned()),
            ..StylePack::default()
        });
        let path = dir.path().join(STYLE_PACKS_FILE);
        write_style_packs_file(&path, &packs).expect("persist accepted fixture");
        let store = StylePackStore {
            path,
            asset_root,
            state: Mutex::new(packs),
        };
        (dir, store)
    }

    fn persisted_packs(store: &StylePackStore) -> Vec<StylePack> {
        serde_json::from_slice(&fs::read(&store.path).expect("read style packs"))
            .expect("decode style packs")
    }

    // An occupied target directory makes the real atomic rename fail on both platforms.
    // Keep the previously accepted file beside it so the test can restore and compare it.
    fn block_writes(store: &StylePackStore) -> PathBuf {
        let accepted_path = store.path.with_extension("accepted.json");
        fs::rename(&store.path, &accepted_path).expect("retain accepted style packs");
        fs::create_dir(&store.path).expect("occupy style pack write target");
        accepted_path
    }

    fn unblock_writes(store: &StylePackStore, accepted_path: &Path) {
        fs::remove_dir(&store.path).expect("remove write blocker");
        fs::rename(accepted_path, &store.path).expect("restore accepted style pack file");
    }

    fn archive_for_fixture(store: &StylePackStore, dir: &Path) -> PathBuf {
        let archive_path = dir.join("fixture.stylepack.zip");
        store
            .export_to_zip(CUSTOM_ID, &archive_path)
            .expect("export fixture archive");
        archive_path
    }

    struct StyleSettingsWriter<'a> {
        packs: &'a StylePackStore,
        prefs_path: PathBuf,
        commit: Mutex<()>,
        accepted: Mutex<PreferencesSnapshot>,
        next_write_failure: Mutex<Option<Box<dyn FnOnce() + 'a>>>,
        published: Mutex<Vec<UserPreferences>>,
    }

    impl<'a> StyleSettingsWriter<'a> {
        fn new(packs: &'a StylePackStore) -> Self {
            let mut prefs = UserPreferences {
                active_style_pack_id: CUSTOM_ID.into(),
                ..UserPreferences::default()
            };
            sync_style_pack_preferences(&mut prefs, &packs.snapshot());
            let prefs_path = packs.path.with_file_name("preferences.json");
            atomic_write(&prefs_path, &serde_json::to_vec_pretty(&prefs).unwrap())
                .expect("persist accepted test preferences");
            Self {
                packs,
                prefs_path,
                commit: Mutex::new(()),
                accepted: Mutex::new(PreferencesSnapshot { prefs, revision: 0 }),
                next_write_failure: Mutex::new(None),
                published: Mutex::new(Vec::new()),
            }
        }

        fn fail_preferences_once(&self, inject: impl FnOnce() + 'a) {
            *self.next_write_failure.lock() = Some(Box::new(inject));
        }

        fn persisted_settings(&self) -> UserPreferences {
            serde_json::from_slice(&fs::read(&self.prefs_path).unwrap()).unwrap()
        }
    }

    impl SettingsWriter for StyleSettingsWriter<'_> {
        fn lock_settings(&self) -> MutexGuard<'_, ()> {
            self.commit.lock()
        }
        fn read_snapshot(&self) -> PreferencesSnapshot {
            self.accepted.lock().clone()
        }
        fn normalize_settings(&self, prefs: &mut UserPreferences) -> Result<(), String> {
            sync_style_pack_preferences(prefs, &self.packs.snapshot());
            Ok(())
        }
        fn write_settings(&self, prefs: UserPreferences) -> Result<(), String> {
            let failure = self.next_write_failure.lock().take();
            if let Some(inject) = failure {
                inject();
                return Err("injected preferences write failure".into());
            }
            let bytes = serde_json::to_vec_pretty(&prefs).map_err(|error| error.to_string())?;
            atomic_write(&self.prefs_path, &bytes).map_err(|error| error.to_string())?;
            let mut accepted = self.accepted.lock();
            accepted.prefs = prefs;
            accepted.revision += 1;
            Ok(())
        }
        fn sync_active_providers(&self, _asr: &str, _llm: &str) -> Result<(), String> {
            Ok(())
        }
        fn refresh_dictation_hotkey(&self) {}
        fn refresh_qa_hotkey(&self) {}
        fn refresh_combo_hotkey(&self) {}
        fn refresh_translation_hotkey(&self) -> Result<(), String> {
            Ok(())
        }
        fn publish_settings(&self, prefs: &UserPreferences) {
            self.published.lock().push(prefs.clone());
        }
    }

    struct GatedStyleSettingsWriter<'a> {
        packs: &'a StylePackStore,
        prefs: &'a PreferencesStore,
        tentative_ready: std::sync::mpsc::Sender<()>,
        fail_write: std::sync::mpsc::Receiver<()>,
    }

    impl SettingsWriter for GatedStyleSettingsWriter<'_> {
        fn lock_settings(&self) -> MutexGuard<'_, ()> {
            self.prefs.lock_updates()
        }
        fn read_snapshot(&self) -> PreferencesSnapshot {
            self.prefs.snapshot()
        }
        fn normalize_settings(&self, prefs: &mut UserPreferences) -> Result<(), String> {
            sync_style_pack_preferences(prefs, &self.packs.snapshot());
            Ok(())
        }
        fn write_settings(&self, _prefs: UserPreferences) -> Result<(), String> {
            self.tentative_ready.send(()).unwrap();
            self.fail_write
                .recv_timeout(std::time::Duration::from_secs(5))
                .expect("allow preference failure after checking the concurrent reader");
            Err("injected preferences write failure".into())
        }
        fn sync_active_providers(&self, _asr: &str, _llm: &str) -> Result<(), String> {
            Ok(())
        }
        fn refresh_dictation_hotkey(&self) {}
        fn refresh_qa_hotkey(&self) {}
        fn refresh_combo_hotkey(&self) {}
        fn refresh_translation_hotkey(&self) -> Result<(), String> {
            Ok(())
        }
        fn publish_settings(&self, _prefs: &UserPreferences) {}
    }

    fn assert_active_snapshot_waits_for_compensation(delete_active: bool) {
        use std::sync::mpsc::{self, RecvTimeoutError};
        use std::time::Duration;

        let (_dir, store) = fixture();
        let mut accepted_packs = store.snapshot();
        let active_id = if delete_active {
            accepted_packs
                .iter_mut()
                .find(|pack| pack.id == CUSTOM_ID)
                .unwrap()
                .base_mode = PolishMode::Formal;
            CUSTOM_ID
        } else {
            for pack in &mut accepted_packs {
                pack.enabled = pack.id == BUILTIN_STYLE_PACK_LIGHT_ID;
            }
            BUILTIN_STYLE_PACK_LIGHT_ID
        };
        store.restore(accepted_packs.clone()).unwrap();
        let mut accepted_prefs = UserPreferences {
            active_style_pack_id: active_id.into(),
            ..UserPreferences::default()
        };
        sync_style_pack_preferences(&mut accepted_prefs, &accepted_packs);
        let prefs = PreferencesStore::for_test(
            store.path.with_file_name("preferences.json"),
            accepted_prefs.clone(),
        );
        prefs.write(accepted_prefs.clone()).unwrap();
        let accepted_pack = store.get(active_id).unwrap();
        let (tentative_tx, tentative_rx) = mpsc::channel();
        let (fail_tx, fail_rx) = mpsc::channel();
        let (reader_started_tx, reader_started_rx) = mpsc::channel();
        let (snapshot_tx, snapshot_rx) = mpsc::channel();

        std::thread::scope(|scope| {
            let store_ref = &store;
            let prefs_ref = &prefs;
            let commit = scope.spawn(move || {
                let writer = GatedStyleSettingsWriter {
                    packs: store_ref,
                    prefs: prefs_ref,
                    tentative_ready: tentative_tx,
                    fail_write: fail_rx,
                };
                edit_style_settings(&writer, store_ref, |active| {
                    if delete_active {
                        store_ref
                            .remove_custom(CUSTOM_ID)
                            .map_err(|error| error.to_string())?;
                        *active = BUILTIN_STYLE_PACK_LIGHT_ID.into();
                    } else {
                        let mut pack = store_ref
                            .get(BUILTIN_STYLE_PACK_LIGHT_ID)
                            .map_err(|error| error.to_string())?;
                        pack.prompt = "tentative prompt that must never reach runtime".into();
                        store_ref.upsert(pack).map_err(|error| error.to_string())?;
                    }
                    Ok(())
                })
            });
            tentative_rx
                .recv_timeout(Duration::from_secs(5))
                .expect("tentative pack state is published before the preference write");
            assert_ne!(store.snapshot(), accepted_packs);
            let reader = scope.spawn(move || {
                // Accepted preferences remain independently readable while the
                // operation gate blocks the combined runtime snapshot.
                let _ = prefs_ref.get();
                reader_started_tx.send(()).unwrap();
                snapshot_tx
                    .send(store_ref.active_snapshot(prefs_ref))
                    .unwrap();
            });
            reader_started_rx
                .recv_timeout(Duration::from_secs(5))
                .expect("concurrent snapshot reader started");
            let while_pending = snapshot_rx.recv_timeout(Duration::from_millis(50));
            // Release the writer before asserting so a failure cannot strand
            // the scoped reader behind a held operation gate.
            fail_tx.send(()).unwrap();
            assert!(matches!(while_pending, Err(RecvTimeoutError::Timeout)));
            assert!(commit
                .join()
                .unwrap()
                .unwrap_err()
                .contains("injected preferences write failure"));
            let (actual_prefs, actual_pack) = snapshot_rx
                .recv_timeout(Duration::from_secs(5))
                .expect("snapshot returns after compensation releases the gate");
            assert_eq!(actual_prefs, accepted_prefs);
            assert_eq!(actual_pack.unwrap(), accepted_pack);
            assert_eq!(store.snapshot(), accepted_packs);
            assert_eq!(persisted_packs(&store), accepted_packs);
            reader.join().unwrap();
        });
    }

    #[test]
    fn active_snapshot_waits_for_tentative_prompt_compensation() {
        assert_active_snapshot_waits_for_compensation(false);
    }

    #[test]
    fn active_snapshot_waits_for_deleted_active_pack_compensation() {
        assert_active_snapshot_waits_for_compensation(true);
    }

    #[test]
    fn preferences_write_failure_restores_saved_pack_metadata() {
        let (_dir, store) = fixture();
        let writer = StyleSettingsWriter::new(&store);
        let before_packs = store.snapshot();
        let before_prefs = writer.read_snapshot();
        writer.fail_preferences_once(|| {});

        let result = edit_style_settings(&writer, &store, |_| {
            let mut pack = store
                .get(BUILTIN_STYLE_PACK_LIGHT_ID)
                .map_err(|error| error.to_string())?;
            pack.prompt = "rejected builtin prompt".into();
            store.upsert(pack).map_err(|error| error.to_string())
        });

        assert!(result
            .unwrap_err()
            .contains("injected preferences write failure"));
        assert_eq!(store.snapshot(), before_packs);
        assert_eq!(persisted_packs(&store), before_packs);
        assert_eq!(writer.read_settings(), before_prefs.prefs);
        assert_eq!(writer.read_snapshot().revision, before_prefs.revision);
        assert_eq!(writer.persisted_settings(), before_prefs.prefs);
        assert_eq!(writer.published.lock().last(), Some(&before_prefs.prefs));
    }

    #[test]
    fn preferences_write_failure_restores_deleted_pack_and_retains_its_assets() {
        let (_dir, store) = fixture();
        let writer = StyleSettingsWriter::new(&store);
        let before_packs = store.snapshot();
        let before_prefs = writer.read_snapshot();
        writer.fail_preferences_once(|| {});

        let result = edit_style_settings(&writer, &store, |active| {
            store
                .remove_custom(CUSTOM_ID)
                .map_err(|error| error.to_string())?;
            *active = BUILTIN_STYLE_PACK_LIGHT_ID.into();
            Ok(())
        });

        assert!(result
            .unwrap_err()
            .contains("injected preferences write failure"));
        assert_eq!(store.snapshot(), before_packs);
        assert_eq!(persisted_packs(&store), before_packs);
        assert_eq!(writer.read_settings(), before_prefs.prefs);
        assert_eq!(writer.read_snapshot().revision, before_prefs.revision);
        assert_eq!(writer.persisted_settings(), before_prefs.prefs);
        assert_eq!(
            fs::read(store.asset_root.join(CUSTOM_ID).join("icon.png")).unwrap(),
            b"accepted fixture icon"
        );
        assert_eq!(writer.published.lock().last(), Some(&before_prefs.prefs));
    }

    #[test]
    fn preferences_write_failure_compensates_import_and_cleans_only_its_assets() {
        let (dir, store) = fixture();
        let archive_path = archive_for_fixture(&store, dir.path());
        let writer = StyleSettingsWriter::new(&store);
        let before_packs = store.snapshot();
        let before_prefs = writer.read_snapshot();
        writer.fail_preferences_once(|| {});

        let result = edit_style_settings(&writer, &store, |active| {
            let imported = store
                .import_from_zip(&archive_path)
                .map_err(|error| error.to_string())?;
            *active = imported.id.clone();
            Ok(imported)
        });

        assert!(result
            .unwrap_err()
            .contains("injected preferences write failure"));
        assert_eq!(store.snapshot(), before_packs);
        assert_eq!(persisted_packs(&store), before_packs);
        assert_eq!(writer.read_settings(), before_prefs.prefs);
        assert_eq!(writer.read_snapshot().revision, before_prefs.revision);
        assert_eq!(writer.persisted_settings(), before_prefs.prefs);
        assert!(!store.asset_root.join("custom.fixture-2").exists());
        assert_eq!(
            fs::read(store.asset_root.join(CUSTOM_ID).join("icon.png")).unwrap(),
            b"accepted fixture icon"
        );
    }

    #[test]
    fn failed_pack_compensation_reports_failure_and_reconciles_actual_preferences() {
        let (_dir, store) = fixture();
        let blocked_pack_file = Mutex::new(None);
        let writer = StyleSettingsWriter::new(&store);
        let before_prefs = writer.read_settings();
        writer.fail_preferences_once(|| {
            *blocked_pack_file.lock() = Some(block_writes(&store));
        });

        let result = edit_style_settings(&writer, &store, |active| {
            store
                .remove_custom(CUSTOM_ID)
                .map_err(|error| error.to_string())?;
            *active = BUILTIN_STYLE_PACK_LIGHT_ID.into();
            Ok(())
        });

        let error = result.unwrap_err();
        assert!(error.contains("injected preferences write failure"));
        assert!(error.contains("failed to restore style packs"));
        let actual_packs = store.snapshot();
        assert!(!actual_packs.iter().any(|pack| pack.id == CUSTOM_ID));
        let mut actual_prefs = before_prefs;
        assert!(sync_style_pack_preferences(
            &mut actual_prefs,
            &actual_packs
        ));
        assert_eq!(
            actual_prefs.active_style_pack_id,
            BUILTIN_STYLE_PACK_LIGHT_ID
        );
        assert_eq!(writer.read_settings(), actual_prefs);
        assert_eq!(writer.persisted_settings(), actual_prefs);
        assert_eq!(writer.read_snapshot().revision, 1);
        assert_eq!(writer.published.lock().last(), Some(&actual_prefs));
        assert!(!store.asset_root.join(CUSTOM_ID).exists());
        unblock_writes(&store, blocked_pack_file.lock().as_ref().unwrap());
        assert_eq!(persisted_packs(&store), actual_packs);
    }

    #[test]
    fn accepted_delete_commits_derived_preferences_and_removes_retired_assets() {
        let (_dir, store) = fixture();
        let writer = StyleSettingsWriter::new(&store);

        let (accepted, ()) = edit_style_settings(&writer, &store, |active| {
            store
                .remove_custom(CUSTOM_ID)
                .map_err(|error| error.to_string())?;
            *active = BUILTIN_STYLE_PACK_LIGHT_ID.into();
            Ok(())
        })
        .unwrap();

        assert_eq!(
            accepted.prefs.active_style_pack_id,
            BUILTIN_STYLE_PACK_LIGHT_ID
        );
        assert_eq!(accepted.prefs, writer.read_settings());
        assert_eq!(accepted.revision, writer.read_snapshot().revision);
        assert_eq!(writer.persisted_settings(), accepted.prefs);
        assert_eq!(store.snapshot(), persisted_packs(&store));
        assert!(store.get(CUSTOM_ID).is_err());
        assert!(store.get(BUILTIN_STYLE_PACK_LIGHT_ID).unwrap().enabled);
        assert!(!store.asset_root.join(CUSTOM_ID).exists());
        assert_eq!(writer.published.lock().last(), Some(&accepted.prefs));
    }

    #[test]
    fn failed_mutations_preserve_accepted_memory_file_and_assets() {
        let mutations: [(&str, fn(&StylePackStore) -> Result<()>); 5] = [
            ("create", |store| {
                store
                    .create_from_template(StylePack {
                        id: "created.fixture".into(),
                        name: "Created fixture".into(),
                        ..StylePack::default()
                    })
                    .map(|_| ())
            }),
            ("upsert", |store| {
                let mut pack = store.get(CUSTOM_ID)?;
                pack.prompt = "changed fixture prompt".into();
                store.upsert(pack).map(|_| ())
            }),
            ("enable", |store| {
                store.set_enabled(CUSTOM_ID, false).map(|_| ())
            }),
            ("reset", |store| {
                store.reset_builtin(BUILTIN_STYLE_PACK_LIGHT_ID).map(|_| ())
            }),
            ("remove", |store| store.remove_custom(CUSTOM_ID)),
        ];

        for (name, mutate) in mutations {
            let (_dir, store) = fixture();
            let before = store.snapshot();
            let accepted_bytes = fs::read(&store.path).expect("read accepted file");
            let accepted_path = block_writes(&store);
            assert!(mutate(&store).is_err(), "{name} must report write failure");
            assert_eq!(
                store.list().unwrap(),
                before,
                "{name} published failed state"
            );
            assert_eq!(fs::read(&accepted_path).unwrap(), accepted_bytes);
            assert_eq!(
                fs::read(store.asset_root.join(CUSTOM_ID).join("icon.png")).unwrap(),
                b"accepted fixture icon"
            );
            unblock_writes(&store, &accepted_path);
            assert_eq!(persisted_packs(&store), before);
        }
    }

    #[test]
    fn successful_mutations_publish_the_persisted_candidate_and_preserve_fallback() {
        let (_dir, store) = fixture();
        let created = store
            .create_from_template(StylePack {
                id: "created.fixture".into(),
                name: "Created fixture".into(),
                ..StylePack::default()
            })
            .unwrap();
        assert_eq!(store.get(&created.id).unwrap(), created);
        assert_eq!(store.snapshot(), persisted_packs(&store));

        let mut updated = store.get(CUSTOM_ID).unwrap();
        updated.prompt = "updated fixture prompt".into();
        let saved = store.upsert(updated).unwrap();
        assert_eq!(store.get(CUSTOM_ID).unwrap(), saved);
        assert_eq!(store.snapshot(), persisted_packs(&store));

        store.set_enabled(&created.id, false).unwrap();
        store.set_enabled(CUSTOM_ID, false).unwrap();
        assert!(store.get(BUILTIN_STYLE_PACK_LIGHT_ID).unwrap().enabled);
        assert_eq!(store.snapshot(), persisted_packs(&store));

        let reset = store.reset_builtin(BUILTIN_STYLE_PACK_LIGHT_ID).unwrap();
        assert_eq!(
            reset.prompt,
            builtin_style_pack_for_mode(PolishMode::Light).prompt
        );
        assert!(reset.enabled);
        assert_eq!(store.snapshot(), persisted_packs(&store));

        store.remove_custom(CUSTOM_ID).unwrap();
        assert!(store.get(CUSTOM_ID).is_err());
        assert_eq!(store.snapshot(), persisted_packs(&store));
    }

    #[test]
    fn removed_assets_remain_available_for_compensation_until_explicit_cleanup() {
        let (_dir, store) = fixture();
        let before = store.snapshot();
        let asset_dir = store.asset_root.join(CUSTOM_ID);
        assert!(store.cleanup_assets(CUSTOM_ID).is_err());
        assert!(asset_dir.join("icon.png").exists());

        store.remove_custom(CUSTOM_ID).unwrap();
        assert!(store.get(CUSTOM_ID).is_err());
        assert!(asset_dir.join("icon.png").exists());
        assert!(store.get(BUILTIN_STYLE_PACK_LIGHT_ID).unwrap().enabled);

        store.restore(before.clone()).unwrap();
        assert_eq!(store.snapshot(), before);
        assert_eq!(persisted_packs(&store), before);
        assert!(asset_dir.join("icon.png").exists());

        store.remove_custom(CUSTOM_ID).unwrap();
        store.cleanup_assets(CUSTOM_ID).unwrap();
        assert!(!asset_dir.exists());
        store.cleanup_assets(CUSTOM_ID).unwrap();
    }

    #[test]
    fn failed_restore_keeps_the_current_accepted_state() {
        let (_dir, store) = fixture();
        let before = store.snapshot();
        let mut changed = store.get(CUSTOM_ID).unwrap();
        changed.prompt = "later accepted prompt".into();
        store.upsert(changed).unwrap();
        let current = store.snapshot();
        let current_bytes = fs::read(&store.path).unwrap();
        let accepted_path = block_writes(&store);

        assert!(store.restore(before.clone()).is_err());
        assert_eq!(store.snapshot(), current);
        assert_eq!(fs::read(&accepted_path).unwrap(), current_bytes);
        unblock_writes(&store, &accepted_path);
        assert_eq!(persisted_packs(&store), current);

        store.restore(before.clone()).unwrap();
        assert_eq!(store.snapshot(), before);
        assert_eq!(persisted_packs(&store), before);
    }

    #[test]
    fn failed_import_discards_new_assets_and_preserves_accepted_packs() {
        let (dir, store) = fixture();
        let archive_path = archive_for_fixture(&store, dir.path());
        let before = store.snapshot();
        let accepted_bytes = fs::read(&store.path).unwrap();
        let accepted_path = block_writes(&store);

        assert!(store.import_from_zip(&archive_path).is_err());
        assert_eq!(store.snapshot(), before);
        assert_eq!(fs::read(&accepted_path).unwrap(), accepted_bytes);
        assert!(!store.asset_root.join("custom.fixture-2").exists());
        assert_eq!(
            fs::read(store.asset_root.join(CUSTOM_ID).join("icon.png")).unwrap(),
            b"accepted fixture icon"
        );
        unblock_writes(&store, &accepted_path);
        assert_eq!(persisted_packs(&store), before);
    }

    #[test]
    fn import_reserves_existing_asset_directories_and_can_be_compensated() {
        let (dir, store) = fixture();
        let archive_path = archive_for_fixture(&store, dir.path());
        let reserved_assets = store.asset_root.join("custom.fixture-2");
        fs::create_dir(&reserved_assets).unwrap();
        fs::write(reserved_assets.join("icon.png"), b"previous assets").unwrap();
        let before = store.snapshot();

        let imported = store.import_from_zip(&archive_path).unwrap();
        assert_eq!(imported.id, "custom.fixture-3");
        assert_eq!(store.get(&imported.id).unwrap(), imported);
        assert_eq!(store.snapshot(), persisted_packs(&store));
        assert_eq!(
            fs::read(imported.icon_path.as_deref().unwrap()).unwrap(),
            b"accepted fixture icon"
        );
        assert_eq!(
            fs::read(reserved_assets.join("icon.png")).unwrap(),
            b"previous assets"
        );

        store.restore(before.clone()).unwrap();
        store.cleanup_assets(&imported.id).unwrap();
        assert_eq!(store.snapshot(), before);
        assert_eq!(persisted_packs(&store), before);
        assert!(!store.asset_root.join(&imported.id).exists());
        assert_eq!(
            fs::read(reserved_assets.join("icon.png")).unwrap(),
            b"previous assets"
        );
    }

    #[test]
    fn failed_import_preserves_preexisting_assets() {
        let (dir, store) = fixture();
        let archive_path = archive_for_fixture(&store, dir.path());
        let reserved_assets = store.asset_root.join("custom.fixture-2");
        fs::create_dir(&reserved_assets).unwrap();
        fs::write(reserved_assets.join("icon.png"), b"previous assets").unwrap();
        let before = store.snapshot();
        let accepted_path = block_writes(&store);

        assert!(store.import_from_zip(&archive_path).is_err());
        assert_eq!(store.snapshot(), before);
        assert!(!store.asset_root.join("custom.fixture-3").exists());
        assert_eq!(
            fs::read(reserved_assets.join("icon.png")).unwrap(),
            b"previous assets"
        );
        unblock_writes(&store, &accepted_path);
        assert_eq!(persisted_packs(&store), before);
    }

    #[test]
    fn cleanup_assets_rejects_paths_outside_a_pack_directory() {
        let (dir, store) = fixture();
        let outside = dir.path().join("outside");
        fs::create_dir(&outside).unwrap();
        fs::write(outside.join("icon.png"), b"unrelated assets").unwrap();

        for id in [
            "",
            ".",
            "..",
            "../outside",
            "nested/pack",
            "nested\\pack",
            "C:pack",
        ] {
            assert!(store.cleanup_assets(id).is_err(), "unsafe asset id {id}");
        }
        assert_eq!(
            fs::read(outside.join("icon.png")).unwrap(),
            b"unrelated assets"
        );
        assert!(store.asset_root.join(CUSTOM_ID).join("icon.png").exists());
    }

    #[test]
    fn sync_style_pack_preferences_uses_builtin_store_prompts_as_source_of_truth() {
        let mut prefs = crate::types::UserPreferences {
            style_system_prompts: crate::types::StyleSystemPrompts {
                raw: "stale raw".into(),
                light: "stale light".into(),
                structured: "stale structured".into(),
                formal: "stale formal".into(),
            },
            custom_style_prompts: CustomStylePrompts {
                raw: String::new(),
                light: "legacy extra instruction".into(),
                structured: String::new(),
                formal: String::new(),
            },
            ..Default::default()
        };
        let mut packs = builtin_style_packs();
        let light = packs
            .iter_mut()
            .find(|pack| pack.id == "builtin.light")
            .expect("builtin light pack");
        light.prompt = "fresh light prompt from store".into();

        assert!(sync_style_pack_preferences(&mut prefs, &packs));
        assert_eq!(prefs.style_system_prompts.raw, packs[0].prompt);
        assert_eq!(
            prefs.style_system_prompts.light,
            "fresh light prompt from store"
        );
        assert_eq!(prefs.style_system_prompts.structured, packs[2].prompt);
        assert_eq!(prefs.style_system_prompts.formal, packs[3].prompt);
        assert_eq!(prefs.custom_style_prompts, CustomStylePrompts::default());
    }
}
