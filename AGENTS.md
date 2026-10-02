# Agent Guidelines

## Working approach

- Respond to the user in Simplified Chinese.
- Inspect the current code, relevant configuration, and working-tree changes before deciding what to change. Preserve unrelated work.
- State material assumptions and verification goals before implementation. Ask when ambiguity affects scope or correctness; otherwise choose the simplest solution that meets the request.
- Trace bugs through their callers and shared logic. Fix the cause, keep changes focused, and remove only code made unused by your changes.
- Reuse existing helpers, platform capabilities, and dependencies before adding code or packages. Check a dependency's capabilities before replacing it.
- Keep concerns separate and deliver working behavior incrementally. Do not add speculative abstractions or modules without a current business caller.
- Evaluate plans against the requested outcome. Omit tasks that only prepare for hypothetical future needs.
- Do not preserve backward compatibility or add compatibility layers, fallbacks, or migrations. Remove obsolete paths within the requested scope.

## Project boundaries

- Keep React and TypeScript frontend logic in `src/` and Rust native logic in `src-tauri/`. Follow nearby naming and implementation patterns; `src/main.jsx` remains the frontend entry point unless the task requires changing it.
- Route frontend Tauri commands through domain wrappers in `src/api/`, using `src/api/_invoke.ts`. Do not call Tauri `invoke` directly outside that layer; `check:api-layer` enforces this boundary.
- Use the terminology in `CONTEXT.md` for providers, insertion plans, and insertion sessions.
- Preserve macOS and Windows support when changing shared behavior. Implement affected native paths on both platforms using the existing conditional-compilation boundaries.
- Keep expected platform API differences in `scripts/platform-compare.js` under `KNOWN_PAIRS`, and update its regression tests when changing those declarations.
- Keep provider configuration in the existing desktop settings flow and secrets in the native credential store. Do not commit credentials or log secrets, clipboard contents, or LLM response bodies.

## Verification

- Add business-logic regression coverage for behavior changes. Test observable outcomes rather than compiler guarantees or implementation details.
- Keep frontend tests focused on pure functions, stores, API wrappers, and hook logic without DOM assertions. Do not add element-location, styling, or simulated UI-interaction tests to the unit suite.
- Use `test:run` for noninteractive frontend tests and `test:scripts` for script tests. Rust tests live both inside modules and in `src-tauri/tests/`; enable `tauri-test` for the integration tests that require it, never for production builds.
- Run checks appropriate to the changed code. `npm run check` is the aggregate local check for versions, i18n, API boundaries, platform contracts, types, script and frontend tests, frontend build, and Rust tests.
- Run `platform:compare` when changing platform-specific APIs. It checks top-level public API contracts, not native behavior or successful builds on both platforms.
- Do not use browser automation to test the desktop application. Vite browser mocks cannot verify native focus, shortcuts, clipboard access, recording, or insertion.
- Use the native desktop runners and isolation requirements in `docs/testing/desktop-e2e.md` for desktop verification. Keep test databases, voice data, and credentials separate from production; focus, keyboard input, and clipboard remain shared desktop resources.
- Report checks actually performed, failures, and unverified scenarios. Local tests, mocks, and macOS results do not establish Windows, real-provider, or signed-release acceptance.

## Formatting and delivery

- Immediately after creating or editing files, run the repository-local Prettier from the repository root with `--write --ignore-unknown`, limited to those files. Confirm `.prettierrc` is loaded and formatting succeeds before further validation; respect ignore rules and do not format the whole repository.
- Update `README.md` when adding, removing, or substantially changing a feature.
- Keep versions synchronized across `package.json`, `src-tauri/Cargo.toml`, and `src-tauri/tauri.conf.json`. Increment versions only when explicitly requested, using `version:bump:*`; build hooks synchronize versions without incrementing them.
- Write commit messages in English with a lowercase allowed type (`feat`, `fix`, `docs`, `refactor`, `test`, `chore`, or `style`), an optional lowercase scope, and a lowercase imperative description without a final period.
- Separate the commit body with a blank line. Use capitalized imperative bullets without final periods, and omit footers.
