# Desktop end-to-end test

PressInsert has native desktop E2E smoke tests for macOS and Windows:

```bash
npm run e2e:desktop:mac
npm run e2e:desktop:win
```

Both tests build and launch a real debug Tauri application with the separate identifier
`com.press-insert.desktop.e2e`. They drive the native WebView window through platform accessibility APIs using stable
DOM accessibility identifiers. The shared workflow:

1. creates a custom library;
2. creates two aliased text contents in that library;
3. uses Control/Command-click to build an ordered selection, then verifies Enter, middle-click, and content-menu
   insertion;
4. uses Shift+Down to form an ordered range selection and presses Enter;
5. types numeric and case-insensitive mixed ID/Alias Rapid expressions into the PressInsert window;
6. presses Enter and verifies insertion into an independent native text target;
7. creates a non-empty file content through the production file-path persistence command, resolves it by a
   case-insensitive Rapid Alias, and pastes it through the platform file-list clipboard;
8. inserts a text → file → text Rapid expression and verifies ordering across both clipboard format transitions;
9. activates a second target that observes but rejects file-list paste events, then verifies safe completion without
   changing either target's text;
10. deletes the temporary file while retaining its content record, then verifies the unavailable file is explicitly
    skipped without changing the target or clipboard;
11. types numeric, case-insensitive Alias, and mixed Alias/ID Direct Insert expressions through the `*-`, `--`, and `=-`
    prefixes in that target and presses Enter;
12. verifies that the native target received the exact Single Token or Multi Token text or canonical file path;
13. switches between independent native target windows A and B, then back to A, while asserting the inactive target is
    not modified;
14. activates target B and invokes the production global shortcut without the target-state override, then verifies that
    PressInsert captured B instead of the startup-seeded target A;
15. verifies that focus returned to the most recently active target; and
16. verifies that the original text clipboard was restored after every paste.

The macOS test additionally restarts PressInsert, selects the persisted library, and verifies the text and file writes
in the isolated SQLite database. Its Quick Insert cases cover a numeric Single Token expression and a case-insensitive
`mixed-intro + Rapid ID, OUTRO_2` expression containing both separators. The Windows parity path also asserts the exact
accessible preview text for the mixed expression. The Direct Insert matrix uses a numeric token with `*-`, `OUTRO_2`
with `--`, and the same mixed expression with `=-`. These tests cover ordered selection, the React Quick Insert state
machine, the native Direct Insert keyboard listener, Tauri command bridge, Rust command/service path, native focus/paste
APIs, and SQLite-backed content. They are not WebDriver or mock-runtime tests.

The file case uses a temporary non-empty file and an E2E-only path input instead of automating the native file chooser.
After that input, it follows the production `save_content_file_path` validation/canonicalization and `create_content`
paths. The AppKit target accepts only an `NSURL` file-list paste for this assertion, and the WinForms target accepts only
`CF_HDROP`; neither target treats plain clipboard text as a successful file insertion. This covers PressInsert's real
file insertion responsibility while leaving target-specific acceptance to the target application.

Target B deliberately rejects file-list pastes. It changes only its window-title status marker after observing the
native file-list event, leaving its text area untouched. The test waits for that marker before asserting that
PressInsert restored focus and the original text clipboard, so an omitted paste cannot produce a false pass.

The missing-file case removes the same temporary file after the successful and rejected file-list cases, while leaving
the SQLite content record intact. It requires the backend's explicit unavailable-payload skip message in addition to an
unchanged target, restored focus, and preserved clipboard. This distinguishes PressInsert's own stale-path handling from
target-specific rejection.

The target-switch sequence deliberately runs A → B → A. Before each insertion it activates and clears only the intended
target, snapshots the inactive target, and writes the intended native PID + Bundle ID/HWND to an isolated temporary
target-state file. The backend reads that E2E-only override immediately before the normal focus-restore and paste
pipeline. The test then asserts the expected insertion, foreground target, and untouched snapshot. This catches stale
target use in the insertion pipeline rather than only checking that some window received text.

## macOS

- macOS with Xcode Command Line Tools
- the repository's Node and Rust dependencies
- Accessibility access for the terminal or Codex application that runs the command:
  **System Settings → Privacy & Security → Accessibility**
- Accessibility and Input Monitoring access for the built `PressInsert E2E.app` when running the Direct Insert cases

The first run builds a debug `.app` bundle and can take several minutes. While iterating on the runner without changing
the application, reuse the existing bundle:

```bash
npm run e2e:desktop:mac -- --skip-build
```

If the isolated E2E app has not received Input Monitoring access yet, the Quick Insert and native paste coverage can be
run independently:

```bash
npm run e2e:desktop:mac -- --skip-build --skip-direct-insert
```

This option is an explicit partial run and reports the Direct Insert skip in its result; it must not be used as evidence
that the Direct Insert listener passed.

The runner compiles `scripts/fixtures/macos-insertion-target.swift` into two temporary `.app` bundles with distinct
executable names and Bundle IDs. This distinction is required because macOS Accessibility exposes only one application
process when two bare AppKit processes share the same executable identity. The runner does not open or alter TextEdit or
another user application. It also compiles native key-sender and input-source helpers, temporarily selects the current
ASCII-capable keyboard layout so punctuation key codes are deterministic, and restores the user's original input source
in `finally`, including failure paths.

## Windows

- Windows 10 or later with an interactive desktop session
- WebView2, Windows PowerShell 5.1, Node, Rust, and the repository dependencies

Run:

```powershell
npm run e2e:desktop:win
```

While iterating on the driver without changing the application:

```powershell
npm run e2e:desktop:win -- --skip-build
```

The Windows runner starts two dedicated WinForms text/file-list targets and drives PressInsert through Windows UI
Automation. Before each insertion, the intended target's real HWND is written to the same isolated target-state
contract used by macOS. The production focus-restore and paste code therefore receives a concrete native identity while
the driver independently verifies the foreground window and inactive target.

## Isolation

The runner removes only `~/Library/Application Support/com.press-insert.desktop.e2e` before the test. It never reads
or modifies the production `com.press-insert.desktop` data directory. On Windows the equivalent isolated directory is
`%APPDATA%\com.press-insert.desktop.e2e`. The E2E process uses a distinct executable name and sets
`PRESSINSERT_DESKTOP_E2E=1` to isolate app initialization. The runners additionally set
`PRESSINSERT_E2E_ENABLE_DIRECT_INSERT=1`, which enables only the Direct Insert keyboard listener while leaving unrelated
global shortcuts, clipboard history monitoring, trackpad gestures, and coordinator hotkeys disabled. macOS also sets
`PRESSINSERT_SKIP_ACCESSIBILITY_PROMPT=1` to avoid testing the app's own permission-onboarding prompt while the
automation controller is using Accessibility. `PRESSINSERT_E2E_TARGET_STATE_FILE` is accepted only together with the
explicit desktop-E2E flag and points to a temporary PID + Bundle ID/HWND file removed with the other test fixtures.

## Current limits

- Both harnesses require an unlocked, interactive desktop. They are intentionally not GitHub-hosted CI gates because
  hosted runners do not provide a pre-authorized macOS Accessibility session or a stable interactive Windows desktop.
- macOS Direct Insert depends on Input Monitoring permission for the rebuilt isolated E2E executable. A new or
  re-signed executable may require the permission to be granted again; use the explicit partial-run option while setting
  up that permission, not as a release-gate substitute.
- Clipboard preservation snapshots and restores coexisting native formats, including text, image bytes, and file lists.
  The desktop E2E harness currently asserts text restoration; native multi-format round trips are covered by scoped
  platform tests.
- The macOS Quick Insert and global-shortcut foreground-capture paths are validated locally. The Direct Insert stage
  reached the real listener startup but needs the isolated E2E executable's Input Monitoring grant before it can be
  rerun to completion on this host. The Windows path must be run on a Windows host before it becomes a release gate.
- The tests do not yet cover permission prompts, the native file chooser itself, system tray behavior, microphone
  permissions, StoreKit, or image-pixel insertion. macOS locates virtualized content cards and the content-menu Insert
  action through the focused accessibility element because recursively enumerating the updated WebView tree can block;
  the runner terminates any stuck accessibility query after 20 seconds instead of hanging indefinitely.
- Multi-target assertions cover native focus restoration, paste routing, and stale-target protection after a concrete
  target identity is assigned. One text insertion on each platform additionally removes the E2E target-state file,
  activates target B, and invokes the production global shortcut (`⌘⌥I` on macOS, `Ctrl+Alt+I` on Windows). The rest of
  the matrix keeps the deterministic target-state hook described above.
- Assertions focus on durable business effects rather than pixel layout. Stable accessibility identifiers are the test
  hooks, so layout and translation changes do not affect the workflow.

The remaining file-related platform boundary is the native file chooser itself; the E2E path intentionally bypasses
that dialog while retaining production path validation and persistence after selection.
