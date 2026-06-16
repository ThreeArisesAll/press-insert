# 粘贴快捷键自适应适配 — 设计文档

**日期**: 2026-06-16
**状态**: 已批准
**方案**: A — 前台应用白名单检测

## 目标

将粘贴快捷键从"用户手动选择 Ctrl+V / Ctrl+Shift+V"改为"系统自动检测前台应用并选择合适快捷键"，完全移除设置中心的粘贴快捷键选项。

## 问题背景

终端应用（kitty, alacritty, iTerm2 等）中标准粘贴快捷键为 `Ctrl+Shift+V`，而非 `Ctrl+V`。之前用户需在设置中心手动切换，增加了认知负担。

## 方案：前台应用白名单检测

粘贴前检测当前前台应用的 bundle ID（macOS）或可执行文件名（Windows），与预定义的终端应用白名单匹配：

- 命中 → 使用 `Ctrl+Shift+V`
- 未命中 → 使用 `Ctrl+V`

## 架构变更

```
simulate_paste_for_app()
    ├── [新] detect_foreground_app()  ← 平台 API
    ├── [新] is_foreground_terminal_app()  ← 白名单匹配
    └── simulate_paste_internal(mode)  ← 现有逻辑不变
```

## 详细设计

### 1. 新增文件：`src-tauri/src/shortcut/foreground.rs`

前台应用检测 + 终端白名单。

**macOS 检测**：

- 通过 `objc` crate 调用 `NSWorkspace.sharedWorkspace.frontmostApplication`
- 获取 `bundleIdentifier`（如 `com.googlecode.iterm2`）
- 获取 `localizedName` 作为 fallback

**Windows 检测**：

- 通过 `windows` crate 调用 `GetForegroundWindow` + `GetWindowThreadProcessId`
- 从进程路径提取可执行文件名（如 `WindowsTerminal.exe`）

以下仅列出业界主流终端应用，不列出小众或冷门终端：

**macOS 白名单** (`TERMINAL_BUNDLE_IDS`):

| Bundle ID               | 应用         |
| ----------------------- | ------------ |
| `com.googlecode.iterm2` | iTerm2       |
| `net.kovidgoyal.kitty`  | Kitty        |
| `org.alacritty`         | Alacritty    |
| `com.apple.Terminal`    | Terminal.app |
| `dev.warp.Warp-Stable`  | Warp         |
| `co.zeit.hyper`         | Hyper        |
| `io.wez.wezterm`        | WezTerm      |
| `com.mitchellh.ghostty` | Ghostty      |

**Windows 白名单** (`TERMINAL_EXE_NAMES`):

| 可执行文件                    | 应用             |
| ----------------------------- | ---------------- |
| `WindowsTerminal.exe`         | Windows Terminal |
| `kitty.exe`                   | Kitty            |
| `alacritty.exe`               | Alacritty        |
| `ConEmu.exe` / `ConEmu64.exe` | ConEmu           |
| `wezterm-gui.exe`             | WezTerm          |
| `hyper.exe`                   | Hyper            |

### 2. 修改文件：`src-tauri/src/shortcut/paste.rs`

`simulate_paste_for_app()` 不再从数据库读取设置：

```rust
pub fn simulate_paste_for_app(_app_handle: &AppHandle) -> Result<(), String> {
    let mode = if is_foreground_terminal_app() {
        PasteHotkeyMode::CtrlShiftV
    } else {
        PasteHotkeyMode::Standard
    };
    simulate_paste_internal(mode)
}
```

移除 `load_paste_hotkey_mode_from_db()` 函数。

### 3. 修改文件：`src-tauri/src/shortcut/types/core.rs`

移除 `PASTE_HOTKEY_MODE_SETTING_KEY` 常量。保留 `PasteHotkeyMode` 枚举（粘贴逻辑仍需使用）。

### 4. 修改文件：`src-tauri/src/shortcut/types/mod.rs`

移除 `PASTE_HOTKEY_MODE_SETTING_KEY` 的重新导出。

### 5. 前端变更

| 文件                                            | 变更                                                                                                                      |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `src/components/modals/SettingsCenterModal.tsx` | 删除 `SegmentedControl`（粘贴快捷键），删除 `PASTE_HOTKEY_OPTIONS`、`pasteHotkeyMode`、`handlePasteHotkeyModeChange` 引用 |
| `src/hooks/useDesktopSettings.ts`               | 删除 `pasteHotkeyMode` 状态、`handlePasteHotkeyModeChange`、`syncPasteHotkeyModeFromBackend`、相关 effect、import         |
| `src/components/modals/settings/constants.ts`   | 删除 `PASTE_HOTKEY_OPTIONS`                                                                                               |
| `src/types/index.ts`                            | 删除 `PasteHotkeyMode` 类型（前端不再使用）                                                                               |
| `src/i18n/zh-CN.ts`                             | 删除 `settings.pasteShortcut`、`settings.pasteShortcutDesc`                                                               |
| `src/i18n/en.ts`                                | 删除 `settings.pasteShortcut`、`settings.pasteShortcutDesc`                                                               |
| `src/i18n/zh-TW.ts`                             | 删除对应 key                                                                                                              |
| `src/i18n/ko.ts`                                | 删除对应 key                                                                                                              |
| `src/i18n/ja.ts`                                | 删除对应 key                                                                                                              |
| `src/tests/SettingsCenterModal.sync.test.tsx`   | 删除粘贴快捷键相关测试用例                                                                                                |
| `src/tests/useDesktopSettings.test.tsx`         | 删除 pasteHotkeyMode 相关测试用例                                                                                         |

### 6. 无需变更的部分

- `RecordingInputSection.tsx` 中的 `PasteShortcut` — 独立的插入流程配置
- `insertion.rs` — 使用 `UserPreferences.paste_shortcut`，独立系统
- `shortcut/types/core.rs` 中的 `PasteHotkeyMode` 枚举 — 后端仍需使用
- `shortcut/paste.rs` 中的 `simulate_paste_internal()` — 平台粘贴实现不变

## 测试策略

- Rust 单元测试：`foreground.rs` 中 `is_terminal_app()` 的白名单匹配逻辑
- 前端测试：移除粘贴快捷键相关的测试用例后，确保其余测试通过
- 手动验证：在 macOS Terminal / iTerm2 中粘贴应使用 `Cmd+Shift+Option+V`，在其他应用中粘贴应使用 `Cmd+V`
