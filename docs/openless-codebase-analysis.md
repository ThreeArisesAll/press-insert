# PressInsert 代码库深度分析

> 分析日期：2026-06-09
> 代码库版本：v1.3.6-3
> 仓库地址：https://github.com/appergb/pressinsert

---

## 一、项目概览

PressInsert 是一款**开源跨平台语音输入工具**，定位为 Typeless、Wispr Flow、Lazy、Superwhisper 等商业产品的免费替代品。核心功能是：按住全局快捷键说话 → ASR 转写 → AI 润色 → 文本插入光标处。

### 核心特性

| 特性               | 说明                                                                       |
| ------------------ | -------------------------------------------------------------------------- |
| **语音输入**       | 按住快捷键说话，松开后自动转写+润色+插入                                   |
| **AI 润色模式**    | Raw（原文）、Light（轻度润色）、Structured（清晰结构）、Formal（正式表达） |
| **风格包系统**     | 内置 4 种风格 + 社区风格包市场（Marketplace）                              |
| **流式插入**       | 润色结果逐字符实时写入光标，降低感知延迟                                   |
| **划词问答（QA）** | 选中文本后按热键，对选区内容进行语音追问                                   |
| **Less Computer**  | 语音 Agent 模式，用语音操控电脑（macOS only）                              |
| **本地 ASR**       | 支持 Qwen3-ASR、Foundry Local Whisper、Sherpa-ONNX 本地推理                |
| **多语言**         | 中英日韩 i18n，支持繁简自动转换                                            |
| **翻译模式**       | 按住 Shift 说话，输出翻译结果                                              |
| **跨平台**         | macOS 12+、Windows 10+、Linux（实验性）                                    |

### 技术栈

| 层       | 技术                                                                            |
| -------- | ------------------------------------------------------------------------------- |
| 桌面框架 | Tauri 2.x                                                                       |
| 后端语言 | Rust 2021 (edition)                                                             |
| 前端框架 | React 18 + TypeScript + Vite                                                    |
| 动画     | Framer Motion                                                                   |
| 国际化   | i18next + react-i18next                                                         |
| 音频采集 | cpal (Rust)                                                                     |
| 全局热键 | global-hotkey + 平台原生（CGEventTap / WH_KEYBOARD_LL / fcitx5）                |
| 文本插入 | enigo + arboard + 平台原生（CGEvent / SendInput / fcitx5 CommitText）           |
| ASR      | 火山引擎流式 ASR / 阿里百炼 / Whisper / Qwen3-ASR / Foundry Local / Sherpa-ONNX |
| LLM      | OpenAI-compatible API / Gemini / Codex OAuth                                    |
| 窗口磨砂 | window-vibrancy（macOS NSVisualEffectView / Windows Mica）                      |

---

## 二、目录结构

```
pressinsert/
├── .github/              # CI/CD、Issue 模板、PR 模板
│   ├── workflows/
│   │   ├── ci.yml
│   │   ├── release-tauri.yml
│   │   ├── claude.yml
│   │   └── pr-agent.yml
│   └── ISSUE_TEMPLATE/
├── .cargo/               # Cargo 构建配置
├── Casks/                # Homebrew Cask 定义
├── Examples/             # 示例数据（polish-reference-examples.sample.jsonl）
├── assets/               # 团队成员头像
├── docs/                 # 文档
│   ├── superpowers/      # 设计/计划文档
│   ├── references/       # 参考工作流
│   ├── tauri-csp.md
│   ├── volcengine-setup.md
│   └── ...
├── pressinsert-all/         # 核心代码（monorepo）
│   ├── app/              # Tauri 应用主体
│   │   ├── src/          # React 前端
│   │   ├── src-tauri/    # Rust 后端
│   │   ├── scripts/      # 构建/测试脚本
│   │   └── windows-ime/  # Windows IME 原生 DLL
│   ├── design_handoff_pressinsert/  # 设计稿（JSX/CSS/HTML）
│   └── scripts/          # fcitx5 插件注入脚本
├── scripts/              # 版本管理/审计脚本
│   ├── bump-version.sh
│   ├── finding-helper.sh
│   └── audit-system-level.sh
├── README.md
├── README.zh.md
├── USAGE.md
└── LICENSE
```

---

## 三、后端架构（Rust / src-tauri）

### 3.1 模块总览

`lib.rs` 是入口，声明了约 30 个模块。核心模块职责如下：

| 模块            | 职责                                        | 关键文件                                                         |
| --------------- | ------------------------------------------- | ---------------------------------------------------------------- |
| `coordinator`   | 听写状态机，驱动整个录音→转写→润色→插入流程 | `coordinator.rs` + 14 个子模块                                   |
| `asr`           | 流式/批量 ASR 提供者                        | `volcengine.rs`, `bailian.rs`, `whisper.rs`, `mimo.rs`, `local/` |
| `polish`        | OpenAI-compatible LLM 润色客户端            | `polish.rs`                                                      |
| `recorder`      | 麦克风采集（cpal → 16kHz mono Int16 PCM）   | `recorder.rs`                                                    |
| `insertion`     | 跨平台文本插入（AX/剪贴板/fcitx5）          | `insertion.rs`                                                   |
| `hotkey`        | 全局热键监听（平台原生）                    | `hotkey.rs`                                                      |
| `commands`      | Tauri IPC 命令层（前端调用入口）            | `commands/` 目录                                                 |
| `persistence`   | 历史记录、偏好设置、凭据库持久化            | `persistence.rs`                                                 |
| `types`         | 跨 IPC 边界的共享类型                       | `types.rs`                                                       |
| `selection`     | 划词选区捕获（Accessibility API）           | `selection.rs`                                                   |
| `correction`    | ASR 纠错规则引擎                            | `correction.rs`                                                  |
| `coding_agent`  | Less Computer 语音 Agent                    | `coding_agent/`                                                  |
| `windows_ime_*` | Windows TSF/IME 集成                        | 4 个文件                                                         |
| `linux_fcitx`   | Linux fcitx5 插件集成                       | `linux_fcitx.rs`                                                 |
| `llm_gemini`    | Gemini LLM 提供者                           | `llm_gemini.rs`                                                  |

### 3.2 Coordinator 状态机

`coordinator` 是整个后端的核心，是一个**听写会话状态机**。它被拆分为 14 个子模块：

```
coordinator/
├── mod.rs                  # Coordinator 结构体 + 主循环
├── asr_setup.rs            # ASR 提供者初始化
├── capsule.rs              # 胶囊窗口状态管理
├── dictation.rs            # 热键边缘事件处理（pressed/released）
├── dictation_end.rs        # 会话结束逻辑
├── dictation_session.rs    # 会话生命周期（begin/cancel/stop）
├── dictation_streaming.rs  # 流式插入逻辑
├── dictation_voice_agent.rs # 语音 Agent 会话
├── hotkey_supervisors.rs   # 热键监听线程管理
├── ime_insertion.rs        # Windows IME 插入路径
├── llm_pipeline.rs         # LLM 润色管线
├── qa.rs                   # 划词问答逻辑
├── qa_session.rs           # QA 会话管理
├── resources.rs            # 资源管理
├── tests.rs                # 测试
└── voice_agent_hotkeys.rs  # 语音 Agent 热键
```

**会话阶段（SessionPhase）**：

- `Idle` → `Starting` → `Listening` → `Processing` → `Inserting` → `Idle`
- 任意阶段可进入 `Cancelled`

### 3.3 ASR 提供者体系

ASR 模块采用 trait 抽象 + 多提供者实现：

```rust
pub trait AudioConsumer: Send + Sync {
    fn consume_pcm_chunk(&self, pcm: &[u8]);
}
```

**云端 ASR**：

- `VolcengineStreamingASR` — 火山引擎 SAUC 大模型流式 ASR（参考实现）
- `BailianRealtimeASR` — 阿里百炼实时 ASR
- `WhisperBatchASR` — OpenAI Whisper 批量 ASR
- `MimoBatchASR` — Mimo 批量 ASR

**本地 ASR**（`asr/local/`）：

- `QwenEngine` — Qwen3-ASR（0.6B / 1.7B），通过 FFI 调用 C 库
- `FoundryLocalWhisperAsr` — Windows Foundry Local Whisper（WinML）
- `SherpaOnnxAsr` — Windows Sherpa-ONNX 本地 ASR

本地 ASR 有独立的模型下载管理器（`DownloadManager`）、缓存系统和引擎生命周期管理（`keep_loaded_secs` 驻留策略）。

### 3.4 LLM 润色管线

`polish.rs` 实现了 OpenAI-compatible chat completions 客户端：

- 支持多 provider（`ark`、`openai`、自定义 OpenAI-compatible）
- 支持 `thinking_enabled` 推理模式
- 支持 Gemini 专用路径（`llm_gemini.rs`）
- 支持 Codex OAuth 路径
- 温度默认 0.3，超时 30s

**风格包（Style Pack）系统**是润色的核心差异化：

- 4 种内置风格，每种有详细的中文 prompt（含角色、规则、示例）
- 支持用户自定义 prompt
- 支持热词注入（`{{HOTWORDS}}` 占位符）
- 支持对话感知上下文（最近 N 分钟的历史）
- 社区风格包 Marketplace（上传、下载、点赞）

### 3.5 文本插入

`insertion.rs` 实现了跨平台文本插入：

| 平台    | 策略                                             |
| ------- | ------------------------------------------------ |
| macOS   | CGEvent 直写 + AX API + Cmd+V fallback           |
| Windows | 剪贴板 + SendInput / TSF IME / Unicode keystroke |
| Linux   | fcitx5 CommitText → 剪贴板 fallback              |

流式插入（`dictation_streaming.rs`）：LLM 逐 token 到达时，逐字符模拟键盘事件输出。

### 3.6 窗口系统

Tauri 配置了 5 个窗口：

| 窗口                 | 用途                | 特点                               |
| -------------------- | ------------------- | ---------------------------------- |
| `main`               | 主设置窗口          | 1240×800，磨砂背景，overlay 标题栏 |
| `capsule`            | 录音状态胶囊        | 220×110，透明，置顶，无焦点        |
| `qa`                 | 划词问答浮窗        | 380×440，透明，置顶，无焦点        |
| `less-computer`      | 语音 Agent 聊天浮窗 | 400×可变高，macOS only             |
| `less-computer-glow` | 全屏彩虹描边浮层    | 铺满屏幕，点击穿透，macOS only     |

**焦点管理策略**（核心设计）：

- macOS：`orderFrontRegardless` — 窗口可见但不成为 key window，不抢前台 app 焦点
- Windows：`show() + set_focus()` — 需要短暂抢前台（WebView2 子窗口的 focus 模型限制）
- Linux：`focus: false` 静态配置 → 非激活窗口

### 3.7 安全与持久化

- **凭据库**：使用系统 keyring（macOS Keychain / Windows Credential Manager / Linux Secret Service）
- **历史记录**：HMAC-SHA256 完整性校验（`hmac` + `subtle` 常量时间比较）
- **CSP**：严格的 Content Security Policy
- **单实例**：`tauri-plugin-single-instance` 防止多实例冲突
- **日志轮转**：10MB 上限，自动归档

---

## 四、前端架构（React / TypeScript）

### 4.1 入口与路由

`main.tsx` 通过 URL 参数 `?window=` 区分不同窗口类型，渲染不同组件：

```
?window=capsule      → <Capsule />
?window=qa           → <QaPanel />
?window=less-computer → <LessComputerPanel />
?window=less-computer-glow → <LessComputerGlow />
无参数                → <App /> → <FloatingShell />（主窗口）
```

### 4.2 组件结构

```
src/
├── App.tsx                 # 应用入口，权限检查 + 窗口路由
├── main.tsx                # React root 挂载
├── components/
│   ├── AudioCue.tsx        # 录音提示音
│   ├── AutoUpdate.tsx      # 自动更新
│   ├── AutoUpdateGate.tsx  # 更新门控
│   ├── Capsule.tsx         # 胶囊窗口
│   ├── FloatingShell.tsx   # 主窗口 shell
│   ├── GithubLoginModal.tsx # GitHub OAuth 登录
│   ├── Icon.tsx            # 图标组件
│   ├── MarketplaceModal.tsx # 风格包市场
│   ├── Onboarding.tsx      # 首次引导
│   ├── SavedToast.tsx      # 保存提示
│   ├── SettingsModal.tsx   # 设置弹窗
│   ├── ShortcutRecorder.tsx # 快捷键录制器
│   ├── WindowChrome.tsx    # 窗口装饰（平台适配）
│   └── ui/                 # 通用 UI 组件
│       ├── Modal.tsx
│       ├── Row.tsx
│       ├── SegSimple.tsx
│       ├── SelectLite.tsx
│       └── SwitchLite.tsx
├── pages/
│   ├── Overview.tsx        # 概览页
│   ├── History.tsx         # 历史记录
│   ├── Style.tsx           # 风格设置
│   ├── Vocab.tsx           # 词汇表
│   ├── Translation.tsx     # 翻译设置
│   ├── LocalAsr.tsx        # 本地 ASR 管理
│   ├── Marketplace.tsx     # 风格包市场
│   ├── QaPanel.tsx         # QA 浮窗
│   ├── LessComputerPanel.tsx # 语音 Agent 浮窗
│   ├── LessComputerGlow.tsx # 彩虹描边浮层
│   ├── SelectionAsk.tsx    # 划词追问
│   └── settings/           # 设置子页面
│       ├── AboutSection.tsx
│       ├── BetaChannelSection.tsx
│       ├── ClaudeConsoleSection.tsx
│       ├── CodingAgentSection.tsx
│       ├── DataStorageSection.tsx
│       ├── DebugToolsSection.tsx
│       ├── LanguageSection.tsx
│       ├── LocalModelSection.tsx
│       ├── MarketplaceSection.tsx
│       ├── MicrophoneSelect.tsx
│       ├── PermissionsSection.tsx
│       ├── ProvidersSection.tsx
│       ├── RecordingInputSection.tsx
│       ├── ShortcutsSection.tsx
│       └── ...
├── lib/                    # 工具库
│   ├── audioCue.ts         # 提示音合成
│   ├── capsuleLayout.ts    # 胶囊布局计算
│   ├── hotkey.ts           # 快捷键工具
│   ├── hotkeyRecorder.ts   # 快捷键录制
│   ├── ipc.ts              # Tauri IPC 封装
│   ├── localAsr.ts         # 本地 ASR 工具
│   ├── providerSetup.ts    # Provider 配置
│   ├── qaMarkdown.ts       # QA Markdown 渲染
│   ├── stylePrefs.ts       # 风格偏好
│   ├── types.ts            # 前端类型定义
│   ├── vocabPresets.ts     # 词汇预设
│   └── windowHotkeyFallback.ts # Windows 热键 fallback
├── state/
│   ├── HotkeySettingsContext.tsx # 热键设置上下文
│   └── useAppState.ts      # 应用状态 hook
├── i18n/                   # 国际化
│   ├── index.ts
│   ├── en.ts
│   ├── zh-CN.ts
│   ├── zh-TW.ts
│   ├── ja.ts
│   └── ko.ts
└── styles/
    ├── tokens.css           # CSS 变量
    └── global.css           # 全局样式
```

### 4.3 IPC 通信

`lib/ipc.ts` 封装了所有 Tauri invoke 调用，前端通过这些函数与 Rust 后端通信：

```typescript
// 示例
export const getSettings = () => invoke<UserPreferences>("get_settings");
export const setSettings = (prefs: UserPreferences) => invoke("set_settings", { prefs });
export const startDictation = () => invoke("start_dictation");
export const stopDictation = () => invoke("stop_dictation");
```

### 4.4 状态管理

- 使用 React Context（`HotkeySettingsContext`）管理热键设置
- 使用 `useState` / `useEffect` 管理本地组件状态
- 没有使用 zustand 或 Redux 等全局状态库
- 通过 Tauri 事件系统（`app.emit` / `app.listen`）实现前后端状态同步

---

## 五、关键设计决策

### 5.1 胶囊（Capsule）设计

胶囊是 PressInsert 的标志性 UI 元素：

- 固定在屏幕底部居中
- 显示录音状态（Idle / Recording / Transcribing / Polishing / Done / Error）
- 实时音频电平动画（RMS 归一化）
- 翻译模式时显示"正在翻译"标签
- Windows 跟随"正在输入的 App"所在显示器摆放

### 5.2 热键系统

支持多种热键模式：

- **修饰键模式**：按住右 Option / 右 Ctrl / Fn 等说话（Toggle / Hold）
- **自定义组合键**：用户录制任意组合键
- **双击模式**：双击触发
- **平台适配**：
  - macOS：CGEventTap（需要辅助功能权限）
  - Windows：WH_KEYBOARD_LL 低层 hook
  - Linux：fcitx5 插件

### 5.3 流式插入

流式插入是 v1.3.2 引入的重要特性：

- LLM 逐 token 返回时，逐字符模拟键盘事件
- macOS：CGEvent Unicode FFI（CJK IME 临时切到 ABC）
- Windows：SendInput Unicode（绕过 TSF）
- Linux：fcitx5 commitString 或剪贴板回落
- 失败时自动回退到一次性粘贴

### 5.4 风格包系统

风格包是 PressInsert 的核心差异化：

- 每个风格包含：prompt、examples、tags、base_mode
- 内置 4 种风格，prompt 非常详细（含角色、规则、示例、禁止事项）
- 支持热词注入（`{{HOTWORDS}}` 占位符）
- 社区 Marketplace：上传、下载、点赞、衍生关系追踪
- 导入/导出为 ZIP

### 5.5 本地 ASR 引擎

支持多种本地 ASR 引擎：

- **Qwen3-ASR**：0.6B / 1.7B 模型，通过 FFI 调用 C 库（macOS）
- **Foundry Local Whisper**：Windows WinML 推理
- **Sherpa-ONNX**：Windows 静态链接推理

引擎有生命周期管理：

- `keep_loaded_secs`：使用后驻留 N 秒再释放（默认 300s）
- 模型下载管理器 + 镜像源切换
- 模型目录可自定义

---

## 六、平台适配策略

### 6.1 macOS

- 窗口磨砂：NSVisualEffectView (HudWindow)
- 热键：CGEventTap（需要辅助功能权限）
- 文本插入：CGEvent Unicode + AX API
- 焦点管理：orderFrontRegardless（不抢前台）
- Dock 隐藏：ActivationPolicy::Accessory
- 自动更新后清理 quarantine xattr

### 6.2 Windows

- 窗口磨砂：Mica
- 热键：WH_KEYBOARD_LL
- 文本插入：SendInput Unicode / TSF IME / 剪贴板
- 焦点管理：show + set_focus（WebView2 限制）
- 标题栏：DWMWA_CAPTION_COLOR 自定义颜色
- IME：独立的 PressInsertIme DLL（C++ / Win32）

### 6.3 Linux（实验性）

- 窗口：WebKitGTK（Wayland compositing workaround）
- 热键：fcitx5 插件
- 文本插入：fcitx5 CommitText → 剪贴板回落
- fcitx5 插件自动安装

---

## 七、构建与发布

### 7.1 版本管理

```bash
npm run version:bump:patch|minor|major
```

自动同步三个文件：

- `package.json`
- `src-tauri/Cargo.toml`
- `src-tauri/tauri.conf.json`

### 7.2 CI/CD

- `ci.yml`：常规 CI
- `release-tauri.yml`：Tauri 打包发布
- `claude.yml`：Claude AI 辅助
- `pr-agent.yml`：PR 自动审查

### 7.3 打包

- macOS：`.app` + Homebrew Cask
- Windows：NSIS / WiX 安装包（含 IME DLL 注册）
- 更新：tauri-plugin-updater + GitHub Releases

---

## 八、测试策略

### 8.1 Rust 测试

- 单元测试：每个模块内 `#[cfg(test)] mod tests`
- 重点测试领域：
  - 窗口定位算法（多显示器、负原点、DPI）
  - 快捷键绑定序列化/反序列化
  - 风格包 prompt 渲染
  - 偏好设置迁移（向后兼容）
  - 日志轮转

### 8.2 前端测试

- Vitest + happy-dom
- 测试文件位于 `src/lib/*.test.ts`
- 覆盖：音频提示、胶囊布局、快捷键录制、Provider 配置、QA Markdown、风格偏好、窗口热键 fallback

### 8.3 脚本测试

- `scripts/` 目录下有 `.test.mjs` 文件
- 覆盖：Aura skin 契约、macOS capsule spaces 契约、热键注入检查、Windows 启动生命周期

---

## 九、与 Press Insert 的对比参考

| 维度     | PressInsert                      | Press Insert           |
| -------- | -------------------------------- | ---------------------- |
| 技术栈   | Tauri 2 + React + Rust           | Tauri 2 + React + Rust |
| 核心功能 | 语音输入 + AI 润色               | 剪贴板管理 + 内容插入  |
| ASR      | 多引擎（云端+本地）              | 无                     |
| LLM      | 多 provider 润色管线             | 无                     |
| 窗口系统 | 5 个窗口（胶囊+QA+Agent+主窗口） | 待分析                 |
| 热键系统 | 全局热键（修饰键/组合键/双击）   | 待分析                 |
| 文本插入 | 流式+一次性（跨平台）            | 待分析                 |
| 状态管理 | React Context + Tauri 事件       | 待分析                 |
| i18n     | 5 种语言                         | 待分析                 |
| 测试     | Rust 单元 + Vitest + 脚本测试    | 待分析                 |

---

## 十、架构亮点总结

1. **模块化 Rust 后端**：coordinator 拆分为 14 个子模块，每个职责清晰
2. **trait 抽象 ASR**：AudioConsumer trait 统一云端/本地 ASR 接口
3. **风格包系统**：prompt 工程化管理，社区共享
4. **流式插入**：LLM 逐 token 到达即逐字符输出，降低感知延迟
5. **跨平台焦点管理**：三端各有不同策略，注释详尽解释 tradeoff
6. **向后兼容**：偏好设置的自定义 Deserialize 保证老配置平滑迁移
7. **详尽的代码注释**：几乎每个设计决策都关联了 issue 编号和详细解释
8. **平台原生集成**：macOS NSWindow 操控、Windows IME DLL、Linux fcitx5 插件
