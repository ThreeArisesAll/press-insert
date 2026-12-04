# Findings

- 初始工作树干净；未读 git log。
- 系统为 Tauri 2 + React/TypeScript + Rust；前端 Tauri 命令须集中于 src/api。
- CONTEXT.md 定义 Insert Plan、Insert Session、Insert Target、QA Turn、Direct Insert Template Request，已存在实际身份及资源归属设计。
- ADR-0001 要求短生命周期 opaque Active LLM Provider，统一 runtime/validate/list_models；不引入 provider registry。
- 历史记忆只用于提醒检查旧问题是否已修好及原生验收差异；本轮所有架构判断须回到当前源码。
- 已确认 coordinator 有 SessionRuntime、QaRuntime、HotkeyRuntime；录音 operation mutex 串行化听写、QA、麦克风预览。
- 全貌覆盖启动/IPC、内容与剪贴板/导入、Quick/Direct Insert、听写/QA、Provider/凭据、设置/热键/托盘及 AI Actions；保留清晰的会话和原生输出归属。

## 第一优先候选：偏好 mutation 的统一归属

- HotkeySettingsContext 23-29/59-66 只串行本 WebView 的全量保存；80-88 在 pending 时忽略所有外部事件，109-131 完成后不重读确认状态。
- tray.rs 280-294、commands/style_packs.rs 12-25/48-50、commands/hotkeys.rs 9-52 直接 get/set PreferencesStore；真实多 writer。
- PreferencesStore::get 41-43、set 45-50：磁盘 atomic_write 在 state 锁之外，读改写不原子；UUID 临时文件解决文件冲突，不解决丢更新或磁盘/内存发布顺序。
- commands/settings.rs 53-99 独自承担碰撞校验、Active Provider vault 同步、回滚、热键刷新；set_settings 102-136 再发事件与派发托盘刷新；其他写入口不共享完整提交流程。
- 现有前端设置测试 3 个用例覆盖旧事件、失败恢复、本 WebView 快速切换；Rust SettingsWriter fake 覆盖单次 side effects 和回滚。尚未覆盖跨入口字段合并。
- 临时诊断测试使用生产 HotkeySettingsProvider 和受控 native writer 替身：两次 Provider 保存之间插入托盘麦克风修改，两个保存均成功、后一快照覆盖新麦克风。1/1 通过，证明当前 hook 在该合法交错下丢更新；原生 UI 尚未复现。
- RecordingInputOutput.tsx 157-158/171-172/185-186 同一次热键编辑先专用命令、再全量保存，扩大写入口和状态确认责任。
- llm_provider.rs 430-443 从 coherent vault snapshot 取 Provider/凭据，但独立新建 PreferencesStore 读 thinking。主线最后收敛 canonical read，保留 opaque Active LLM Provider。
- 最小主线：先跨入口行为约束，再一个 native latest-state edit/commit 所有者，接入所有 writers，前端只提交编辑意图并消费 accepted snapshot；继续保留凭据同步失败补偿、热键碰撞、托盘主线程派发。不要只给 set 加锁，不引入通用配置框架。

## 第二优先：内容读模型的刷新提交归属

- useDataLoader.ts 122-131 的 request ID 只覆盖自身 reload；useLibraryRefresh.ts 12-31 独立提交全量刷新；普通 edit/delete 不使这些查询失效。
- useContentDataStore.ts 80-95 与 libraryContentSync.ts 4-17 替换 queried library 的旧快照。pure helper 诊断两次均输出 oldSnapshotRestoresDeletedId=true 与 oldSnapshotReplacesUpdatedField=true；没有驱动真实 IPC 交错。
- useQuickInsert.ts 58-60/95-109 用缓存解析 Rapid token；insertExecution.ts 79-84 把 prepared sourceParts 交给 native，问题可影响实际插入，不只是列表显示。
- 深化共同 query acceptance/commit 归属；复用现有 stores/helpers 与 transfer merge 防护，不合并全部状态。它与设置主线技术上独立，不作为其前置工程。

## 后续局部修复：AI Actions 保存确认

- useAiEngineConfig.ts 55-65 在 IPC 成功前清 dirty，失败仅 console；draft 与 persisted-state 确认责任不完整。
- ai_config.rs 384-400 已有 AI_CONFIG_SAVE_LOCK 和补偿。不能据前端 fire-and-forget 推断已证明 native 写入乱序；不建议再引入配置框架。

## 已执行验证

- npm run check:api-layer：通过；npm run platform:compare：4/4 tracked contracts valid
- 9 个相关现有 frontend 文件：114 tests passed
- cargo test --locked --manifest-path src-tauri/Cargo.toml --features tauri-test commands::tests::persist_settings：6 tests passed
- ignored .planning 临时诊断：1 test passed（复现当前缺陷），不是产品修复后的回归通过
- pure content merge helper：旧快照恢复已删除 ID、替换较新字段成立
- 未执行全量检查、原生桌面、Windows、真实 Provider 或 signed release 验收；不据上述推定这些场景通过

## 应保留的设计

- Insert Session 是已有互斥事实；Quick/Direct 的 execute_insert_transaction 已封装 clipboard、焦点及 cleanup，不建议推倒重建。
- SessionResource 绑定 session identity；native_recorder_operation 排他串行；QA Turn 已有 Finishing cleanup ticket。只能依据剩余顺序泄漏提出范围相称的改进。
- opaque Active LLM Provider 及 ASR session 已隐藏 protocol/credentials；ADR 保持有效。
- Transfer merge 保留 concurrent edits/delete/library facts，不能简单用统一 reload 覆盖。

## 外部产品对照（已核对 primary sources）

- Microsoft VS Code configurationService.ts：ConfigurationEditing.write 排队，doWriteConfiguration 在队内读取最新文件再 edit key-path；updateValue 等写入完成再 reload。借鉴定点编辑、串行提交和 accepted read，不搬入完整配置框架。
- Tauri 官方 process model 把 settings 等全局状态归属于 Rust core；其 IPC 文档把 events 定义为单向通知，Commands 可返回数据。
- https://github.com/microsoft/vscode/blob/main/src/vs/platform/configuration/common/configurationService.ts
- https://v2.tauri.app/concept/process-model/
- https://v2.tauri.app/concept/inter-process-communication/
