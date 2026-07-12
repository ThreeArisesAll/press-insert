# PressInsert

PressInsert 是基于 `Tauri 2 + React + Rust` 框架开发的桌面效率应用。通过以下核心功能实现输入效率的最大化提升是 PressInsert 的核心目标。

- **内容管理**：通过 `内容库` 统一管理 `文本内容`、`URL 内容` 和 `文件内容`。支持星标、搜索、过滤、排序、多选以及完整的 CRUD 操作、支持一系列实用的 `AI Actions`
- **迅捷插入**：`内容` 有全局唯一的 `Rapid ID`（必选）和 `Rapid Alias`（可选）属性。输入 `Rapid 表达式`，按回车，即可在任意应用的输入框中插入 `文本内容`、`URL 内容`、`文件内容`，支持按顺序一次插入多个 `内容`、多种 `内容`
- **语音输入**：全局快捷键触发，经 ASR 引擎实时转写，LLM 润色后，插入到任意应用的输入框中，支持翻译和问答功能

支持的操作系统：Windows 和 macOS

## 核心功能

### 1. 内容管理

- **`库` 类型**：包括 `剪贴板历史库` 和 `自定义库` 两类
- **`内容` 类型**：包括 `文本内容`、`URL 内容` 和 `文件内容` 三类，其中 `文件内容` 又显式分为 `图片内容`、`视频内容`、`音频内容` 和 `其他文件内容`（为了区分文件的 `预览`）
- 相关概念定义：
  - **`内容` 卡片**：用于显示 `内容` 的信息，包括 `Rapid ID`、`Rapid Alias`、`备注`、`文本内容`、`URL 内容`、`文件内容`
  - **`库列表`**：所有 `库`（包括 `剪贴板历史库` 和 `自定义库`）的水平标签栏，用于切换当前 `库` 并提供 `库` 的创建、重命名、删除、清空、左右排序等管理操作
  - **`内容列表`**：当前 `库` 下所有 `内容项` 的虚拟化交互视图，以卡片形式展示文本 / URL / 文件三类 `内容`
  - **`搜索结果列表`**：`内容列表` 的条件替代视图——当搜索 / 过滤条件激活时，它替换 `内容列表` 占据同一 DOM 容器，两者互斥渲染，不会同时存在
  - **分组**：`内容` 在 `内容列表` 和 `搜索结果列表` 中被划分为 `星标分组` 和 `非星标分组` 两组
- **`搜索栏`**：由关键词输入框和筛选面板组成，支持按搜索范围（`当前库` / `全局`）、`内容类型`、`Rapid ID` 匹配开关和 `标签` 筛选条件搜索 `内容`；当任一搜索或筛选条件激活时，触发 `搜索结果列表` 替换 `内容列表` 显示匹配结果
- **排序方式**：包括 `手动排序`、`按类型排序`、`按 Rapid ID 排序`、`按备注 / 文本排序` 四种排序方式。`手动排序` 支持交换位置功能，其他排序方式支持升序 / 降序排列功能
- **交换位置功能**：
  - 点击 `内容` 卡片上的 `交换位置` 按钮（不必选中 `内容`）或者选中 `内容` 后按 `Control+S` / `Command+S` 即可激活交换位置功能，随后，点击目标 `内容` 即可完成位置交换；多选 `内容` 时，系统会将整个选择集合作为交换源，整体移动到目标 `内容` 之后
  - 跨星标分组的交换位置操作会被系统阻止
  - 按 `Escape` 键可取消交换位置操作
  - 交换位置功能仅在 `manual` 排序模式下可用，其他排序模式下不显示交换位置按钮
  - **交换位置功能还支持跨库移动 `内容`**：交换位置功能激活时，点击目标 `库` 标签，即可将选中的 `内容`（们）移动到目标 `库`；源 `库` 标签在交换位置功能激活时会被系统禁用
- **星标和删除内容功能支持批量操作**：多选 `内容` 时，在任一已选中的 `内容` 上按星标或删除内容按钮，将批量操作整个选择集合
- **`内容` 卡片支持 `内容菜单`**：右键点击 `内容` 卡片可打开 `内容菜单`，菜单包括 `插入`、`星标`、`交换位置`、`编辑`、`复制`、`删除内容` 菜单项
- **媒体文件存储**：用户选择的媒体文件（图片/视频/音频）只保存原始路径，不复制到应用目录；剪贴板捕获的媒体内容和页面缩略图仍会保存到应用目录
- **文件预览路由**：所有文件在后端统一存储为 `ContentType::File`，前端通过 `contentTypeRegistry` 注册表将 `FILE` 类型绑定到 `FilePreviewRouter` 组件，再统一判别后分流。判别优先级为 **MIME 类型 → 扩展名 → 兜底 `generic`**。路由分为两条并行通道：
  - **列表内联预览**（`FilePreviewRouter`）：渲染前先通过 IPC 异步校验文件存在性，无路径或加载中时显示 `DefaultThumbnail` 占位，文件缺失时降级为半透明图标 + 红色"文件未找到"提示
  - **点击放大弹窗**（`FilePreviewDialog`）：由各内联预览组件点击触发，同样按类别分流到对应的全屏弹窗
  - **图像**（jpg/png/gif/webp/svg/heic/avif 等 14 种）→ `ImagePreview` / `ImagePreviewDialog`：列表中内联显示 `<img>` 缩略图，加载失败时回退为 base64 data URL；点击打开全屏弹窗
  - **视频**（mp4/mov/webm/mkv/avi 等 13 种）→ `VideoPreview` / `VideoPreviewDialog`：具有**平台感知二级路由**，通过平台感知判断当前平台 webview 能否解码该容器格式（macOS 支持 mp4/mov/m4v，Windows 额外支持 webm/mkv/avi）；可播放时渲染 `<video>` 首帧 + 播放图标覆盖层（带 metadata 超时兜底）；不可播放时调用后端生成首帧 JPEG 离线缩略图（macOS `qlmanage` / Windows `IShellItemImageFactory`）；均失败时回退 `DefaultThumbnail` + 失败警示角标；点击打开带控件的弹窗
  - **音频**（mp3/wav/flac/ogg/aac 等 10 种）→ `AudioPreview` / `AudioPreviewDialog`：列表中显示 CSS 黑胶唱片视觉 + 播放图标；点击打开带控件的弹窗
  - **通用文件**（pdf/docx/xlsx 等）→ `GenericFilePreview` / `GenericFileInfoDialog`：显示文件图标 + 扩展名 + 文件大小，点击弹窗显示完整文件信息并提供"系统默认应用打开"按钮（通过 IPC 调用系统默认应用打开）
  - 视频扩展名集合以后端为唯一真相源（`src-tauri/src/file_utils.rs` 的 `CANONICAL_VIDEO_EXTENSIONS` / `platform_supported_video_extensions`），前端启动时通过 `get_video_extension_config` IPC 拉取并注入 `videoCompatibility.ts`，消除两端硬编码漂移
  - 后端仅对图像有专属处理（剪贴板 PNG 编码、尺寸校验、缩略图压缩），视频和音频无后端特殊处理
- 系统支持 `导入 / 导出自定义库数据` 功能：通过 `PressInsert ZIP` 格式实现（ZIP 压缩包内包含 JSON 数据文件和缩略图文件，导入时，如果 `JSON` 数据文件中的媒体原始路径不可用，则将媒体文件保存到 `imported_media` 目录）
- `库` 的容量上限为 `1000` 条 `内容`，超限时自动淘汰最旧的 `内容`

### 2. 迅捷插入

迅捷插入功能有多种触发机制，其中，**Quick Insert（快速插入）**和**Direct Insert（直接插入）**是主要的触发机制，这两种触发机制以 `Rapid 表达式` 作为核心语法。

- **Quick Insert（快速插入）**：在 PressInsert 主窗口输入 `Rapid 表达式` 并预览内容，按 `Enter` 键将内容插入到 `target_window`（目标应用窗口）的输入框中，有完善的 GUI 操作界面和视觉反馈链路
- **Direct Insert（直接插入）**：在 `target_window`（目标应用窗口）的输入框中直接输入 `触发前缀` 后接 `Rapid 表达式`，按 `Enter` 键直接插入内容
- 相关概念定义：
  - **触发前缀（`TRIGGER_PREFIX`）**：`*-` 或 `--` 或 `=-`
  - **Rapid 表达式**：单个 Token（例如 `123456` 或 `my-text`）或多个 Token 以 `+` 或 `,` 连接（例如 `123456+789012`、`my-text,123456` 或 `intro+body,outro`）。Token 可以是纯数字的 **Rapid ID**，也可以是包含至少一个英文字母的 **Rapid Alias**，二者可在表达式中混用
  - **Rapid ID**：创建 `内容` 时，系统自动为其分配的、全局唯一的数字标识符。取值范围为 `1` 到 `9007199254740991`（`Number.MAX_SAFE_INTEGER`），新 `内容` 默认取值 `MAX(rapid_id) + 1`，若该值超出取值上限，则从 `1` 开始线性扫描首个空闲槽位。`Rapid ID` 在 `内容列表` 中内联显示，免费版用户不可编辑，Pro 版用户可自定义修改 `Rapid ID`
  - **Rapid Alias**：`内容` 的文本别名。仅允许 `[a-zA-Z0-9_-]` 字符且必须包含至少 1 个英文字母，存储时保留大写，索引与查找时按小写处理（大小写不敏感），上限 64 字符，全局唯一
- 其他触发机制：
  - 在 `内容列表` 或 `搜索结果列表` 中用鼠标中键点击 `内容` 卡片（不必选中）；多选 `内容` 时，用鼠标中键点击任一已选中的 `内容` 卡片，系统将按照选中顺序（逻辑上相当于创建了 `Rapid 表达式`）执行插入
  - 在 `内容列表` 或 `搜索结果列表` 中单选或多选 `内容`，按 `Enter` 键，系统将按照选中顺序（逻辑上相当于创建了 `Rapid 表达式`）执行插入
  - 相关规则：
    - **在 `内容列表` 或 `搜索结果列表` 中选中 `内容`，逻辑上相当于创建了 `Rapid 表达式`**
    - 在 `内容列表` 或 `搜索结果列表` 中按住 `Control` 或 `Command` 键点击 `内容` 卡片可加选或减选 `内容`
    - 在 `内容列表` 或 `搜索结果列表` 中按住 `Shift` 键点击 `内容` 卡片可范围选中 `内容`
    - 在 `内容列表` 或 `搜索结果列表` 中按 `Control+A` 或 `Command+A` 将选中当前列表中的全部 `内容`；已全选时，再次执行将取消全选
- 注意：
  - 对于 `文件内容`，PressInsert 仅负责执行插入，**不预判**目标应用窗口的输入框是否支持，目标应用窗口的输入框最终是否接受，由目标应用决定

#### 1.1 插入管线基础机制

迅捷插入功能由多个协作子系统组成，以下为基础机制的实现说明：

**触发解析与缓冲区管理**

- Direct Insert 通过全局键盘钩子（macOS：`rdev` grab/listen；Windows：`WH_KEYBOARD_LL` 钩子）实时捕获按键，累积到字符缓冲区中
- 缓冲区有最大长度限制（`PI_TRIGGER_MAX_BUFFER_LEN`），超出时从头部淘汰旧字符，支持多字节字符安全溢出
- 空闲超时重置：若距上次按键超过 8 秒（`BUFFER_IDLE_RESET`），下一次按键前清空缓冲区，避免拼接过期输入
- 触发前缀检测：从缓冲区右侧扫描最近的 `*-`、`--` 或 `=-`，解析其后的 Rapid 表达式（支持 `+`、`,` 作为分隔符）
- Quick Insert 不使用键盘钩子，而是在主窗口内通过 React 全局键盘事件监听器处理输入缓冲区，逻辑与 Direct Insert 对称

**内容查找与 Token 匹配**

- Rapid 表达式解析后生成 `RapidToken` 列表，每个 Token 为 `Id(i64)` 或 `Alias(String)`（已小写化）
- Quick Insert 前端构建内容索引，同时支持数字 ID 字符串和 Alias（小写）查找；Alias 必须包含至少一个字母，与数字 ID 键永不冲突
- Direct Insert 后端批量查询数据库，再逐一校验每个 Token 都有匹配内容；未匹配时静默清除输入

**插入会话管理**

- 插入操作通过 `InsertSessionGuard`（RAII 模式）实现互斥控制，防止并发插入冲突
- 两个会话所有者：`MainWindow`（Quick Insert / Combo Insert）和 `DirectInsert`，采用**对称冲突策略**——任一方的活跃会话都会阻止另一方获取锁，不强制结束对方
- 会话获取使用原子操作，在单一锁内完成「检查可用性 + 开始会话」，消除 TOCTOU 竞态
- 会话创建时记录 `InsertTargetIdentity`（焦点目标标识），用于后续焦点漂移检测

**焦点追踪与恢复**

- 触发时捕获前台窗口快照（`ForegroundWindowInfo`），包含窗口标题、进程名、窗口句柄、焦点句柄等标识
- `InsertTargetIdentity` 按优先级派生：焦点句柄（Strong）→ 窗口句柄（Strong）→ 进程名（Weak）
- 焦点恢复计划（`FocusRestorePlan`）根据插入类型和窗口行为模式制定不同策略：
  - 单条插入：无额外等待；含文件时可选焦点恢复
  - Combo + AlwaysOnTop：隐藏窗口后等待 → 恢复焦点 → 等待稳定 → 可选文件焦点恢复
  - Combo + 其他模式：过渡等待，不立即恢复焦点
- 多部分插入时，每个部分粘贴前都会重新验证焦点是否仍在目标窗口；焦点漂移时尝试恢复，恢复失败则**中止粘贴**（防止内容注入错误窗口）

**剪贴板操作**

- 插入前通过 `ClipboardMonitoringPauseGuard`（RAII）暂停剪贴板监听，避免插入内容被误捕获为剪贴板历史；操作完成后自动恢复监听
- 暂停时保存原始剪贴板文本内容，若插入失败可恢复原内容（仅文本格式，不回环图片/文件列表等二进制格式）
- 剪贴板就绪轮询：写入后轮询确认内容已就绪，文本和文件使用不同的超时/轮询参数
- Windows 平台写入文件列表（`CF_HDROP`）时会清除残留的文本格式（`CF_UNICODETEXT`），防止格式冲突

**插入序列规划**

- 插入序列规划（纯函数，无副作用）将插入部分列表转化为执行计划：
  - 连续的文本部分会被合并为单次粘贴，智能拼接——仅在两部分之间无相邻空白时插入空格，纯空白部分被跳过
  - 不可用文件部分（路径为空或文件不存在）被标记为跳过，不中断序列
  - 文件部分保持独立粘贴步骤
- Auto-append space 行为由设置项 `auto_append_combo_space` 控制，Quick Insert 和 Direct Insert 共用同一规则
- 前端和后端实现对称的文本合并逻辑

**粘贴模拟与终端适配**

- Windows：通过 `SendInput` API 发送 `VK_CONTROL + VK_V`（标准模式）或 `VK_CONTROL + VK_SHIFT + VK_V`（兼容模式）按键序列
- macOS：通过 `osascript` 调用 AppleScript 发送 `Cmd+V`（标准模式）或 `Cmd+Shift+Option+V`（匹配样式粘贴）
- 终端自动检测：识别前台应用是否为已知终端（macOS 按 Bundle ID 匹配 `com.apple.Terminal`、`com.googlecode.iterm2` 等；Windows 按进程名匹配 `WindowsTerminal.exe`、`alacritty.exe` 等），终端应用自动切换为 `Ctrl+Shift+V` / `Cmd+Shift+Option+V`
- 焦点恢复辅助：Windows 通过 `Alt+Tab` 按键模拟切换回目标窗口

**两阶段异步模板插入（Direct Insert 专属）**

- 当 Rapid 表达式引用的内容含模板变量（`{{variable_name}}`）时，Direct Insert 采用两阶段异步流程：
  - **Phase 1**：查找内容 → 收集模板变量 → 清除触发前缀（退格）→ 将上下文存入 `PendingTemplateJobStore` → 向前端发送 `template_values_requested` 事件 → 释放会话锁
  - **Phase 2**：前端提交模板值后触发 → 重新获取会话锁 → 重新验证焦点 → 构建插入部分 → 执行粘贴
- `PendingTemplateJobStore` 无 TTL、无后台定时器，仅由用户事件（提交、取消、新触发、查找失败）终止；正常使用中至多一个待处理任务
- 请求 ID 使用 UUID v4（122 位熵），防止恶意 webview 枚举或伪造 IPC 调用
- 键盘捕获挂起通过引用计数的 `InputCaptureSuspendGuard`（RAII）管理：Phase 1 创建，存入 Pending Job；Phase 2 消费后 Drop 自动恢复捕获

**错误处理与降级模式**

| 错误场景                      | 处理策略                                       |
| ----------------------------- | ---------------------------------------------- |
| Token 未找到（Direct Insert） | 静默清除输入（退格），不弹出通知               |
| 焦点漂移（用户 Alt-Tab）      | 抑制通知，记录警告日志                         |
| 粘贴模拟失败                  | **降级成功**——内容已在剪贴板，提示用户手动粘贴 |
| 剪贴板写入失败                | 恢复原始剪贴板内容，报告错误                   |
| 文件不存在/路径为空           | 跳过该部分，继续执行序列中的后续部分           |
| 其他未知错误                  | 弹出通知，需要用户关注                         |

**性能时序参数**

- 文本和文件使用独立的时序阈值（`InsertFlowThresholds`），文件类操作的超时和轮询间隔均长于文本类
- 关键时序参数（单位：毫秒）：
  - 剪贴板就绪：文本 120ms 超时 / 20ms 轮询；图片 420ms 超时 / 40ms 轮询
  - 焦点确认：文本 520ms 超时 / 35ms 轮询；图片 1250ms 超时 / 60ms 轮询
  - 部件间延迟：文本 80ms；文件 140ms
  - 粘贴后恢复延迟：文本 60ms；图片 120ms
- 所有时序参数定义在 `src-tauri/src/shortcut/types/core.rs` 中，可按平台和内容类型调优

### 3. 语音输入

- 全局录音快捷键，支持**开关切换**（按一次开始 / 再按结束）与**按住说话**两种模式
- 多 ASR 提供商：云端 — 火山引擎、百炼、Mimo、Whisper 兼容 API
- **LLM 润色**：转写结果可通过 OpenAI 兼容 API 进行风格润色，支持多种润色模式
- **录音胶囊**：独立透明浮窗，实时显示录音状态、音量波形与转写进度
- **提示音**：Web Audio API 实时合成录音开始提示音（880Hz → 1108.73Hz 双音叮咚），延迟 <50ms；录音停止时静音振荡器
- 录音时自动静音系统输出，避免扬声器回音干扰
- **翻译模式**：按住 Shift 录音可触发翻译，直接输出目标语言文本
- **热词管理**：支持自定义词汇表，提升特定场景下的识别准确率
- 录音历史：段落保存、筛选与音频回放

## 其他功能和机制

### 快速设置栏

### 剪贴板与全局交互

- 自动监听剪贴板并写入剪贴板历史库
- 全局快捷键唤起主窗口
- 系统托盘集成
- 窗口行为模式：`normal`、`minimize`、`always-on-top`
- 关闭主窗口时始终最小化到系统托盘（不退出程序）
- 应用退出时会持久化主窗口位置与尺寸；下次启动时自动恢复，若上次保存的位置已超出当前屏幕范围，则回退到默认窗口布局
- 支持开机自启设置

### 音效反馈

应用在关键交互节点提供音效反馈，由 `src/utils/sound.ts` 的 `playSound` 统一驱动，可通过设置项 `soundEnabled` 全局开关（默认开启）。

**音效类型**

| 场景                                                           | 音效文件                |
| -------------------------------------------------------------- | ----------------------- |
| 操作成功（保存、创建、删除、移动、交换位置、加星、插入成功等） | `/sounds/success-*.mp3` |
| 操作取消 / 模态框关闭                                          | `/sounds/cancel-*.mp3`  |

**模态框关闭音效抑制**

`ModalTemplate` 在模态框关闭时统一播放 `cancel` 音效，但若模态框的 save handler 在关闭前显式调用了 `useModalSuccess()` 返回的 `markSuccess()`，则抑制 `cancel` 音效，避免双重音效。

机制采用 hook + ref prop，不依赖 React Context（因为 `Dialog.Content asChild` 的直接子元素必须是 DOM 元素，Context Provider 不支持 ref，会导致 Radix 焦点陷阱失效）。

这是基于模态框实例的显式语义标记，不依赖全局音效状态推断——应用其他位置的 `success` 音效（如插入成功、加星等）不会误抑制模态框的关闭音效。

> 录音开始提示音使用 Web Audio API 实时合成（880Hz → 1108.73Hz 双音叮咚，延迟 <50ms），独立于上述 UI 音效系统。设置项 `audioCueOnRecord` 控制开关（默认开启），可在设置页点击预览。

### 模板变量

- `文本内容` 的 `模板变量` 支持独立窗口 / 内联弹窗两种填写方式，`Direct Insert（直接插入）` 使用独立窗口填写，其他触发方式使用内联弹窗填写
- 同一会话内，回填最近一次确认过的同名模板变量值，以减少重复输入

### AI Actions

`文本内容` 支持一系列 `AI Actions`，用户可以通过自定义的 `提供商` 提供的 AI 服务对 `文本内容` 进行一系列处理。

内置 `AI Actions` 包括：

- `translation`
- `writing_improve`
- `prompt_optimize`
- `tiktok_script`
- `x_post`

系统支持修改内置 `AI Actions` 的系统提示词、支持 `自定义 AI Actions`。

### 免费版的限制

- 最多只能创建 **1** 个 `自定义库`
- 无法编辑 `Rapid ID`
- 无法使用 `导入 / 导出自定义库数据` 功能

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
