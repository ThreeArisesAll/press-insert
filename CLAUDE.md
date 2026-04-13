# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## IRON LAWS

- **IF A SKILL APPLIES TO YOUR TASK, YOU DO NOT HAVE A CHOICE. YOU MUST USE IT. This is not negotiable. This is not optional. You cannot rationalize your way out of it**
- **If the task can be executed in parallel by the Agent Team, create an Agent Team to handle it**

## CORE RULES

- **Simplicity First**: ALWAYS adhere to the KISS principle and YAGNI principle, NEVER OVER-ENGINEER
- **Essential Thinking**: FIRST PRINCIPLE first! NEVER narrow-mindedly focus on surface-level phenomena
- **Critical Thinking**: Question and challenge all assumptions
- **Fact Based**: Base your reasoning on FACTS, NO making stuff up or pulling things out of thin air
- **Research Based**: Judgments and decisions MUST BE BASED ON FACTUAL CONCLUSIONS derived from in-depth research, obtaining complete context and clarifying all doubts are essential prerequisites

## Project Overview

**Press Insert** is a pioneering cross-platform desktop productivity application built with Tauri, React, and Rust. It introduces an **industry-first ID-driven content reuse paradigm** that transforms "finding content" into "typing IDs".

### Core Innovation: Three ID-Driven Insertion Paths

Press Insert revolves around a single, stable **Display ID** for each content item, enabling three first-to-market insertion methods:

1. **Quick Insert**: Type Display ID in main window → Press `Enter` → Content inserted
2. **Combo Insert**: Compose multiple IDs (e.g., `12+57+309`) → Press `Enter` → Assembled text inserted
3. **Direct Insert**: In any other app, type `#-ID` or `#-ID+ID+...` → Press `Enter` → Trigger replaced with content

### Core Value Proposition & Competitive Advantage

- **Value Proposition**: Replace "finding snippets" with "typing IDs" to eliminate search friction, reduce window switching, and achieve measurable efficiency gains in repetitive input tasks
- **Competitive Advantage**: First-to-market with a unified ID semantic for content reuse, supporting both text snippets and images in a single "accumulate → reuse" workflow
- **Deterministic Input Path**: Display IDs remain stable regardless of reordering—once memorized, permanently accessible. Ideal for high-frequency, standardized, low-error business input scenarios

## Project Structure & Module Organization

`src/` contains the React + TypeScript frontend:

- `components/` UI and modal components
- `hooks/` feature hooks (`useQuickInsert`, `useComboInsert`, etc.)
- `store/` Zustand stores
- `api/` typed Tauri bridge wrappers
- `utils/` and `types/`
- `tests/` frontend tests and Vitest setup (`src/tests/setup.ts`)

`src-tauri/` contains the Rust/Tauri backend:

- `src/` core modules (`database.rs`, `clipboard.rs`, `shortcut.rs`, `window.rs`, etc.)
- `tests/` Rust integration tests
- `tauri.conf.json` app/bundle config

`www/` contains the website frontend project and related web docs. `docs/` holds product and release documentation. Build output is generated in `dist/`.

## Build, Test, and Development Commands

- `npm run dev`: Frontend-only Vite dev server (port 1420).
- `npm run dev:safe` (Windows): Same as `dev` but with automatic port cleanup for stale processes.
- `npm run tauri:dev`: Full desktop app (frontend + Tauri backend).
- `npm run tauri:dev` (Windows): Includes heap corruption recovery and WebView2 cleanup on failure.
- `npm run build`: Production frontend bundle to `dist/`.
- `npm run tauri:build` (or `tauri:build:win`, `tauri:build:mac`): Platform installers/bundles.
- `npm run test`: Vitest watch mode.
- `npm run test:ui`: Vitest UI mode.
- `npm run test:run`: Single-pass test run.
- `npm run test:coverage`: Coverage report (text/json/html).
- `cargo test --manifest-path src-tauri/Cargo.toml`: Run Rust tests.
- `cargo check --manifest-path src-tauri/Cargo.toml`: Fast backend validation.

## Version Management

Version numbers are synchronized across three files via `npm run version:sync` (automatically run during pre-build hooks):

- `package.json` (source of truth)
- `src-tauri/Cargo.toml`
- `src-tauri/tauri.conf.json`

When bumping versions, use `npm run version:bump:patch|minor|major` instead of manual edits.

## Coding Style & Naming Conventions

Use 2-space indentation in frontend files and 4 spaces in Rust. Follow existing file patterns:

- React components: primarily `PascalCase.tsx` (allow lowercase utility/barrel files like `icons.tsx`, `index.ts`)
- Hooks: `useSomething.ts`
- Stores: `useSomethingStore.ts`
- Rust modules/files: `snake_case.rs`

### Tauri Command & Event Naming

**Backend Commands (Rust → Frontend)**:

- Command names use `snake_case`: `get_libraries`, `create_content`, `copy_and_paste_content`
- Registered in `src-tauri/src/main.rs` via `tauri::generate_handler!`

**Frontend Events (Backend → Frontend)**:

- Event names use `://` separator: `clipboard://new`, `library://created`, `content://updated`, `pi://lookup_failed`
- Listened via `tauri::EventEmitter` or `listen()` from `@tauri-apps/api/event`

**Frontend API Wrappers**:

- CamelCase functions in `src/api/tauri.ts` that wrap snake_case Tauri commands
- Example: `createLibrary()` → `invoke("create_library", ...)`

Keep CSS aligned with tokens in `src/index.css` and existing transition conventions. Prefer small, focused modules and avoid unrelated refactors.

## Testing Guidelines

Frontend tests use Vitest + Testing Library (`happy-dom`) and are currently centralized in `src/tests/` as `*.test.ts`/`*.test.tsx` with setup in `src/tests/setup.ts`. Add or update tests for every behavioral change, including edge cases and regressions. Backend tests live in `src-tauri/tests/`.

## Commit & Pull Request Guidelines

Use Conventional Commit style seen in history (for example: `feat(dnd): ...`, `fix(ui): ...`, `refactor(...)`, `docs:`). Keep commits scoped to one concern.

PRs should include:

- Clear summary and motivation
- Linked issue/spec (if available)
- Test evidence (commands run)
- UI screenshots/GIFs for visual or drag-and-drop changes
- Notes on platform-specific impact (Windows/macOS)

## Security & Configuration Tips

Do not commit real license/API secrets (see Lemon Squeezy docs). Use environment-based configuration for sensitive values. For releases, keep versions in `package.json`, `src-tauri/Cargo.toml`, and `src-tauri/tauri.conf.json` in sync.

## Systemic Rules & Best Practices

### Modal/Dialog Shortcuts Management

When implementing features that use global keyboard shortcuts (like Quick Insert with number keys, or Combo Insert with `-` key):

**CRITICAL**: Always disable global shortcuts when any modal or dialog is open. This prevents interference with modal interactions (e.g., typing numbers in an input field triggering Quick Insert).

**Implementation Pattern**:

1. For modals managed by `useModalStore`: Their boolean state is already checked by `isAnyModalOpen()`
2. For modals using local state (e.g., `useState(false)`): Use the registration pattern:
   ```typescript
   useEffect(() => {
     if (isModalOpen) {
       useModalStore.getState().registerExternalDialog();
       return () => {
         useModalStore.getState().unregisterExternalDialog();
       };
     }
   }, [isModalOpen]);
   ```

**CRITICAL - useEffect Cleanup Pattern**:

- **DO**: Return cleanup function only inside the `if` block when registration happens
- **DON'T**: Put conditional checks inside the cleanup function (stale closure issue)
- ```typescript
  // CORRECT
  useEffect(() => {
    if (isModalOpen) {
      register();
      return () => unregister();
    }
  }, [isModalOpen]);

  // WRONG - cleanup uses stale closure value
  useEffect(() => {
    if (isModalOpen) {
      register();
    }
    return () => {
      if (isModalOpen) {
        unregister();
      } // BUG: isModalOpen is stale!
    };
  }, [isModalOpen]);
  ```

**Multiple Dialogs Pattern**:

- When a component has multiple independent dialogs, use SEPARATE useEffect for each
- This ensures counter increments/decrements correctly even when one dialog closes while another is open

```typescript
// CORRECT - separate effects
useEffect(() => {
  if (isDialog1Open) {
    register();
    return () => unregister();
  }
}, [isDialog1Open]);

useEffect(() => {
  if (isDialog2Open) {
    register();
    return () => unregister();
  }
}, [isDialog2Open]);

// WRONG - combined effect loses count when one dialog closes
useEffect(() => {
  if (isDialog1Open || isDialog2Open) {
    /* ... */
  }
}, [isDialog1Open, isDialog2Open]);
```

### React useEffect Cleanup Pitfalls

When using `useEffect` with registration/unregistration patterns:

1. **Stale Closure in Cleanup**: Cleanup functions capture values from when the effect was created, not current values. Always structure cleanup to run unconditionally if registration happened.

2. **Multiple Dependencies**: When an effect depends on multiple state values that can each trigger registration, consider splitting into separate effects for cleaner lifecycle management.

## graphify

This project has a graphify knowledge graph at graphify-out/.

Rules:

- Before answering architecture or codebase questions, read graphify-out/GRAPH_REPORT.md for god nodes and community structure
- If graphify-out/wiki/index.md exists, navigate it instead of reading raw files
- After modifying code files in this session, run `python3 -c "from graphify.watch import _rebuild_code; from pathlib import Path; _rebuild_code(Path('.'))"` to keep the graph current
