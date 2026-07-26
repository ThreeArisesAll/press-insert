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
3. uses Shift+Down to form an ordered range selection and presses Enter;
4. types numeric and case-insensitive mixed ID/Alias Rapid expressions into the PressInsert window;
5. presses Enter and verifies insertion into an independent native text target;
6. types `*-`, `--`, and `=-` Direct Insert expressions in that target and presses Enter;
7. verifies that the native target received the exact Single Token or Multi Token text;
8. verifies that focus returned to the target; and
9. verifies that the original text clipboard was restored after every paste.

The macOS test additionally restarts PressInsert, selects the persisted library, and verifies both writes in the
isolated SQLite database. Its Quick Insert cases cover a numeric Single Token expression and a case-insensitive
`mixed-intro + Rapid ID, OUTRO_2` expression containing both separators. The Windows parity path also asserts the exact
accessible preview text for the mixed expression. These tests cover ordered selection, the React Quick Insert state
machine, the native Direct Insert keyboard listener, Tauri command bridge, Rust command/service path, native focus/paste
APIs, and SQLite-backed content. They are not WebDriver or mock-runtime tests.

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

The runner compiles a small AppKit text target from
`scripts/fixtures/macos-insertion-target.swift` into a temporary directory. It does not open or alter TextEdit or
another user application. It also compiles native key-sender and input-source helpers. The runner temporarily selects
the current ASCII-capable keyboard layout so punctuation key codes are deterministic, then restores the user's original
input source in `finally`, including failure paths.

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

The Windows runner starts a dedicated WinForms text target and drives PressInsert through Windows UI Automation. The
target HWND is supplied only to the isolated E2E process so the production focus-restore code has the same concrete
window identity that a normal user-triggered window activation captures.

## Isolation

The runner removes only `~/Library/Application Support/com.press-insert.desktop.e2e` before the test. It never reads
or modifies the production `com.press-insert.desktop` data directory. On Windows the equivalent isolated directory is
`%APPDATA%\com.press-insert.desktop.e2e`. The E2E process uses a distinct executable name and sets
`PRESSINSERT_DESKTOP_E2E=1` to isolate app initialization. The runners additionally set
`PRESSINSERT_E2E_ENABLE_DIRECT_INSERT=1`, which enables only the Direct Insert keyboard listener while leaving unrelated
global shortcuts, clipboard history monitoring, trackpad gestures, and coordinator hotkeys disabled. macOS also sets
`PRESSINSERT_SKIP_ACCESSIBILITY_PROMPT=1` to avoid testing the app's own permission-onboarding prompt while the
automation controller is using Accessibility.

## Current limits

- Both harnesses require an unlocked, interactive desktop. They are intentionally not GitHub-hosted CI gates because
  hosted runners do not provide a pre-authorized macOS Accessibility session or a stable interactive Windows desktop.
- macOS Direct Insert depends on Input Monitoring permission for the rebuilt isolated E2E executable. A new or
  re-signed executable may require the permission to be granted again; use the explicit partial-run option while setting
  up that permission, not as a release-gate substitute.
- Clipboard preservation currently covers text. Binary clipboard formats such as images and file lists are not
  round-tripped by `ClipboardMonitoringPauseGuard`.
- The macOS Quick Insert path is validated locally. The Direct Insert stage reached the real listener startup but needs
  the isolated E2E executable's Input Monitoring grant before it can be rerun to completion on this host. The Windows
  path must be run on a Windows host before it becomes a release gate.
- The tests do not yet cover Control/Command-click selection ordering, middle-click insertion, content-menu insertion,
  permission prompts, native file dialogs, system tray behavior, microphone permissions, StoreKit, or file/image
  insertion.
- Assertions focus on durable business effects rather than pixel layout. Stable accessibility identifiers are the test
  hooks, so layout and translation changes do not affect the workflow.

The next useful workflow is Control/Command-click selection ordering followed by middle-click or content-menu insertion.
File insertion should follow after the harness can assert platform clipboard file-list formats and target-specific
acceptance separately.
