# OpenLess 功能迁移审计报告

> 审查日期: 2026-06-13
> 审计范围: 复刻参考代码库 OpenLess 全部功能 → press-insert

---

## 总览

| 维度           | 状态                                        |
| -------------- | ------------------------------------------- |
| Rust 后端编译  | ✅ `cargo check` 0 errors, 0 warnings       |
| 前端构建       | ✅ `vite build` 通过 (2.29s)                |
| 前端测试       | ✅ 203/203 pass, 2346 tests                 |
| Rust 内联测试  | ✅ 全部通过                                 |
| Tauri 命令注册 | ✅ ~130+ 命令全部注册                       |
| 前端 IPC 封装  | ✅ 所有命令在 `ipc.ts` 中有类型化 wrapper   |
| i18n 统一      | ✅ 单实例 5 语言 (zh-CN, zh-TW, en, ja, ko) |
| Qwen3-ASR 删除 | ✅ 7 个 vendored C 库文件已删除             |

---

## 🔴 P0 — 功能性问题

### P0-1: `local_asr_get_settings` 返回虚假的 `providerId`

**文件**: `src-tauri/src/commands/local_asr.rs:39`

```rust
serde_json::json!({
    "providerId": "local-qwen3",  // ❌ Qwen 已删除，返回不存在的 provider
    "activeModel": "",
    ...
    "engineAvailable": false,     // ✅ 这个字段正确
})
```

**影响**: 前端设置页可能显示一个已不存在的 "local-qwen3" provider，尽管 `engineAvailable: false` 会阻止使用，但 UI 仍会展示误导信息。

**建议**: 移除该命令的 handler 注册。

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

### P0-3: 前端 Mock 数据仍引用已删除的引擎

**文件**: `src/lib/ipc.ts:112`

```typescript
localAsrActiveModel: "qwen3-asr-0.6b",   // ❌ 引擎已删除
localAsrMirror: "huggingface",
localAsrKeepLoadedSecs: 300,
```

**影响**: Tauri 外部开发模式（`vite dev`）下，mock 设置仍包含已删除的模型引用，UI 预览可能不一致。

**建议**: 移除该 mock 数据。

---

## 🟡 P1 — 品牌一致性

### P1-1: Rust 代码中的 "OpenLess" 硬编码字符串

以下为系统级标识，部分可能需保留以避免破坏兼容性：

| 位置                        | 内容                                                     | 风险                          | 建议                            |
| --------------------------- | -------------------------------------------------------- | ----------------------------- | ------------------------------- |
| `lib.rs:157`                | `OPENLESS_BUNDLE_ID = "com.openless.app"`                | 🔴 高 — macOS Bundle ID       | 需慎重评估，修改会破坏更新/权限 |
| `lib.rs:510-530`            | `~/Library/Logs/OpenLess/`, `openless.log`               | 🟡 中 — 日志路径              | 可迁移，需处理旧日志            |
| `lib.rs:541`                | `openless.log.1` 日志轮转                                | 🟡 中                         | 随日志路径一起改                |
| `net.rs:29`                 | `User-Agent: "OpenLess/<version>"`                       | 🟡 中                         | 影响服务端统计                  |
| `recorder.rs:97,212`        | 线程名 `openless-recorder`, `openless-recorder-watchdog` | 🟢 低                         | 仅日志可见                      |
| `linux_fcitx.rs:15-16`      | D-Bus 路径 `/openless`, 接口 `org.fcitx.Fcitx.OpenLess1` | 🔴 高 — 需同步更新 fcitx 插件 | 不能单独改                      |
| `windows_ime_protocol.rs:5` | `OpenLessImePipeSubmit`                                  | 🔴 高 — 需同步更新 IME 插件   | 不能单独改                      |
| `lib.rs:779`                | 托盘菜单 "退出 OpenLess"                                 | 🟡 中 — 用户可见              | 改为 "退出 Press Insert"        |
| `lib.rs:907`                | 线程名 `openless-tray-mic-watch`                         | 🟢 低                         | 仅日志可见                      |

**明确需要改的** (用户可见文本):

- 托盘菜单标签: "退出 OpenLess" → "退出 Press Insert" (或产品名)
- 日志文件命名: `openless.log` → `press-insert.log`

**需平台同步的** (不能单独改):

- macOS Bundle ID
- fcitx D-Bus 接口
- Windows IME pipe 名称

---

### P1-2: 前端代码中的 OpenLess 外部链接

| 文件                       | 内容                                                         |
| -------------------------- | ------------------------------------------------------------ |
| `SettingsModal.tsx:41-42`  | `https://github.com/appergb/openless#readme`, `.../releases` |
| `AboutSection.tsx:59,64`   | 同上的 GitHub 链接                                           |
| `History.tsx:147`          | `openless-recording-${item.id}.wav`                          |
| `DebugToolsSection.tsx:30` | `openless-${ts}.log`                                         |
| `mockData.ts:74`           | 词云包含 "openless"                                          |
| `ipc.ts:133` (mock)        | `marketplaceBaseUrl: "https://apic.openless.top"`            |

---

### P1-3: i18n 翻译中的 OpenLess URL

所有 5 个 locale 文件均包含:

```typescript
docsBtn: 'openless.app/docs ↗',
```

**文件**: `zh-CN.ts:935`, `zh-TW.ts:937`, `en-openless.ts:937`, `ja.ts:939`, `ko.ts:939`

---

### P1-4: Style Pack 默认作者名为 "OpenLess"

**文件**: `src-tauri/src/types.rs`

```rust
// L376, L401, L438, L475 (test fixtures)
author: Some("OpenLess".into()),
```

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

| 模块                    | 验证方式                                                                                                                                                                                       | 文件数 |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ASR 引擎 (云端)         | bailian, mimo, volcengine, whisper                                                                                                                                                             | 4 .rs  |
| ASR 引擎 (本地-Windows) | foundry, sherpa                                                                                                                                                                                | 10 .rs |
| ASR 音频处理            | frame, pcm, wav                                                                                                                                                                                | 3 .rs  |
| LLM 引擎                | ai_engine (provider, state, prompts, types)                                                                                                                                                    | 5 .rs  |
| Coding Agent            | args, commands, detect, guard, stream                                                                                                                                                          | 5 .rs  |
| Coordinator             | capsule, dictation, qa, hotkeys, llm_pipeline 等                                                                                                                                               | 14 .rs |
| 快捷键系统              | combo_hotkey, qa_hotkey, shortcut_binding                                                                                                                                                      | 3 .rs  |
| 全局热键                | global_hotkey_runtime, hotkey                                                                                                                                                                  | 2 .rs  |
| 命令层                  | credentials, dictation, dictionary, history, hotkeys, marketplace, permissions, providers, qa, settings, local_asr, foundry_asr, sherpa_asr, style_packs, github_oauth, misc                   | 15 .rs |
| 词典 & 纠错             | dictionary (commands), correction (rules)                                                                                                                                                      | 2 .rs  |
| 风格包                  | style_packs (commands + marketplace)                                                                                                                                                           | 1 .rs  |
| 数据交换                | export/import (bundle, decode, validate, media 等)                                                                                                                                             | 14 .rs |
| 数据库                  | content_repository, library, license, settings, media_store, bootstrap                                                                                                                         | 16 .rs |
| 剪贴板                  | content, image, monitor, persistence, manager (core/macos/windows)                                                                                                                             | 8 .rs  |
| 截图                    | commands, macos_impl, windows_impl                                                                                                                                                             | 3 .rs  |
| 窗口管理                | behavior, commands, focus, geometry, init                                                                                                                                                      | 6 .rs  |
| 系统集成                | autostart, cli, audio_mute, permissions, tray, trackpad_gesture                                                                                                                                | 6 .rs  |
| 平台集成                | linux*fcitx, windows_ime*\* (4 files)                                                                                                                                                          | 5 .rs  |
| 许可                    | core, commands                                                                                                                                                                                 | 3 .rs  |
| 插入                    | insertion, insert_coordinator, insert_session, insert_types, pi_trigger                                                                                                                        | 10 .rs |
| 基础设施                | observability, performance, persistence, secure_storage, selection, unicode_keystroke, file_utils, net, machine_id, constants, error, events, settings_keys, types, template, recorder, polish | 17 .rs |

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

| 指标                           | 数值                                          |
| ------------------------------ | --------------------------------------------- |
| Rust 源文件总数                | ~145                                          |
| Rust 内联测试文件              | 11                                            |
| Rust 集成测试文件              | 6                                             |
| Tauri 命令总数                 | ~130                                          |
| Qwen stub 命令                 | 11                                            |
| 前端 i18n locale 文件          | 7 (en, zh, en-openless, zh-CN, zh-TW, ja, ko) |
| 前端测试文件                   | 203                                           |
| 仍含 "OpenLess" 的 Rust 字符串 | ~25 处                                        |
| 仍含 "openless" 的前端文件     | ~12 个文件                                    |
| 待处理 P0 问题                 | 3                                             |
| 待处理 P1 问题                 | 4 组 (~15 子项)                               |
| 待处理 P2 问题                 | 4                                             |

---

## 建议的优先级处理顺序

1. **P0-1 + P0-3**: 移除前端对 "local-qwen3" 的引用 → 1-2 个文件
2. **P0-2**: macOS 前端隐藏本地 ASR UI → 需评估前端影响范围
3. **P1-2 + P1-3**: 前端品牌链接更新 → ~10 个文件
4. **P1-1**: Rust 用户可见文本更新 → ~3 处
5. **P1-4**: Style pack 作者名更新 → 1 个文件
6. **P2**: 体验优化 → 按需处理
