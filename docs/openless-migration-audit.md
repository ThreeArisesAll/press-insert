# OpenLess 功能迁移审计报告

> 审查日期: 2026-06-13（最后更新 2026-06-13）
> 审计范围: 复刻参考代码库 OpenLess 全部功能 → press-insert
> 已解决: P0-1 (虚假 providerId), P0-2 (macOS Sherpa-onnx), P0-3 (前端 mock), P1-1 (Rust 字符串), P1-2 (前端品牌链接), P1-3 (i18n 翻译 URL), P1-4 (Style Pack 作者名)
> 剩余: P2-1~P2-4 (体验优化)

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

### P1-1: Rust 代码中的 "OpenLess" 硬编码字符串 ✅ 已完成 (用户可见部分)

**已修改** (2026-06-13):

| 文件                              | 变更                                                                 |
| --------------------------------- | -------------------------------------------------------------------- |
| `lib.rs:779`                      | 托盘菜单 "退出 OpenLess" → "退出 Press Insert"                       |
| `lib.rs:514,520,526,529`          | 日志目录 `"OpenLess"/"openless"` → `"PressInsert"` (macOS/Win/Linux) |
| `lib.rs:541`                      | 日志轮转 `"openless.log.1"` → `"press-insert.log.1"`                 |
| `lib.rs:557`                      | 日志文件 `"openless.log"` → `"press-insert.log"`                     |
| `lib.rs:907`                      | 线程名 `"openless-tray-mic-watch"` → `"press-insert-tray-mic-watch"` |
| `net.rs:29`                       | User-Agent `"OpenLess/"` → `"PressInsert/"`                          |
| `recorder.rs:97,212`              | 线程名 `"openless-recorder*"` → `"press-insert-recorder*"`           |
| `commands/misc.rs:111`            | 导出日志路径 → `"press-insert.log"`                                  |
| `commands/github_oauth.rs`        | GitHub OAuth User-Agent `"OpenLess"` → `"PressInsert"` (3 处)        |
| `coordinator/llm_pipeline.rs:671` | LLM 配置名 `"OpenLess LLM"` → `"Press Insert LLM"`                   |

**保持不变** (需平台同步或过于底层):

| 位置                        | 内容                                           | 原因                               |
| --------------------------- | ---------------------------------------------- | ---------------------------------- |
| `lib.rs:157`                | `OPENLESS_BUNDLE_ID = "com.openless.app"`      | macOS Bundle ID，修改破坏更新/权限 |
| `linux_fcitx.rs:15-16`      | D-Bus `/openless`, `org.fcitx.Fcitx.OpenLess1` | 需同步 fcitx 插件                  |
| `windows_ime_protocol.rs:5` | `\\.\pipe\OpenLessImeSubmit`                   | 需同步 IME 插件                    |
| `ime_insertion.rs:604`      | `"OpenLess Capsule"` (FindWindowW)             | 修改破坏窗口查找                   |
| `persistence.rs`            | 数据目录 `"OpenLess"`                          | 破坏现有安装                       |
| 线程名 (~30+)               | `openless-*-hotkey-*` 等                       | 仅日志可见，低优先级               |
| 测试夹具                    | `"openless-*"` temp dirs                       | 仅测试可见                         |

---

### P1-2: 前端代码中的 OpenLess 外部链接 ✅ 已解决

**解决方案** (2026-06-13):

| 文件                           | 变更                                                                     |
| ------------------------------ | ------------------------------------------------------------------------ |
| `SettingsModal.tsx:41-42`      | GitHub URL `appergb/openless` → `ThreeArisesAll/press-insert`            |
| `AboutSection.tsx:43,59,64,69` | 品牌名 "OpenLess" → "Press Insert"，3 个 GitHub 链接更新                 |
| `FloatingShell.tsx:62,211,214` | 窗口标题、img alt、品牌名 "OpenLess" → "Press Insert"                    |
| `History.tsx:147`              | 导出文件名 `openless-recording-*.wav` → `press-insert-recording-*.wav`   |
| `DebugToolsSection.tsx:30`     | 日志导出名 `openless-*.log` → `press-insert-*.log`                       |
| `mockData.ts:74`               | 词云 "openless" → "Tauri"                                                |
| `ipc.ts:120`                   | mock `marketplaceBaseUrl` `apic.openless.top` → `""`                     |
| `ipc.ts:228`                   | mock StylePack `author` "OpenLess" → "Press Insert"                      |
| `ipc.ts:310`                   | hotword "OpenLess" → "Press Insert"                                      |
| `ipc.ts:1160-1161`             | localStorage cache key `ol-marketplace-*` → `press-insert-marketplace-*` |

**总计**: 7 个文件，16 处修改。`vite build` 2.28s，零残留。

---

### P1-3: i18n 翻译中的 OpenLess URL ✅ 已解决

**解决方案** (2026-06-13):

| 文件                 | 变更                                                         |
| -------------------- | ------------------------------------------------------------ |
| `zh-CN.ts:935`       | `docsBtn: 'openless.app/docs ↗'` → `'GitHub 文档 ↗'`         |
| `zh-TW.ts:937`       | `docsBtn: 'openless.app/docs ↗'` → `'GitHub 文件 ↗'`         |
| `en-openless.ts:937` | `docsBtn: 'openless.app/docs ↗'` → `'GitHub Docs ↗'`         |
| `ja.ts:939`          | `docsBtn: 'openless.app/docs ↗'` → `'GitHub ドキュメント ↗'` |
| `ko.ts:939`          | `docsBtn: 'openless.app/docs ↗'` → `'GitHub 문서 ↗'`         |

**注**: `docsBtn` 是「关于」设置页文档链接按钮的显示文本，实际跳转 URL 在 P1-2 中已更新为 `github.com/ThreeArisesAll/press-insert#readme`。
新文本遵循现有 `feedbackBtn: 'GitHub Issues ↗'` 的命名约定。

---

### P1-4: Style Pack 默认作者名为 "OpenLess" ✅ 已解决

**解决方案** (2026-06-13):

| 位置                   | 变更                                                                                                   |
| ---------------------- | ------------------------------------------------------------------------------------------------------ |
| `types.rs:376`         | `author: Some("OpenLess".into())` → `"Press Insert"` (Raw 风格包)                                      |
| `types.rs:401,438,475` | `author: Some("OpenLess + community".into())` → `"Press Insert + community"` (Light/Structured/Formal) |
| `types.rs:2180`        | `status_hint` "重新打开 OpenLess" → "重新打开 Press Insert"                                            |

**5 处修改，1 个文件**。`cargo check` 0 errors 0 warnings。1113/1114 tests pass（1 pre-existing flaky）。

**备注**: `types.rs:652-653` 的 doc comment 提及 `/OpenLess/models/` 目录路径保持不变——该路径引用的是 `persistence.rs` 中故意保留的实际磁盘目录名。

---

## 🟢 P2 — 体验优化

### P2-1: Qwen Stub 命令的错误消息缺乏上下文

当前 11 个 stub 命令统一返回 `Err("Qwen3-ASR engine has been removed")`。用户不会理解技术细节。

**建议**: 前端在 macOS 上隐藏这些 UI 元素，或后端返回更友好的消息如 "本地语音识别引擎暂不可用"。

---

### P2-2: Streaming Polish 不支持 Gemini 和 Codex

**文件**: `polish.rs:136`, `llm_pipeline.rs:134`

```rust
"streaming polish not implemented for codex provider (v1)"
"streaming polish skipped: active LLM provider=gemini (v1 not implemented)"
```

这两个 provider 会 fallback 到一次性润色，功能可用但体验降级。

---

### P2-3: 平台特定窗口无 Linux fallback

以下窗口在非 macOS 平台上为空实现 (`{}`)：

- `less-computer` 窗口
- `less-computer-glow` 窗口
- macOS 专属的 window activation/key 管理

这些是设计如此（这些功能确实只在 macOS 上存在），但注释不够清晰。

---

### P2-4: Rust 注释中残留的 OpenLess 文件路径引用

**文件**: `commands/mod.rs:4`

```rust
//! issue: 历史上整个 IPC 表（127 个 `#[tauri::command]` + 跨域 helper）挤在单个
```

以及 `localAsr.ts:3`:

```typescript
// 后端命令定义：openless-all/app/src-tauri/src/commands.rs `local_asr_*`
```

这些历史注释可考虑更新。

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

**总计**: ~130+ Rust 源文件，~130+ Tauri 命令，覆盖 OpenLess 全部功能域。

---

## ✅ i18n 合并验证

| 维度               | 状态                                                                |
| ------------------ | ------------------------------------------------------------------- |
| 单例 i18next       | ✅ Module-level singleton，React Context + 直接导入共享             |
| 5 语言支持         | ✅ zh-CN, zh-TW, en, ja, ko                                         |
| FOLLOW_SYSTEM 模式 | ✅ 自动检测 navigator.language                                      |
| 旧 key 迁移        | ✅ `ol.locale` → `press-insert-locale`                              |
| 向后兼容           | ✅ 默认导出 `i18n` 实例 + `useI18n()` + `useTranslation()` 三重兼容 |
| Deep merge 策略    | ✅ press-insert key 优先，openless 补充                             |
| en 总 key 数       | 融合后 ~1113+ (press-insert 590 + openless 补充)                    |
| zh-CN 总 key 数    | 融合后 ~1111+ (press-insert 581 + openless 补充)                    |

---

## 📊 统计

| 指标                               | 数值                                          |
| ---------------------------------- | --------------------------------------------- |
| Rust 源文件总数                    | ~145                                          |
| Rust 内联测试文件                  | 11                                            |
| Rust 集成测试文件                  | 6                                             |
| Tauri 命令总数                     | ~130                                          |
| Qwen stub 命令                     | 11                                            |
| 前端 i18n locale 文件              | 7 (en, zh, en-openless, zh-CN, zh-TW, ja, ko) |
| 前端测试文件                       | 203                                           |
| 仍含 "OpenLess" 的 Rust 用户字符串 | ~0（已清理），平台兼容保留 ~15 处             |
| 仍含 "openless" 的前端文件         | ~0（已清理），CSS class/var `ol-` 前缀保留    |
| 🔴 P0 问题                         | 3/3 全部解决 ✅                               |
| 待处理 P1 问题                     | 0（全部解决）                                 |
| 待处理 P2 问题                     | 4                                             |

---

## 建议的优先级处理顺序

1. ~~**P0-1**: 修正 `local_asr_get_settings` 虚假 providerId~~ ✅ 已完成 (2026-06-13)
2. ~~**P0-2**: macOS Sherpa-onnx 本地 ASR 支持~~ ✅ 已完成 (2026-06-13)
3. ~~**P0-3**: 清理前端 mock 数据中已删除的 Qwen 模型引用~~ ✅ 已完成 (2026-06-13)
4. ~~**P1-1**: Rust 用户可见文本更新~~ ✅ 已完成 (2026-06-13)
5. ~~**P1-2**: 前端品牌链接 + branding 字符串更新~~ ✅ 已完成 (2026-06-13)
6. ~~**P1-3**: i18n 翻译中的 OpenLess URL 更新~~ ✅ 已完成 (2026-06-13)
7. ~~**P1-4**: Style pack 作者名更新~~ ✅ 已完成 (2026-06-13)
8. **P2**: 体验优化 → 按需处理
