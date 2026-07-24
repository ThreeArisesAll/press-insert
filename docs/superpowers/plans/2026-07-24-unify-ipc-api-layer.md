# Unify IPC API Layer — Implementation Plan

> **For agentic workers:** Execute task-by-task. Steps use checkbox (`- [ ]`) syntax. Verify at each gate.

**Goal:** Collapse the two parallel IPC access layers (`src/api/` + `src/lib/ipc.ts`) and scattered component-level `invoke` calls into a single `src/api/` contract layer, fix the broken guardrail, and remove dead IPC surface.

**Architecture:** `src/api/` becomes the only IPC entry. `invokeOrMock` sinks to `src/api/_invoke.ts`; mock data centralizes in `src/api/_mocks.ts`; wrapper functions live in per-domain files; `api/index.ts` re-exports the union. The guardrail `check-api-layer.mjs` is repaired and wired into `pretauri:build` + `lint-staged` so the single-layer invariant cannot regress.

**Tech Stack:** TypeScript, Tauri 2 (`@tauri-apps/api/core`), Vitest, Rust (cargo).

## Global Constraints

- Preserve runtime behavior exactly: no command-name, argument-shape, or mock-return changes.
- `lib/` and `api/` are sibling dirs under `src/`; therefore `../lib/ipc` → `../api` preserves relative depth in every importer (mechanical string replace).
- Verification gates (run after each task): `npx tsc --noEmit`, `npm run test:run`, `node scripts/check-api-layer.mjs`. Rust task adds `cargo check --manifest-path src-tauri/Cargo.toml`.
- AGENTS.md "zero-caller ban": no new module/function without a business caller.

## File Structure

**Create:**

- `src/api/_invoke.ts` — `checkTauriInternals`, `isTauri`, `invokeOrMock` primitive.
- `src/api/_mocks.ts` — all mock data moved verbatim from `src/lib/ipc.ts` (mockSettings, mockStylePacks, mock\* fixtures, helpers).
- `src/api/dictation.ts` — start/stop/cancel_dictation, handle_window_hotkey_event, repolish.
- `src/api/stylePacks.ts` — list/save/create/preview/set_active/set_enabled/reset/delete/import/export style packs, set_default_polish_mode, set_style_enabled.
- `src/api/dictionary.ts` — vocab + correction rules + vocab presets.
- `src/api/history.ts` — list/delete/clear history, read_audio_recording.
- `src/api/hotkeys.ts` — validate/set shortcut_binding, dictation/translation/combo hotkey.
- `src/api/qa.ts` — get_qa_hotkey_label, set_qa_hotkey, qa_window_dismiss/pin.
- `src/api/permissions.ts` — accessibility/microphone check/request, open_system_settings.
- `src/api/providers.ts` — validate_provider_credentials, list_provider_models.
- `src/api/credentials.ts` — get_credentials, read/set_credential, set_active_asr/llm_provider.
- `src/api/preferences.ts` — get_settings, set_settings, get_default_style_system_prompts (the settings-object commands; distinct from kv `settings.ts`).
- `src/api/misc.ts` — check_network, get_hotkey_status/capability, get_windows_ime_status, list/start/stop_microphone devices & level, get_video_extension_config.
- `src/api/languages.ts` — get_supported_language_variants.
- `src/api/system.ts` — open_external (shell), open_in_system, probe_video_codec, generate_video_thumbnail, autostart enable/disable, check_storekit_entitlement (the stray plugin/uncalled-registered commands consolidated).

**Modify:**

- `src/api/contents.ts` — add `updateContent`, `updateContentRapidId`, `saveContentFilePath`, `checkFileExists`, `getFileInfo`, `readContentFileDataUrl`, `captureAndSaveUrlThumbnail` (absorb scattered direct invokes).
- `src/api/window.ts` — add `getWindowBehavior`.
- `src/api/index.ts` — re-export the union of all domain files.
- `scripts/check-api-layer.mjs` — fix regex + skip comments + (already) exempt `src/api`, `src/tests`.
- `package.json` — wire `check:api-layer` into `pretauri:build*` and `lint-staged`.
- ~27 importer files — `lib/ipc` → `api` in import path.
- ~16 direct-invoke files — replace bare `invoke<T>("cmd",…)` with api wrapper imports.
- `src-tauri/src/main.rs` — remove dead command registrations (Step 3).
- `src-tauri/src/window/commands.rs`, `database` modules — remove dead `#[tauri::command]` fns if safe (keep internal helpers).

**Delete:**

- `src/lib/ipc.ts` (after all importers migrated).

---

## Step 2 — Repair & enforce the guardrail (do first)

### Task 2.1: Fix `check-api-layer.mjs`

**Files:** Modify `scripts/check-api-layer.mjs`

- [ ] **2.1.1** Replace the regex so it matches both `invoke(` and `invoke<T>(`:
      `const INVOKE_RE = /\binvoke(?:<[^>]+>)?\s*\(/;`
- [ ] **2.1.2** Skip comment lines: before testing a line, compute `const stripped = lines[i].trim();` and `continue` if it starts with `//`, `*`, or `/*`. (Eliminates the `errors.ts:40` JSDoc false positive.)
- [ ] **2.1.3** Keep exemptions `src/api`, `src/tests`.

### Task 2.2: Wire the check into the build/lint pipeline

**Files:** Modify `package.json`

- [ ] **2.2.1** Add `check:api-layer` to the three `pretauri:build*` hooks (mac/win/generic) alongside `i18n:check`.
- [ ] **2.2.2** Add `"*.{ts,tsx}": ["node scripts/check-api-layer.mjs", "prettier --write"]` to `lint-staged` (prepend the check before prettier).

### Task 2.3: Verify guardrail (expect failures pre-migration)

- [ ] **2.3.1** Run `node scripts/check-api-layer.mjs` → expect it now reports the ~16 generic-form direct invokes + autostart + storekit. (Confirms the fix catches what the old regex missed.)
- [ ] **2.3.2** Run `npx tsc --noEmit` → must stay green (script edit only).

---

## Step 1 — Consolidate into a single API layer

### Task 1.1: Create the invoke primitive + mock data

**Files:** Create `src/api/_invoke.ts`, `src/api/_mocks.ts`

- [ ] **1.1.1** `_invoke.ts`: move `checkTauriInternals` (from `utils/tauriEnvironment.ts`), `isTauri`, `invokeOrMock` verbatim. Re-export `isTauri`.
- [ ] **1.1.2** `_mocks.ts`: move ALL mock state + helpers from `ipc.ts` verbatim (mockSettings, mockStylePacks, mockBuiltinExamples, makeMockStylePack, createBuiltinStylePacks, clone\*, composeMockStylePackRuntimeDiagnostics, syncMockSettingsFromStylePacks, mock fixtures). Export what domain files need.
- [ ] **1.1.3** Keep `src/utils/tauriEnvironment.ts` re-exporting `checkTauriInternals` from `../api/_invoke` to avoid breaking any direct importer (grep first).

### Task 1.2: Create per-domain wrapper files

**Files:** Create the 15 domain files listed above.

- [ ] **1.2.1** For each domain file: copy the corresponding wrapper functions from `ipc.ts` verbatim (same command strings, same arg shapes, same mock callbacks now imported from `_mocks.ts`). Add the new wrappers for scattered commands using the arg shapes already in use (e.g. `updateContent` → `invoke("update_content", { input })`, `checkFileExists` → `invoke("check_file_exists", { input: { file_path } })`).
- [ ] **1.2.2** `system.ts`: add `openExternal`, `openInSystem`, `probeVideoCodec`, `generateVideoThumbnail` (from ipc.ts), plus new `setAutostartEnabled(next)` (wraps `invoke("plugin:autostart|" + (next?"enable":"disable"))`) and `checkStorekitEntitlement()` (wraps `invoke("check_storekit_entitlement_command")`).
- [ ] **1.2.3** Audit `Capsule.tsx` / `CreateContentButton.tsx` `invokeOrMock` direct usage; if they call a specific command, add a domain wrapper and use it; otherwise import `invokeOrMock` from `../api`.

### Task 1.3: Wire index.ts

**Files:** Modify `src/api/index.ts`

- [ ] **1.3.1** Re-export every domain file's public surface + `isTauri` (+ `invokeOrMock` if any consumer still needs it). Re-export the shared interfaces (`NetworkCheckResult`, `VideoProbeWarnings`, …).

### Task 1.4: Migrate importers off `lib/ipc`

**Files:** ~27 files (see grep list).

- [ ] **1.4.1** In each importer, replace the import path `lib/ipc` → `api` (same `..` count). Named imports unchanged. Covers QaPanel, Onboarding, UrlPreview, VideoPreview, \*PreviewDialog, ContentPreviewCard, contentInputBuilder, Vocab, MacosPermissions, RecordingInputOutput, SettingsCenterModal, Microphone, Autostart, History, CredentialField, StylePacks, Providers, ProviderTools, Overview, useOnboarding, Capsule, ShortcutRecorder, CreateContentButton, AudioCue, HotkeySettingsContext, contentInputBuilder.test.
- [ ] **1.4.2** For `Autostart.tsx`: replace the direct `invoke("plugin:autostart|…")` with `setAutostartEnabled` from `../api`.
- [ ] **1.4.3** For `useLicenseStore.ts`: replace `invoke("check_storekit_entitlement_command")` with `checkStorekitEntitlement` from `../api`.

### Task 1.5: Migrate scattered direct `invoke` calls

**Files:** ~16 files (contentFile, FilePreviewRouter, useFileInfo, ImagePreview, ContentList, RapidIdInlineEditor, UrlPreview, useEditContentForm, ImagePreviewDialog, FilePreviewDialog, ContentPreviewCard, useDataLoader, useWindowBehaviorSync, LanguageVariants, SearchResultsList).

- [ ] **1.5.1** Replace each bare `invoke<T>("cmd", { input: {...} })` with the matching api wrapper import. Remove now-unused `import { invoke } from "@tauri-apps/api/core"`.

### Task 1.6: Delete `lib/ipc.ts`

- [ ] **1.6.1** `grep -r "lib/ipc" src` → must be empty. Then delete `src/lib/ipc.ts`.
- [ ] **1.6.2** If `src/lib/` becomes empty, leave the dir or remove per repo convention.

### Task 1.7: Verify Step 1

- [ ] **1.7.1** `npx tsc --noEmit` → green.
- [ ] **1.7.2** `npm run test:run` → existing tests green (fix the one `contentInputBuilder.test.ts` import path if needed).
- [ ] **1.7.3** `node scripts/check-api-layer.mjs` → ✅ zero direct invoke outside `src/api/`, `src/tests/`. (This is the single-layer invariant.)

---

## Step 3 — Remove dead IPC surface

### Task 3.1: Remove dead command registrations + fns

**Files:** `src-tauri/src/main.rs`, `src-tauri/src/database/*`, `src-tauri/src/window/commands.rs`

- [ ] **3.1.1** Confirm zero callers (already grep-verified on frontend; also grep Rust for `invoke("…")` of these): `reset_database`, `get_content` (single), `update_content_position` (single), `show_main_window`/`hide_main_window` (commands, not internal helpers), `inject_hotkey_click_for_dev`.
- [ ] **3.1.2** Remove their lines from `invoke_handler!` in `main.rs`.
- [ ] **3.1.3** Remove the `#[tauri::command]` fn definitions if they are not called elsewhere in Rust. **Keep** internal helpers `hide_main_window` / `show_main_window_full` (used by tray/single-instance). `inject_hotkey_click_for_dev` is `#[cfg(debug_assertions)]`; remove only if truly uncalled (grep dev usages).

### Task 3.2: Verify Rust

- [ ] **3.2.1** `cargo check --manifest-path src-tauri/Cargo.toml` → green.
- [ ] **3.2.2** `cargo test --manifest-path src-tauri/Cargo.toml` → green (or note pre-existing failures).

---

## Self-Review

- **Spec coverage:** F1 (two layers) → Step 1; F2 (guardrail) → Step 2; F3 (scattered invoke) → Step 1.5; F4 (dead surface) → Step 3; F5 (arg-shape drift) → preserved/normalized by single layer. ✔
- **Type consistency:** wrapper signatures copied verbatim from `ipc.ts`; new wrappers reuse the arg shapes already present in the scattered call sites. No invented names.
- **No placeholders:** every task lists exact files; verification commands are concrete.
