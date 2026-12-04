# Findings & Decisions

## Requirements

- 使用简体中文，不依据 git log 或近期提交限定范围。
- 自由探索并实现新的 Critical Path，目标是 Clear Boundaries & Orthogonality、主干简洁稳健。
- 遵循 KISS/YAGNI，不保留被取代的兼容路径，不引入只有一个 adapter 的假 seam。
- 先检查当前代码、配置、依赖、入口和工作树；保护无关改动。
- 架构/功能决策前搜索 GitHub 成熟维护方案，并优先复用现有依赖和平台能力。
- 通过 module 的 interface 验证可观察行为；诚实区分本地、桌面、Windows、真实 Provider 和签名发布证据。

## Research Findings

- 当前工作树干净；本轮未读取 git log。
- 仓库是 Tauri 2 + React/TypeScript + Rust；生产前端 IPC 受 `src/api/` seam 约束。
- 已完成并验证的主线包括：Insert Target/Session 与插入事务、原生录音操作与 QA terminal ownership、原生有序 Transfer、Library Read Model 查询接受、AI Actions draft/ACK、Preference/Style Pack commit/compensation。
- 现有有效领域词汇在 `CONTEXT.md`，后续不得用新名词绕开已确定的状态归属。
- `codebase-design` 要求先分类依赖、执行 deletion test、只在两个实际 adapter 时设 seam，并以外部 interface 作为测试面。
- Rust 启动路径已将 `.setup()` 拆成具名 stage；`main.rs` 仍是 Tauri composition root，文件长度本身不是待拆证据。
- `src/lib.rs` 已明确 public/crate-private module 可见性规则，不能把新增 `pub mod` 当作架构改善；外部 interface 面应继续收窄。
- 前端 `App` 只承担初始化/加载/主题副作用并把渲染交给 `AppShell`；多窗口选择集中在 `main.jsx`。这两个入口当前没有明显的跨调用者规则分散。
- 剩余高复杂度区域初筛包括：`shortcut/insert_flow.rs`、AI/ASR provider paths、database recovery/data exchange、命令聚合和窗口生命周期；后续必须基于调用关系而非行数筛选。
- 热键链路确认存在双重权威：持久化 `UserPreferences` 同时公开 `dictation_hotkey: ShortcutBinding`、`hotkey: HotkeyBinding` 与 `custom_combo_hotkey`；每次 preference edit 都调用 `sync_dictation_hotkey_legacy_fields` 把前者投影到后两者。
- `HotkeyBinding`/`HotkeyTrigger` 不只是旧文件读取：低层 macOS/Windows hook、`HotkeyMonitor` 与 coordinator 仍消费它；组合键另由 `GlobalHotkeyRuntime` 注册，coordinator 在多个调用点反复用 `legacy_modifier_trigger` 判断应走哪条路径。
- QA/翻译也重复相同分类：side-specific modifier 进入低层 hook，普通组合键进入 global shortcut；分类与冲突比较散落在 `shortcut_binding`、`commands/hotkeys`、`coordinator`、`hotkey_supervisors`。
- 这形成真实的本地进程内深ening候选：外部 interface 可保留一个 `ShortcutBinding`，内部一次编译为低层 hook 或 global-hotkey 计划；不需要新增 adapter seam，平台 adapter 仍是既有 macOS/Windows 两个实际 adapter。
- 注意：side-specific modifier（如 Right Control）是当前产品能力，不能因函数名含 `legacy` 而删除；应删除的是重复持久化/同步路径，而不是行为。
- Provider 候选已降级：`ActiveLlmProvider` 和 `ActiveAsrProvider` 已提供小 interface（run/validate/list 或 begin/validate/list），协议分派在内部 adapter，外部调用没有明显重复 provider switch；继续拆分会降低 locality。
- 前端 selection 有 `selectedContentId`（active/anchor）与 `selectedContentIds`（ordered multi-selection）两个事实，`stateActions` 集中跨 store mutation，但仍保留 `isLegacySingleSelection` 容错。这里可清理，不过职责区分本身有效，风险/收益低于系统级热键双表示。
- `services/content_service.rs` 混合深的 clipboard 写入语义与浅的 export 查询 wrapper，甚至以 closure 暴露 import 的 rusqlite connection；它是边界泄漏候选，但当前 export/import 已在 `data_exchange` 形成独立产品流程，需更多证据才可作为首选。
- 当前第一优先候选是热键表示/调度：同一绑定的分类、持久化投影、低层 hook、global shortcut 注册和刷新散落，变化会传播到 command、coordinator、两平台 adapter 与 tests；删除 `sync_dictation_hotkey_legacy_fields` 后复杂度不会消失，必须集中到一个编译/调度 owner，符合 deletion test。

## Technical Decisions

| Decision | Rationale |
| --- | --- |
| 候选必须来自当前调用链，而不是文件大小或历史热点 | 用户明确要求不依赖近期提交，且前两轮热点已解决 |
| 优先现有 owner 的深度与 locality | 避免 pass-through module 和额外配置/框架 |
| 选择热键 resolved binding 作为实现主线 | 一个用户 binding 当前被投影/解析/分类多次，且保存与运行时刷新 interface 被拆成两套 |
| 用 `ResolvedShortcut` 表达 Disabled/BareShift/Modifier/Global | 这是当前全部真实执行形态；足够小，且让 validation、collision 和 runtime 共用同一解析结果 |
| 将 dictation mode 从旧 `HotkeyBinding` 独立为 `dictationHotkeyMode` | mode 是真实产品设置，trigger/keys 是 `dictationHotkey` 的重复派生数据 |
| `ComboHotkeyMonitor` 接收已解析 `HotKey` | 避免 monitor 再理解用户 wire format，让 `shortcut_binding` 成为唯一解析 owner |

## Issues Encountered

| Issue | Resolution |
| --- | --- |
| 当前技能目录存在同名文件，但会话技能清单未暴露该技能 | 不把它当作可用技能执行，使用已暴露的 codebase-design 完成目标 |

## Resources

- `AGENTS.md`
- `CONTEXT.md`
- `.agents/skills/codebase-design/SKILL.md`
- `.agents/skills/codebase-design/DEEPENING.md`
- `docs/adr/0001-centralize-active-llm-provider-behavior.md`
- GitHub mature-solution research (primary sources):
  - Tauri `global-hotkey` exposes `HotKey(Modifiers, Code)` registration and has event-loop thread constraints; it is the right existing adapter for ordinary combos, not a replacement for PressInsert's side-specific modifier hold/release hook: https://github.com/tauri-apps/global-hotkey
  - VS Code resolves persisted/user keybindings through a mapper into `ResolvedKeybindingItem` before conflict lookup/dispatch; the reusable pattern is one normalization/compilation stage, not its full rules engine: https://github.com/microsoft/vscode/blob/main/src/vs/workbench/services/keybinding/browser/keybindingService.ts
  - VS Code's resolver consumes only resolved items and owns conflict lookup/dispatch: https://github.com/microsoft/vscode/blob/main/src/vs/platform/keybinding/common/keybindingResolver.ts
  - Espanso's mature config distinguishes side-specific toggle keys (`LEFT_CTRL`, `RIGHT_ALT`, etc.) from ordinary `search_shortcut`, supporting PressInsert's need for two execution adapters while keeping configuration semantics explicit: https://github.com/espanso/espanso/blob/dev/schemas/config.schema.json

## External Pattern Conclusion

- 复用现有 `global-hotkey`，不增加依赖；其普通 combo 能力与平台 event-loop 限制说明 adapter 分离有事实基础。
- 借鉴 VS Code 的“用户表示 → resolved item → resolver/dispatch”分层，把 PressInsert 的分类/校验/冲突比较集中到一个 resolved binding module；不复制上下文规则、chord 或 registry。
- 保留 low-level modifier adapter 与 global-hotkey adapter 两条内部执行路径，但从持久化结构删除派生的 `HotkeyBinding`/`custom_combo_hotkey`，由 resolved binding 一次生成运行计划。
- 当前保存链更直接地证明变更传播：一个 `dictation_hotkey` 改动先同步 `hotkey/custom_combo_hotkey`，再分别调用 `refresh_dictation_hotkey` 与 `refresh_combo_hotkey`；前者内部又可能调用后者，产生重复分类和刷新。
- `coordinator` 为 dictation、QA、translation 各自复制“modifier-only 则低层 hook，否则 main-thread global-hotkey”判断；supervisor loop 又重复同一判断。错误文本、线程编排和 monitor slot 是必要差异，但 binding 分类不应由这些调用者承担。
- `GlobalHotkeyRuntime` 已正确集中共享 manager/receiver 与 route；它是应保留的深 module。新的 resolved binding 只需喂给它已解析的 `HotKey`，不能重写 manager/dispatcher。
- `SettingsWriter` 目前暴露四个 refresh 方法，其中 dictation 又拆成 low-level 与 combo 两次刷新，是浅 interface。目标应让一次 accepted preferences commit 对每个逻辑 action 只调用一次 hotkey refresh。
