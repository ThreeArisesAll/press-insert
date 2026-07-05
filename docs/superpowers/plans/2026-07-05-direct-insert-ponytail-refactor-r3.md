# 直接插入链路 Ponytail 瘦身重构计划（第三轮）

> **Status: ✅ COMPLETED — 所有 6 个任务已完成并验证**
>
> For agentic workers: REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 删除直接插入(direct insert / `*-`/`--` trigger)完整链路中经第一性原理排查确认的残余过度工程化代码——不可达尾表达式、cfg-gated 模块内的冗余 cfg 分支、零消费的错误类型 derive、重复断言的冗余测试、测试错误层级的过期回归测试——不改任何外部行为。

**Architecture:** 纯删除/收敛型重构。按"不可达死码先行、冗余 cfg 次之、冗余测试最后"的顺序推进；每个任务自带测试校验环节，确保现有测试全绿后提交。所有改动均为行为保持（behavior-preserving）。

**Tech Stack:** Rust(Tauri backend)。

**Background:** 第一轮（净 -32 行）清理了 Text/Url 渲染分支、单用常量、闭包工厂、单调用者 media 函数、死守卫；第二轮（净 -33 行）清理了 NoContentIds 死变体、单生产调用者泛型、恒定 strength 参数、运行时可计算常量、考古注释。本轮覆盖前两轮遗漏的 6 项残余过度工程化问题，聚焦 `pi_trigger` 模块中经第一性原理确认的不可达代码、cfg-gated 模块内的冗余平台分支、零消费 derive、以及 `should_suppress_notification` 与 `peek_pending_requests` 的冗余测试。

## 第一性原理：直接插入链路模型

直接插入的核心价值流是：

```
用户在任意应用中输入 *-123 或 --456 → 按 Enter → 内容 #123 被粘贴到光标处
```

如果内容包含 `{{template_var}}` 模板变量，则拆分为两阶段：Phase 1 清理触发 token + 请求前端填充变量，Phase 2 接收变量后执行粘贴。

对应到代码链路环节：

| 环节      | 模块                            | 职责                                                        |
| --------- | ------------------------------- | ----------------------------------------------------------- |
| 键盘捕获  | `pi_trigger/macos_impl.rs`      | rdev grab 回调，累积字符缓冲，检测 Enter → 派发 TriggerJob  |
| 触发解析  | `pi_trigger/parsing.rs`         | 从缓冲区提取 `*-`/`--` 前缀 + Rapid ID 列表                 |
| 工作线程  | `pi_trigger/mod.rs`             | run_trigger_worker_loop 消费 TriggerJob，panic 恢复         |
| 查找+分流 | `pi_trigger/insert/mod.rs`      | execute_trigger_job: 查 DB → 有无模板变量 → sync/async 路径 |
| 组装      | `pi_trigger/insert/mod.rs`      | build_direct_insert_parts_from_contents: Content → Part[]   |
| Sync 执行 | `pi_trigger/insert/mod.rs`      | execute_trigger_job_sync: 组装 → 退格清理 → 粘贴            |
| Async P1  | `pi_trigger/insert/mod.rs`      | 退格清理 → 存储 PendingTemplateJob → emit 请求事件          |
| Async P2  | `pi_trigger/insert/mod.rs`      | 重新获取 session → 组装 → 粘贴                              |
| 模板请求  | `pi_trigger/template.rs`        | PendingTemplateJobStore + emit_template_values_request      |
| 粘贴执行  | `shortcut/insert_flow.rs`       | execute_insert_sequence: plan → copy → paste 循环           |
| 步骤规划  | `shortcut/insert_step.rs`       | plan_insert_sequence: 合并连续文本、跳过不可用文件          |
| 前端桥接  | `directInsertTemplateBridge.ts` | 接收请求 → 收集变量 → resolve 回后端                        |

第一性原理审视：每个环节只应保留**最小必要的抽象和代码**。以下发现均为"超出最小必要"的过度工程化。

## Global Constraints

- 行为保持：任何触发检测结果、插入结果、事件序列不得变化；删除项必须有"零消费/零可达"或"重复覆盖"佐证。
- 测试先行校验：删除前先确认被删代码/测试已被其他测试覆盖（或其本身测试错误层级），删除后跑 `cd src-tauri && cargo test` 全绿。
- 频繁提交：每个任务结束即 commit，commit message 用 `refactor(direct-insert):` 前缀。
- 不碰 correctness：本计划只做删除/收敛，不修 bug、不改性能、不动安全逻辑。
- 平台约束：本计划基于 macOS 视角。Task 4（冗余 cfg）改动 `macos_impl.rs`（`#[cfg(target_os = "macos")]` 模块）。Windows 侧 `windows_impl.rs` 若存在同构的"cfg-gated 模块内冗余 cfg"模式，可在 Windows 环境下另开任务顺带清理，但不在本计划强制范围内。

## Ponytail Review 发现（一行一发现）

```
pi_trigger/macos_impl.rs:L598-602: delete: simulate_with_retry 的循环后尾表达式 Err(format!(...)) 不可达。SIMULATE_RETRY_MAX 是 const=3，for attempt in 0..3 每次 match 必返回（Ok→return Ok，末次 attempt=2→return Err），循环永不正常结束。注释自述"Unreachable"。替换为 unreachable!()，1 行。
pi_trigger/macos_impl.rs:L522,534-539,605: delete: macos_impl 是 #[cfg(target_os = "macos")] 模块，内部 #[cfg(target_os = "macos")] 恒真、#[cfg(not(target_os = "macos"))] 恒假为死分支。删 not-macos Err 分支(6 行)+两处冗余 cfg attr(2 行)，macos 块退化为尾表达式。
pi_trigger/insert/mod.rs:L80: yagni: DirectInsertError derives Clone, PartialEq, Eq 全部零消费。grep 确认无 .clone() 作用于该类型、无 assert_eq! 比较该类型（全用 matches!），错误仅经 Result/? 移动传播。Debug 仍被 tracing 需要，保留。
pi_trigger/insert/tests.rs:L129-134: delete: focus_drift_variant_is_suppressed 断言 FocusDrift.should_suppress_notification()==true，与 focus_drift_errors_are_suppressed(L120) 首条断言逐字重复。删测试。
pi_trigger/insert/tests.rs:L136-143: delete: other_variant_is_not_suppressed 断言 Other(_).should_suppress_notification()==false，已被 focus_drift_errors_are_suppressed(L123-126) 与 silent_clear_backspace_failures_are_not_suppressed(L103-113) 覆盖；should_suppress_notification 对 Other 是消息无关的 matches!。删测试。
pi_trigger/insert/tests.rs:L820-872: delete: check_pending_template_requests_no_longer_calls_resume_input_capture 自称"P2-1 回归测试"，但只测 PendingTemplateJobStore::peek_pending_requests（该 store 从无 resume_input_capture 逻辑）。空 store 断言重复 peek_pending_requests_returns_empty_for_empty_store(L807)，insert+peek 断言重复 peek_pending_requests_returns_all_jobs_without_removing(L738)。"行为变更"在 store 层不可测。删测试+过期注释。

net: ~-78 lines possible.
```

## 佐证总表（链路环节 → 发现）

| #   | 链路环节  | 位置                                       | tag    | 说明                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --- | --------- | ------------------------------------------ | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 键盘捕获  | `pi_trigger/macos_impl.rs:598-602`         | delete | `simulate_with_retry` 的循环后尾表达式 `Err(format!("Failed to simulate {} after {} retries", stage, SIMULATE_RETRY_MAX))` 不可达。`SIMULATE_RETRY_MAX` 是 `const = 3`(L466)，`for attempt in 0..3` 每次 `match simulate(event_type)` 必返回：`Ok(())`→`return Ok(())`；`Err(_)` 且 `attempt+1 < 3`→sleep 继续；`Err(_)` 且 `attempt+1 == 3`(attempt=2)→`return Err(format!("Failed to simulate {}", stage))`。循环永不正常结束，尾 `Err` 死代码，注释自述"Unreachable"。`grep -n "SIMULATE_RETRY_MAX" src-tauri/src/pi_trigger/macos_impl.rs` 确认无其他改写。                                                   |
| 2   | 键盘捕获  | `pi_trigger/macos_impl.rs:522,534-539,605` | delete | `macos_impl` 是 `#[cfg(target_os = "macos")] mod macos_impl;`（mod.rs:31）门控模块，文件仅在 macOS 编译。其内 `simulate_backspace`(L522) 的 `#[cfg(target_os = "macos")]` 恒真（冗余）、`#[cfg(not(target_os = "macos"))]` 的 `Err(...)` 分支(L534-539)恒假（死代码）；`simulate_backspace_with_osascript`(L605) 的 `#[cfg(target_os = "macos")]` 同理冗余。Windows 侧退格逻辑在 `windows_impl.rs`（独立 cfg(windows) 模块），不依赖此处 not-macos 分支。                                                                                                                                                         |
| 3   | 查找+分流 | `pi_trigger/insert/mod.rs:80`              | yagni  | `#[derive(Debug, Clone, PartialEq, Eq)]` 中 `Clone`/`PartialEq`/`Eq` 零消费。`grep -rn "DirectInsertError" src-tauri/src --include="*.rs"`：错误仅经 `Result<_, DirectInsertError>` 与 `?`/`return Err(...)` 移动传播，`emit_lookup_failed_event(error: DirectInsertError)` 按值消费。`grep "assert_eq!.*DirectInsertError"` 无匹配（测试全用 `assert!(matches!(...))`）。无结构体以该类型为字段、无 HashMap 键、无 `==` 比较。`Debug` 仍被 `tracing::error!(error = ?...)`/`?panic_payload` 使用，保留。                                                                                                         |
| 4   | 测试      | `pi_trigger/insert/tests.rs:129-134`       | delete | `focus_drift_variant_is_suppressed` 仅断言 `assert!(DirectInsertError::FocusDrift.should_suppress_notification())`，与 `focus_drift_errors_are_suppressed`(L117-127) 首条断言(L120)逐字相同。`should_suppress_notification` 是 `matches!(self, NotFound{..} \| FocusDrift)`，FocusDrift 恒 true，无新覆盖。                                                                                                                                                                                                                                                                                                       |
| 5   | 测试      | `pi_trigger/insert/tests.rs:136-143`       | delete | `other_variant_is_not_suppressed` 断言 `Other("Some unexpected error").should_suppress_notification()==false`。`should_suppress_notification` 对 `Other` 是消息无关的 `matches!`（恒 false）。已被 `focus_drift_errors_are_suppressed`(L123-126, Other=false) 与 `silent_clear_backspace_failures_are_not_suppressed`(L103-113, Other=false×2) 覆盖。                                                                                                                                                                                                                                                             |
| 6   | 模板请求  | `pi_trigger/insert/tests.rs:820-872`       | delete | `check_pending_template_requests_no_longer_calls_resume_input_capture` 自称"P2-1 回归测试"，但只调用 `PendingTemplateJobStore::peek_pending_requests`——该 store 从无 `resume_input_capture` 逻辑（`template.rs` 无此调用）。空 store 断言重复 `peek_pending_requests_returns_empty_for_empty_store`(L807-816)；insert+peek 断言重复 `peek_pending_requests_returns_all_jobs_without_removing`(L738-804)。"不再调用 resume_input_capture"的"行为变更"发生在 `check_pending_template_requests` 命令（mod.rs:302-308，仅 `peek_pending_requests()?`），在 store 层不可测。注释(L822-835)描述已落地修复，属过期文档。 |

## File Structure

| 文件                                       | 改动类型 | 责任                                                                                       |
| ------------------------------------------ | -------- | ------------------------------------------------------------------------------------------ |
| `src-tauri/src/pi_trigger/macos_impl.rs`   | Modify   | `simulate_with_retry` 尾 `Err`→`unreachable!()`(#1)；删 not-macos 死分支+冗余 cfg attr(#2) |
| `src-tauri/src/pi_trigger/insert/mod.rs`   | Modify   | `DirectInsertError` derive 收敛为 `#[derive(Debug)]`(#3)                                   |
| `src-tauri/src/pi_trigger/insert/tests.rs` | Modify   | 删 2 个重复 suppression 测试(#4,#5)；删过期回归测试+注释(#6)                               |

## 重构优先级与预期收益

- **P0（零风险不可达死码，先做）**：
  - Task 1（#1）：`simulate_with_retry` 不可达尾 `Err` → `unreachable!()`。佐证：const 循环边界 + 注释自述 Unreachable。
  - Task 2（#2）：删 `macos_impl.rs` 内冗余 `#[cfg(target_os = "macos")]`/死 `#[cfg(not(...))]` 分支。佐证：文件本身被 `#[cfg(target_os = "macos")] mod` 门控。
- **P1（低风险 YAGNI/重复测试）**：
  - Task 3（#3）：`DirectInsertError` 删零消费 `Clone, PartialEq, Eq` derive。佐证：grep 确认无 clone/无 assert_eq。
  - Task 4（#4）：删 `focus_drift_variant_is_suppressed` 重复测试。佐证：与 `focus_drift_errors_are_suppressed` 首断言逐字重复。
  - Task 5（#5）：删 `other_variant_is_not_suppressed` 重复测试。佐证：消息无关 matches!，已被两测试覆盖。
- **P2（冗余回归测试，最后做）**：
  - Task 6（#6）：删 `check_pending_template_requests_no_longer_calls_resume_input_capture`。佐证：测试错误层级（store 层测命令层行为），断言被两 peek 测试完全覆盖。

预期总收益：净删 ~78 行，消除 1 处不可达尾表达式、1 个 cfg-gated 模块内的冗余平台分支（含死 not-macos 路径）、3 个零消费 derive trait、3 个重复/错层冗余测试；直接插入链路键盘捕获环节从"防御性不可达代码 + 冗余 cfg 间接"收敛为"unreachable! 标注 + 直接尾表达式"，查找+分流错误类型从"投机 derive 全家桶"收敛为"仅 Debug"。

## 分阶段落地步骤

### Task 1 (P0): `simulate_with_retry` 不可达尾 `Err` → `unreachable!()`

**Files:**

- Modify: `src-tauri/src/pi_trigger/macos_impl.rs:598-602`

**佐证：** `SIMULATE_RETRY_MAX` 是 `const = 3`(L466)。`for attempt in 0..3` 的每次迭代 `match simulate(event_type)` 必返回：`Ok(())`→`return Ok(())`；`Err(_)` 且 `attempt+1 < 3`→sleep 继续；`Err(_)` 且 `attempt+1 == 3`(attempt=2)→`return Err(format!("Failed to simulate {}", stage))`。循环永不正常结束，L598-602 的尾 `Err` 不可达，L598 注释自述"Unreachable: the loop returns Ok on success or Err on the final attempt."

**Chain stage：** 键盘捕获——`simulate_with_retry` 在退格清理(`simulate_backspace_with_rdev`)中逐个发送 KeyPress/KeyRelease。尾 `Err` 是"循环意外结束"的防御性兜底，但 const 边界保证其不可达。

- [ ] **Step 1: 替换不可达尾表达式**

`src-tauri/src/pi_trigger/macos_impl.rs`：

将 L598-602 从：

```rust
    // Unreachable: the loop returns Ok on success or Err on the final attempt.
    Err(format!(
        "Failed to simulate {} after {} retries",
        stage, SIMULATE_RETRY_MAX
    ))
```

改为：

```rust
    // Unreachable: the loop returns Ok on success or Err on the final attempt
    // (attempt+1 == SIMULATE_RETRY_MAX). Kept as a type-satisfying tail.
    unreachable!("simulate_with_retry loop must return within SIMULATE_RETRY_MAX iterations")
```

- [ ] **Step 2: 跑测试**

Run: `cd src-tauri && cargo test pi_trigger`
Expected: PASS。

- [ ] **Step 3: Commit**

```bash
git add src-tauri/src/pi_trigger/macos_impl.rs
git commit -m "refactor(direct-insert): replace unreachable trailing Err with unreachable! in simulate_with_retry"
```

### Task 2 (P0): 删 `macos_impl.rs` 内冗余 cfg 分支

**Files:**

- Modify: `src-tauri/src/pi_trigger/macos_impl.rs:522-539,605`

**佐证：** `mod macos_impl` 由 `#[cfg(target_os = "macos")]` 门控（`pi_trigger/mod.rs:30-31`），文件仅在 macOS 编译。因此：

- `simulate_backspace`(L487) 内 L522 `#[cfg(target_os = "macos")]` 恒真（冗余）；
- L534-539 `#[cfg(not(target_os = "macos"))]` 的 `Err(...)` 分支恒假（死代码，永不编译）；
- `simulate_backspace_with_osascript`(L605) 的 `#[cfg(target_os = "macos")]` 同理冗余。

Windows 侧退格逻辑在独立 `windows_impl.rs`（`#[cfg(windows)]` 模块），不依赖此处 not-macos 分支。

**Chain stage：** 键盘捕获——`simulate_backspace` 在 rdev 退格失败时回退到 osascript。not-macos 分支是为"假想的非 macOS 编译"准备的错误字符串，但该文件根本不在非 macOS 编译。

- [ ] **Step 1: 简化 `simulate_backspace` 尾部**

`src-tauri/src/pi_trigger/macos_impl.rs`：

将 L522-539 从：

```rust
    #[cfg(target_os = "macos")]
    {
        return simulate_backspace_with_osascript(count).map_err(|fallback_error| {
            format!(
                "Failed to clear trigger token ({} characters). \
                 rdev: {}; osascript fallback: {}. \
                 The trigger token may remain in the input field.",
                count, primary_error, fallback_error,
            )
        });
    }

    #[cfg(not(target_os = "macos"))]
    Err(format!(
        "Failed to clear trigger token ({} characters): {}. \
         The trigger token may remain in the input field.",
        count, primary_error,
    ))
```

改为（删两处 cfg attr + 死 not-macos 分支，macos 块退化为尾表达式）：

```rust
    simulate_backspace_with_osascript(count).map_err(|fallback_error| {
        format!(
            "Failed to clear trigger token ({} characters). \
             rdev: {}; osascript fallback: {}. \
             The trigger token may remain in the input field.",
            count, primary_error, fallback_error,
        )
    })
```

- [ ] **Step 2: 删 `simulate_backspace_with_osascript` 的冗余 cfg attr**

将 L605 `#[cfg(target_os = "macos")]`（`fn simulate_backspace_with_osascript` 上方）整行删除。函数体不变。

- [ ] **Step 3: 确认无其他 macos_impl 内冗余 cfg**

Run: `grep -n "cfg(target_os = \"macos\")\|cfg(not(target_os" src-tauri/src/pi_trigger/macos_impl.rs`
Expected: 无输出（macos_impl 内不再有平台 cfg；跨平台文件 insert/mod.rs 的 `cfg!` 宏不在此文件）。

- [ ] **Step 4: 跑测试**

Run: `cd src-tauri && cargo test pi_trigger`
Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/pi_trigger/macos_impl.rs
git commit -m "refactor(direct-insert): remove redundant cfg attrs and dead non-macos branch in macos_impl"
```

### Task 3 (P1): `DirectInsertError` 删零消费 derive

**Files:**

- Modify: `src-tauri/src/pi_trigger/insert/mod.rs:80`

**佐证：** `#[derive(Debug, Clone, PartialEq, Eq)]` 中 `Clone`/`PartialEq`/`Eq` 零消费：

- `Clone`：`grep -rn "DirectInsertError" src-tauri/src --include="*.rs"` 确认错误仅经 `Result<_, DirectInsertError>` 与 `?`/`return Err(...)` 移动传播，`emit_lookup_failed_event(error: DirectInsertError)` 按值消费，无 `.clone()` 作用于该类型。
- `PartialEq`/`Eq`：`grep "assert_eq!.*DirectInsertError"` 无匹配（测试全用 `assert!(matches!(...))`），无 `==` 比较，无 HashMap 键。
- `Debug`：仍被 `tracing::error!(error = ?...)`、`?panic_payload`、`#[derive(Debug)]` 的 `PendingTemplateJob` 间接需要（PendingTemplateJob 不含 DirectInsertError 字段，但 Debug 用于日志），保留。

**Chain stage：** 查找+分流——`DirectInsertError` 是整条直接插入流水线的结构化错误。derive 全家桶是"以备将来比较/克隆"的投机灵活性，但错误一经产生即向上传播至 `emit_lookup_failed_event` 消费，从不被比较或复制。

- [ ] **Step 1: 收敛 derive**

`src-tauri/src/pi_trigger/insert/mod.rs`：

将 L80 `#[derive(Debug, Clone, PartialEq, Eq)]` 改为 `#[derive(Debug)]`。

- [ ] **Step 2: 跑测试**

Run: `cd src-tauri && cargo test pi_trigger`
Expected: PASS。（测试用 `matches!` 不用 `assert_eq!`，无需 PartialEq；错误移动传播无需 Clone。）

- [ ] **Step 3: Commit**

```bash
git add src-tauri/src/pi_trigger/insert/mod.rs
git commit -m "refactor(direct-insert): drop unused Clone/PartialEq/Eq derives from DirectInsertError"
```

### Task 4 (P1): 删 `focus_drift_variant_is_suppressed` 重复测试

**Files:**

- Modify: `src-tauri/src/pi_trigger/insert/tests.rs:129-134`

**佐证：** `focus_drift_variant_is_suppressed`(L129-134) 仅断言 `assert!(DirectInsertError::FocusDrift.should_suppress_notification())`。该断言与 `focus_drift_errors_are_suppressed`(L117-127) 的首条断言(L120)逐字相同。`should_suppress_notification` 是 `matches!(self, NotFound{..} | FocusDrift)`，FocusDrift 恒 true，本测试无新增覆盖。

**Chain stage：** 查找+分流——`should_suppress_notification` 决定 `emit_lookup_failed_event` 是否弹通知。其 FocusDrift=true 行为已被 `focus_drift_errors_are_suppressed` 覆盖。

- [ ] **Step 1: 删除测试**

`src-tauri/src/pi_trigger/insert/tests.rs`：

删 L129-134（`#[test]` + `fn focus_drift_variant_is_suppressed() { ... }`）及前后多余空行。

- [ ] **Step 2: 跑测试**

Run: `cd src-tauri && cargo test pi_trigger`
Expected: PASS。

- [ ] **Step 3: Commit**

```bash
git add src-tauri/src/pi_trigger/insert/tests.rs
git commit -m "refactor(direct-insert): remove duplicate focus_drift_variant_is_suppressed test"
```

### Task 5 (P1): 删 `other_variant_is_not_suppressed` 重复测试

**Files:**

- Modify: `src-tauri/src/pi_trigger/insert/tests.rs:136-143`

**佐证：** `other_variant_is_not_suppressed`(L136-143) 断言 `Other("Some unexpected error").should_suppress_notification()==false`。`should_suppress_notification` 对 `Other` 是消息无关的 `matches!`（恒 false）。已被 `focus_drift_errors_are_suppressed`(L123-126, `Other("Invalid focus target format in Phase 2.")`=false) 与 `silent_clear_backspace_failures_are_not_suppressed`(L103-113, `Other(...)`=false×2) 覆盖。不同消息字符串不改变 `matches!` 结果。

**Chain stage：** 查找+分流——`Other` 变体是"未知错误需用户关注"的兜底，其不抑制行为已被多测试覆盖。

- [ ] **Step 1: 删除测试**

`src-tauri/src/pi_trigger/insert/tests.rs`：

删 L136-143（`#[test]` + `fn other_variant_is_not_suppressed() { ... }`）及前后多余空行。

- [ ] **Step 2: 跑测试**

Run: `cd src-tauri && cargo test pi_trigger`
Expected: PASS。

- [ ] **Step 3: Commit**

```bash
git add src-tauri/src/pi_trigger/insert/tests.rs
git commit -m "refactor(direct-insert): remove duplicate other_variant_is_not_suppressed test"
```

### Task 6 (P2): 删 `check_pending_template_requests_no_longer_calls_resume_input_capture` 过期回归测试

**Files:**

- Modify: `src-tauri/src/pi_trigger/insert/tests.rs:820-872`

**佐证：** 该测试自称"P2-1 回归测试：`check_pending_template_requests` 不再调用 `resume_input_capture()`"，但测试体只调用 `PendingTemplateJobStore::peek_pending_requests`——该 store 从无 `resume_input_capture` 逻辑（`grep -n "resume_input_capture" src-tauri/src/pi_trigger/template.rs` 无匹配）。"行为变更"发生在 `check_pending_template_requests` 命令（`mod.rs:302-308`，仅 `pending_store.peek_pending_requests()?`），在 store 层不可测。其断言被完全覆盖：

- 空 store peek → 重复 `peek_pending_requests_returns_empty_for_empty_store`(L807-816)；
- insert 一 job + peek → 重复 `peek_pending_requests_returns_all_jobs_without_removing`(L738-804，该测试 insert 两 job 且校验更全)。
  注释 L822-835 描述已落地修复（命令已不调用 resume_input_capture），属过期文档；命令代码本身即是事实来源。

**Chain stage：** 模板请求——`check_pending_template_requests` 命令用于前端 mount 时恢复漏接的 template 请求。P2-1 修复已永久编码在命令中（无 resume_input_capture 调用），无需 store 层"回归测试"。

- [ ] **Step 1: 删除测试与注释**

`src-tauri/src/pi_trigger/insert/tests.rs`：

删 L820-872（`#[test]` + `fn check_pending_template_requests_no_longer_calls_resume_input_capture() { ... }`）及前导 `// ── Race condition prevention tests ──` 分组注释（若该分组下不再有其他测试）。

注意：删除前确认 L818 `// ── Race condition prevention tests ──` 分组下仅剩本测试。若是，连同分组注释一并删除；若同组还有其他测试，仅删本测试。

- [ ] **Step 2: 跑测试**

Run: `cd src-tauri && cargo test pi_trigger`
Expected: PASS。（`peek_pending_requests` 行为由 `peek_pending_requests_returns_empty_for_empty_store` 与 `peek_pending_requests_returns_all_jobs_without_removing` 覆盖。）

- [ ] **Step 3: 确认命令层无 resume_input_capture**

Run: `grep -n "resume_input_capture" src-tauri/src/pi_trigger/mod.rs`
Expected: `check_pending_template_requests`(L302-308) 命令体无匹配，证实"行为变更"已永久落地。

- [ ] **Step 4: Commit**

```bash
git add src-tauri/src/pi_trigger/insert/tests.rs
git commit -m "refactor(direct-insert): remove stale store-layer regression test for check_pending_template_requests"
```

## Self-Review

1. **Spec coverage:** 6 条 ponytail 发现 → 6 个任务，一一对应。链路环节佐证均落在"佐证总表"。
2. **Placeholder scan:** 无 TBD/TODO；每步含具体行号或代码动作。
3. **Dependency chain:** Task 1、2 改 `macos_impl.rs` 不同函数（`simulate_with_retry` vs `simulate_backspace`/`simulate_backspace_with_osascript`），无重叠。Task 3 改 `insert/mod.rs` derive 行。Task 4、5、6 改 `insert/tests.rs` 不同测试，互不依赖。全部任务可独立执行，建议按 P0→P1→P2 顺序。
4. **Dead code verification:**
   - #1 不可达尾 `Err`：const 边界 + 注释自述 + 循环路径分析佐证。
   - #2 冗余 cfg：`#[cfg(target_os = "macos")] mod macos_impl` 门控 + 文件内 `#[cfg(not(target_os = "macos"))]` 恒假佐证。
   - #3 零消费 derive：grep 确认无 `.clone()`、无 `assert_eq!`、无 `==` 比较、无 HashMap 键佐证。
   - #4 重复测试：与 `focus_drift_errors_are_suppressed` 首断言逐字对比佐证。
   - #5 重复测试：`matches!` 消息无关性 + 两处已有 Other=false 覆盖佐证。
   - #6 错层回归测试：store 层无 resume_input_capture（grep）+ 两 peek 测试完全覆盖断言 + 命令层已永久落地修复佐证。
5. **Test coverage:**
   - #1：`simulate_with_retry` 由集成测试间接覆盖（退格清理路径）；改为 `unreachable!()` 不影响正常路径。
   - #2：`simulate_backspace` osascript 回退由 macOS 集成测试间接覆盖；删死分支不影响 macOS 编译产物。
   - #3：`DirectInsertError` Display/Debug 由 `direct_insert_error_display_preserves_messages` 覆盖；suppression 由剩余 3 个 suppression 测试覆盖。
   - #4/#5：`should_suppress_notification` 全部分支仍由 `invalid_direct_insert_lookup_failures_do_not_emit_user_facing_errors`（NotFound/DatabaseError）、`silent_clear_backspace_failures_are_not_suppressed`（Other×2）、`focus_drift_errors_are_suppressed`（FocusDrift/Other）覆盖。
   - #6：`peek_pending_requests` 仍由 `peek_pending_requests_returns_empty_for_empty_store` + `peek_pending_requests_returns_all_jobs_without_removing` 覆盖。

## 验收口径

- `cd src-tauri && cargo test` 全绿。
- `grep -n "Failed to simulate {} after" src-tauri/src/pi_trigger/macos_impl.rs` 无输出（不可达尾 Err 已替换）。
- `grep -n "cfg(not(target_os = \"macos\"))" src-tauri/src/pi_trigger/macos_impl.rs` 无输出（死 not-macos 分支已删）。
- `grep -n "cfg(target_os = \"macos\")" src-tauri/src/pi_trigger/macos_impl.rs` 无输出（macos_impl 内冗余 cfg 已删；该文件本身被 mod 级 cfg 门控）。
- `grep -n "Clone, PartialEq, Eq\|PartialEq, Eq" src-tauri/src/pi_trigger/insert/mod.rs` 无输出（derive 已收敛）。
- `grep -n "focus_drift_variant_is_suppressed\|other_variant_is_not_suppressed\|check_pending_template_requests_no_longer_calls_resume_input_capture" src-tauri/src/pi_trigger/insert/tests.rs` 无输出（重复/过期测试已删）。
- `grep -n "resume_input_capture" src-tauri/src/pi_trigger/template.rs` 无输出（store 从无此调用，佐证 #6 测试错层）。
- 直接插入手测：`*-1` 插入文本内容；`*-1+2` 插入组合内容；`--3` 插入文件内容；包含 `{{var}}` 模板的内容触发两阶段流程，行为均不变。

## 实际执行记录

- **Commits:**
  - `fd56fee2` — `refactor(direct-insert): replace unreachable trailing Err with unreachable! and remove redundant cfg attrs in macos_impl`（Task 1+2，+11 -24）
  - `88958c7d` — `refactor(direct-insert): drop unused Clone/PartialEq/Eq derives from DirectInsertError`（Task 3，+1 -1）
  - `58a83053` — `refactor(direct-insert): remove duplicate suppression tests and stale store-layer regression test`（Task 4+5+6，+1 -73）
- **行数变化:** +13 -98 = **净减 85 行**（超出预估的 ~78 行）
- **测试结果:** 1143 个单元测试全部通过 + 全部集成测试通过（1 个预存的 doctest 失败 `src/template.rs:96` 与本次改动无关，同 R2 记录）
- **计划调整:**
  - 6 个任务合并为 3 次 commit（按文件维度：macos_impl.rs / insert/mod.rs / insert/tests.rs），因同文件内多个 Task 无行为依赖且改动范围紧凑
  - Task 4（`focus_drift_variant_is_suppressed`）与 Task 5（`other_variant_is_not_suppressed`）相邻，合并为单次 string_replace 删除
- **验收 grep 全部通过:** `Failed to simulate {} after`、`cfg(not(target_os = "macos"))`、`cfg(target_os = "macos")`（macos_impl 内）、`Clone, PartialEq, Eq`、重复/过期测试名、`resume_input_capture`（template.rs）— 均无匹配
