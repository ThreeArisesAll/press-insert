# macOS 原生语音验收记录

当前语音输入不可用。设置、快捷栏、引导、录音胶囊、问答窗口和系统菜单只说明「开发中」；`--toggle-dictation`、`--toggle-qa` 和 `--cancel-dictation` 会被丢弃。下文是 2026-09-22 的历史验收，不能用来声称当前版本已通过语音、CLI 听写或问答。

日期：2026-09-22。基线提交：`7d74bff3`，加本轮 `main.rs` 单实例 CLI 调度修复。

## 环境与证据边界

- 真实 macOS Tauri 调试应用：`PressInsert E2E.app`，Bundle ID `com.press-insert.desktop.e2e`
- 使用独立语音数据目录与唯一 E2E 凭据命名空间；不读取正式凭据，不启用录音文件归档
- 真实 MacBook Pro 麦克风、原生 AppKit 文本目标、Unicode 键盘事件与系统输入法
- ASR/LLM 使用仅监听 `127.0.0.1` 的临时受控服务；音频请求不离开本机，不保存请求正文；这些结果不验证云服务识别质量、网络容错或生产密钥
- 调用已有 `--toggle-dictation` / `--cancel-dictation` CLI；E2E 模式关闭语音全局快捷键，不能据此宣称全局快捷键通过
- CUA 的 AX 焦点一度与系统真实前台不一致，System Events 激活也未改变前台；用户手动切到专用目标后才取得正常输入证据

## 发现与修复

旧版本在单次 secondary CLI toggle 后只记录收到指令，没有开始录音。第二次 toggle 才启动旧任务；取消时另一个排队启动任务又开始录音。

进程采样显示 `tauri-plugin-single-instance 2.4.2` 在 Tokio worker 内同步等待 Unix socket `accept`。回调中生成的 CLI 异步任务落入该 worker 的本地 LIFO 槽，随后 worker 再次阻塞，任务不能及时执行。

修复使用已有 `app.run_on_main_thread` 分发 CLI intent，再创建异步任务；不修改插件、不新增依赖、不新增测试接口。首次启动 CLI 路径保持原样。

## 已取得的原生结果

| 场景                     | 结果             | 可核验观察                                                                                           |
| ------------------------ | ---------------- | ---------------------------------------------------------------------------------------------------- |
| 单条 CLI 启动            | 通过             | 修复版每次单条 toggle 后立即出现 `Idle → start_dictation`，无需第二条指令唤醒                        |
| Starting 期间取消并重启  | 通过本次有限序列 | 连续三次快速开始/取消均记录 `session cancelled (was Starting)`；随后新会话进入 Listening，可正常取消 |
| 正常录音、转写、流式输入 | 通过             | 目标 AX 文本为 `NATIVE ACCEPTANCE ONE. ` × 12，共 276 字符；日志和历史均为 276 字符                  |
| 流式中途取消             | 通过             | 服务累计 78 字符，实际输入与历史均为 `CANCEL TEST. ` × 5，共 65 字符；后续 AX 读取未增长，无全文补插 |
| 麦克风与静音释放         | 通过本次场景     | 日志记录 `cpal Stream dropped (mic released)`、mute holders=0 和系统静音恢复                         |
| 输入法恢复               | 通过             | 流式阶段切到 ABC，结束后回到测试前的 `com.bytedance.inputmethod.doubaoime.pinyin`                    |

正常输入日志发生在 09:52:49–09:52:52 UTC；流式取消发生在 09:53:20 UTC。取消后的历史 `finalText` 与目标实际前缀一致，保留中断错误信息。

10:03:32–10:03:50 UTC 又从第二个独立目标 `VoiceTargetTwo` 执行一次限时切窗尝试。真实前台在观察期一直为 `VoiceTargetTwo`，没有发生可核验的切换；十五秒后主动取消。服务累计 975 字符，实际发送及历史为 `SWITCH TEST. ` × 74，共 962 字符，输入法恢复。因此这次只补充第二目标上的输入/取消证据，不能算作跨应用切窗保护通过。

## 可重复的 CLI 调度回归

1. 构建并启动带完整隔离参数的 E2E 应用，配置本机测试 provider；确认真实系统前台为专用目标，不能只依据 AXFocused
2. 只执行一次 secondary `--toggle-dictation`；等待录音开始日志，不能再发送第二次 toggle 来唤醒它
3. 执行 `--cancel-dictation`，确认麦克风释放和静音恢复；等待至少三秒，不能出现迟发启动
4. 重复 Starting 阶段快速取消，再完成一个正常录音，确认旧任务不阻止新会话
5. 流式输出期间取消，比较目标实际文本和历史 finalText，等待后再次检查文本不增长

## 本轮检查

- E2E 原生应用构建通过
- `cargo test --locked --manifest-path src-tauri/Cargo.toml --features tauri-test --lib cli::tests`：10 项通过；这些解析测试不替代上述原生回归
- 未新增 UI 自动化测试或浏览器测试

## 待取得的证据

- 流式期间跨应用和同应用换窗
- Rapid Insert 与语音流式输出的真实并发互斥
- QA 录音取消/重启及旧 ASR/LLM 结果晚到；E2E 模式禁用了驱动 QA 录音的原生快捷键，单独打开 QA 面板不足以证明该链路
- Windows 原生环境、真实云服务及签名发布包

临时原始日志与受控服务位于 `/tmp/press-insert-native-acceptance`，该目录不是仓库交付物，也不保证长期保留。上述表格保存本轮必要观察；未将未执行场景记为通过。
