# 直接插入功能过度工程化排查与重构计划

> 基于第一性原理的链路审计。每个问题对应到具体链路环节，附代码佐证。

## 第一性原理：直接插入的本质复杂度

直接插入功能的核心职责：

1. 全局键盘钩子检测 `*-123` / `--123` 触发模式
2. 按 Rapid ID 从数据库查找内容
3. 将内容写入剪贴板，模拟粘贴到用户当前窗口
4. 若内容含 `{{模板变量}}`，弹窗收集值后再粘贴（两阶段异步）

本质上是一个 **键盘事件 → DB 查询 → 剪贴板+粘贴** 的管线。焦点管理是唯一的外部复杂度来源。以下问题均是在此本质复杂度之外的额外工程开销。

---

## 问题 1：`tauri-test` feature flag 制造 13 处重复 API 声明

**链路环节**：`pi_trigger/mod.rs` — 模块导出层

**佐证**：

`mod.rs` 中有 7 个 `#[cfg(feature = "tauri-test")]` 和 6 个 `#[cfg(not(feature = "tauri-test"))]`，仅用于在测试构建时将 `pub(crate)` 翻转为 `pub`：

```rust
// mod.rs:22-26 — 仅为翻转可见性
#[cfg(not(feature = "tauri-test"))]
#[allow(unused_imports)]
pub(crate) use insert::DirectInsertError;
#[cfg(feature = "tauri-test")]
pub use insert::DirectInsertError;
```

同样模式重复于：`execute_trigger_job`、`execute_trigger_job_phase2`、`DirectInsertLookupError`、`emit_lookup_failed_event`、`emit_insert_success_event`、`emit_direct_insert_cleared_event`、`DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE`（共 13 处 cfg 块）。

**过度工程化判定**：用一个 Cargo feature 来做测试可见性翻转，是 build-system 层面的过度设计。这些函数都在 `pi_trigger` 模块内部，模块本身不被 `pub` re-export 到 crate 根。直接用 `pub(crate)` + 在 integration test 中通过 `press_insert_lib::pi_trigger::...` 访问即可，或用 `#[doc(hidden)] pub` 统一暴露。

**重构方案**：删除 `tauri-test` feature，将所有测试需要访问的内部函数统一改为 `pub`（模块本身非 `pub`，外部无法访问）。或保留 feature 但用一个宏消除重复声明。

**预期收益**：mod.rs 减少 ~40 行 cfg 样板；消除 "改了 prod 忘改 test" 的不同步风险。

---

## 问题 2：`rebuild_previous_window_from_target` — 进程内自造的序列化→反序列化循环

**链路环节**：`pi_trigger/insert/mod.rs` — Phase 2 焦点恢复

**佐证**：

数据在同一个进程内经历了无意义的 struct → string → struct 往返：

```
FocusSnapshot (typed struct)
  → build_macos_application_handle / build_macos_focus_handle (string)
    → ForegroundWindowInfo (stored in previous_window)
      → derive_direct_insert_target → InsertTargetIdentity { key: "focus:..." } (string)
        → PendingTemplateJob.target (stored)
          → Phase 2: rebuild_previous_window_from_target → ForegroundWindowInfo (struct again!)
```

`rebuild_previous_window_from_target`（insert/mod.rs:920-976，54 行）是纯字符串前缀解析器，把 `"focus:bundle:com.app#wid:42"` 拆回 `ForegroundWindowInfo`。`validate_phase2_focus_target`（insert/mod.rs:840-903，63 行）也是类似的字符串前缀解析。

**过度工程化判定**：`PendingTemplateJob` 已经持有 `target: Option<InsertTargetIdentity>`。如果直接存储 `Option<ForegroundWindowInfo>`，这两个字符串解析函数（共 117 行）完全不需要存在。InsertTargetIdentity 的 `key` 字段是一个手工编码的字符串协议（`focus:`, `window:`, `process:` 前缀），在同一个进程内没有序列化需求。

**重构方案**：`PendingTemplateJob` 增加 `previous_window: Option<ForegroundWindowInfo>` 字段，Phase 1 直接存入。Phase 2 直接使用，删除 `rebuild_previous_window_from_target` 和 `validate_phase2_focus_target` 的字符串解析逻辑，改为直接比较 `ForegroundWindowInfo` 的 typed 字段。

**预期收益**：删除 ~117 行字符串解析代码；消除一类 "字符串协议不同步" bug 的可能性。

---

## 问题 3：`ShortcutGlobalState` newtype 包装层零行为

**链路环节**：`insert_coordinator/mod.rs` — 全局状态管理

**佐证**：

```rust
// insert_coordinator/mod.rs:304-328
pub struct ShortcutGlobalState {
    pub(crate) coordinator: InsertCoordinator,
}

impl std::ops::Deref for ShortcutGlobalState {
    type Target = InsertCoordinator;
    fn deref(&self) -> &Self::Target { &self.coordinator }
}

impl ShortcutGlobalState {
    pub fn new() -> Self {
        Self { coordinator: InsertCoordinator::new() }
    }
}
```

`ShortcutGlobalState` 没有任何自有方法、不变量或额外字段。它存在的唯一理由是注释中的 "backward compatibility with Tauri's State injection"。`Deref` impl 是 code smell —— 它表明包装层就是内层类型，只是多了一个名字。

**过度工程化判定**：一个只有 `Deref`、没有自有行为的 newtype 是纯间接层。YAGNI。

**重构方案**：将 `InsertCoordinator` 重命名为 `ShortcutGlobalState`（或反过来），删除包装层和 `Deref` impl。所有 `state.coordinator.field` 改为 `state.field`。

**预期收益**：删除 ~25 行包装代码；消除一层间接调用；减少认知负担。

---

## 问题 4：`PASTE_SIMULATION_ERROR_PATTERNS` — 用字符串匹配分类本应是类型化的错误

**链路环节**：`pi_trigger/insert/mod.rs` — 粘贴错误处理

**佐证**：

```rust
// insert/mod.rs:402-422
const PASTE_SIMULATION_ERROR_PATTERNS: &[&str] = &[
    "Failed to paste",
    "Failed to send all input events",
    "AppleScript failed",
];

pub(crate) fn is_paste_simulation_error(error: &str) -> bool {
    PASTE_SIMULATION_ERROR_PATTERNS
        .iter()
        .any(|pattern| error.contains(*pattern))
}
```

注释承认了脆弱性："if a producer rewords its message, the constant here must be updated in lockstep"。甚至有专门的测试 `is_paste_simulation_error_matches_centralised_patterns`（tests.rs:160-179）来防止模式漂移 —— 这是字符串匹配脆弱性的直接证据。

根因是 `execute_insert_sequence` 返回 `Option<String>`（错误消息字符串）而非类型化错误。

**过度工程化判定**：用字符串匹配来区分错误类型，再写测试来守护字符串匹配的正确性，是在用测试弥补类型系统的缺失。正确做法是让 `execute_insert_sequence` 返回类型化错误。

**重构方案**：`execute_insert_sequence` 返回 `Option<PasteError>`，其中 `PasteError` 是一个枚举，含 `Simulation(String)` 和 `Clipboard(String)` 变体。`is_paste_simulation_error` 替换为 `matches!(err, PasteError::Simulation(_))`。

**预期收益**：删除 `PASTE_SIMULATION_ERROR_PATTERNS` 常量 + `is_paste_simulation_error` 函数 + 对应的防漂移测试；编译器保证错误分类正确性。

---

## 问题 5：sync 路径与 Phase 2 路径的粘贴执行逻辑重复

**链路环节**：`pi_trigger/insert/mod.rs` — `execute_trigger_job_sync` vs `execute_trigger_job_phase2`

**佐证**：

两个函数共享约 40 行几乎相同的粘贴执行尾部：

```rust
// execute_trigger_job_sync (insert/mod.rs:733-813) 和 execute_trigger_job_phase2 (insert/mod.rs:1080-1145)
// 共同模式：
let mut _clipboard_guard = ClipboardMonitoringPauseGuard::pause(app_handle, "[pi_trigger]");
// ... 焦点检查 ...
thread::sleep(Duration::from_millis(20));
let paste_error = tauri::async_runtime::block_on(execute_insert_sequence(
    &sequence_parts, app_handle, shortcut_state, "[pi_trigger]", "insert part",
    false, auto_append_space,
));
if let Some(error) = paste_error {
    if is_paste_simulation_error(&error) {
        emit_insert_success_event(app_handle);
        return Ok(());
    }
    _clipboard_guard.restore_clipboard();
    return Err(DirectInsertError::Other(error));
}
emit_insert_success_event(app_handle);
Ok(())
```

**过度工程化判定**：直接的 DRY 违反。两段代码的差异仅在前置步骤（sync 做 backspace，Phase 2 做焦点重验证），粘贴执行尾部完全一致。

**重构方案**：提取 `execute_paste_and_emit(app_handle, state, sequence_parts, auto_append_space) -> Result<(), DirectInsertError>` 函数，两个路径共用。

**预期收益**：减少 ~40 行重复代码；粘贴逻辑变更只需改一处。

---

## 问题 6：焦点验证逻辑分散在 4+ 个实现中

**链路环节**：跨 `unix_impl.rs`、`insert/mod.rs`、`insert_flow.rs`、`insert_session.rs`

**佐证**：

存在 4 种不同的 "当前焦点是否正确" 检查实现：

| 实现                                           | 位置                   | 方法                                            |
| ---------------------------------------------- | ---------------------- | ----------------------------------------------- |
| `validate_focus` 闭包                          | unix_impl.rs:473-501   | `build_macos_application_handle` 字符串比较     |
| `validate_phase2_focus_target`                 | insert/mod.rs:840-903  | 字符串前缀解析 (`focus:`/`window:`/`process:`)  |
| `restore_focus_and_backspace` 内 `check_focus` | insert/mod.rs:474-491  | 平台分支 + `foreground_matches_previous_window` |
| `paste_sequence_part` 内 per-part 检查         | insert_flow.rs:837-868 | `has_previous_window_focus` + restore + abort   |

每个实现都有不同的比较策略和回退逻辑。

**过度工程化判定**：本质需求是 "粘贴前确认目标窗口有焦点"。4 种实现意味着 4 个 bug 面。`validate_phase2_focus_target` 的 63 行字符串解析是问题 2 的延伸 —— 如果存储 typed struct 而非 string key，焦点比较就是 `==` 而非前缀解析。

**重构方案**：与问题 2 一并解决。存储 `ForegroundWindowInfo`，所有焦点检查统一为 `foreground_matches_previous_window(stored, current)` 一个函数。删除 `validate_phase2_focus_target`。

**预期收益**：焦点验证逻辑从 4 个实现收敛为 1 个；减少 ~100 行解析/比较代码。

---

## 问题 7：`InputCaptureSuspendGuard` 的 leak/resume 模式是手动引用计数

**链路环节**：跨 `pi_trigger/mod.rs`、`insert/mod.rs`、`unix_impl.rs`

**佐证**：

Phase 1 `leak()` guard 后，`mod.rs` 中有 6+ 处显式调用 `resume_input_capture()` 来手动消费泄漏的计数：

```
mod.rs:253  — validate 失败时 resume
mod.rs:262  — job not found 时 resume
mod.rs:274  — user cancel 时 resume
insert/mod.rs:682 — Phase 1 leak()
insert/mod.rs:1009 — Phase 2 消费 leak + 新建 guard
```

guard 本身只是一个 `resume_needed: bool` + 全局 `AtomicU32` 的加减。leak 把 `resume_needed` 设为 false，然后所有路径必须记住手动 resume。

**过度工程化判定**：引用计数本身是必要的（多个并发挂起），但 "leak 然后手动 resume" 是 RAII 的反模式 —— 它绕过了 guard 的 Drop 保证，转而依赖每个错误路径都记得手动调用。这是 bug farm。

**重构方案**：将 guard（或等价的 token）存入 `PendingTemplateJob`，Phase 2 解析 job 时取出并 drop。guard 的 Drop 自动 decrement，无需任何手动 `resume_input_capture()` 调用。如果 guard 不可 `Send`（因引用 static），则创建一个独立的 `CaptureSuspendToken`（仅持有 `Arc<AtomicU32>` 引用或全局 counter 的引用）。

**预期收益**：删除 6+ 处手动 `resume_input_capture()` 调用；消除 "忘记 resume" 导致键盘永久挂起的 bug 类。

---

## 优先级与分阶段落地

### P0 — 低风险、高收益（纯删除，不改行为）

| #   | 问题                        | 改动范围                                  | 删除行数 | 风险             |
| --- | --------------------------- | ----------------------------------------- | -------- | ---------------- |
| 3   | ShortcutGlobalState newtype | `insert_coordinator/mod.rs` + 全局 rename | ~25      | 极低 — 纯 rename |
| 5   | sync/phase2 粘贴重复        | `pi_trigger/insert/mod.rs`                | ~40      | 低 — 提取函数    |

### P1 — 中风险、高收益（改变数据流，但行为等价）

| #   | 问题                             | 改动范围                           | 删除行数 | 风险                            |
| --- | -------------------------------- | ---------------------------------- | -------- | ------------------------------- |
| 2   | rebuild_previous_window 反序列化 | `pi_trigger/insert/mod.rs`         | ~117     | 中 — 改 PendingTemplateJob 结构 |
| 6   | 焦点验证分散（依赖 #2）          | `pi_trigger/insert/mod.rs`         | ~100     | 中 — 合并焦点检查               |
| 4   | PASTE_SIMULATION_ERROR_PATTERNS  | `insert/mod.rs` + `insert_flow.rs` | ~30      | 中 — 改返回类型                 |

### P2 — 需要设计决策

| #   | 问题                          | 改动范围                                    | 删除行数 | 风险              |
| --- | ----------------------------- | ------------------------------------------- | -------- | ----------------- |
| 1   | tauri-test feature 翻转       | `pi_trigger/mod.rs` + `Cargo.toml`          | ~40      | 中 — 影响测试构建 |
| 7   | InputCaptureSuspendGuard leak | `mod.rs` + `insert/mod.rs` + `unix_impl.rs` | ~30      | 高 — 涉及并发安全 |

### 分阶段步骤

**阶段 1（P0）**：可以一个 PR 完成

1. `InsertCoordinator` → 重命名为 `ShortcutGlobalState`，删除 newtype + Deref
2. 提取 `execute_paste_and_emit` 函数，sync 和 phase2 共用
3. 运行 `cargo test` 确认行为不变

**阶段 2（P1）**：分 3 个独立 PR

1. `PendingTemplateJob` 增加 `previous_window: Option<ForegroundWindowInfo>` 字段，Phase 1 直接存入。Phase 2 直接使用，删除 `rebuild_previous_window_from_target`
2. 删除 `validate_phase2_focus_target`，焦点验证统一为 `foreground_matches_previous_window`
3. `execute_insert_sequence` 返回类型化错误，删除 `is_paste_simulation_error` 字符串匹配

**阶段 3（P2）**：分 2 个独立 PR

1. 删除 `tauri-test` feature，统一可见性
2. 重构 capture guard 为 token-in-job 模式，消除手动 resume

---

## 预期总收益

| 指标                           | 当前  | 重构后 | 减少    |
| ------------------------------ | ----- | ------ | ------- |
| 直接插入链路总行数             | ~6500 | ~6150  | ~350 行 |
| 焦点验证实现数                 | 4     | 1      | 3       |
| 手动 resume_input_capture 调用 | 6+    | 0      | 6+      |
| cfg(feature) 块                | 13    | 0      | 13      |
| 字符串错误匹配测试             | 1     | 0      | 1       |
