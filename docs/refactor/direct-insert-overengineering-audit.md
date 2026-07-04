# 直接插入功能过度工程化排查与重构计划

> 基于第一性原理的链路审计。每个问题对应到具体链路环节，附代码佐证。
> 审计基准：`feat/template-async-two-phase` 分支当前代码状态。

## 第一性原理：直接插入的本质复杂度

直接插入功能的核心职责：

1. **检测触发模式** — 全局键盘钩子捕获 `*-123` / `--456` 模式
2. **查找内容** — 按 rapid-ID 从数据库查找
3. **解析模板变量** — 含 `{{variable}}` 时异步两阶段处理
4. **清除触发令牌** — 模拟退格键删除 `*-123`
5. **粘贴内容** — 写剪贴板 + 模拟粘贴按键
6. **焦点安全** — 确保粘贴到正确的窗口

### 完整链路

```
键盘钩子 (macos_impl/windows_impl)
  → handle_key_press → extract_trigger_from_buffer
  → TriggerJob 发送到 channel
  → run_trigger_worker_loop → process_trigger_job
  → execute_trigger_job (insert/mod.rs)
    ├─ 无模板变量 → execute_trigger_job_sync → execute_paste_and_emit
    └─ 有模板变量 → Phase 1: 存 PendingTemplateJob + emit 事件
                     → Phase 2: execute_trigger_job_phase2 → execute_paste_and_emit
  → execute_insert_sequence (shortcut/insert_flow.rs)
  → paste_sequence_part → clipboard write + paste simulation
```

### 上一轮审计回顾

上一轮审计（已删除）识别了 7 个问题，全部已在当前分支修复：

- InsertCoordinator newtype 包装 → 已合并为 ShortcutGlobalState
- rebuild_previous_window_from_target 字符串解析 → 已改为直接存储 ForegroundWindowInfo
- tauri-test feature cfg gates → 已删除
- PASTE_SIMULATION_ERROR_PATTERNS 字符串匹配 → 已改为 InsertSequenceError 枚举
- sync/Phase2 粘贴逻辑 DRY 违反 → 已提取 execute_paste_and_emit
- 焦点验证分散 4 个实现 → 已收敛为 foreground_matches_previous_window + has_previous_window_focus
- InputCaptureSuspendGuard leak/resume → 已改为 RAII guard 移入 PendingTemplateJob

本轮审计聚焦于**当前代码中仍然存在的**问题。

---

## 问题 1：注释考古 — 大量陈旧修复标记和 ponytail 墓碑注释

**链路环节**：直接插入链路全部文件

**佐证**：

直接插入链路中有 **~57 处**陈旧注释，分两类：

### 1a. 修复标记注释（引用不存在的 issue 编号）

| 文件              | 行号    | 内容摘要                                                                |
| ----------------- | ------- | ----------------------------------------------------------------------- |
| `insert/mod.rs`   | 477-501 | 25 行 capture guard 生命周期注释，前 12 行描述已删除的 leak/resume 模式 |
| `insert/mod.rs`   | 556-566 | "P1-1 fix" 注释，引用可能已变的行号                                     |
| `insert/mod.rs`   | 598-609 | 7 行解释为什么不 emit `direct_insert_cleared`                           |
| `insert/mod.rs`   | 708-711 | "M2 fix" 注释                                                           |
| `macos_impl.rs`   | 370-383 | 14 行 "H3 fix" 注释                                                     |
| `macos_impl.rs`   | 385-435 | 50 行 focus handle 构建注释，含 "A-2 fix"、"P1-3 fix"                   |
| `macos_impl.rs`   | 462-477 | 16 行 "rdev::simulate" 重试注释                                         |
| `insert/tests.rs` | 184     | "L1 fix" 注释                                                           |

### 1b. ponytail 墓碑注释（记录已删除的代码）

| 文件                        | 行号      | 内容                                                                              |
| --------------------------- | --------- | --------------------------------------------------------------------------------- |
| `insert_coordinator/mod.rs` | 3-7       | "InsertPhase state machine removed" / "newtype wrapper removed"                   |
| `insert_coordinator/mod.rs` | 59        | "was a 2-step phase transition"                                                   |
| `insert_coordinator/mod.rs` | 72-73     | "clear_session removed"                                                           |
| `insert_coordinator/mod.rs` | 108-110   | "end_main_window_input_flow method removed"                                       |
| `pi_trigger/mod.rs`         | 17-18     | "tauri-test visibility gates removed"                                             |
| `pi_trigger/mod.rs`         | 48-49     | "merged \_impl wrappers"                                                          |
| `insert/mod.rs`             | 79-80     | "DirectInsertLookupError merged into DirectInsertError"                           |
| `insert/mod.rs`             | 461-462   | "validate_focus closure removed"                                                  |
| `insert/mod.rs`             | 589       | "MAX_JOBS removed"                                                                |
| `insert/mod.rs`             | 598-599   | "capture guard is now in the PendingTemplateJob"                                  |
| `insert/mod.rs`             | 704-706   | "redundant focus re-validation removed"                                           |
| `insert/mod.rs`             | 804-805   | "initial focus re-validation removed"                                             |
| `insert/mod.rs`             | 848-849   | "uses foreground_matches_previous_window instead of validate_phase2_focus_target" |
| `insert/mod.rs`             | 869-870   | "was rebuild_previous_window_from_target"                                         |
| `template.rs`               | 59        | "MAX_JOBS + debug_assert removed"                                                 |
| `types.rs`                  | 28-29     | "FOCUS_CHANGED_ERROR_MESSAGE removed"                                             |
| `macos_impl.rs`             | 44        | "window_title removed"                                                            |
| `macos_impl.rs`             | 1005-1007 | "leak() removed"                                                                  |

**过度工程化判定**：ponytail 的 `ponytail:` 注释约定是标记**当前**简化决策（"为什么这里没有缓存"），而非记录**过去**删除了什么。这些墓碑注释是考古文献，不是设计文档。修复标记注释引用不存在的 issue 编号，新贡献者无法追踪。合计 ~57 处注释增加认知负担，使代码更难扫描。

**重构方案**：

1. 删除所有修复标记注释（P1-1, C-1, H-3, M2, A-2 等），保留描述当前行为的注释
2. 删除所有 "X was removed" / "X was deleted" 形式的 ponytail 墓碑注释
3. 对于仍然有价值的 ponytail 注释（解释当前简化决策的），重写为当前时态
4. `execute_trigger_job` 的 25 行 capture guard 注释缩减为 5 行，只描述当前 RAII 模式

**预期收益**：减少 ~150 行注释噪音；代码信噪比显著提升；新贡献者不会被陈旧引用误导。

---

## 问题 2：`restore_focus_and_backspace` macOS 焦点检查重复 `has_previous_window_focus`

**链路环节**：`pi_trigger/insert/mod.rs:399-416`（restore_focus_and_backspace 内 check_focus 闭包）

**佐证**：

`restore_focus_and_backspace` 内有一个平台分支的 `check_focus` 闭包：

```rust
// insert/mod.rs:399-416
let check_focus = || -> bool {
    #[cfg(target_os = "macos")]
    {
        let current_fg = crate::shortcut::get_foreground_window_info_internal();
        return crate::insert_session::foreground_matches_previous_window(
            &prev_window,
            &current_fg,
        );
    }
    #[cfg(windows)]
    {
        return crate::shortcut::foreground::has_previous_window_focus(shortcut_state);
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    { true }
};
```

macOS 分支的逻辑是：获取当前前台窗口信息 → 与 `prev_window`（从 `shortcut_state.previous_window` 克隆）比较。

而 `has_previous_window_focus` 的 macOS 实现（`foreground/macos.rs:658-674`）做的是**完全相同的事**：

```rust
pub(crate) fn has_previous_window_focus(state: &ShortcutGlobalState) -> bool {
    let previous_window = state.previous_window.lock()...clone();
    let Some(previous_window) = previous_window else { return false; };
    let current = get_foreground_window_info_internal();
    foreground_matches_previous_window(&previous_window, &current)
}
```

Windows 分支已经正确使用 `has_previous_window_focus(shortcut_state)`。macOS 分支是重复实现。

`prev_window` 在函数开头从 `shortcut_state.previous_window` 克隆（第 388-392 行），在 `check_focus` 调用前没有任何代码修改 `shortcut_state.previous_window`，因此两者读取的数据完全一致。

**过度工程化判定**：同一检查的两个实现。ponytail 阶梯第 2 级：已有 `has_previous_window_focus` 函数，应复用。

**重构方案**：删除 `check_focus` 闭包，macOS 和 Windows 统一使用 `has_previous_window_focus(shortcut_state)`。删除 `prev_window` 局部变量（仅用于 `check_focus` 和 `restore_focus_to_previous_window` 调用，后者可从 `shortcut_state.previous_window_snapshot()` 获取）。

**预期收益**：删除 ~20 行平台分支代码；焦点检查统一为一个函数；消除 "两个实现可能行为不一致" 的风险。

---

## 问题 3：`is_non_text_key` 包含已被前置处理的按键条目

**链路环节**：`pi_trigger/macos_impl.rs:674-720`（is_non_text_key 函数）

**佐证**：

`is_non_text_key` 列出了 46 个非文本按键，用于在 `map_keypress_to_char` 开头过滤。但以下按键在 `handle_key_press` 中已被**前置处理并 return**，永远不会到达 `map_keypress_to_char`：

| 按键             | 前置处理位置                                            | is_non_text_key 中的条目 |
| ---------------- | ------------------------------------------------------- | ------------------------ |
| `Key::Return`    | `handle_key_press:297` (match Return/KpReturn → return) | 第 712 行                |
| `Key::KpReturn`  | 同上                                                    | 第 703 行                |
| `Key::Backspace` | `handle_key_press:340` (if key == Backspace → return)   | 第 679 行                |
| `Key::Insert`    | `handle_key_press:279` (if key == Insert → emit event)  | 第 700 行                |

这 4 个条目是不可达的死代码。

**过度工程化判定**：ponytail 规则 "Deletion over addition"。死代码条目误导读者以为这些按键可能到达此函数。

**重构方案**：从 `is_non_text_key` 中删除 `Key::Return`、`Key::KpReturn`、`Key::Backspace`、`Key::Insert` 四个条目。

**预期收益**：删除 4 行死代码；函数行为不变；减少误导。

---

## 问题 4：`execute_trigger_job` capture guard 注释包含已删除模式的描述

**链路环节**：`pi_trigger/insert/mod.rs:477-501`

**佐证**：

这段 25 行注释分为两部分：

**前 12 行（已删除模式的考古）**：

```rust
// Previously this guard was created in `process_trigger_job` (platform
// code). Moving it here gives `execute_trigger_job` full control over
// the guard's lifecycle, allowing the async template path to `leak()`
// the guard so capture stays suspended across the Phase 1 → Phase 2 gap.
//
// Lifecycle (C-1 fix: `capture_suspend_count` is a reference count, not
// a boolean):
// - Sync path (no template variables): guard stays on the stack through
//   `execute_trigger_job_sync`, drops after paste → count decrements to 0.
// - Async path (template variables): guard is `leak()`ed before return →
//   count stays at 1 (capture remains suspended). Phase 2 calls
//   `resume_input_capture()` to consume the leaked count, then creates
//   its own guard → count goes 0→1. Phase 2's guard drops after paste →
//   count decrements to 0. If Phase 2 never runs (cancel/eviction),
//   `resume_input_capture()` is called explicitly to decrement.
```

**后 13 行（当前模式的描述）**：

```rust
// ponytail: capture guard is now a cross-platform RAII token.
// - Sync path: guard stays on the stack through execute_trigger_job_sync,
//   drops after paste → capture resumes.
// - Async path: guard is moved into PendingTemplateJob → stays alive across
//   the Phase 1 → Phase 2 gap. Phase 2 takes it from the job. If Phase 2
//   never runs (cancel/eviction), the job's Drop fires the guard's Drop →
//   capture resumes automatically.
// - Error paths: guard drops normally → capture resumes.
```

前 12 行描述的 `leak()` / `resume_input_capture()` 模式已不存在。当前模式是 RAII guard 移入 `PendingTemplateJob`，Drop 自动恢复。读者看到两段描述会困惑哪个是当前实现。

**过度工程化判定**：注释比代码长 3 倍。ponytail 规则："If the explanation is longer than the code, delete the explanation." 当前模式只需 3 行注释即可说明。

**重构方案**：删除前 12 行考古描述，保留后 13 行并精简为 5 行：

```rust
// Capture guard lifecycle: RAII token, drops → capture resumes.
// Sync: on stack through execute_trigger_job_sync.
// Async: moved into PendingTemplateJob, drops on consume/evict/cancel.
```

**预期收益**：减少 20 行注释；消除 "两个模式" 的混淆。

---

## 重构优先级与计划

### 优先级矩阵

| 优先级 | 问题                      | 改动范围        | 删除行数 | 风险                  |
| ------ | ------------------------- | --------------- | -------- | --------------------- |
| P0     | #1 注释考古               | 全链路          | ~150     | 极低 — 纯注释删除     |
| P0     | #4 capture guard 注释     | `insert/mod.rs` | ~20      | 极低 — 纯注释精简     |
| P1     | #2 焦点检查重复           | `insert/mod.rs` | ~20      | 低 — 行为等价，需验证 |
| P2     | #3 is_non_text_key 死条目 | `macos_impl.rs` | ~4       | 极低 — 删除死代码     |

### P0 — 可一个 PR 完成（纯注释清理）

**改动范围**：

- `src-tauri/src/pi_trigger/insert/mod.rs`
- `src-tauri/src/pi_trigger/mod.rs`
- `src-tauri/src/pi_trigger/template.rs`
- `src-tauri/src/pi_trigger/types.rs`
- `src-tauri/src/pi_trigger/macos_impl.rs`
- `src-tauri/src/pi_trigger/windows_impl.rs`
- `src-tauri/src/pi_trigger/insert/tests.rs`
- `src-tauri/src/insert_coordinator/mod.rs`
- `src-tauri/src/insert_coordinator/tests.rs`

**步骤**：

1. 删除所有修复标记注释（P1-1, C-1, H-3, M2, A-2, L1 等），保留描述当前行为的注释
2. 删除所有 "X was removed" / "X was deleted" 形式的 ponytail 墓碑注释
3. 对于仍解释当前设计决策的 ponytail 注释，重写为当前时态
4. 精简 `execute_trigger_job` 的 capture guard 注释（问题 #4）
5. `cargo test` 确认行为不变
6. 人工 review 确认注释清理后代码意图仍清晰

### P1 — 独立 PR（焦点检查统一）

**改动范围**：

- `src-tauri/src/pi_trigger/insert/mod.rs`（`restore_focus_and_backspace` 函数）

**步骤**：

1. 删除 `check_focus` 闭包
2. 将 macOS 和 Windows 分支统一为 `crate::shortcut::foreground::has_previous_window_focus(shortcut_state)`
3. 调整 `prev_window` 变量的使用：`restore_focus_to_previous_window` 调用改为从 `shortcut_state.previous_window_snapshot()` 获取或直接使用 `has_previous_window_focus` 后的条件分支
4. `cargo test` 确认行为不变
5. 在 macOS 上手动测试：触发 `*-123`，验证焦点检查和退格正常工作

### P2 — 可合入 P0 PR（死代码删除）

**改动范围**：

- `src-tauri/src/pi_trigger/macos_impl.rs`（`is_non_text_key` 函数）

**步骤**：

1. 从 `is_non_text_key` match 中删除 `Key::Return`、`Key::KpReturn`、`Key::Backspace`、`Key::Insert`
2. `cargo test` 确认行为不变

---

## 预期总收益

| 指标                                             | 当前                      | 重构后                         | 减少        |
| ------------------------------------------------ | ------------------------- | ------------------------------ | ----------- |
| 陈旧注释行数                                     | ~150                      | ~10                            | ~140 行     |
| 焦点检查实现数（restore_focus_and_backspace 内） | 2（macOS + Windows 分支） | 1（has_previous_window_focus） | 1           |
| is_non_text_key 死条目                           | 4                         | 0                              | 4           |
| capture guard 注释行数                           | 25                        | 5                              | 20          |
| **总计**                                         |                           |                                | **~165 行** |

---

## 非问题确认（经分析排除的项）

以下项经第一性原理分析后确认为**非过度工程化**，列出以避免重复审计：

| 项                                                                               | 理由                                                                                          |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `plan_insert_sequence` 与 `build_direct_insert_parts_from_contents` 双层文本合并 | 直接插入链路中第二层是 no-op，但 `execute_insert_sequence` 是共享引擎，combo 流需要第二层合并 |
| `PendingTemplateJobStore` 无 TTL/无容量上限                                      | 正常使用至多 1 个 pending job，已删除的容量保护是伪安全                                       |
| `InputCaptureSuspendGuard` 引用计数                                              | 需要支持 sync + async 并发场景，bool 不够                                                     |
| `execute_paste_and_emit` 的 20ms sleep                                           | 物理世界时序：退格键需要时间被目标应用处理                                                    |
| 两阶段 split（Phase 1 / Phase 2）                                                | 前端需要显示模板变量对话框，后端必须返回后回调                                                |
| `DirectInsertError` 5 个变体                                                     | 每个变体都有独立的抑制语义和消费者                                                            |
| `run_trigger_worker_loop` 泛型                                                   | macOS 和 Windows 有不同的 TriggerJob 类型，泛型是必要的                                       |
| `resolve_direct_insert_lookup_or_clear_invalid_input` 泛型                       | `simulate_backspace` 是平台特定函数指针，泛型是必要的                                         |
| `FocusPreparationOptions` 4 个日志字符串                                         | 不在直接插入链路中（仅用于主窗口和 combo 流）                                                 |
