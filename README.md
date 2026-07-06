# PressInsert

PressInsert 是一个基于 `Tauri 2 + React + Rust` 的桌面效率应用。最大化提升输入效率是 PressInsert 的核心目标：

- **快速的内容插入**：每条内容都有全局唯一的 `Rapid ID` 和可选配的 `Rapid Alias`。输入 `Rapid 表达式`（支持 Rapid ID 与 Rapid Alias 混用），按回车，即可在任意应用的输入框中插入文本、图片、文件内容；支持一次插入多个内容、多种内容。一个字，快！
- **精准的语音输入**：全局快捷键触发语音输入，ASR 引擎实时转写，经 LLM 润色后直接插入到任意应用的输入框中；支持实时翻译和问答。一个字，准！
- **完备的内容管理**：以内容库的形式统一管理文本、URL、文件内容，支持星标、搜索、过滤、排序、多选以及完整的 CRUD 操作，支持一系列 AI Actions，便于用户快速定位和管理内容。一个字，稳！

支持的操作系统：Windows 和 macOS

## 核心功能

### 1. 内容插入功能

内容插入功能有多种触发机制，其中，**Quick Insert（快速插入）**和**Direct Insert（直接插入）**为主要的触发机制，这两种触发机制以 Rapid 表达式作为核心语法：

- **Quick Insert（快速插入）**：在 PressInsert 主窗口输入 Rapid 表达式并预览内容，按 `Enter` 键将内容插入到 target_window（目标应用窗口）的输入框中。有完善的 GUI 操作界面和视觉反馈
- **Direct Insert（直接插入）**：在 target_window（目标应用窗口）的输入框中直接输入触发前缀（`*-` 或 `--`）后接 Rapid 表达式，按 `Enter` 键直接插入内容。更适合用户记住具体 Rapid ID 或 Rapid Alias 的情况
- **触发前缀**：`TRIGGER_PREFIX`（`*-` 或 `--`）
- **Rapid 表达式**：单个 Token（例如 `123456` 或 `my-text`）或多个 Token 以 `+` 或 `,` 连接（例如 `123456+789012`、`my-text,789012` 或 `intro+body+outro`）。Token 可以是纯数字的 **Rapid ID**，也可以是包含至少一个英文字母的 **Rapid Alias**，二者可在同一表达式中混用
- **Rapid ID**：每条内容在创建时自动分配的全局唯一数字标识符。取值范围为 `1` 到 `9007199254740991`（即 `Number.MAX_SAFE_INTEGER`）；新内容默认取 `MAX(rapid_id) + 1`，若该值超出上限则从 `1` 开始线性扫描首个空闲槽位。Rapid ID 在内容列表中内联显示，免费版不可编辑，Pro 用户可自定义修改
- **Rapid Alias**：为 `text`、`url`、`file` 类型内容可选配置的文本别名。规则：仅允许 `[a-zA-Z0-9_-]` 字符且必须包含至少 1 个英文字母；存储时保留大写，索引与查找时按小写处理（大小写不敏感）；上限 64 字符；全局唯一；免费版可用
- 在内容列表或搜索结果列表中用鼠标中键点击内容项将触发插入（不必选中内容项）；多选内容项时，用鼠标中键点击任一已选中的内容项，将按照选中顺序（相当于从物理层面上创建了 Rapid 表达式）触发插入
- 在内容列表或搜索结果列表中单选或多选内容项时，按 `Enter` 键将按照选中顺序（相当于从物理层面上创建了 Rapid 表达式）触发插入
- **在内容列表或搜索结果列表中选中内容项等同于创建 Rapid 表达式**
- 在内容列表或搜索结果列表中按住 `Control` 或 `Command` 键点击内容项可加选/减选内容项
- 在内容列表或搜索结果列表中按住 `Shift` 键点击内容项可范围选中内容项
- 在内容列表或搜索结果列表中按 `Control+A` 或 `Command+A` 将选中当前库中的全部内容项；若已全选，则取消全选
- 在内容列表或搜索结果列表中，`ArrowUp` 或 `ArrowDown` 键可在列表中上下导航；`Home` 键可直接跳到首项，`End` 键可直接跳到末项；`PageUp` 或 `PageDown` 键可固定上下跳跃 10 项，分页跳跃到达边界时会停在首项或末项。若当前为多选状态，以上导航键会收敛为单选状态
- 对于 `file` 类型的内容，PressInsert 仅负责执行插入，**不预判**目标应用窗口的输入框是否支持相应的文件类型，目标应用窗口的输入框最终是否接收，由目标应用自己决定

### 2. 库与内容的管理

- 库类型：`clipboard`、`custom`
- 内容类型：`text`、`url`、`file`；每种类型的内容均可选配置 `Rapid Alias`（文本别名），用更易记的名称替代纯数字 Rapid ID 进行快速插入
- **交换位置功能**：点击内容项上的交换位置按钮（不必选中内容项）或选中内容项后按 `Control+S` 或 `Command+S` 将激活交换位置功能，点击目标内容项即可完成排序交换；多选内容项时激活交换位置功能，会将整个选择集合作为交换源组，整体移动到目标内容项位置之后；跨星标分组（星标 ↔ 非星标）的交换会被阻止；按 `Escape` 键可取消交换模式；交换位置功能仅在 `manual` 排序模式下可用，其他排序模式下不显示交换位置按钮
- **交换位置功能也支持跨库移动内容项**：交换位置功能激活后，点击目标库标签即可将选中的内容项（们）移动到目标库；源库标签在交换位置功能激活时将显示为禁用状态，点击会提示不可在同一库内移动；支持乐观更新与失败回滚，确保移动操作的原子性
- **星标、移动到其他库、删除功能支持批量操作**：多选内容项时，在任一已选内容项上按星标、移动到其他库、删除按钮，将批量操作整个选择集合
- 内容项卡片支持右键菜单
- **媒体文件存储**：用户选择的媒体文件（图片/视频/音频）只保存原始路径，不复制到应用目录；剪贴板捕获的媒体内容和页面缩略图仍会保存到应用目录
- **文件预览路由**：所有文件在后端统一存储为 `ContentType::File`，前端通过 `contentTypeRegistry` 注册表将 `FILE` 类型绑定到 `FilePreviewRouter` 组件，再由 `getPreviewCategory(filePath, mimeType?)` 统一判别后分流。判别优先级为 **MIME 类型 → 扩展名 → 兜底 `generic`**。路由分为两条并行通道：
  - **列表内联预览**（`FilePreviewRouter`）：渲染前先通过 `check_file_exists` IPC 异步校验文件存在性，无路径或加载中时显示 `DefaultThumbnail` 占位，文件缺失时降级为半透明图标 + 红色"文件未找到"提示
  - **点击放大弹窗**（`FilePreviewDialog`）：由各内联预览组件点击触发，同样调用 `getPreviewCategory` 分流到对应的全屏弹窗
  - **图像**（jpg/png/gif/webp/svg/heic/avif 等 14 种）→ `ImagePreview` / `ImagePreviewDialog`：列表中内联显示 `<img>` 缩略图，加载失败时回退为 base64 data URL；点击打开全屏弹窗
  - **视频**（mp4/mov/webm/mkv/avi 等 13 种）→ `VideoPreview` / `VideoPreviewDialog`：具有**平台感知二级路由**，通过 `isPlatformPlayableVideo(extension)` 判断当前平台 webview 能否解码该容器格式（macOS 支持 mp4/mov/m4v，Windows 额外支持 webm/mkv/avi）；可播放时渲染 `<video>` 首帧 + 播放图标覆盖层（带 metadata 超时兜底）；不可播放时调用后端 `generateVideoThumbnail`（macOS `qlmanage` / Windows `IShellItemImageFactory`）生成首帧 JPEG 离线缩略图；均失败时回退 `DefaultThumbnail` + 失败警示角标；点击打开带控件的弹窗
  - **音频**（mp3/wav/flac/ogg/aac 等 10 种）→ `AudioPreview` / `AudioPreviewDialog`：列表中显示 CSS 黑胶唱片视觉 + 播放图标；点击打开带控件的弹窗
  - **通用文件**（pdf/docx/xlsx 等）→ `GenericFilePreview` / `GenericFileInfoDialog`：显示文件图标 + 扩展名 + 文件大小，点击弹窗显示完整文件信息并提供"系统默认应用打开"按钮（调用 `open_in_system` IPC）
  - 视频扩展名集合 `VIDEO_EXTENSIONS` 与后端 `CANONICAL_VIDEO_EXTENSIONS`（`src-tauri/src/file_utils.rs`）保持镜像同步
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

### 6. 免费版的限制

- 最多只能创建 1 个自定义库
- 无法编辑 Rapid ID
- 无法使用导入 / 导出自定义库数据功能
- **Rapid Alias 免费可用**：配置与使用 Rapid Alias 不受许可证限制

## 项目结构

```text
.
├─ src/                    桌面应用前端（Vite + React）
│  ├─ api/                 Tauri 命令封装（contents、insert、libraries、license、settings 等）
│  ├─ components/          UI 组件、模态框、独立窗口（含 Capsule 录音胶囊、AiActions）
│  ├─ constants/           常量定义（contentType、library、limits、modalRegistry 等）
│  ├─ hooks/               快速插入、Rapid ID 表达式输入、键盘导航、初始化、窗口行为等
│  ├─ i18n/                多语言（中 / 英 / 日 / 韩 / 繁体）
│  ├─ lib/                 前端库（audioCue 提示音、hotkey、ipc、types 类型）
│  ├─ pages/               语音输入页面（QaPanel）
│  ├─ state/               React Context 状态（HotkeySettingsContext）
│  ├─ store/               Zustand 状态管理（content、library、selection、modal 等）
│  ├─ tests/               桌面端 Vitest 测试
│  ├─ types/               前端类型定义
│  └─ utils/               前端工具函数（contentTypeRegistry、contentSearch、filePreview 等）
├─ src-tauri/              Tauri / Rust 后端
│  ├─ src/
│  │  ├─ ai_engine/        AI 引擎配置与 provider 管理
│  │  ├─ asr/              ASR 引擎（火山引擎 / 百炼 / Mimo / Whisper 兼容 API）
│  │  ├─ clipboard/        剪贴板监听与内容捕获（含 manager 平台实现）
│  │  ├─ commands/         Tauri 命令层（dictation、insert、settings、providers 等）
│  │  ├─ coordinator/      语音输入 / QA 协调器（会话、流式转写、LLM 管线、IME 插入）
│  │  ├─ data_exchange/    库导入 / 导出（ZIP 打包、清单校验、媒体还原）
│  │  ├─ database/         数据库层（content_repository、library_repository、settings_repository、media_store）
│  │  ├─ hotkey/           全局热键监听（macOS / Windows / shared）
│  │  ├─ insert_coordinator/  插入协调器
│  │  ├─ license/          许可证核验
│  │  ├─ pi_trigger/       Rapid ID 触发解析与插入（parsing、template、平台实现）
│  │  ├─ polish/           LLM 润色客户端（SSE 流式、prompt 组装、多 provider）
│  │  ├─ screenshot/       截图功能（macOS / Windows 实现）
│  │  ├─ services/         服务层（content / license / settings service）
│  │  ├─ shortcut/         快捷键插入流程（foreground 焦点恢复、paste、clipboard_ops）
│  │  ├─ storekit/         App Store 内购（macOS，含 Swift bridge）
│  │  ├─ types/            类型定义（dictation、hotkey、insert、polish、style_pack 等）
│  │  ├─ window/           窗口管理（behavior、focus、geometry、init）
│  │  └─ ...               insertion、template、recorder、tray、observability 等模块
│  ├─ tests/               Rust 集成测试
│  ├─ capabilities/        Tauri capability 定义
│  └─ tauri.conf.json      Tauri 配置
├─ patches/                Rust crate 补丁（global-hotkey、rdev）
├─ public/sounds/          提示音资源
├─ scripts/                仓库级脚本（安全启动、版本同步、i18n 校验、打包辅助等）
├─ docs/                   产品文档（release-notes、researches、refactor 等）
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
- 备份间隔：1 天（最近一次备份超过 1 天才触发新备份）
- 保留数量：最多 5 个备份，超出自动清理最旧的

## 技术栈

### Desktop frontend

- `React 18`
- `Vite`
- `TypeScript`
- `Zustand v5`
- `@radix-ui/react-dialog`
- `Web Audio API`
- `Vitest` + `Testing Library` + `happy-dom`

### Tauri backend

- `Rust`
- `Tauri 2`
- `rusqlite`
- `arboard`
- `reqwest`
- `tokio`
- `cpal`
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

## 发布

- macOS 端在 APP Store 发布
- Windows 端在 PressInsert 官方网站（https://pressinsert.threeaa.com）上发布（以 GitHub Releases 为下载源）
