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
2. creates text content in that library;
3. activates an independent native text target;
4. inserts the content through PressInsert's real focus, clipboard, and synthetic-paste pipeline;
5. verifies that the native target received the exact text;
6. verifies that focus returned to the target; and
7. verifies that the original text clipboard was restored after the target consumed the paste.

The macOS test additionally restarts PressInsert, selects the persisted library, and verifies both writes in the
isolated SQLite database. These tests cover the React UI, Tauri command bridge, Rust command/service path, native
focus/paste APIs, and SQLite-backed content. They are not WebDriver or mock-runtime tests.

## macOS

- macOS with Xcode Command Line Tools
- the repository's Node and Rust dependencies
- Accessibility access for the terminal or Codex application that runs the command:
  **System Settings → Privacy & Security → Accessibility**

The first run builds a debug `.app` bundle and can take several minutes. While iterating on the runner without changing
the application, reuse the existing bundle:

```bash
npm run e2e:desktop:mac -- --skip-build
```

The runner compiles a small AppKit text target from
`scripts/fixtures/macos-insertion-target.swift` into a temporary directory. It does not open or alter TextEdit or
another user application.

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
`PRESSINSERT_DESKTOP_E2E=1` to disable unrelated clipboard/global-input background listeners. macOS also sets
`PRESSINSERT_SKIP_ACCESSIBILITY_PROMPT=1` to avoid testing the app's own permission-onboarding prompt while the
automation controller is using Accessibility.

## Current limits

- Both harnesses require an unlocked, interactive desktop. They are intentionally not GitHub-hosted CI gates because
  hosted runners do not provide a pre-authorized macOS Accessibility session or a stable interactive Windows desktop.
- Clipboard preservation currently covers text. Binary clipboard formats such as images and file lists are not
  round-tripped by `ClipboardMonitoringPauseGuard`.
- The macOS path is validated locally. The Windows path must be run on a Windows host before it becomes a release gate.
- The tests do not cover permission prompts, native file dialogs, system tray behavior, global triggers, microphone
  permissions, StoreKit, or file/image insertion.
- Assertions focus on durable business effects rather than pixel layout. Stable accessibility identifiers are the test
  hooks, so layout and translation changes do not affect the workflow.

The next useful workflow is a native file-dialog import followed by file insertion. That requires platform-specific
dialog automation and binary clipboard assertions on both operating systems.
