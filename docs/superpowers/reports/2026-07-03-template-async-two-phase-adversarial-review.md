# 两阶段异步模板解析——对抗性审查报告

> **审查范围**：最近 7 次提交（`a808fe2f` → `550c7f88`），分支 `feat/template-async-two-phase`
>
> **审查方法**：第一性原理拆解 → 不变量推导 → 对抗性场景构造 → 代码验证

---

## 一、第一性原理拆解

### 1.1 核心设计目标

本次变更的本质目标是**将模板变量解析的阻塞等待从 worker 线程解耦**，解决前一次审查报告（`docs/组合插入功能对抗性审查报告.md`）中的 R3 风险：300s worker 阻塞 + rdev 抓取挂起。

改造前后的核心差异：

```
【改造前：同步阻塞】
worker ──→ lookup ──→ emit request ──[阻塞 300s]──→ build parts ──→ paste
                                    ↑
                            worker 线程冻结、session 锁持有、rdev 挂起

【改造后：两阶段异步】
Phase 1 (worker):  lookup ──→ collect vars ──→ emit request ──→ backspace ──→ store context ──→ drop session ──→ return Ok
Phase 2 (callback): re-acquire session ──→ re-validate focus ──→ build parts ──→ paste ──→ emit success
```

### 1.2 必须成立的不变量

从第一性原理推导，两阶段拆分后以下不变量必须始终成立：

| 编号   | 不变量         | 含义                                                                                                       |
| ------ | -------------- | ---------------------------------------------------------------------------------------------------------- |
| **I1** | Worker 活性    | worker 线程不得被模板等待阻塞                                                                              |
| **I2** | Session 可用性 | 模板等待期间 session 锁不得被持有                                                                          |
| **I3** | 状态机一致性   | coordinator 的 phase 必须准确反映当前操作，任何出口路径（成功/失败/超时/取消）都必须将 phase 恢复到 `Idle` |
| **I4** | Token 清理     | 触发 token（`*-123`）在任何 outcome 下都必须被清理                                                         |
| **I5** | 焦点安全       | 粘贴只能发生在预期的目标窗口                                                                               |
| **I6** | 平台对等性     | macOS 和 Windows 必须具有等价的安全保证                                                                    |
| **I7** | 资源有界性     | 不得有无限增长的资源（线程、内存、队列）                                                                   |

### 1.3 已验证满足的不变量

- **I1** ✓ — Phase 1 在发出模板请求后立即返回 `Ok(())`，worker 线程不再阻塞。
- **I2** ✓ — Phase 1 显式 `drop(_session_guard)` 释放 session，UI 通道可正常获取。
- **I4** ✓ — Phase 1 立即执行 `restore_focus_and_backspace` 清理 token，不再等待模板解析完成。
- **I7** ✓ — `PendingTemplateJobStore` 在 remove/cancel/timeout 时清理条目；超时线程在 120s 后自动退出。

---

## 二、对抗性审查发现

### 🔴 P0 — 状态机一致性违反（I3）

**位置**：`insert/mod.rs:418` (Phase 1) + `mod.rs:155-161` (cancel) + `insert/mod.rs:697-726` (timeout)

**现象**：Phase 1 在异步路径上调用 `shortcut_state.begin_clipboard_prepare()`（→ `PreparingClipboard`），但在返回 `Ok(())` 前**不调用 `reset_to_idle()`**。此后 phase 永久停留在 `PreparingClipboard`，在以下三个场景中均未被恢复：

**场景 A — 超时（120s）**：

```rust
// schedule_template_job_timeout (insert/mod.rs:697-726)
match pending_store.cancel(&request_id) {
    Ok(true) => {
        emit_direct_insert_cleared_event(&app_handle);  // ← 只发事件
        // ← 缺少 shortcut_state.reset_to_idle()
    }
    ...
}
```

超时线程**不访问 `shortcut_state`**，phase 永远停在 `PreparingClipboard`。

**场景 B — 用户取消**：

```rust
// resolve_pi_direct_insert_template_values (mod.rs:155-161)
if !has_values {
    emit_direct_insert_cleared_event(&app_handle);  // ← 只发事件
    return Ok(());
    // ← 缺少 shortcut_state.reset_to_idle()
}
```

**场景 C — Phase 2 session 冲突失败**：

```rust
// execute_trigger_job_phase2 (insert/mod.rs:605-609)
let _session_guard = InsertSessionGuard::new(...)?;  // ← 失败时直接 return Err
// ↓ 以下代码不执行，phase 仍为 PreparingClipboard
shortcut_state.begin_clipboard_wait();
```

Phase 2 在 session 获取失败时直接返回 `Err`，不触碰状态机。调用方（`mod.rs:169-173`）只 `emit_lookup_failed_event`，也不重置 phase。

**影响**：

1. 前端收到 `insert_coordinator:phase_changed` 事件显示 `PreparingClipboard`，但实际上没有剪贴板操作在进行——状态与实际行为脱节
2. 任何前端 UI 基于 phase 做判断的逻辑（如 "正在准备剪贴板，请等待"提示）会永久显示
3. 后续插入操作虽然能覆盖 phase（`set_phase` 不校验合法性），但在 gap 期间观察到的状态是错误的

**根因**：Phase 1 的 `begin_clipboard_prepare()` 是从原始同步代码继承的调用。原始代码中该调用后面紧跟着完整的执行链直到 `reset_to_idle()`。拆分后 Phase 1 在 `begin_clipboard_prepare()` 之后直接返回，中间的所有状态转换被跳过。

**修复方向**：

```rust
// Phase 1 异步路径末尾，drop session_guard 之后：
drop(_session_guard);
shortcut_state.reset_to_idle();  // ← 新增：Phase 1 不做实际剪贴板操作，恢复 Idle

// schedule_template_job_timeout 中 Ok(true) 分支：
emit_direct_insert_cleared_event(&app_handle);
if let Some(state) = app_handle.try_state::<ShortcutGlobalState>() {
    state.reset_to_idle();  // ← 新增
}

// resolve_pi_direct_insert_template_values 中 !has_values 分支：
emit_direct_insert_cleared_event(&app_handle);
// reset_to_idle 由前端 cancel 路径触发——或在此处直接调用

// Phase 2 session 冲突失败时：
let _session_guard = match InsertSessionGuard::new(...) {
    Ok(guard) => guard,
    Err(e) => {
        shortcut_state.error(&e);  // ← 新增：Error → Idle
        return Err(e);
    }
};
```

---

### 🟡 P1 — Windows Phase 2 焦点重新校验缺失（I5/I6）

**位置**：`insert/mod.rs:617-638`

**现象**：Phase 2 的焦点重新校验仅限 macOS：

```rust
#[cfg(target_os = "macos")]
{
    if let Some(prev_window) = shortcut_state.previous_window... {
        let is_focused = foreground_matches_previous_window(&prev_window, &current_fg);
        if !is_focused {
            return Err("Focus changed during template input.");
        }
    }
}
// ← Windows 无等价校验
```

实施计划声称"Windows 上 `InsertSessionGuard` 的 `target` 参数提供等价校验"。经验证此说法**不成立**：

```rust
// insert_session.rs:230-239
impl<'a> InsertSessionGuard<'a> {
    pub fn new(state: &'a InsertCoordinator, owner: InsertSessionOwner, target: Option<InsertTargetIdentity>) -> Result<Self, String> {
        prepare_insert_session(state, owner)?;   // ← 只检查 session 冲突
        begin_insert_session(state, owner, target)?;  // ← 只存储 target，不校验
        Ok(Self { state, owner })
    }
}
```

`prepare_insert_session` → `ensure_insert_session_available` 仅检查是否有其他 owner 持有 session，**不比较 target 与当前前台窗口**。`begin_insert_session` 只是把 target 存入 session 对象。

**影响**：在 Windows 上，用户触发 `*-1`（含模板变量）→ 模板弹窗出现 → 用户切换到另一个应用 → 填写模板并提交 → Phase 2 粘贴到**错误窗口**。

**对比**：macOS Phase 2 会检测到焦点漂移并中止。Windows 不会。这是一个平台对等性缺口。

**修复方向**：

```rust
#[cfg(windows)]
{
    // 等价于 macOS 的 foreground_matches_previous_window
    if let Some(target) = &pending_job.target {
        if !crate::pi_trigger::windows_impl::is_same_foreground_window_by_target(target) {
            shortcut_state.error("Focus changed during template input.");
            return Err("Focus changed during template input.".to_string());
        }
    }
}
```

---

### 🟡 P1 — 同义反复测试（违反 AGENTS.md）

**位置**：`tests/pi_trigger_execute.rs:288-291`

```rust
assert!(
    phase2_result.is_ok() || phase2_result.is_err(),
    "Phase 2 should have been attempted"
);
```

`Result<T, E>` 永远是 `Ok` 或 `Err`，此断言**恒为真**。该测试是 `template_resolved_executes_phase2_insert` 的核心断言，但实际上不验证任何运行时行为。

**违反 AGENTS.md 规则**：

> "No tautological tests. A test must exercise runtime behavior. Tests that only assert what the compiler already guarantees are dead weight."

**影响**：Phase 2 的成功路径**完全没有有效测试覆盖**。测试只验证了 "pending job 被找到并消费"（通过 `remove` 成功），但对 Phase 2 的实际行为（粘贴执行、事件发射、状态转换）没有任何断言。

**次要问题**：`pending_template_job_preserves_lookup_context`（`insert/tests.rs:421-447`）创建结构体并断言赋值的字段值相同——这是在验证结构体字段赋值，编译器已保证。

**修复方向**：

`template_resolved_executes_phase2_insert` 应改为验证可观测的 side effect：

```rust
// 如果 Phase 2 成功，应该 emit insert_success
// 如果 Phase 2 失败，应该 emit lookup_failed
// 至少断言其中之一发生，而非 "Result is Ok or Err"
let success_count = ...; // 已有
// 给 Phase 2 线程时间完成
std::thread::sleep(std::time::Duration::from_millis(500));
let success = *success_count.lock().unwrap();
assert!(success >= 1, "Phase 2 should emit insert_success on completion");
```

---

### 🟢 P2 — `PendingTemplateJob.created_at` 字段为死代码

**位置**：`insert/mod.rs:56` + `insert/mod.rs:497`

```rust
pub struct PendingTemplateJob {
    // ...
    pub created_at: std::time::Instant,  // ← 写入但从不读取
}
```

`created_at` 在 Phase 1 创建 job 时被设置为 `Instant::now()`，但**全局搜索无任何读取点**。超时机制使用固定 `sleep(PENDING_TEMPLATE_JOB_TIMEOUT)` 而非基于 `created_at` 计算剩余时间。

**影响**：增加维护负担——开发者可能误以为超时检查基于 `created_at`，导致错误的修改假设。

**修复方向**：删除 `created_at` 字段，或将其用于超时检查（例如在 `remove` 时验证未过期）。

---

### 🟢 P2 — `ResolveDirectInsertTemplateValuesInput.error` 字段被静默丢弃

**位置**：`mod.rs:153-161`

```rust
let has_values = input.values.is_some();

if !has_values {
    emit_direct_insert_cleared_event(&app_handle);
    return Ok(());
}
```

`input.error` 字段**完全未使用**。前端在出错时发送 `resolveDirectInsertTemplateValues(requestId, null, "detached failed")`，后端收到 error 但丢弃，只发 `direct_insert_cleared`（无 payload）。

**影响**：用户在模板弹窗出错时只听到取消音效，看不到错误原因。前端虽已在弹窗内展示错误，但后端无法区分"用户主动取消"和"系统错误"。

**修复方向**：在 `direct_insert_cleared` 事件中附带 error 信息（需扩展事件 payload），或改用 `lookup_failed` 事件传递错误。

---

### 🟢 P2 — 集成测试并行执行崩溃（SIGSEGV）

**现象**：`cargo test --test pi_trigger_execute` 以默认并行模式运行时发生 SIGSEGV（信号 11）。单线程模式（`-- --test-threads=1`）则全部通过。

**根因**：`successful_text_insert_emits_insert_success` 和 `template_resolved_executes_phase2_insert` 都调用 `execute_insert_sequence`，该函数在 macOS 上访问真实剪贴板和模拟粘贴。并行执行时两个测试竞争剪贴板资源，触发段错误。

**影响**：CI 流水线必须以 `--test-threads=1` 运行这些测试，否则会随机失败。这是一个测试基础设施问题，但降低了 CI 可靠性。

---

### 🟢 P3 — `DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE` 事实死代码

**位置**：`types.rs:28-29` + `insert/mod.rs:323`

常量 `DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE` 仍被 `should_suppress_lookup_failed_event` 引用，但改造后没有任何代码路径会生成匹配此字符串的错误。取消路径直接 `emit_direct_insert_cleared`，不经过 `emit_lookup_failed_event`。

**影响**：无运行时影响（检查只多一次字符串比较），但增加代码理解负担。

**已在实施计划中确认**：计划 Risks 章节已记录此问题，保留为防御性代码。可后续清理。

---

### 🟢 P3 — Phase 2 使用 Phase 1 缓存的数据（stale data 风险）

**位置**：`insert/mod.rs:641-645`

Phase 2 使用 `pending_job.lookup_context.contents`（Phase 1 查询的数据库快照）构建插入 parts，不重新查询数据库。如果在模板弹窗期间用户编辑或删除了对应内容，Phase 2 会插入**旧数据**。

**评估**：这是可接受的 trade-off——重新查询增加复杂度和延迟。且用户在模板弹窗期间编辑同一内容的概率极低。但应在文档中记录此设计决策。

---

## 三、已确认的正确设计

以下设计决策经对抗性验证确认正确：

1. **Phase 1 立即 backspace 清理 token** — 不等模板填完才清理，用户体验更好 ✓
2. **Phase 2 重新获取 session + 重新校验焦点（macOS）** — 防御性设计，模板弹窗期间用户可能切换窗口 ✓
3. **超时定时器在独立线程运行** — 不阻塞 worker，超时后原子 `cancel` 操作正确处理了与 resolve 的竞态 ✓
4. **无模板变量时走同步路径不拆分** — 避免对 happy path 引入不必要的线程切换 ✓
5. **前端并发模板请求处理** — `requestTemplateVariablesDetached` 调用 `closeExistingDialogWindow()` 确保只有一个模板弹窗，第一个请求被自动取消 ✓
6. **`InputCaptureSuspendGuard` 生命周期** — Phase 1 创建的 guard 在 `execute_trigger_job` 返回时 drop，Phase 2 自行创建新 guard ✓

---

## 四、修复优先级

| 优先级 | 问题                      | 修复成本 | 建议                                                                                     |
| ------ | ------------------------- | -------- | ---------------------------------------------------------------------------------------- |
| **P0** | 状态机 desync（3 个场景） | 低       | 在 Phase 1 返回前、超时回调、取消路径、Phase 2 失败路径补 `reset_to_idle()` 或 `error()` |
| **P1** | Windows 焦点校验缺失      | 中       | 在 Phase 2 添加 `#[cfg(windows)]` 焦点校验块                                             |
| **P1** | 同义反复测试              | 低       | 重写 `template_resolved_executes_phase2_insert` 的断言                                   |
| **P2** | `created_at` 死字段       | 低       | 删除字段                                                                                 |
| **P2** | `error` 字段丢弃          | 中       | 扩展 `direct_insert_cleared` payload 或改用 `lookup_failed`                              |
| **P2** | 测试并行崩溃              | 中       | 标记 `#[serial]` 或在测试中 mock 剪贴板                                                  |
| **P3** | 死常量                    | 低       | 后续清理                                                                                 |
| **P3** | Stale data                | 无       | 记录设计决策                                                                             |

---

## 五、总体评估

两阶段异步模板解析在**架构层面正确解决了原始 R3 风险**——worker 线程不再阻塞、session 锁不再被长持有、token 在 Phase 1 即被清理。这些核心目标已验证达成。

但在**状态机管理层面存在系统性遗漏**：Phase 1/2 的拆分打破了原始代码中 `begin_clipboard_prepare() → ... → reset_to_idle()` 的完整生命周期，而所有出口路径（超时、取消、Phase 2 失败）都未补上状态恢复逻辑。这是一个典型的"拆分函数时遗漏不变量维护"错误。

测试方面，Phase 2 的核心路径被同义反复断言覆盖，实际行为未被验证。结合 Windows 焦点校验缺失，Phase 2 在 Windows 上的行为实际上是**未经测试验证的**。

**建议在合并前修复 P0 和两个 P1 问题。**
