# PressInsert — Pure Windows Native Client (.NET 10 WPF + Win32)

> **纯 Windows 原生桌面端**：基于 `.NET 10` C# WPF（内置 Fluent 主题）+ 原生 Win32 / COM / OLE API，**零 Electron、零 WebView2、零 HTML 壳**；采用与 macOS PressInsert 对齐的 `pi.db` SQLite schema 与 `PressInsert ZIP v2`（`.pressinsert.zip`）导入导出格式（跨端互通需经 macOS/Windows 双端实测验证）。

---

## Architecture / 架构概览

`windows-native/` is completely decoupled from the existing Tauri/macOS build (`src/`, `src-tauri/`, `package.json`, `.github/workflows/ci.yml`), so macOS and existing CI pipelines remain untouched.

| Project | Target | Responsibilities |
|---|---|---|
| `src/PressInsert.Core` | `net10.0` | Shared contracts (`Contracts/`), Rapid expression parser & 128-byte UTF-8 trigger buffer, `{{var}}` template engine & 5-min TTL pending job store, pure insert sequence planner & atomic session lock, file subtype/SHA-256 helpers, upstream-aligned SQLite `pi.db` repository + daily verified backups, PressInsert ZIP v2 archive import/export (atomic transaction + zip-bomb caps), SHA-256 lost-file relinker |
| `src/PressInsert.Win32` | `net10.0-windows` | Pure Win32/COM/OLE engine: `WH_KEYBOARD_LL` Direct Insert hook, `RegisterHotKey` (`Insert` / `Ctrl+Alt+I`), `SetWinEventHook` foreground tracker & `GetGUIThreadInfo`/UIA caret locator, full-format clipboard snapshot/restore + `CF_HDROP`, adaptive `GetClipboardSequenceNumber` monitor, `SendInput` backspace/paste executor with terminal `Ctrl+Shift+V` auto-detection, `Shell_NotifyIconW` system tray, `RtlGetVersion` + DWM Mica/rounded corners/dark title bar (graceful Win10/Server fallback), `HKCU\...\Run` auto-start, single-instance Mutex |
| `src/PressInsert.App` | `net10.0-windows` (WPF) | Native Fluent UI (`800x960` default / `560x560` min clamped to monitor work area, light/dark/system themes with warm terracotta `#B84D24` accent, `zh-CN`/`en` live switching, virtualized star-partitioned cards, Quick Insert centered `InputIndicator` overlay, detached frameless `TemplateVariablesWindow`, Content/Library/Media/Settings dialogs, audio feedback, rolling logs) |
| `tests/PressInsert.Core.Tests` | `net10.0` | xUnit tests for parser, trigger buffer, templates, sequence planner, session guard, SQLite `pi.db` parity, atomic ZIP v2 round-trip/rollback/zip-bomb protection, lost-file recovery |
| `tests/PressInsert.Win32.Tests` | `net10.0-windows` | xUnit Windows integration tests for multi-format clipboard snapshot/restore, `CF_HDROP`, `CF_ENHMETAFILE`, foreground tracker PID verification, DWM build detection, single-instance guard, keyboard hook & paste executor logic |
| `tests/PressInsert.App.Tests` | `net10.0-windows` (WPF) | xUnit STA WPF integration tests for `MainWindow`, `MainViewModel`, `AppController`, `QuickInsertViewModel`, `TemplateVariablesWindow`, dialogs, theme/locale switching, and high-DPI `RenderTargetBitmap` capture |

---

## Prerequisites / 环境要求

- Windows 10 (19041+) / Windows Server 2022 / Windows 11 (x64)
  - Windows 11 Build ≥ 22621 automatically enables DWM Mica backdrop & rounded corners; Windows 10 / Server 2022 gracefully degrade to crisp dark/light title bars.
- [.NET 10 SDK](https://dotnet.microsoft.com/download/dotnet/10.0) (`10.0.x`)

---

## Build, Run & Test / 构建、运行与测试

Run from the repository root (`C:\code\press-insert`):

```powershell
# Restore & build all projects
dotnet restore windows-native/PressInsert.Native.sln
dotnet build windows-native/PressInsert.Native.sln --no-restore

# Run all 3 automated test suites (Core + Win32 + WPF App)
dotnet test windows-native/PressInsert.Native.sln -c Release

# Or run individual test projects:
dotnet test windows-native/tests/PressInsert.Core.Tests/PressInsert.Core.Tests.csproj -c Release
dotnet test windows-native/tests/PressInsert.Win32.Tests/PressInsert.Win32.Tests.csproj -c Release
dotnet test windows-native/tests/PressInsert.App.Tests/PressInsert.App.Tests.csproj -c Release

# Launch the native Windows desktop app
dotnet run --project windows-native/src/PressInsert.App/PressInsert.App.csproj

# Build Release binaries
dotnet build windows-native/PressInsert.Native.sln -c Release

# Publish Release app output
dotnet publish windows-native/src/PressInsert.App/PressInsert.App.csproj -c Release
```

---

## Data Compatibility with macOS PressInsert / 数据互通

The Windows native client aligns with the upstream storage paths, SQLite schema, and `.pressinsert.zip` v2 format (cross-platform interchange should be validated against the target macOS release before production migration):

- **SQLite Database**: `%APPDATA%\com.press-insert.desktop\pi.db` (WAL mode, `foreign_keys=ON`, `synchronous=NORMAL`, `busy_timeout=5000`)
  - Tables: `libraries`, `contents`, `settings`, `license`
  - Indexes: `idx_contents_rapid_id` (unique), `idx_contents_library_position`, `idx_contents_library_fingerprint`, `idx_contents_rapid_alias_lower` (case-insensitive unique)
  - Daily verified backups: `%APPDATA%\com.press-insert.desktop\backups\pi_YYYYMMDD_HHMMSS.db` (max 5 kept)
  - Media folders: `clipboard_media_files/`, `imported_media_files/`, `page_thumbnails/`, `video_thumbnails/`
- **Logs**: `%LOCALAPPDATA%\PressInsert\Logs\pi-native.log` (or `<PRESSINSERT_DATA_DIR>\Logs\pi-native.log` when `PRESSINSERT_DATA_DIR` is set; never logs clipboard payloads)
- **Archive Format (`PressInsert ZIP v2`, `.pressinsert.zip`)**: `press-insert.json` (`format: "press-insert", version: 2`) + deduplicated `media/<sha256>.<ext>` entries. Exports custom libraries only (Clipboard History excluded) and supports both `incremental` and atomic `overwrite` imports.

---

## Core Workflows / 核心使用方式

1. **Direct Insert（全局内联触发）**：在任意外部应用输入框中键入触发前缀 `*-`、`--` 或 `=-` 后接 Rapid ID / Rapid Alias（支持 `+` 或 `,` 组合多个内容，如 `=-888`、`--888+666`、`*-intro,photo`），按 `Enter` 自动退格清除触发词并顺序粘贴内容，完成后自动恢复原始剪贴板。
   - 缓冲上限 128 UTF-8 字节，8 秒空闲或切换前台窗口自动重置。
   - 终端进程（`WindowsTerminal.exe`、`alacritty.exe`、`kitty.exe`、`ConEmu*.exe`、`wezterm-gui.exe`、`hyper.exe`）自动使用 `Ctrl+Shift+V`。
2. **Global Hotkey & Quick Insert（全局呼出与快速插入）**：按 `Insert` 或 `Ctrl+Alt+I` 呼出主窗口；在主窗口内直接输入数字 ID 或英文 Alias（`+`/`,` 追加多项）弹出居中 `InputIndicator` 实时预览，按 `Enter` 插入、`Esc` 取消。
3. **Card Selection & Swap（多选插入与换位）**：支持 `Ctrl+Click` 有序加选、`Shift+Click` 范围选、中键直接插入、`Ctrl+S` 同星标组手动换位或点击库标签跨库转移。
4. **Text Templates（文本模板）**：在文本或 URL 中使用 `{{variable_name}}`（`^[a-zA-Z][a-zA-Z0-9_]{0,31}$`）；Direct Insert 弹出独立无边框变量窗口，Quick Insert 弹出内联窗口，保留首尾空格并记忆会话内最近值；对终端目标自动清洗换行/制表符防命令注入。
5. **Clipboard History & System Tray（剪贴板历史与托盘）**：自动记录文本、URL、图片与文件路径（去重置顶、上限 1000 FIFO 淘汰）；关闭主窗口最小化到托盘，支持 `Normal` / `Minimize to Tray` / `Always on Top` 三种窗口模式。

---

## Desktop E2E Testing / 桌面端端到端测试

An isolated E2E data directory (`%APPDATA%\com.press-insert.desktop.e2e`) is used whenever `PRESSINSERT_DESKTOP_E2E=1` is set (never touches production `pi.db`).

Launch reusable WinForms insertion target windows with `windows-native/tests/e2e/InsertionTargetHost.ps1`:

```powershell
# Target A: accepts Text and CF_HDROP file drops (records canonical paths as "FILE:<path>")
pwsh -NoProfile -ExecutionPolicy Bypass -File windows-native/tests/e2e/InsertionTargetHost.ps1 `
  -WindowTitle "PressInsert E2E Target A" `
  -StateFile "$env:TEMP\pi-target-a.json" `
  -ControlFile "$env:TEMP\pi-target-a.cmd" `
  -PositionX 80 -PositionY 80

# Target B: accepts Text and deliberately rejects CF_HDROP (sets title "[FILE_REJECTED]")
pwsh -NoProfile -ExecutionPolicy Bypass -File windows-native/tests/e2e/InsertionTargetHost.ps1 `
  -WindowTitle "PressInsert E2E Target B" `
  -RejectFiles `
  -StateFile "$env:TEMP\pi-target-b.json" `
  -ControlFile "$env:TEMP\pi-target-b.cmd" `
  -PositionX 840 -PositionY 80
```

Supported control commands written to `-ControlFile`:
- `clear` — clears text box and resets title
- `activate` — brings window to foreground and focuses text box
- `snapshot:<outputJsonPath>` — writes `{ "hwnd", "pid", "title", "text", "fileRejectedCount" }` to `<outputJsonPath>`
- `exit` — closes the target window cleanly
