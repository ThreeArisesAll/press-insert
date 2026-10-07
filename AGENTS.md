# Agent Guidelines

## Working approach

- Respond to the user in Simplified Chinese.
- Inspect relevant code, configuration, and working-tree changes before editing; preserve unrelated work. Resolve routine implementation choices from repository evidence; ask only when missing requirements affect scope or correctness.
- Choose the simplest complete solution and keep concerns separate. Reuse existing helpers, dependencies, and platform APIs after checking their capabilities; avoid speculative abstractions.
- Trace bugs through callers and shared logic. Fix the cause and remove superseded paths within scope instead of retaining backward compatibility.

## Project boundaries

- Keep the React/TypeScript frontend in `src/` and the Tauri/Rust backend in `src-tauri/`. Use [CONTEXT.md](CONTEXT.md) for domain terminology.
- Route production frontend Tauri commands through domain wrappers in `src/api/`; do not call `invoke` outside that layer. `check:api-layer` enforces this boundary.
- Preserve macOS and Windows support when changing shared behavior, using the existing conditional-compilation boundaries.
- Keep provider configuration in desktop settings and secrets in the native credential store. Never commit credentials or log secrets, clipboard contents, or LLM response bodies.
- Globally disable outline, ring, and shadow styles (including box shadows, text shadows, and drop shadows) for every element and state, including hover, focus, and focus-visible. Never add them through CSS, utility classes, inline styles, or component defaults.

## Verification

- Cover changed business behavior with regression tests that assert observable outcomes. Keep frontend unit tests focused on pure functions, stores, API wrappers, and hooks; do not add DOM, styling, or simulated UI-interaction assertions.
- Choose checks according to the changed code and its impact. Use `test:run` for noninteractive frontend tests, `test:scripts` for scripts, and Cargo tests for Rust; `npm run check` aggregates local checks. Enable `tauri-test` only for tests that require it, never for production builds.
- Run `platform:compare` when changing platform-specific APIs; it checks declared public API pairs. Record intentional differences for tracked pairs in `KNOWN_PAIRS` in `scripts/platform-compare.js` and update its regression tests when those contracts change.
- For desktop verification, follow the native runners and isolation requirements in [docs/testing/desktop-e2e.md](docs/testing/desktop-e2e.md) and use an exclusive desktop session. Do not use browser automation to test the desktop application.
- Report checks actually run, failures, and unverified scenarios. Do not infer Windows, real-provider, or signed-release acceptance from local checks, mocks, or macOS results.

## Formatting and delivery

- Immediately after creating or editing files, run repository-local Prettier from the root with `--write --ignore-unknown`, limited to files you changed. Load `.prettierrc`, respect ignore rules, and confirm success before validation.
- Update `README.md` when features are added, removed, or substantially changed.
- Keep versions synchronized in `package.json`, `src-tauri/Cargo.toml`, and `src-tauri/tauri.conf.json`. Increment versions only when explicitly requested, using `version:bump:*`.
