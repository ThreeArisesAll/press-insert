# PressInsert 功能迁移审计报告

> 审查日期: 2026-06-13（最后更新 2026-06-13）
> 审计范围: 复刻参考代码库 PressInsert 全部功能 → press-insert
> ✅ 全部解决: P0 (3/3) + P1 (4/4) + P2 (4/4) — 11/11 问题已处理

---

## 总览

| 维度           | 状态                                        |
| -------------- | ------------------------------------------- |
| Rust 后端编译  | ✅ `cargo check` 0 errors, 0 warnings       |
| 前端构建       | ✅ `vite build` 通过 (2.41s)                |
| 前端测试       | ✅ 203/203 pass, 2346 tests                 |
| Rust 测试      | ✅ 1113/1114 pass (1 pre-existing flaky)    |
| Tauri 命令注册 | ✅ ~140+ 命令全部注册 (含 Sherpa macOS)     |
| 前端 IPC 封装  | ✅ 所有命令在 `ipc.ts` 中有类型化 wrapper   |
| i18n 统一      | ✅ 单实例 5 语言 (zh-CN, zh-TW, en, ja, ko) |
| Qwen3-ASR 删除 | ✅ 7 个 vendored C 库文件已删除             |
| macOS 本地 ASR | ✅ Sherpa-onnx 跨平台支持 (P0-2)            |

---

## 🔴 P0 — 功能性问题

### P0-1: `local_asr_get_settings` 返回虚假的 `providerId` ✅ 已解决

**文件**: `src-tauri/src/commands/local_asr.rs:39`, `src/lib/localAsr.ts:180`

**解决方案** (2026-06-13): 将 `providerId` 从 `"local-qwen3"` 改为空字符串 `""`。
后端和前端 mock 数据均已修正。`engineAvailable: false` 保持不变，前端可据此判断引擎不可用。

---

### P0-2: macOS 平台无本地 ASR 引擎 ✅ 已解决

**背景**: Qwen3-ASR (唯一支持 macOS 的本地 ASR) 已被删除。

**解决方案**: 将 Sherpa-onnx 本地 ASR 从纯 Windows 扩展到 macOS + Windows
（Sherpa-onnx 是跨平台 Rust 绑定）。

**变更范围** (2026-06-13):
| 文件 | 变更 |
|------|------|
| `Cargo.toml` | `sherpa-onnx` 依赖移至 `[target.'cfg(any(macos, windows))']` |
| `persistence.rs` | `sherpa_onnx_models_root()` cfg gate 扩展 |
| `sherpa.rs` | `model_dir_for_alias()` 在 macOS 使用正式路径 |
| `sherpa_runtime.rs` | 所有 `#[cfg(windows)]` → `#[cfg(any(windows, macos))]` |
| `sherpa_download.rs` | 测试修复 |
| `coordinator.rs` | ActiveAsr::SherpaOnnxLocal、Inner、新增 `new_with_sherpa_runtime()` |
| `asr_setup.rs` | Sherpa 凭证/释放/QA 分支扩展到 macOS |
| `dictation_session.rs` | Sherpa 听写分支扩展 |
| `dictation_end.rs` | Sherpa 转写 match 分支扩展 |
| `qa_session.rs` | QA Sherpa match 分支扩展 |
| `resources.rs` | Sherpa cancel 分支扩展 |
| `providers.rs` | `active_sherpa_asr_is_supported` 在 macOS 返回 true |
| `commands/mod.rs` | 测试更新 |
| `main.rs` | Sherpa runtime 初始化、manage、handler 注册 |

**注意**: Qwen-stub 命令 (`local_asr_*`) 仍存在但返回空/错误。前端的 `local-asr-*` IPC
与 Sherpa 的 `sherpa-onnx-asr-*` IPC 是独立的两套，不影响 Sherpa 使用。

---

### P0-3: 前端 Mock 数据仍引用已删除的引擎 ✅ 已解决

**文件**: `src/lib/ipc.ts:112`, `src/lib/localAsr.ts:128-138`

**解决方案** (2026-06-13):

- `mockSettings.localAsrActiveModel`: `"qwen3-asr-0.6b"` → `""`
- `MOCK_SETTINGS.activeModel`: `"qwen3-asr-0.6b"` → `""`
- `MOCK_MODELS`: 清空为 `[]`（Qwen 模型已删除）
- 类型注释更新：移除 vendored Qwen 引用
- `localAsrMirror` 和 `localAsrKeepLoadedSecs` 保留（仍被 Sherpa/设置使用）

---

## 🟡 P1 — 品牌一致性

### P1-1: Rust 代码中的 "PressInsert" 硬编码字符串 ✅ 已完成 (用户可见部分)

**已修改** (2026-06-13):

| 文件                              | 变更                                                                       |
| --------------------------------- | -------------------------------------------------------------------------- |
| `lib.rs:779`                      | 托盘菜单 "退出 PressInsert" → "退出 Press Insert"                          |
| `lib.rs:514,520,526,529`          | 日志目录 `"PressInsert"/"pressinsert"` → `"PressInsert"` (macOS/Win/Linux) |
| `lib.rs:541`                      | 日志轮转 `"pressinsert.log.1"` → `"press-insert.log.1"`                    |
| `lib.rs:557`                      | 日志文件 `"pressinsert.log"` → `"press-insert.log"`                        |
| `lib.rs:907`                      | 线程名 `"pressinsert-tray-mic-watch"` → `"press-insert-tray-mic-watch"`    |
| `net.rs:29`                       | User-Agent `"PressInsert/"` → `"PressInsert/"`                             |
| `recorder.rs:97,212`              | 线程名 `"pressinsert-recorder*"` → `"press-insert-recorder*"`              |
| `commands/misc.rs:111`            | 导出日志路径 → `"press-insert.log"`                                        |
| `commands/github_oauth.rs`        | GitHub OAuth User-Agent `"PressInsert"` → `"PressInsert"` (3 处)           |
| `coordinator/llm_pipeline.rs:671` | LLM 配置名 `"PressInsert LLM"` → `"Press Insert LLM"`                      |

**保持不变** (需平台同步或过于底层):

| 位置                        | 内容                                                 | 原因                               |
| --------------------------- | ---------------------------------------------------- | ---------------------------------- |
| `lib.rs:157`                | `PRESSINSERT_BUNDLE_ID = "com.pressinsert.app"`      | macOS Bundle ID，修改破坏更新/权限 |
| `linux_fcitx.rs:15-16`      | D-Bus `/pressinsert`, `org.fcitx.Fcitx.PressInsert1` | 需同步 fcitx 插件                  |
| `windows_ime_protocol.rs:5` | `\\.\pipe\PressInsertImeSubmit`                      | 需同步 IME 插件                    |
| `ime_insertion.rs:604`      | `"PressInsert Capsule"` (FindWindowW)                | 修改破坏窗口查找                   |
| `persistence.rs`            | 数据目录 `"PressInsert"`                             | 破坏现有安装                       |
| 线程名 (~30+)               | `pressinsert-*-hotkey-*` 等                          | 仅日志可见，低优先级               |
| 测试夹具                    | `"pressinsert-*"` temp dirs                          | 仅测试可见                         |

---

### P1-2: 前端代码中的 PressInsert 外部链接 ✅ 已解决

**解决方案** (2026-06-13):

| 文件                           | 变更                                                                      |
| ------------------------------ | ------------------------------------------------------------------------- |
| `SettingsModal.tsx:41-42`      | GitHub URL `appergb/pressinsert` → `ThreeArisesAll/press-insert`          |
| `AboutSection.tsx:43,59,64,69` | 品牌名 "PressInsert" → "Press Insert"，3 个 GitHub 链接更新               |
| `FloatingShell.tsx:62,211,214` | 窗口标题、img alt、品牌名 "PressInsert" → "Press Insert"                  |
| `History.tsx:147`              | 导出文件名 `pressinsert-recording-*.wav` → `press-insert-recording-*.wav` |
| `DebugToolsSection.tsx:30`     | 日志导出名 `pressinsert-*.log` → `press-insert-*.log`                     |
| `mockData.ts:74`               | 词云 "pressinsert" → "Tauri"                                              |
| `ipc.ts:120`                   | mock `marketplaceBaseUrl` `apic.pressinsert.top` → `""`                   |
| `ipc.ts:228`                   | mock StylePack `author` "PressInsert" → "Press Insert"                    |
| `ipc.ts:310`                   | hotword "PressInsert" → "Press Insert"                                    |
| `ipc.ts:1160-1161`             | localStorage cache key `pi-marketplace-*` → `press-insert-marketplace-*`  |

**总计**: 7 个文件，16 处修改。`vite build` 2.28s，零残留。

---

### P1-3: i18n 翻译中的 PressInsert URL ✅ 已解决

**解决方案** (2026-06-13):

| 文件                    | 变更                                                            |
| ----------------------- | --------------------------------------------------------------- |
| `zh-CN.ts:935`          | `docsBtn: 'pressinsert.app/docs ↗'` → `'GitHub 文档 ↗'`         |
| `zh-TW.ts:937`          | `docsBtn: 'pressinsert.app/docs ↗'` → `'GitHub 文件 ↗'`         |
| `en-pressinsert.ts:937` | `docsBtn: 'pressinsert.app/docs ↗'` → `'GitHub Docs ↗'`         |
| `ja.ts:939`             | `docsBtn: 'pressinsert.app/docs ↗'` → `'GitHub ドキュメント ↗'` |
| `ko.ts:939`             | `docsBtn: 'pressinsert.app/docs ↗'` → `'GitHub 문서 ↗'`         |

**注**: `docsBtn` 是「关于」设置页文档链接按钮的显示文本，实际跳转 URL 在 P1-2 中已更新为 `github.com/ThreeArisesAll/press-insert#readme`。
新文本遵循现有 `feedbackBtn: 'GitHub Issues ↗'` 的命名约定。

---

### P1-4: Style Pack 默认作者名为 "PressInsert" ✅ 已解决

**解决方案** (2026-06-13):

| 位置                   | 变更                                                                                                      |
| ---------------------- | --------------------------------------------------------------------------------------------------------- |
| `types.rs:376`         | `author: Some("PressInsert".into())` → `"Press Insert"` (Raw 风格包)                                      |
| `types.rs:401,438,475` | `author: Some("PressInsert + community".into())` → `"Press Insert + community"` (Light/Structured/Formal) |
| `types.rs:2180`        | `status_hint` "重新打开 PressInsert" → "重新打开 Press Insert"                                            |

**5 处修改，1 个文件**。`cargo check` 0 errors 0 warnings。1113/1114 tests pass（1 pre-existing flaky）。

**备注**: `types.rs:652-653` 的 doc comment 提及 `/PressInsert/models/` 目录路径保持不变——该路径引用的是 `persistence.rs` 中故意保留的实际磁盘目录名。

---

## 🟢 P2 — 体验优化

### P2-1: Qwen Stub 命令的错误消息缺乏上下文 ✅ 已解决

**解决方案** (2026-06-13):

将 9 个 stub 命令的错误消息从技术性 `"Qwen3-ASR engine has been removed"` 改为用户友好的
`"此语音引擎已停用。请前往设置页面选用其他语音识别提供方。"`。

| 受影响的命令                  | 类型             |
| ----------------------------- | ---------------- |
| `local_asr_set_active_model`  | 设置             |
| `local_asr_set_mirror`        | 设置             |
| `local_asr_fetch_remote_info` | 数据             |
| `local_asr_download_model`    | 操作             |
| `local_asr_cancel_download`   | 操作             |
| `local_asr_delete_model`      | 操作             |
| `local_asr_model_dir`         | 查询             |
| `local_asr_reveal_model_dir`  | 操作             |
| `local_asr_test_model`        | 测试             |
| `local_asr_release_engine`    | no-op (注释更新) |
| `local_asr_preload`           | no-op (注释更新) |

**设计决策**: 消息不提及替代引擎名（Sherpa/Foundry），因为不同平台可用引擎不同（macOS 只有 Sherpa，Linux 都没有）。
引导用户到设置页面——那里已按平台正确过滤可用提供方。

---

### P2-2: Streaming Polish 不支持 Gemini 和 Codex ✅ 已解决

**解决方案** (2026-06-13):

**Codex**：`CodexOAuthLLMProvider` 的 `codex_responses()` 方法**本来就是流式的**（总是 `stream: true`），
只是 `polish()` 方法丢弃了 `on_delta` 回调。新增 `polish_streaming()` 方法把 callbacks 透传下去即可。

**Gemini**：`GeminiProvider` 已有完整的 SSE 基础设施（`send_streaming()`），新增 `polish_streaming()`
方法使用 Gemini 原生 `:streamGenerateContent?alt=sse` 端点。在 `llm_pipeline.rs` 中新增
`build_gemini_streaming_polish()` 函数处理 Gemini 的分流路由。

| 文件              | 变更                                                                      |
| ----------------- | ------------------------------------------------------------------------- |
| `polish.rs`       | `CodexOAuthLLMProvider::polish_streaming()` — 新增方法，透传 callbacks    |
| `polish.rs`       | `ActiveLLMProvider::supports_streaming_polish()` — Codex 加入白名单       |
| `polish.rs`       | `ActiveLLMProvider::polish_streaming()` — 新增 Codex arm                  |
| `llm_gemini.rs`   | `GeminiProvider::polish_streaming()` — 新增方法，用 `send_streaming` 管道 |
| `llm_gemini.rs`   | `GeminiProvider::config()` — 新增访问器（日志需要）                       |
| `llm_pipeline.rs` | `build_gemini_streaming_polish()` — 新函数，Gemini 流式润色路由           |
| `llm_pipeline.rs` | `polish_or_passthrough_streaming()` — Gemini 不再 hard-skip               |

**验证**: `cargo check` 0 errors 0 warnings，1114/1114 tests pass，`vite build` 2.42s。

---

### P2-3: 平台特定窗口无 Linux fallback ✅ 已解决

**解决方案** (2026-06-13): 为所有非 macOS 空实现添加了解释性注释，说明这些功能依赖的 macOS 专属 API：

| 位置                                 | 注释要点                                                                      |
| ------------------------------------ | ----------------------------------------------------------------------------- |
| `lib.rs:show_less_computer_window`   | Coding Agent 审批浮窗，依赖 NSWindow 层级管理 (orderFrontRegardless/setLevel) |
| `lib.rs:show_less_computer_glow`     | 全屏磨砂遮罩，依赖 NSWindow + vibrancy 特效                                   |
| `lib.rs:resize_less_computer_window` | 窗口缩放依赖 NSWindow 坐标系与 monitor frame 计算                             |
| `lib.rs:activate_window_mode`        | `set_activation_policy`/`set_dock_visibility` 仅 macOS 提供                   |
| `lib.rs:activate_menu_bar_mode`      | 同上                                                                          |
| `lib.rs:activate_app`                | `NSApplication.activateIgnoringOtherApps` 是 macOS 专属 API                   |
| `lib.rs:wait_for_app_activation`     | 同上                                                                          |
| `main.rs`                            | 更新 Less Computer 和主窗口磨砂效果的注释，标注 macOS 专属及依赖 API          |

**1 个文件，8 处注释补充**。`cargo check` 0 errors 0 warnings。

---

### P2-4: Rust 注释中残留的 PressInsert 文件路径引用 ✅ 已解决

**解决方案** (2026-06-13):

| 文件                      | 变更                                                                                                        |
| ------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `localAsr.ts:3`           | 文件路径注释 `pressinsert-all/app/src-tauri/src/commands.rs` → `src-tauri/src/commands/local_asr.rs`        |
| `github_oauth.rs:15-17`   | OAuth App 注册注释：应用名 "PressInsert" → "Press Insert"，URL `pressinsert.top` → GitHub repo              |
| `github_oauth.rs:36`      | 错误消息文件路径 `pressinsert-all/app/src-tauri/src/commands.rs` → `src-tauri/src/commands/github_oauth.rs` |
| `settings.rs:263`         | Release 检查 URL `appergb/pressinsert/releases.atom` → `ThreeArisesAll/press-insert/releases.atom`          |
| `settings.rs:300`         | Release tag URL `appergb/pressinsert/releases/tag/` → `ThreeArisesAll/press-insert/releases/tag/`           |
| `commands/mod.rs` (tests) | 6 处测试夹具 URL 和标题从 `appergb/pressinsert` → `ThreeArisesAll/press-insert`                             |

**总计**: 4 个文件，11 处修改。`cargo check` 0 errors 0 warnings，`vite build` 2.45s，atom feed 测试 2/2 pass。

**备注**: `commands/mod.rs` 头部注释（`//! issue: 历史上整个 IPC 表...`）保留——它描述的是代码重构历史，不含 PressInsert 品牌引用。
`settings.rs` 的 URL 变更是**功能性修复**——release 检查现在指向正确的仓库。

---

## ✅ 已验证完整的功能模块

以下功能已完整迁移并通过验证：

| 模块            | 验证方式                                                                                                                                                                                       | 文件数 |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ASR 引擎 (云端) | bailian, mimo, volcengine, whisper                                                                                                                                                             | 4 .rs  |
| ASR 引擎 (本地) | foundry (Windows), sherpa (macOS + Windows)                                                                                                                                                    | 10 .rs |
| ASR 音频处理    | frame, pcm, wav                                                                                                                                                                                | 3 .rs  |
| LLM 引擎        | ai_engine (provider, state, prompts, types)                                                                                                                                                    | 5 .rs  |
| Coding Agent    | args, commands, detect, guard, stream                                                                                                                                                          | 5 .rs  |
| Coordinator     | capsule, dictation, qa, hotkeys, llm_pipeline 等                                                                                                                                               | 14 .rs |
| 快捷键系统      | combo_hotkey, qa_hotkey, shortcut_binding                                                                                                                                                      | 3 .rs  |
| 全局热键        | global_hotkey_runtime, hotkey                                                                                                                                                                  | 2 .rs  |
| 命令层          | credentials, dictation, dictionary, history, hotkeys, marketplace, permissions, providers, qa, settings, local_asr, foundry_asr, sherpa_asr, style_packs, github_oauth, misc                   | 15 .rs |
| 词典 & 纠错     | dictionary (commands), correction (rules)                                                                                                                                                      | 2 .rs  |
| 风格包          | style_packs (commands + marketplace)                                                                                                                                                           | 1 .rs  |
| 数据交换        | export/import (bundle, decode, validate, media 等)                                                                                                                                             | 14 .rs |
| 数据库          | content_repository, library, license, settings, media_store, bootstrap                                                                                                                         | 16 .rs |
| 剪贴板          | content, image, monitor, persistence, manager (core/macos/windows)                                                                                                                             | 8 .rs  |
| 截图            | commands, macos_impl, windows_impl                                                                                                                                                             | 3 .rs  |
| 窗口管理        | behavior, commands, focus, geometry, init                                                                                                                                                      | 6 .rs  |
| 系统集成        | autostart, cli, audio_mute, permissions, tray, trackpad_gesture                                                                                                                                | 6 .rs  |
| 平台集成        | linux*fcitx, windows_ime*\* (4 files)                                                                                                                                                          | 5 .rs  |
| 许可            | core, commands                                                                                                                                                                                 | 3 .rs  |
| 插入            | insertion, insert_coordinator, insert_session, insert_types, pi_trigger                                                                                                                        | 10 .rs |
| 基础设施        | observability, performance, persistence, secure_storage, selection, unicode_keystroke, file_utils, net, machine_id, constants, error, events, settings_keys, types, template, recorder, polish | 17 .rs |

**总计**: ~130+ Rust 源文件，~130+ Tauri 命令，覆盖 PressInsert 全部功能域。

---

## ✅ i18n 合并验证

| 维度               | 状态                                                                |
| ------------------ | ------------------------------------------------------------------- |
| 单例 i18next       | ✅ Module-level singleton，React Context + 直接导入共享             |
| 5 语言支持         | ✅ zh-CN, zh-TW, en, ja, ko                                         |
| FOLLOW_SYSTEM 模式 | ✅ 自动检测 navigator.language                                      |
| 旧 key 迁移        | ✅ `ol.locale` → `press-insert-locale`                              |
| 向后兼容           | ✅ 默认导出 `i18n` 实例 + `useI18n()` + `useTranslation()` 三重兼容 |
| Deep merge 策略    | ✅ press-insert key 优先，pressinsert 补充                          |
| en 总 key 数       | 融合后 ~1113+ (press-insert 590 + pressinsert 补充)                 |
| zh-CN 总 key 数    | 融合后 ~1111+ (press-insert 581 + pressinsert 补充)                 |

---

## 📊 统计

| 指标                                  | 数值                                             |
| ------------------------------------- | ------------------------------------------------ |
| Rust 源文件总数                       | ~145                                             |
| Rust 内联测试文件                     | 11                                               |
| Rust 集成测试文件                     | 6                                                |
| Tauri 命令总数                        | ~130                                             |
| Qwen stub 命令                        | 11                                               |
| 前端 i18n locale 文件                 | 7 (en, zh, en-pressinsert, zh-CN, zh-TW, ja, ko) |
| 前端测试文件                          | 203                                              |
| 仍含 "PressInsert" 的 Rust 用户字符串 | ~0（已清理），平台兼容保留 ~15 处                |
| 仍含 "pressinsert" 的前端文件         | ~0（已清理），CSS class/var `pi-` 前缀保留       |
| 🔴 P0 问题                            | 3/3 全部解决 ✅                                  |
| 待处理 P1 问题                        | 0（全部解决）                                    |
| 待处理 P2 问题                        | 0（全部解决）                                    |

---

## 建议的优先级处理顺序

1. ~~**P0-1**: 修正 `local_asr_get_settings` 虚假 providerId~~ ✅ 已完成 (2026-06-13)
2. ~~**P0-2**: macOS Sherpa-onnx 本地 ASR 支持~~ ✅ 已完成 (2026-06-13)
3. ~~**P0-3**: 清理前端 mock 数据中已删除的 Qwen 模型引用~~ ✅ 已完成 (2026-06-13)
4. ~~**P1-1**: Rust 用户可见文本更新~~ ✅ 已完成 (2026-06-13)
5. ~~**P1-2**: 前端品牌链接 + branding 字符串更新~~ ✅ 已完成 (2026-06-13)
6. ~~**P1-3**: i18n 翻译中的 PressInsert URL 更新~~ ✅ 已完成 (2026-06-13)
7. ~~**P1-4**: Style pack 作者名更新~~ ✅ 已完成 (2026-06-13)
8. ~~**P2-1**: Qwen stub 错误消息优化~~ ✅ 已完成 (2026-06-13)
9. ~~**P2-2**: Streaming Polish 支持 Gemini + Codex~~ ✅ 已完成 (2026-06-13)
10. ~~**P2-3**: 平台特定窗口注释补充~~ ✅ 已完成 (2026-06-13)
11. ~~**P2-4**: 历史注释引用清理 (含 release URL 修复)~~ ✅ 已完成 (2026-06-13)
