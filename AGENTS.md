# AGENTS.md

## IRON LAWS

- **IF A SKILL APPLIES TO YOUR TASK, YOU DO NOT HAVE A CHOICE. YOU MUST USE IT. This is not negotiable. This is not optional. You cannot rationalize your way out of it**

## CORE RULES

- **Simplicity First**: ALWAYS adhere to the KISS principle and YAGNI principle, NEVER OVER-ENGINEER
- **Essential Thinking**: FIRST PRINCIPLE first! NEVER narrow-mindedly focus on surface-level phenomena
- **Critical Thinking**: Question and challenge all assumptions
- **Fact Based**: Base your reasoning on FACTS, NO making stuff up or pulling things out of thin air
- **Research Based**: Judgments and decisions MUST BE BASED ON FACTUAL CONCLUSIONS derived from in-depth research, obtaining complete context and clarifying all doubts are essential prerequisites

## Project Structure & Module Organization

This repo contains a desktop app, a Rust/Tauri backend, and a separate marketing/payment website.

- `src/`: desktop renderer built with Vite + React. Key areas include:

  - `components/`: UI components, with heavier flows split into `components/modals/` and `components/windows/`
  - `hooks/`: feature hooks such as quick insert, combo insert, app initialization, window behavior, and license lifecycle
  - `store/`: Zustand stores and cross-store helpers
  - `api/`: typed wrappers around Tauri commands
  - `constants/`, `utils/`, `types/`
  - `tests/`: Vitest + Testing Library desktop tests, with setup in `src/tests/setup.ts`
  - `main.jsx`: desktop renderer entry; keep the existing JS entry unless there is a concrete reason to change it

- `src-tauri/`: Tauri backend and desktop packaging:

  - `src/`: core Rust modules such as `database.rs`, `clipboard.rs`, `shortcut.rs`, `window.rs`, `tray.rs`, `license.rs`, `data_exchange.rs`, `autostart.rs`, and platform helpers
  - `tests/`: Rust integration tests
  - `tauri.conf.json`: desktop build/runtime config
  - `capabilities/`: Tauri capability definitions

- `scripts/`: repo-level maintenance helpers such as safe dev startup, version sync/checking, Windows bundle cleanup, and smoke/debug scripts

- `www/`: separate website project for marketing, downloads, checkout, and license claim flows:

  - `src/`: website React app
  - `src/tests/`: website Vitest suite
  - `supabase/functions/`: edge functions for checkout, webhook, and license claim flows
  - `scripts/`: website deployment/reporting/utilities
  - `docs/`: website-specific product, growth, payment, and analytics notes

- `docs/`: desktop/product/release docs for the main app
- `dist/`: desktop frontend build output

## Build, Test, and Development Commands

Desktop app and shared repo commands:

- `npm run dev`: desktop renderer Vite dev server
- `npm run dev:safe`: safer desktop frontend dev startup wrapper
- `npm run tauri:dev`: full desktop app via `scripts/tauri-dev-safe.js`
- `npm run build`: production desktop frontend bundle to `dist/`
- `npm run preview`: preview the desktop frontend bundle
- `npm run test`: desktop Vitest watch mode
- `npm run test:ui`: desktop Vitest UI
- `npm run test:run`: single-pass desktop test run
- `npm run test:coverage`: desktop coverage run
- `cargo check --manifest-path src-tauri/Cargo.toml`: fast Rust validation
- `cargo test --manifest-path src-tauri/Cargo.toml`: Rust tests
- `npm run version:sync`: sync version across desktop manifests
- `npm run check:version-sync`: verify desktop versions are aligned

Desktop build/release commands:

- `npm run tauri:build`: generic desktop bundle build
- `npm run tauri:build:win`: Windows NSIS build
- `npm run tauri:build:mac`: macOS universal build
- `pretauri:build*` scripts auto-bump the patch version before builds; do not run them casually when you only want a local verification build

Website commands (run inside `www/`):

- `npm run dev`: website dev server
- `npm run build`: website production build; includes download-link validation first
- `npm run lint`: website ESLint
- `npm run preview`: preview website build
- `npm run test`: website Vitest watch mode
- `npm run test:ui`: website Vitest UI
- `npm run test:run`: single-pass website tests
- `npm run test:coverage`: website coverage run
- `npm run check:download-links`: validate website download URLs

## Coding Style & Naming Conventions

- Use 2-space indentation in frontend/website files and 4 spaces in Rust
- Follow the style of the surrounding file; do not mass-convert between JS and TS or refactor module boundaries without a concrete need
- Desktop and website React components are generally `PascalCase.tsx`
- Hooks use `useSomething.ts` / `useSomething.tsx`
- Zustand stores use `useSomethingStore.ts`
- Utility/barrel files may remain lowercase, such as `index.ts`, `icons.tsx`, or focused helper modules in `utils/`
- Rust modules/files use `snake_case.rs`
- Keep CSS aligned with the existing tokens and motion conventions in `src/index.css` and `www/src/index.css`
- Tailwind in this repo is currently v3-based; do not introduce Tailwind v4 assumptions into existing code
- Prefer small, focused modules and avoid unrelated refactors

## Testing Guidelines

- Desktop frontend tests live in `src/tests/` and use Vitest + Testing Library with `happy-dom`
- Website tests live in `www/src/tests/` and use the website Vitest config and test setup
- Backend integration tests live in `src-tauri/tests/`
- Add or update tests for every behavior change, especially insertion flows, DnD behavior, settings sync, import/export, license flows, and regressions
- For targeted validation, prefer the smallest relevant test command first before broader suites

## Commit & Pull Request Guidelines

- Use Conventional Commit style consistent with project history, such as `feat(dnd): ...`, `fix(ui): ...`, `fix(license): ...`, `docs: ...`
- Keep each commit scoped to one concern
- PRs should include:
  - clear summary and motivation
  - linked issue/spec when available
  - test evidence with exact commands run
  - screenshots/GIFs for UI, drag-and-drop, modal, or website changes
  - notes on platform-specific impact for Windows/macOS when relevant

## Security & Configuration Tips

- Do not commit real Lemon Squeezy, Supabase, or other API secrets
- Keep sensitive configuration in environment variables or local-only config files
- Be careful with website edge-function and key-generation scripts in `www/scripts/` and `www/supabase/functions/`
- Desktop release versioning is expected to stay in sync across `package.json`, `src-tauri/Cargo.toml`, and `src-tauri/tauri.conf.json`
- Root and website projects currently target Node `22.22.0`; avoid changing runtime assumptions without updating both tooling and docs

## Platform Research Guardrails

- When reasoning about `macOS`, explicitly distinguish:
  - platform-intrinsic limits
  - current repository implementation gaps
  - optional high-cost / high-permission integration paths
- Do not claim `macOS` can only provide process-level focus confirmation just because the current code does. Treat the current `osascript` / placeholder approach as an implementation baseline, not a platform ceiling.
- When proposing or reviewing macOS platform work, consult `docs/ROADMAP.md` first and keep wording aligned with the current Windows-first roadmap.
- If asserting a platform capability or restriction that affects architecture, product promises, or TODO prioritization, verify it against primary sources instead of inferring from the current code alone.

## Documentation Maintenance

- Treat code as the source of truth when docs and implementation diverge; then update the docs to match.
- When behavior changes, update the relevant docs in the same task instead of leaving documentation drift behind.
- Documentation updates are a completion requirement, not follow-up work. If code changes and the docs are not updated, the task is not done.
- Before making edits and again before finishing, explicitly check whether the change affects any documented behavior, commands, screenshots, architecture notes, roadmap claims, or release notes.
- Keep document responsibilities clear:
  - `README.md`: repo structure, current capabilities, developer entry points, and common commands
  - `docs/USER_GUIDE.md`: how users use the current product
  - `docs/ARCHITECTURE_DESIGN.md`: current implementation structure and key runtime flows
  - `docs/PRD.md`: current product definition, constraints, and feature boundaries
  - `docs/ROADMAP.md`: future direction only; do not present roadmap items as implemented
  - `docs/CHANGELOG.md`: completed changes only; not a TODO list
- `docs/TODO.md`: current outstanding work only; do not keep historical completed items there
- When updating `docs/CHANGELOG.md`, reconcile the existing `Unreleased` section against the actual completed work instead of appending unchecked draft bullets. Remove duplicate, stale, speculative, or distorted entries before finishing the task.
- Use this minimum doc-impact checklist on every non-trivial code change:
  - User-visible behavior changed: update `README.md` and/or `docs/USER_GUIDE.md`
  - Runtime flow, module responsibility, command surface, or data flow changed: update `docs/ARCHITECTURE_DESIGN.md`
  - Product boundary, promise, or constraint changed: update `docs/PRD.md`
  - Future intent changed but implementation did not: update `docs/ROADMAP.md`, not current-state docs
  - Work completed: update `docs/CHANGELOG.md`, keeping `Unreleased` free of duplicate or speculative draft entries
  - Work remains unfinished: update `docs/TODO.md` with only the remaining gap
- Never treat `docs/TODO.md`, a PR description, or a final chat reply as a substitute for updating the source-of-truth docs.
- If a code change truly has no documentation impact, state that conclusion explicitly in the final summary or PR notes rather than silently skipping the check.
- When touching high-change areas such as licensing, AI, template variables, or Tauri command surfaces, verify claims against `src/api/tauri.ts` and `src-tauri/src/main.rs`.
- Keep versioned statements aligned with the current desktop version in `package.json`, `src-tauri/Cargo.toml`, and `src-tauri/tauri.conf.json`.

## Roadmap Continuation

- When the user asks to continue roadmap work or the current task queue, read `docs/ROADMAP.md` and `docs/TODO.md` before deciding on implementation work.
- Treat `docs/ROADMAP.md` `Now / Next` as the strategic source, and treat `docs/TODO.md` as the current execution-facing outstanding work list.
- Prefer the next smallest verifiable slice from the highest-priority unfinished TODO item; do not expand one strategic direction into a large multi-area refactor in a single turn.
- After implementation, update the affected docs plus `docs/CHANGELOG.md` / `docs/TODO.md` so the remaining work stays resumable.
