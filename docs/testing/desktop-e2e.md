# 桌面 E2E

这些脚本驱动真实 Tauri 应用与独立目标应用，验证 Rapid Insert 的原生焦点、输入事件、文件列表和剪贴板恢复。浏览器自动化不能替代这条链路。

## 运行

- macOS：`npm run e2e:desktop:mac`，需要 Xcode/Swift 工具链，并为运行命令的终端或 Codex 授予辅助功能权限；Direct Insert 还需要为构建出的 `PressInsert E2E.app` 授予辅助功能和输入监控权限
- Windows：`npm run e2e:desktop:win`，需要 Rust MSVC/Tauri 构建环境、WebView2 和交互式桌面会话；脚本通过 PowerShell、UI Automation 和独立 WinForms 目标窗口驱动
- 两个平台可在确认 E2E 构建对应当前代码后使用 `-- --skip-build`
- macOS 可使用 `-- --skip-direct-insert` 跳过全局键盘钩子路径；该结果不能作为 Direct Insert 已通过的证据

运行期间脚本会控制焦点、键盘和剪贴板，应在可供自动化独占的桌面会话中执行。不要同时手动输入。

## 隔离边界

- Tauri Bundle ID 为 `com.press-insert.desktop.e2e`，内容数据库与正式应用分开；runner 会重建该 E2E 数据目录
- runner 设置 `PRESSINSERT_DESKTOP_E2E=1`、`PRESSINSERT_E2E_DATA_DIR` 和 `PRESSINSERT_E2E_CREDENTIAL_NAMESPACE`，将语音 JSON、录音、日志及 legacy 凭据搜索限定在测试数据域，凭据服务名使用 E2E 命名空间
- E2E 模式缺少必要隔离参数时返回错误，不能读取或写入正式数据作为降级
- 普通 Rust 单元测试使用内存凭据；原生凭据跨进程测试需要显式运行，以独立服务名创建、读取和删除测试条目
- 系统焦点、剪贴板和输入法仍是桌面会话共享资源，数据目录隔离不代表这些原生资源也被虚拟化

## 验证范围

脚本覆盖内容创建与读取、按选择顺序插入、Rapid Alias/ID、文件列表、失效文件跳过、目标拒绝和双窗口路由。具体场景以两平台 runner 和 fixtures 为准。

语音输入当前不可用。`--toggle-dictation`、`--toggle-qa` 和 `--cancel-dictation` 会被丢弃，录音、转写、问答和翻译场景在功能恢复前不能执行。

以下结果需单独取得，不能由这套 Rapid Insert E2E 推断：

- 语音输入恢复后的录音取消/重启，以及流式输出期间切换目标
- 语音输入恢复后的真实 ASR/LLM 服务及断网、超时行为
- Windows TSF DLL 在干净系统中的安装、注册和降级路径
- 签名包、商店沙盒及正式发布环境。产品许可证和 StoreKit 购买已移除，不再作为验收项

`npm run check` 包含本地业务与构建检查，不启动这些原生 E2E。`npm run platform:compare` 只比较公共 API 契约，不证明 Windows 与 macOS 原生行为一致。

在 macOS 或 Windows 显式验证原生凭据跨进程持久化：

```bash
cargo test --locked --manifest-path src-tauri/Cargo.toml --features tauri-test --lib secure_storage::tests::native_keyring_cross_process_smoke -- --ignored --exact --nocapture
```

该测试创建唯一测试服务与账户，通过独立进程写入、读取并删除测试凭据；可能触发系统权限提示，不读取现有用户凭据。

## 当前源码与产物证据

runner 在构建前取得 HEAD SHA 与当前源码 SHA-256，构建后核对源码未变化，并为实际执行的原生二进制写入 `.e2e-build.json`。`--skip-build` 必须通过 SHA、源码摘要和二进制摘要三项核对；缺少记录或源码/产物变动时拒绝运行。工作区未提交的改动由 `sourceDigest` 和 `dirty` 明确标记，不能只凭 HEAD SHA 声称运行了该提交。

场景报告写入 `test-results/desktop-e2e/<platform>-<timestamp>.json`，包含 SHA、源码摘要、平台、产物路径及摘要、场景、结果与限制。整个自动化链通过后才记录覆盖场景通过；链路失败时保守标记未确认。跳过 Direct 的结果和未实现的原生场景分别标记，不从脚本测试或 Rust mock 推断。

文件引用 fixture 由 runner 通过 `PRESSINSERT_E2E_MEDIA_FILE` 为隔离实例授权唯一测试文件；生产授权仍来自原生文件选择器和已发布数据库引用。不要在生产数据实例上运行 fixture。

## 最终原生验收清单

本轮先完成代码和自动检查，以下场景均保留待执行。每个平台使用独占交互式桌面，并在场景记录中附实际构建 SHA、产物摘要、步骤、预期、观察结果及限制。调试 runner 的证据不能替代签名发布包。

| 场景             | 执行步骤与可观察结果                                                                               | 当前设施及限制                                                       |
| ---------------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 双目标切换       | A → B → A；Quick/Direct 每次只写入当前冻结目标，并恢复焦点                                         | 两平台现有 runner；尚未运行本轮原生验收                              |
| Rapid 规则       | 保存分隔符、句末符、开关；Quick、Direct 与预览逐字一致；插入期间改规则不改变已开始的请求           | 新增确认快照业务测试；两入口原生对照待执行                           |
| Rapid/语音并发   | 语音输入恢复后，在同一目标开始流式语音，同时提交 Rapid；检查输出互斥、顺序、部分输出与历史正文一致 | 当前语音入口不可用，场景不能执行                                     |
| 流式取消         | 语音输入恢复后，等到首批输出后取消；检查只保留已输入部分、后续批次停止，切换目标不续写             | 当前语音入口不可用，场景不能执行                                     |
| QA 取消后晚到    | 语音输入恢复后，延迟本机服务响应；取消旧 turn 后启动新 turn，再释放旧响应；新 UI 和历史不得被覆盖  | 当前语音入口不可用，场景不能执行                                     |
| 多格式剪贴板恢复 | 预置文本、HTML、图片和文件列表；插入成功、部分失败、取消后逐格式比对原生剪贴板                     | runner 目前只证明文本及文件插入，完整多格式恢复待执行                |
| 输入法恢复       | 选择中文输入法，执行三种前缀 Direct；成功/取消/目标切换后核对原输入源与组合态                      | macOS runner 的 input-source fixture 可辅助；Windows TSF 必须实机    |
| 媒体播放/seek    | 原生选择外部小文件和大于 64 MiB 视频；预览、播放、多次 seek；检查 Range 与无 Range 错误            | WKWebView/WebView2 各自待执行；无 Range 超限明确 413                 |
| ZIP 覆盖/占用    | 已有 ZIP 覆盖并回读；Windows 保持禁止删除共享的打开句柄后导出失败，旧字节不变                      | macOS 文件操作测试可自动运行；Windows 测试必须在 Windows 跑          |
| 真实 ASR/LLM     | 语音输入恢复后，使用测试账户检查正常请求、超时、取消和保留音频；记录提供商及模型                   | 当前语音入口不可用，场景不能执行                                     |
| 原生凭据跨进程   | 运行上面的显式 ignored 测试，独立进程写、读、删唯一测试条目                                        | 两平台各运行并单独记录；普通测试不访问系统凭据                       |
| Windows TSF      | 干净系统安装实际发布包，核对 DLL 安装、注册、启用、卸载与降级                                      | Windows 交互式系统待提供                                             |
| 签名发布包       | 使用实际发布入口构建的 macOS Store/Windows NSIS 产物；记录签名、版本、SHA 和摘要                   | 现有 `tauri:build:mac` / `tauri:build:win`；不能从 debug runner 推断 |

未执行记录必须写明 `pending`/`not-run` 及原因。语音录音、流式取消、问答和真实 ASR/LLM 当前因功能不可用而不能执行。Windows、跨进程凭据和签名包不得登记为已通过。
