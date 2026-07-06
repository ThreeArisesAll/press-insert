# PressInsert

PressInsert 是一个基于 `Tauri 2 + React + Rust` 的跨平台桌面效率工具，核心理念是 **ID-First Content Reuse**——每条可复用内容都有稳定的 `Rapid ID`，通过输入 ID 而非搜索内容完成快速插入。同时集成语音输入与内容管理，三位一体，最大化提升内容输入效率：

- **ID-First 快速插入**：输入 `Rapid ID` 即可在任意应用的输入框中触发文本、图片、文件内容插入，并且支持一次性插入多个内容、多种内容
- **语音输入**：全局快捷键触发录音，本地或云端 ASR 引擎实时转写，结果经 LLM 润色后直接插入任意应用的输入框
- 支持文本、URL、文件内容的统一管理、星标排序、跨库移动与模板变量

当前仓库同时包含：

- 桌面应用前端：`src/`
- Tauri / Rust 后端：`src-tauri/`
- 独立官网与支付站点：`www/`

支持平台：`Windows`、`macOS`

## 核心功能

### 1. 内容插入功能

内容插入功能包含两种触发机制，均以 **Rapid ID 表达式**（单个或多个 Rapid ID，用 `+`/`,` 连接）作为核心语法：

- **Quick Insert（快速插入）**：在 PressInsert 主窗口 GUI 中输入 Rapid ID 表达式，按 `Enter` 插入到其他应用
- **Direct Insert（直接插入）**：在 insert_target_window（其他应用输入框）中输入触发 token（`*-` 或 `--`）后接 Rapid ID 表达式，按 `Enter` 直接触发插入

> 触发 token 等同于代码中的 `TRIGGER_PREFIX`（`*-` / `--`）。Rapid ID 表达式贯穿两种触发机制：单个 Rapid ID 即可定位内容，多个 Rapid ID 用 `+`（或 `,`）连接可实现组合插入。

- 在内容列表与搜索结果中，鼠标中键点击内容项会直接触发插入：单选时插入当前内容项；多选时，只要点击的是任一已选内容项，就会按当前选择顺序插入全部已选内容项（仅 `normal` 输入模式生效；在按钮、输入框等交互控件上不会触发该插入）
- 在主内容列表与搜索结果中，按住 `Ctrl` 可按点击顺序多选内容项；多选后按 `Enter`，也会按该选择顺序将全部已选内容项插入到其他应用
- 在主内容列表与搜索结果中，按 `Ctrl/Cmd + A` 可选中当前视图内的全部内容项；若当前视图内容已全选，则取消全选（支持内容列表与搜索结果两种视图）
- 在主内容列表与搜索结果中，`ArrowUp` / `ArrowDown` 可按当前显示顺序循环导航，`Home` 可直接跳到首项，`End` 可直接跳到末项，`PageUp` / `PageDown` 可固定跳跃 `10` 项；分页跳跃到达边界时会停在首项或末项。若当前是多选，以上键盘导航会收敛为目标单项选择
- 对于 `text` 和 `file`（含图像/视频/音频）这两类内容，PressInsert 负责按内容本身准备剪贴板载荷并触发粘贴，不会预判目标应用”是否支持”该类型；最终是否能被接收，由目标应用自己决定

### 2. 内容与库管理

- 库类型：`clipboard`、`custom`
- 内容类型：`text`、`url`、`file`（图像/视频/音频在数据库层面统一为 `file`，前端按扩展名分流预览）
- 支持星标内容、交换排序、跨库移动；排序仅在 `manual` 排序模式下可用，其他排序模式下交换按钮不显示
- **交换排序**（Swap Mode）：点击内容项上的定位按钮或按 `Cmd/Ctrl+S` 激活交换模式，再点击目标内容项完成位置交换；多选状态下激活交换会将整个选择集合作为交换源组，整体移动到目标位置之后；跨星标分组（星标 ↔ 非星标）的交换会被阻止并提示；按 `Escape` 取消交换模式；切换排序模式时自动清除交换状态
- **跨库移动**：交换模式激活后，点击目标库标签页即可将选中内容批量移动到该库；源库标签页在交换模式下显示为禁用状态，点击会提示不可移动到同一库；支持乐观更新与失败回滚
- 当主内容列表或搜索结果中存在多选时，在任一已选内容项上触发 Delete，或按 `Del` 键，也会按当前选择集合批量删除全部已选内容项
- 内容项卡片支持右键菜单，菜单包含 `Star / Edit / Insert / Move / AI Actions / Delete`；其中 `Insert` 会复用现有插入逻辑：单项时插入当前内容，若在已选内容项上触发则按当前多选顺序批量插入；`AI Actions` 以二级菜单方式呈现并复用现有 AI 动作项
- **媒体文件存储**：用户选择的媒体文件（图片/视频/音频）只保存原始路径，不复制到应用目录；剪贴板捕获的媒体内容和页面缩略图仍会保存到应用目录
- **文件预览路由**：所有文件在后端统一存储为 `ContentType::File`，前端通过 `getPreviewCategory(filePath)` 按扩展名分流到不同预览组件：
  - **图像**（jpg/png/gif/webp/svg/heic 等）→ `ImagePreview`：列表中内联显示 `<img>` 缩略图，加载失败时回退为 base64 data URL；点击打开全屏 `ImagePreviewDialog`
  - **视频**（mp4/mov/webm/mkv 等）→ `VideoPreview`：列表中显示 `<video>` 首帧 + 播放图标覆盖层；点击打开带控件的 `VideoPreviewDialog`
  - **音频**（mp3/wav/flac/ogg 等）→ `AudioPreview`：列表中显示 CSS 黑胶唱片视觉 + 播放图标；点击打开带控件的 `AudioPreviewDialog`
  - **通用文件**（pdf/docx/xlsx 等）→ `GenericFilePreview`：显示文件图标 + 扩展名 + 文件大小，点击调用系统默认应用打开
  - 后端仅对图像有专属处理（剪贴板 PNG 编码、尺寸校验、缩略图压缩），视频和音频无后端特殊处理
- 自定义库支持 PressInsert `ZIP` 导入 / 导出（ZIP 内包含 JSON 清单与媒体文件，导入后按清单中的原始媒体路径还原，如果原始路径不可用则保存到 `imported_media` 目录）
- 自定义库导入/导出需先激活许可证；未激活时会阻止导入和导出并提示先激活
- 剪贴板历史库与每个自定义库当前均保留最多 `1000` 条内容，超限时自动淘汰最旧条目

### 3. 剪贴板与全局交互

- 自动监听剪贴板并写入剪贴板历史库
- 全局快捷键唤起主窗口
- 系统托盘集成
- 窗口行为模式：`normal`、`minimize`、`always-on-top`
- 关闭主窗口时始终最小化到系统托盘（不退出程序）
- 应用退出时会持久化主窗口位置与尺寸；下次启动时自动恢复，若上次保存的位置已超出当前屏幕范围，则回退到默认窗口布局
- 支持开机自启设置

### 4. 模板变量与 AI 文本处理

- 文本模板变量提取与渲染
- 模板变量支持独立窗口 / 内联弹窗填写
- 同一会话内会回填最近一次确认过的同名模板变量值，减少重复输入
- 每条内容可触发 AI 动作
- 内置 AI 功能包括：
  - `translation`
  - `writing_improve`
  - `prompt_optimize`
  - `tiktok_script`
  - `x_post`
- 支持自定义 AI function 与 provider 配置
- 自定义 AI function 的 `user prompt template` 需要包含 `{{input}}`；缺少时会在设置页保持 `DISABLED`，直到模板恢复引用当前内容文本
- 当前 provider 类型覆盖：`openai`、`anthropic`、`openrouter`、`ollama`、`custom`

### 5. 语音输入

- 全局录音快捷键，支持**开关切换**（按一次开始 / 再按结束）与**按住说话**两种模式
- 多 ASR 提供商：云端 — 火山引擎、百炼、Mimo、Whisper 兼容 API
- **LLM 润色**：转写结果可通过 OpenAI 兼容 API 进行风格润色，支持多种润色模式
- **录音胶囊**：独立透明浮窗，实时显示录音状态、音量波形与转写进度
- **提示音**：Web Audio API 合成录音开始/结束提示音，Warm-up 策略确保快速响应
- 录音时自动静音系统输出，避免扬声器回音干扰
- **翻译模式**：按住 Shift 录音可触发翻译，直接输出目标语言文本
- **热词管理**：支持自定义词汇表，提升特定场景下的识别准确率
- 录音历史：段落保存、筛选与音频回放

### 6. 许可与付费能力

- 免费版当前限制为 **1 个自定义库**
- 激活许可后可解锁无限自定义库
- 当前产品为 **单设备许可**，迁移 / 停用入口不开放

## 项目结构

```text
.
├─ src/                    桌面应用前端（Vite + React）
│  ├─ components/          UI 组件、模态框、独立窗口（含 Capsule 录音胶囊）
│  ├─ hooks/               快速插入、Rapid ID 表达式输入、初始化、窗口行为等
│  ├─ store/               Zustand 状态管理
│  ├─ api/                 Tauri 命令封装
│  ├─ pages/               语音输入页面（QaPanel、History、Overview 等）
│  ├─ lib/                 前端库（audioCue 提示音、types 类型）
│  ├─ i18n/                多语言（中 / 英 / 日 / 韩 / 繁体）
│  ├─ tests/               桌面端 Vitest 测试
│  └─ utils/               前端工具函数
├─ src-tauri/              Tauri / Rust 后端
│  ├─ src/
│  │  ├─ asr/              ASR 引擎（火山引擎 / 百炼 / Mimo / Whisper 兼容 API）
│  │  ├─ commands/         命令层（dictation 语音控制、insert 插入等）
│  │  ├─ polish.rs         LLM 润色客户端
│  │  └─ ...               数据库、剪贴板、快捷键、窗口、托盘、许可等模块
│  ├─ tests/               Rust 集成测试
│  ├─ capabilities/        Tauri capability 定义
│  └─ tauri.conf.json      Tauri 配置
├─ scripts/                仓库级脚本（安全启动、版本同步、打包辅助等）
├─ www/                    官网 / 下载 / 支付 / 许可领取站点
│  ├─ src/                 网站前端
│  ├─ src/tests/           网站测试
│  ├─ supabase/functions/  Edge Functions（checkout / webhook / claim）
│  └─ scripts/             网站部署与校验脚本
├─ docs/                   产品文档
└─ dist/                   桌面前端构建产物
```

## 可观测性

### 结构化日志

应用使用 `tracing` + `tracing-subscriber` 进行结构化日志记录：

- **日志文件**：`<app_data_dir>/logs/press_insert.log`（每日轮转，保留 30 天）
- **日志级别**：release = INFO，debug = DEBUG
- **环境变量覆盖**：`PRESS_INSERT_LOG=debug` 可临时调整日志级别
- **敏感数据保护**：剪贴板内容（text_value 等字段）不会出现在日志中

### 数据库自动备份

应用启动时自动备份数据库：

- 备份路径：`<app_data_dir>/backups/`
- 备份间隔：7 天（最近一次备份超过 7 天才触发新备份）
- 保留数量：最多 5 个备份，超出自动清理最旧的

## 技术栈

### Desktop frontend

- `React 18`
- `Vite`
- `TypeScript`
- `Zustand v5`（选择器浅比较使用 `useShallow`，见 AGENTS.md）
- `@radix-ui/react-dialog`
- `Web Audio API`（录音提示音合成）
- `Vitest` + `Testing Library` + `happy-dom`

### Tauri backend

- `Rust`
- `Tauri 2`
- `rusqlite`（SQLite）
- `arboard`
- `reqwest`
- `tokio`
- `cpal`（录音与音频处理）
- `tauri-plugin-dialog`
- `tauri-plugin-shell`
- `tauri-plugin-global-shortcut`
- `tauri-plugin-single-instance`
- `tauri-plugin-autostart`

### Website

- `React`
- `Vite`
- `Tailwind CSS v3`
- `Supabase`
- `Vitest`
- `ESLint`

## 环境要求

- `Node 22.22.0`
- `npm`
- `Rust` stable toolchain
- 构建桌面应用时需要本机满足对应平台的 Tauri 依赖

说明：

- 根项目与 `www/` 当前都以 `Node 22.22.0` 为目标版本

## 快速开始

### 1. 安装根项目依赖

```bash
npm install
```

### 2. 启动桌面前端开发服务器

```bash
npm run dev
```

### 3. 启动完整桌面应用（推荐）

```bash
npm run tauri:dev
```

### 4. 构建桌面前端

```bash
npm run build
```

### 5. 单独开发官网

```bash
cd www
npm install
npm run dev
```

## 常用命令

### 根项目（桌面端）

```bash
npm run dev
npm run dev:safe
npm run tauri:dev
npm run build
npm run preview

npm run test
npm run test:ui
npm run test:run
npm run test:coverage
npm run test:windows-insert
npm run check:windows-insert
npm run e2e:insert:notepad

npm run version:sync
npm run check:version-sync
npm run insertion-smoke:extract -- path/to/tauri.log

npm run tauri:build
npm run tauri:build:win
npm run tauri:build:mac
```

### Rust 校验

```bash
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml --features tauri-test
```

### 网站项目（在 `www/` 下执行）

```bash
npm run dev
npm run build
npm run lint
npm run preview

npm run test
npm run test:ui
npm run test:run
npm run test:coverage

npm run check:download-links
```
