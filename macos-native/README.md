# PressInsert — Pure macOS Native Client (SwiftUI + AppKit)

独立的 macOS 原生客户端。SwiftUI 负责窗口布局，AppKit 和系统 API 负责快捷键、事件监听、粘贴、辅助功能、菜单栏、粘贴板和前台应用。零 Electron、零 WebView、零 Tauri。不修改 `windows-native/`，也不改现有 Tauri 应用、它的 CI 或 App Store 发布路径。

Bundle ID 是 `com.press-insert.macos-native`，避免和 App Store 上的 `com.press-insert.desktop` 抢同一条应用身份。生产数据仍读写 Tauri 的目录。

## 构建、运行、测试

需要 macOS 13 或更新，以及 Xcode Command Line Tools。这台机器只有 Command Line Tools，没有 XCTest，所以逻辑回归是一个可执行检查程序，不是 `swift test`。

```bash
bash macos-native/scripts/build-app.sh
open macos-native/dist/PressInsert.app

swift run --package-path macos-native PressInsertCoreChecks

node macos-native/scripts/run-desktop-e2e.mjs
node macos-native/scripts/run-desktop-e2e.mjs --skip-build
node macos-native/scripts/run-desktop-e2e.mjs --skip-build --skip-direct-insert
```

`--skip-direct-insert` 会跳过 Direct Insert 和全局快捷键捕获，结果里会写明跳过，不能当成这两条路径通过。

桌面 E2E 使用隔离数据目录 `~/Library/Application Support/com.press-insert.macos-native.e2e`，不会删除生产目录 `com.press-insert.desktop`。它驱动真实 `.app` 进程，并复用仓库里的 AppKit 插入目标、按键发送器和输入法切换器。

## 数据

| 项               | 路径                                                                                                    |
| ---------------- | ------------------------------------------------------------------------------------------------------- |
| 生产数据库       | `~/Library/Application Support/com.press-insert.desktop/pi.db`                                          |
| 缩略图和导入媒体 | 同一目录下的 `page_thumbnails/`、`video_thumbnails/`、`clipboard_media_files/`、`imported_media_files/` |
| 备份             | `<数据目录>/backups/pi_YYYYMMDD_HHMMSS.db`，间隔 1 天，最多 5 个                                        |
| 生产日志         | `~/Library/Logs/PressInsert/pi.log`，按日轮转，保留 30 天                                               |
| E2E 日志         | `<E2E 数据目录>/logs/pi.log`                                                                            |
| 本客户端界面偏好 | `<数据目录>/ui-preferences.json`                                                                        |
| AI Actions 配置  | `settings.pi_ai_engine_config_v1`，密钥在钥匙串服务 `press-insert.ai-provider-api-key`                  |
| 归档             | PressInsert ZIP v2，`.zip`，清单 `press-insert.json`                                                    |

`pi.db` 使用 WAL、`synchronous=NORMAL`、`foreign_keys=ON`、`busy_timeout=5000`。表是 `libraries`、`contents`、`settings`、`license`。语音输入专有的 JSON、录音和热词不建、不迁移。

日志不写密钥、剪贴板内容或模型响应正文。

## 语音输入：明确排除

以下不是未完成项。README「语音输入」整节都不实现：

- 全局录音快捷键（开关切换、按住说话）
- 麦克风录音，以及麦克风权限
- ASR 提供商（火山引擎、百炼、Mimo、Whisper 兼容 API 等）
- 转写、针对转写结果的 LLM 润色、转写输出语言规范
- 录音胶囊、录音提示音、录音时自动静音系统输出
- 按住 Shift 录音触发的翻译、语音问答、热词管理
- 只服务于上述流程的界面、设置、快捷键、权限、凭据、历史和提供商配置

文本内容上的 AI Actions（翻译、写作改进、提示词优化、TikTok 脚本、X 推文、自定义动作）保留。AI 密钥和语音凭据分开。

## 可见行为

对齐当前 macOS Tauri 应用，不把只存在于 Windows 的行为做进来。

- 库：剪贴板历史库不能删除；自定义库可创建、重命名、清空、删除、用 ⌘←/⌘→ 重排。免费版最多 2 个自定义库。
- 内容：文本、URL、文件。文件按扩展名显示为图片、视频、音频或通用文件。文件只存绝对路径。库上限 1000，按 `created_at` 淘汰最旧记录。
- Rapid ID 自动分配；Pro 可改。Rapid Alias 保留大小写，查找不区分大小写。
- 列表：星标在上，支持顶栏「原稿 / 二分栏」实时切换（持久化到 `pi.db` `settings.ui_layout_mode` = `"single"` / `"split"`，快捷键 `⌘\`）。「原稿」为顶部横排库标签栏 + 全宽单列卡片列表；「二分栏」为左侧 `214pt` 竖排内容库侧栏（含左缘高亮竖轨、计数徽章、拖拽跨库落点与底部库管理操作）+ 右侧搜索栏齐顶的全宽单列卡片列表，窗口宽度 `<= 760pt` 时侧栏自动收起回落顶栏（保留 `split` 偏好，拉宽后自动恢复）。⌘ 点击有序加选并在底部按需展开多选组合栏（支持微调顺序、复制、一键按序插入），Shift 范围选，⌘A 全选或取消，中键插入，右键菜单插入，Enter 按选中顺序插入。
- 卡片交互：单焦点光学焦点平面（聚焦/悬停才按需显露操作按钮）、卡片顶部 `--alias` / `+ 设别名` 原位别名编辑、纯 HEX / `rgb()` / `rgba()` 色值物理 `0px` 方块色卡预览、卡片拖拽重排与跨星标分组 / 跨库拖拽移动。
- 搜索：支持当前库 / 全库筛选、类型过滤与离线零依赖中文拼音首字母搜索（覆盖 3,755 常用字及多音字）。
- 交换位置：手动排序下同库交换；其他排序只能跨库。跨星标分组被拒绝。Esc 取消。点击另一个库标签会把选中内容移过去。
- Quick Insert：主窗口里输入 Rapid ID 或 Alias，`+` 或 `,` 连接，Enter 插入，Esc 取消。
- Direct Insert：前缀 `*-`、`--`、`=-`，128 字节缓冲，8 秒空闲或切换前台应用后清空。未命中静默退格。
- 插入：连续文本按分隔符拼接，缺失文件跳过，文件单独粘贴。终端 Bundle ID 使用 ⌘⇧⌥V，其他应用使用 ⌘V。成功后恢复原剪贴板。全部跳过时日志包含 `All parts were skipped due to unavailable file payloads`。
- 全局呼出：Insert，以及 ⌘⌥I 或 ⌃⌥I。关闭主窗口隐藏到菜单栏，不退出。窗口模式只有常规和始终置顶。
- 模板 `{{name}}`：Quick Insert 和其他窗口内触发用内联弹窗；Direct Insert 用始终置顶的独立面板。值保留首尾空白。会话内记住同名值。
- 剪贴板历史：文本、`http(s)` URL、文件列表、图片。插入期间暂停监听。
- 设置：通用、迅捷插入、AI 引擎。辅助功能在通用页，因为原来的语音页已排除。
- 导入导出：PressInsert ZIP v2。免费版不可用。
- Pro：只看 `license.is_active`。购买和恢复走 StoreKit 产品 `com.pressinsert.pro`。没有 Windows 那种许可证密钥框。
- 界面语言：`en`、`zh-CN`、`zh-TW`、`ja`、`ko`。音效默认开，和录音提示音无关。
- 开机自启用 `SMAppService`。单独的「启动时不显示主窗口」要先打开自启。

## 和当前 macOS 应用不一致的地方

这些是做不到或不能照搬的点，没有用 Windows 行为填上。

1. **网页缩略图不能生成。** 当前应用用 WebView 渲染 URL 再截图。这个客户端禁止 WebView，所以不会新生成 `page_thumbnails`。已经存在的缩略图文件会显示。视频首帧仍用 `qlmanage`。
2. **最低系统是 macOS 13。** 窗口场景和登录项用了 macOS 13 的 SwiftUI Window 与 `SMAppService`。Tauri 应用仍然是 macOS 12。
3. **主题、语言、音效、分隔符开关、用户指南勾选存在 `ui-preferences.json`。** Tauri 把这些放在 WebView localStorage，不在 `pi.db`。窗口模式、多段分隔符、AI 配置和许可证仍在 `pi.db`。
4. **内容卡片、表单和右键「插入」是 AppKit。** SwiftUI 收不到中键，也不能稳定地让辅助功能设置 `AXValue` 或按下按钮。周围布局仍是 SwiftUI。
5. **Direct Insert 的模板窗口是 AppKit `NSPanel`。** 它需要浮在其他应用之上。Quick Insert 的模板仍是主窗口里的内联弹窗。
6. **界面文案以英文为完整底本。** `zh-CN`、`zh-TW`、`ja`、`ko` 覆盖主界面和设置页的主要标签，缺的条目回退英文。
7. **本机没有 XCTest。** `swift test` 在只有 Command Line Tools 时找不到 XCTest。回归检查是 `PressInsertCoreChecks`。

Windows 客户端有、这里不实现的行为：最小化到托盘这个窗口模式、许可证密钥、`CF_HDROP`、Alt+Tab、HEVC Microsoft Store 提示。macOS 关闭主窗口本来就会隐藏到菜单栏，这和 Windows 的「最小化到托盘」模式不是同一项。

## 这次实际跑过的检查

- `swift run --package-path macos-native PressInsertCoreChecks`：通过。覆盖 Rapid 表达式、触发缓冲、模板空白、插入顺序、选择顺序、`pi.db` 的 Rapid ID / Alias / 免费库上限 / 剪贴板去重 / 1000 条淘汰、ZIP v2 往返，以及 AI 提示词选择。
- 真实进程冒烟：`PressInsertMacNativeE2E` 在隔离目录启动，写入 `Clipboard History`，进程保持运行，随后被结束。
- `node macos-native/scripts/run-desktop-e2e.mjs --skip-build`：没有通过。System Events 返回 `-25211`，`osascript` 没有辅助功能权限，目标窗口的辅助功能查询无法开始。这和现有 Tauri macOS E2E 的权限要求相同。不能把这次结果当成 Quick Insert、Direct Insert、文件插入或剪贴板恢复已通过。
- 未跑，也不能从本机结果推断为通过：Windows、真实 AI 提供商、正式签名、App Store 提交、StoreKit 购买。
