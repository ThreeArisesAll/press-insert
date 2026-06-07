# Press Insert — Architecture

Desktop application for managing and quickly inserting text snippets, templates, and media content. Built with Tauri (Rust backend + React/TypeScript frontend).

## Project Structure

```
src/           React + TypeScript frontend (components, hooks, store, api, utils, types)
src-tauri/     Rust backend (database, clipboard, shortcut, window, etc.)
www/           Standalone website & payment site
docs/          Product documentation
dist/          Build output
```

---

## Frontend Architecture (`src/`)

### Store Layer (Zustand v5)

所有 store 基于 zustand v5 + `persist` 中间件。选择器返回对象时**必须**用 `useShallow` 包裹，否则会导致无限渲染循环（页面白屏），详见 AGENTS.md / CLAUDE.md「关键规则」。

```typescript
import { useShallow } from "zustand/react/shallow";
useStore(useShallow((state) => ({ a: state.a, b: state.b })));
```

| Store                      | Responsibility                                             |
| -------------------------- | ---------------------------------------------------------- |
| `useAppStore.ts`           | Legacy facade (deprecated), 16 fields                      |
| `useLibraryStore.ts`       | Library CRUD (libraries, selectedLibraryId)                |
| `useContentDataStore.ts`   | Content data (contents, selectedContentId, focusContentId) |
| `useContentUiStore.ts`     | Content UI state (sort, move, loading)                     |
| `useUiPreferencesStore.ts` | Theme, sound, tooltip, window behavior, sort preferences   |
| `useInputModeStore.ts`     | Input mode, buffer, locate mode                            |
| `useLicenseStore.ts`       | License, isPro                                             |
| `useModalStore.ts`         | Modal open/close state, external dialog registration       |
| `useSettingsStore.ts`      | Settings panel state                                       |

### Component Layer

| Component                 | Role                                                           |
| ------------------------- | -------------------------------------------------------------- |
| `App.tsx`                 | Orchestration layer (store selectors + handlers + data flow)   |
| `AppShell.tsx`            | Pure presentation component (layout rendering)                 |
| `AppShortcuts.tsx`        | Headless side-effect component (keyboard shortcuts)            |
| `components/ContentList/` | Content list with virtualized rendering                        |
| `components/modals/`      | Modal dialogs (Create/Edit/Delete content, library management) |
| `components/AiActions/`   | AI-powered content actions                                     |
| `components/settings/`    | Settings panel sections                                        |

### Hooks Layer

| Hook                               | Responsibility                            |
| ---------------------------------- | ----------------------------------------- |
| `useComboInsert.ts`                | Combo insert mode (numeric key selection) |
| `useQuickInsert.ts`                | Quick insert mode (single key)            |
| `useGlobalAppShortcuts.ts`         | Global keyboard shortcuts                 |
| `useExternalDialogRegistration.ts` | Modal shortcut management                 |
| `useAppInitialization.ts`          | App startup data loading                  |
| `useDataLoader.ts`                 | Data refresh logic                        |
| `useLibraryRefresh.ts`             | Library sync                              |

### Utility Layer

| Utility                               | Responsibility                 |
| ------------------------------------- | ------------------------------ |
| `utils/safeInvoke.ts`                 | Type-safe Tauri invoke wrapper |
| `utils/contentPlacement.ts`           | Content insertion logic        |
| `utils/moveSelection.ts`              | Selection navigation helpers   |
| `utils/starToggle.ts`                 | Star/favorite toggle           |
| `utils/rapidIdBuffer.ts`              | Rapid ID input buffering       |
| `utils/directInsertTemplateBridge.ts` | Template variable resolution   |

---

## Backend Architecture (`src-tauri/`)

### Core Modules

#### `database/` — SQLite Database Layer

Split into `mod.rs` + submodules:

| File                     | Responsibility                         |
| ------------------------ | -------------------------------------- |
| `db.rs`                  | Database struct, connection management |
| `commands.rs`            | 30 Tauri commands (thin proxies)       |
| `models.rs`              | Data model structs                     |
| `content_type.rs`        | ContentType enum                       |
| `validation.rs`          | Input validation                       |
| `constants.rs`           | Database constants                     |
| `error.rs`               | LibraryError type                      |
| `bootstrap.rs`           | Database initialization & migration    |
| `content_repository.rs`  | Content CRUD operations                |
| `library_repository.rs`  | Library CRUD operations                |
| `license_repository.rs`  | License persistence                    |
| `media_store.rs`         | Media file storage                     |
| `settings_repository.rs` | Key-value settings                     |
| `tests.rs`               | 59 unit tests                          |

#### `data_exchange/` — Import/Export

| File           | Responsibility                   |
| -------------- | -------------------------------- |
| `commands.rs`  | 4 Tauri commands                 |
| `types.rs`     | Serialization models             |
| `helpers.rs`   | File hash, lock, parse utilities |
| `constants.rs` | Import/export limits             |
| `tests.rs`     | 37 unit tests                    |
| `import/`      | ZIP import logic                 |
| `export/`      | ZIP export logic                 |

#### `clipboard/` — Clipboard Monitoring & Management

| File          | Responsibility                                                      |
| ------------- | ------------------------------------------------------------------- |
| `manager.rs`  | Clipboard change detection, content dedup                           |
| `pi_trigger/` | Platform-specific paste trigger (`unix_impl.rs`, `windows_impl.rs`) |

#### Other Modules

| Module                  | Responsibility                                      |
| ----------------------- | --------------------------------------------------- |
| `screenshot/mod.rs`     | SSRF protection, URL validation                     |
| `screenshot/webview.rs` | Screenshot capture via webview                      |
| `shortcut/`             | Global keyboard shortcut registration               |
| `window/`               | Window management (behavior modes, geometry, focus) |
| `tray.rs`               | System tray icon & menu                             |
| `ai_config.rs`          | AI provider configuration & secret management       |
| `file_utils.rs`         | Image/video/audio extension handling, compression   |
| `machine_id.rs`         | Hardware fingerprinting for licensing               |
| `secure_storage.rs`     | OS keyring integration (SecretStore trait)          |
| `license.rs`            | License validation (online + offline)               |
| `autostart.rs`          | Auto-start on login                                 |
| `template.rs`           | Template variable resolution                        |

### Module Dependency Graph

```mermaid
graph TD
    subgraph Database
        DB[database::db]
        CMD[database::commands]
        CR[database::content_repository]
        LR[database::library_repository]
        LICR[database::license_repository]
        MS[database::media_store]
        SR[database::settings_repository]
        BOOT[database::bootstrap]
        VAL[database::validation]
        ERR[database::error]
        MDL[database::models]
        CT[database::content_type]
    end

    subgraph DataExchange
        DXC[data_exchange::commands]
        DXT[data_exchange::types]
        DXH[data_exchange::helpers]
        IMP[data_exchange::import]
        EXP[data_exchange::export]
    end

    subgraph Clipboard
        CM[clipboard::manager]
        PIT[clipboard::pi_trigger]
    end

    subgraph Screenshot
        SS[screenshot::mod]
        SW[screenshot::webview]
    end

    subgraph Other
        SH[shortcut]
        WIN[window]
        TRAY[tray]
        AI[ai_config]
        FU[file_utils]
        MID[machine_id]
        SEC[secure_storage]
        LIC[license]
        AUTO[autostart]
        TPL[template]
    end

    %% Database internal
    CMD --> DB
    CMD --> CR
    CMD --> LR
    CMD --> LICR
    CMD --> MS
    CMD --> SR
    CR --> DB
    LR --> DB
    LICR --> DB
    MS --> DB
    SR --> DB
    CR --> MDL
    LR --> MDL
    CR --> CT
    CR --> VAL
    LR --> VAL
    CR --> ERR
    LR --> ERR
    LICR --> ERR
    BOOT --> DB

    %% DataExchange depends on Database
    DXC --> DB
    IMP --> DB
    EXP --> DB
    IMP --> MS
    EXP --> MS
    IMP --> DXH
    EXP --> DXH
    IMP --> DXT
    EXP --> DXT

    %% Clipboard depends on Database
    CM --> DB
    CM --> CR
    PIT --> CM

    %% Screenshot depends on file_utils
    SS --> SW
    SS --> FU

    %% AI config depends on secure_storage + Database
    AI --> SEC
    AI --> SR

    %% License depends on Database + machine_id + secure_storage
    LIC --> LICR
    LIC --> MID
    LIC --> SEC

    %% Window depends on Database
    WIN --> SR

    %% Tray depends on Window
    TRAY --> WIN

    %% Template depends on Database
    TPL --> CR
```

---

## Key Data Flows

### 1. Content Insert Flow

User triggers shortcut → `pi_trigger` simulates paste → content from database → clipboard → paste into active app.

```
User Shortcut
  → shortcut module registers global hotkey
  → frontend calls Tauri command to get content
  → database::content_repository fetches content
  → content placed on OS clipboard
  → pi_trigger simulates Cmd+V / Ctrl+V
  → active application receives pasted content
```

### 2. Clipboard Monitor Flow

OS clipboard changes → `clipboard/manager.rs` detects → deduplicates → saves to database → notifies frontend.

```
OS Clipboard Change
  → clipboard::manager polls / listens for change
  → deduplication check against recent entries
  → database::content_repository saves new content
  → Tauri event emitted to frontend
  → frontend store updates via useDataLoader
```

### 3. AI Config Flow

Frontend sends raw JSON → `ai_config.rs` extracts API keys → stores in OS keyring via `secure_storage.rs` → saves sanitized config to database.

```
Frontend Settings Panel
  → raw AI config JSON sent to ai_config command
  → ai_config.rs extracts secrets (API keys)
  → secure_storage.rs stores secrets in OS keyring
  → ai_config.rs strips secrets from config
  → database::settings_repository saves sanitized config
```

### 4. Screenshot Flow

Frontend requests URL thumbnail → `screenshot/mod.rs` validates URL (SSRF check) → `webview.rs` captures → `file_utils.rs` compresses → saves to disk.

```
Frontend Request
  → screenshot::mod validates URL (SSRF protection)
  → screenshot::webview captures page image
  → file_utils compresses image
  → database::media_store records metadata
  → file saved to disk, path returned to frontend
```
