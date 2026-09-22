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

以下结果需单独取得，不能由这套 Rapid Insert E2E 推断：

- 语音录音的快速取消/重启和流式输出期间切换目标
- 真实 ASR/LLM 服务及断网、超时行为
- Windows TSF DLL 在干净系统中的安装、注册和降级路径
- macOS StoreKit、签名、商店沙盒及正式发布环境

`npm run check` 包含本地业务与构建检查，不启动这些原生 E2E。`npm run platform:compare` 只比较公共 API 契约，不证明 Windows 与 macOS 原生行为一致。

在 macOS 或 Windows 显式验证原生凭据跨进程持久化：

```bash
cargo test --locked --manifest-path src-tauri/Cargo.toml --features tauri-test --lib secure_storage::tests::native_keyring_cross_process_smoke -- --ignored --exact --nocapture
```

该测试创建唯一测试服务与账户，通过独立进程写入、读取并删除测试凭据；可能触发系统权限提示，不读取现有用户凭据。
