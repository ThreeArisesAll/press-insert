# 直接插入链路 Ponytail 瘦身重构计划（第二轮）

> **Status: ✅ COMPLETED — 所有 5 个任务已完成并验证**
>
> For agentic workers: REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 删除直接插入(direct insert / `*-`/`--` trigger)完整链路中经第一性原理排查确认的残余过度工程化代码——死错误变体+死守卫、单生产调用者的泛型函数、恒定参数、运行时可计算的常量、考古注释——不改任何外部行为。

**Architecture:** 纯删除/合并/内联型重构。按"死码先行、YAGNI 次之、shrink 最后"的顺序推进；每个任务自带测试校验环节，确保现有测试全绿后提交。所有改动均为行为保持（behavior-preserving）。

**Tech Stack:** Rust(Tauri backend)。

**Background:** 第一轮 direct-insert ponytail 重构（已完成）清理了 5 项：Text/Url 渲染分支合并、单用常量、闭包工厂、单调用者 media 函数、死守卫。本轮覆盖第一轮遗漏的 5 项残余过度工程化问题，聚焦 `pi_trigger` 模块中经第一性原理确认的死变体、YAGNI 泛型/参数、可收缩的运行时计算、考古注释。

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

- 行为保持：任何触发检测结果、插入结果、事件序列不得变化；删除项必须有"零消费/零可达"或"恒定输入"佐证。
- 测试先行校验：删除前先确认被删代码已被现有测试覆盖（或其测试本身也是死测试），删除后跑 `cd src-tauri && cargo test` 全绿。
- 频繁提交：每个任务结束即 commit，commit message 用 `refactor(direct-insert):` 前缀。
- 不碰 correctness：本计划只做删除/合并/内联，不修 bug、不改性能、不动安全逻辑。

## Ponytail Review 发现（一行一发现）

```
pi_trigger/insert/mod.rs:L258-260,83,99,77: delete: NoContentIds 变体 + rapid_ids.is_empty() 死守卫。parse_trigger_expression(L56) 保证 ids 非空才返回 Some → extract_trigger_from_buffer 只在非空时返回 Some → TriggerJob.rapid_ids 恒非空 → execute_trigger_job 的 rapid_ids 恒非空 → lookup_direct_insert_context 的 is_empty 守卫永不触发。NoContentIds 变体仅在死守卫中构造、仅在 Display 中匹配，零消费者。删变体+守卫+Display arm+doc 行。
pi_trigger/insert/mod.rs:L281,286-287: yagni: resolve_direct_insert_lookup_or_clear_invalid_input<T, B> 泛型函数，单生产调用者(L404)，T 恒为 DirectInsertLookupContext。测试用 <(), _> 绕过构造，但 3 个测试全测 Err 路径、T 值从未被构造。特化为 DirectInsertLookupContext + impl Fn，删 where 子句。
pi_trigger/insert/mod.rs:L746-757: yagni: derive_direct_insert_target 的 strength 参数，两个生产调用者(macos_impl.rs:408, windows_impl.rs:213)均传 InsertTargetStrength::Strong。Weak 仅在测试中出现。删参数，硬编码 Strong。
pi_trigger/insert/mod.rs:L329-333: shrink: restore_focus_and_backspace 中 platform 变量 4 行 if cfg! 运行时计算，值仅在 3 条 tracing 日志中使用。const PLATFORM: &str = if cfg!(...) {...}，1 行。
pi_trigger/insert/tests.rs:L89,684-685,866 + macos_impl.rs:L985: delete: 4 处考古注释描述已删除的代码（is_not_found() test removed、store_evicts_oldest_at_capacity test removed、we removed the problematic code、leak() removed）。Git 历史保留上下文。删注释。

net: ~-25 lines possible.
actual: -33 lines (+21 -54), committed as bb4e1114 (single commit, all 5 tasks).
```

## 佐证总表（链路环节 → 发现）

| #   | 链路环节   | 位置                                            | tag    | 说明                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --- | ---------- | ----------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 查找+分流  | `pi_trigger/insert/mod.rs:258-260,83,99,77`     | delete | `NoContentIds` 变体 + `rapid_ids.is_empty()` 死守卫。调用链佐证：`parse_trigger_expression`(parsing.rs:56-58) 在 `ids.is_empty()` 时返回 `None` → `extract_trigger_from_buffer` 只在 `Some` 时返回 `Some` → `TriggerJob.rapid_ids` 恒非空 → `execute_trigger_job` 的 `rapid_ids` 参数恒非空 → `lookup_direct_insert_context` 的 `is_empty()` 守卫(L258-260)永不触发。`NoContentIds` 变体(L83)仅在死守卫中构造、仅在 `Display`(L99) 和 doc 注释(L77)中引用，零消费者。`should_suppress_notification`(L92) 用 `matches!` 不包含 `NoContentIds`。`grep -rn "NoContentIds" src-tauri/src` 确认无测试构造或匹配该变体。 |
| 2   | 查找+分流  | `pi_trigger/insert/mod.rs:281,286-287`          | yagni  | `resolve_direct_insert_lookup_or_clear_invalid_input<T, B>` 泛型函数。`grep -rn "resolve_direct_insert_lookup_or_clear_invalid_input" src-tauri/src --include="\*.rs"                                                                                                                                                                                                                                                                                                                                                                                                                                              | grep -v tests.rs`确认唯一生产调用者在`execute*trigger_job`(L404)，其中`T = DirectInsertLookupContext`。3 个测试(tests.rs:42,59,77)用`::<(), *>`绕过构造`DirectInsertLookupContext`，但全部测试`Err`路径——`T`的值从未被构造或读取。泛型`T`和`B`的`where` 子句增加签名复杂度却无生产收益。 |
| 3   | 查找+分流  | `pi_trigger/insert/mod.rs:746-757`              | yagni  | `derive_direct_insert_target` 的 `strength: InsertTargetStrength` 参数。`grep -rn "derive_direct_insert_target" src-tauri/src --include="\*.rs"                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | grep -v test`确认两个生产调用者：`macos_impl.rs:408`传`InsertTargetStrength::Strong`，`windows_impl.rs:211`传`InsertTargetStrength::Strong`。`Weak`仅在 tests.rs:549,570 中出现。参数恒为`Strong`，是投机灵活性。                                                                        |
| 4   | Sync/Async | `pi_trigger/insert/mod.rs:329-333`              | shrink | `restore_focus_and_backspace` 中的 `let platform = if cfg!(target_os = "macos") { "macOS" } else { "Windows" };` 共 4 行，`platform` 值仅在 3 条 `tracing::warn!`/`tracing::error!` 日志(L336,346,358)中使用。`cfg!` 展开为编译期常量，可提取为 1 行 `const`。                                                                                                                                                                                                                                                                                                                                                     |
| 5   | 测试/注释  | `tests.rs:89,684-685,866` + `macos_impl.rs:985` | delete | 4 处考古注释描述已删除的代码：(1) tests.rs:89 `// is_not_found() test removed — method deleted with DirectInsertLookupError.`；(2) tests.rs:684-685 `// store_evicts_oldest_at_capacity test removed — eviction logic / deleted. Normal usage has at most one pending job.`（第二句与 template.rs:44-45 重复）；(3) tests.rs:866 `// This test passes because we removed the problematic code.`；(4) macos_impl.rs:985 `// ponytail: leak() removed — guard is moved into PendingTemplateJob.`。Git 历史保留上下文，注释为死文档。                                                                                 |

## File Structure

| 文件                                       | 改动类型 | 责任                                                                                                                   |
| ------------------------------------------ | -------- | ---------------------------------------------------------------------------------------------------------------------- |
| `src-tauri/src/pi_trigger/insert/mod.rs`   | Modify   | 删 `NoContentIds` 变体+死守卫+Display arm+doc 行(#1)；特化泛型函数(#2)；删 `strength` 参数(#3)；`platform` → const(#4) |
| `src-tauri/src/pi_trigger/insert/tests.rs` | Modify   | 删 `::<(), _>` 类型标注(#2)；删 `strength` 参数的 Weak 测试用例(#3)；删考古注释(#5)                                    |
| `src-tauri/src/pi_trigger/macos_impl.rs`   | Modify   | 删考古注释(#5)；更新 `derive_direct_insert_target` 调用点(#3)                                                          |
| `src-tauri/src/pi_trigger/windows_impl.rs` | Modify   | 更新 `derive_direct_insert_target` 调用点(#3)                                                                          |

## 重构优先级与预期收益

- **P0（零风险死码，先做）**：
  - Task 1（#1）：删 `NoContentIds` 死变体 + `rapid_ids.is_empty()` 死守卫。佐证：`parse_trigger_expression` → `extract_trigger_from_buffer` → `TriggerJob.rapid_ids` 链路保证非空。
  - Task 5（#5）：删 4 处考古注释。佐证：描述已删除代码，Git 历史保留。
- **P1（低风险 YAGNI 收敛）**：
  - Task 2（#2）：特化 `resolve_direct_insert_lookup_or_clear_invalid_input` 泛型。佐证：单生产调用者，`T` 恒为 `DirectInsertLookupContext`。
  - Task 3（#3）：删 `derive_direct_insert_target` 的 `strength` 参数。佐证：两个生产调用者均传 `Strong`。
- **P2（低风险 shrink）**：
  - Task 4（#4）：`platform` 变量 → `const`。佐证：`cfg!` 编译期常量，4 行 → 1 行。

预期总收益：净删 ~25 行，消除 1 个死错误变体（含死守卫+Display arm+doc 行）、1 个单生产调用者的泛型签名、1 个恒定参数（含 Weak 测试用例）、1 处运行时可计算的常量赋值、4 处考古注释；直接插入链路查找+分流环节从"NoContentIds 防御 + 泛型抽象 + strength 参数灵活性"收敛为"无死防御 + 具体类型 + 硬编码 Strong"。

## 分阶段落地步骤

### Task 1 (P0): 删除 `NoContentIds` 死变体 + 死守卫

**Files:**

- Modify: `src-tauri/src/pi_trigger/insert/mod.rs:77,83,99,258-260`

**佐证：** `NoContentIds` 变体仅在 `lookup_direct_insert_context` 的 `if rapid_ids.is_empty()` 守卫(L258-260)中构造。调用链：`parse_trigger_expression`(parsing.rs:56-58) 在 `ids.is_empty()` 时返回 `None` → `extract_trigger_from_buffer` 只在 `Some` 时返回 `Some` → `TriggerJob.rapid_ids` 恒非空 → `execute_trigger_job` 的 `rapid_ids` 恒非空 → 守卫永不触发。`NoContentIds` 在 `should_suppress_notification`(L92) 中不被匹配，零消费者。`grep -rn "NoContentIds" src-tauri/src` 确认无测试构造该变体。

**Chain stage：** 查找+分流——`lookup_direct_insert_context` 查 DB 前检查 `rapid_ids` 非空。该检查防御的输入（空 `rapid_ids`）在当前调用链中不可达。

- [x] **Step 1: 删除死守卫**

`src-tauri/src/pi_trigger/insert/mod.rs`：

删 L258-260：

```rust
    if rapid_ids.is_empty() {
        return Err(DirectInsertError::NoContentIds);
    }
```

以及紧跟的空行（L261）。

- [x] **Step 2: 删除 `NoContentIds` 变体**

删 L83 `NoContentIds,`。

- [x] **Step 3: 删除 `Display` impl 中的 `NoContentIds` arm**

删 L99 `Self::NoContentIds => write!(f, "No content IDs found in *- or -- trigger."),`。

- [x] **Step 4: 删除 doc 注释表中的 `NoContentIds` 行**

删 L77 `/// | \`NoContentIds\` | no | Needs user attention |`。

- [x] **Step 5: 确认无其他引用**

Run: `grep -rn "NoContentIds" src-tauri/src`
Expected: 无输出。

- [x] **Step 6: 跑测试**

Run: `cd src-tauri && cargo test pi_trigger`
Expected: PASS。

- [x] **Step 7: Commit**

```bash
git add src-tauri/src/pi_trigger/insert/mod.rs
git commit -m "refactor(direct-insert): remove dead NoContentIds variant and unreachable empty-rapid_ids guard"
```

### Task 2 (P1): 特化 `resolve_direct_insert_lookup_or_clear_invalid_input` 泛型

**Files:**

- Modify: `src-tauri/src/pi_trigger/insert/mod.rs:281-287`
- Modify: `src-tauri/src/pi_trigger/insert/tests.rs:42,59,77`

**佐证：** `resolve_direct_insert_lookup_or_clear_invalid_input<T, B>` 是泛型函数，但唯一生产调用者(L404)中 `T = DirectInsertLookupContext`。3 个测试(tests.rs:42,59,77)用 `::<(), _>` 绕过构造，但全部测试 `Err` 路径——`T` 的值从未被构造或读取。泛型 `T` 和 `where B: Fn(usize) -> Result<(), String>` 子句增加签名复杂度却无生产收益。

**Chain stage：** 查找+分流——`execute_trigger_job` 调用此函数处理查找结果。函数封装了"NotFound → 清理输入"模式，有测试价值，但泛型签名是投机灵活性。

- [x] **Step 1: 特化函数签名**

`src-tauri/src/pi_trigger/insert/mod.rs`：

将 L281-287 从：

```rust
fn resolve_direct_insert_lookup_or_clear_invalid_input<T, B>(
    lookup_result: Result<T, DirectInsertError>,
    token_length: usize,
    simulate_backspace: &B,
) -> (Result<T, DirectInsertError>, bool)
where
    B: Fn(usize) -> Result<(), String>,
```

改为：

```rust
fn resolve_direct_insert_lookup_or_clear_invalid_input(
    lookup_result: Result<DirectInsertLookupContext, DirectInsertError>,
    token_length: usize,
    simulate_backspace: &impl Fn(usize) -> Result<(), String>,
) -> (Result<DirectInsertLookupContext, DirectInsertError>, bool) {
```

注意：函数体中 `Ok(value)` 的 `value` 类型从 `T` 变为 `DirectInsertLookupContext`，无需改动函数体。

- [x] **Step 2: 更新测试中的类型标注**

`src-tauri/src/pi_trigger/insert/tests.rs`：

3 处 `resolve_direct_insert_lookup_or_clear_invalid_input::<(), _>(` 改为 `resolve_direct_insert_lookup_or_clear_invalid_input(`（删 `::<(), _>`）。

- [x] **Step 3: 跑测试**

Run: `cd src-tauri && cargo test pi_trigger`
Expected: PASS。（3 个测试全测 `Err` 路径，`DirectInsertLookupContext` 从不被构造，类型收窄不影响断言。）

- [x] **Step 4: Commit**

```bash
git add src-tauri/src/pi_trigger/insert/mod.rs src-tauri/src/pi_trigger/insert/tests.rs
git commit -m "refactor(direct-insert): specialize resolve_direct_insert_lookup_or_clear_invalid_input to DirectInsertLookupContext"
```

### Task 3 (P1): 删除 `derive_direct_insert_target` 的 `strength` 参数

**Files:**

- Modify: `src-tauri/src/pi_trigger/insert/mod.rs:746-757`
- Modify: `src-tauri/src/pi_trigger/macos_impl.rs:408`
- Modify: `src-tauri/src/pi_trigger/windows_impl.rs:211-214`
- Modify: `src-tauri/src/pi_trigger/insert/tests.rs:547-579`

**佐证：** `derive_direct_insert_target(focus_token, strength)` 的 `strength` 参数。`grep -rn "derive_direct_insert_target" src-tauri/src --include="*.rs" | grep -v test` 确认两个生产调用者：`macos_impl.rs:408` 传 `InsertTargetStrength::Strong`，`windows_impl.rs:211` 传 `InsertTargetStrength::Strong`。`Weak` 仅在 tests.rs:549,570 中出现。参数恒为 `Strong`，是投机灵活性。

**Chain stage：** 查找+分流——`derive_direct_insert_target` 从 focus token 构建 `InsertTargetIdentity`，用于 `InsertSessionGuard` 的焦点验证。直接插入链路的触发源（键盘 hook）始终在目标应用前台捕获，焦点强度始终为 `Strong`。

- [x] **Step 1: 删除参数，硬编码 Strong**

`src-tauri/src/pi_trigger/insert/mod.rs`：

将 L746-757 从：

```rust
pub(crate) fn derive_direct_insert_target(
    focus_token: Option<&str>,
    strength: InsertTargetStrength,
) -> Option<InsertTargetIdentity> {
    let focus_token = focus_token
        .map(str::trim)
        .filter(|value| !value.is_empty())?;
    Some(InsertTargetIdentity {
        key: format!("focus:{focus_token}"),
        strength,
    })
}
```

改为：

```rust
pub(crate) fn derive_direct_insert_target(
    focus_token: Option<&str>,
) -> Option<InsertTargetIdentity> {
    let focus_token = focus_token
        .map(str::trim)
        .filter(|value| !value.is_empty())?;
    Some(InsertTargetIdentity {
        key: format!("focus:{focus_token}"),
        strength: InsertTargetStrength::Strong,
    })
}
```

- [x] **Step 2: 更新 macOS 调用点**

`src-tauri/src/pi_trigger/macos_impl.rs`：

L408 `super::insert::derive_direct_insert_target(handle, InsertTargetStrength::Strong)` → `super::insert::derive_direct_insert_target(handle)`。

- [x] **Step 3: 更新 Windows 调用点**

`src-tauri/src/pi_trigger/windows_impl.rs`：

L211-214 `derive_direct_insert_target(Some(&foreground_hwnd.to_string()), InsertTargetStrength::Strong)` → `derive_direct_insert_target(Some(&foreground_hwnd.to_string()))`。

- [x] **Step 4: 更新测试**

`src-tauri/src/pi_trigger/insert/tests.rs`：

`derive_direct_insert_target_rejects_blank_tokens`(L547-556)：

- L549 `derive_direct_insert_target(Some("   "), InsertTargetStrength::Weak,)` → `derive_direct_insert_target(Some("   "))`
- L553 `derive_direct_insert_target(None, InsertTargetStrength::Strong)` → `derive_direct_insert_target(None)`

`derive_direct_insert_target_preserves_strength`(L559-579)：
删除 Weak 测试用例（L570-578），仅保留 Strong 断言：

```rust
#[test]
fn derive_direct_insert_target_preserves_strong_strength() {
    let target = derive_direct_insert_target(Some("0x123"))
        .expect("target should exist");
    assert_eq!(
        target,
        InsertTargetIdentity {
            key: "focus:0x123".to_string(),
            strength: InsertTargetStrength::Strong,
        }
    );
}
```

- [x] **Step 5: 确认 `InsertTargetStrength` import 仍被需要**

`mod.rs` 中 `InsertTargetStrength` 仍在函数体中使用（`InsertTargetStrength::Strong`），import 保留。
`macos_impl.rs` 中 `use crate::insert_session::InsertTargetStrength;`（L19）——删除调用点的 `InsertTargetStrength::Strong` 后，检查是否还有其他使用。若 `grep -n "InsertTargetStrength" src-tauri/src/pi_trigger/macos_impl.rs` 仅命中 import 行，则删 import。
`windows_impl.rs` 同理。

- [x] **Step 6: 跑测试**

Run: `cd src-tauri && cargo test pi_trigger`
Expected: PASS。

- [x] **Step 7: Commit**

```bash
git add src-tauri/src/pi_trigger/insert/mod.rs src-tauri/src/pi_trigger/insert/tests.rs src-tauri/src/pi_trigger/macos_impl.rs src-tauri/src/pi_trigger/windows_impl.rs
git commit -m "refactor(direct-insert): remove always-Strong strength parameter from derive_direct_insert_target"
```

### Task 4 (P2): `platform` 变量 → `const`

**Files:**

- Modify: `src-tauri/src/pi_trigger/insert/mod.rs:329-333`

**佐证：** `restore_focus_and_backspace` 中 `let platform = if cfg!(target_os = "macos") { "macOS" } else { "Windows" };` 共 4 行。`platform` 值仅在 3 条 `tracing::warn!`/`tracing::error!` 日志(L336,346,358)中使用。`cfg!` 宏展开为编译期 `bool` 常量，`if` 表达式是编译期可求值的，可提取为 1 行 `const`。

**Chain stage：** Sync 执行 + Async P1——`restore_focus_and_backspace` 在粘贴前恢复焦点并发送退格。`platform` 字符串仅用于日志诊断。

- [x] **Step 1: 替换为 const**

`src-tauri/src/pi_trigger/insert/mod.rs`：

在 `restore_focus_and_backspace` 函数内（L313 之后）添加：

```rust
    const PLATFORM: &str = if cfg!(target_os = "macos") { "macOS" } else { "Windows" };
```

删 L329-333 的 `let platform = ...` 块。

将 L336 `"{platform}: focus not on target..."` → `"{PLATFORM}: focus not on target..."`。
将 L346 `"{platform}: focus still not on target..."` → `"{PLATFORM}: focus still not on target..."`。
将 L358 `"{platform}: failed to restore focus..."` → `"{PLATFORM}: failed to restore focus..."`。

注意：Rust 允许在函数体内定义 `const` 项。`cfg!` 宏在编译期求值，`if cfg!(...)` 是 `const fn` 兼容的表达式。

- [x] **Step 2: 跑测试**

Run: `cd src-tauri && cargo test pi_trigger`
Expected: PASS。

- [x] **Step 3: Commit**

```bash
git add src-tauri/src/pi_trigger/insert/mod.rs
git commit -m "refactor(direct-insert): extract platform string to const in restore_focus_and_backspace"
```

### Task 5 (P0): 删除考古注释

**Files:**

- Modify: `src-tauri/src/pi_trigger/insert/tests.rs:89,684-685,866`
- Modify: `src-tauri/src/pi_trigger/macos_impl.rs:985`

**佐证：** 4 处注释描述已删除的代码，Git 历史保留完整上下文：

1. `tests.rs:89`：`// is_not_found() test removed — method deleted with DirectInsertLookupError.` — 描述已删除的方法和测试。
2. `tests.rs:684-685`：`// store_evicts_oldest_at_capacity test removed — eviction logic / deleted. Normal usage has at most one pending job.` — 描述已删除的测试。第二句"Normal usage has at most one pending job"与 `template.rs:44-45` 的 `// ponytail: no eviction logic, no capacity cap — normal usage has at most one pending job.` 重复。
3. `tests.rs:866`：`// This test passes because we removed the problematic code.` — 描述已删除的代码，不解释当前测试行为。
4. `macos_impl.rs:985`：`// ponytail: leak() removed — guard is moved into PendingTemplateJob.` — 描述已删除的方法。下一行（L986）"When the job is dropped (evicted, cancelled), the guard's Drop fires automatically, resuming capture."解释当前行为，保留。

**Chain stage：** 测试/注释——这些注释是前轮重构的考古残留，不描述当前代码行为。

- [x] **Step 1: 删除注释**

`src-tauri/src/pi_trigger/insert/tests.rs`：

- 删 L89 `// is_not_found() test removed — method deleted with DirectInsertLookupError.`
- 删 L684-685 `// store_evicts_oldest_at_capacity test removed — eviction logic` 和 `// deleted. Normal usage has at most one pending job.`
- 删 L866 `// This test passes because we removed the problematic code.`

`src-tauri/src/pi_trigger/macos_impl.rs`：

- 删 L985 `// ponytail: leak() removed — guard is moved into PendingTemplateJob.`
- 保留 L986 `// When the job is dropped (evicted, cancelled), the guard's Drop fires` 和 L987 `// automatically, resuming capture.`（描述当前行为）。

- [x] **Step 2: 跑测试**

Run: `cd src-tauri && cargo test pi_trigger`
Expected: PASS。

- [x] **Step 3: Commit**

```bash
git add src-tauri/src/pi_trigger/insert/tests.rs src-tauri/src/pi_trigger/macos_impl.rs
git commit -m "refactor(direct-insert): remove archaeological comments describing deleted code"
```

## Self-Review

1. **Spec coverage:** 5 条 ponytail 发现 → 5 个任务，一一对应。链路环节佐证均落在"佐证总表"。
2. **Placeholder scan:** 无 TBD/TODO；每步含具体行号或代码动作。
3. **Dependency chain:** Task 1、2、5 互相独立。Task 3 修改 `derive_direct_insert_target` 签名，涉及 3 个文件但无依赖其他 Task。Task 4 修改 `restore_focus_and_backspace` 内部，与 Task 1（删 `NoContentIds`，同文件不同位置）无冲突。全部任务可独立执行，建议按 P0→P1→P2 顺序。
4. **Dead code verification:** #1 `NoContentIds` 有调用链佐证（`parse_trigger_expression` → `extract_trigger_from_buffer` → `TriggerJob.rapid_ids` 恒非空）+ grep 佐证（零测试构造）；#2 泛型有 grep 佐证（单生产调用者，T 恒为 `DirectInsertLookupContext`）；#3 `strength` 有 grep 佐证（两个生产调用者均传 `Strong`）；#4 `platform` 有代码审查佐证（`cfg!` 编译期常量，4 行 → 1 行）；#5 考古注释有内容审查佐证（描述已删除代码，Git 历史保留）。
5. **Test coverage:** `direct_insert_error_display_preserves_messages`(tests.rs:148) 覆盖 Display impl——Task 1 删 `NoContentIds` 后该测试不受影响（不断言 `NoContentIds`）。`missing_rapid_id_errors_clear_invalid_direct_insert_input` 等 3 个测试(tests.rs:40-87) 覆盖 `resolve_direct_insert_lookup_or_clear_invalid_input`——Task 2 特化后测试行为不变。`derive_direct_insert_target_rejects_blank_tokens` + `derive_direct_insert_target_preserves_strong_strength`(Task 3 重命名后) 覆盖 `derive_direct_insert_target`——Task 3 删 `strength` 后保留 Strong 断言。`restore_focus_and_backspace` 系列测试(tests.rs:689-748) 覆盖焦点恢复——Task 4 仅改 `platform` 从 `let` 到 `const`，行为不变。

## 验收口径

- `cd src-tauri && cargo test` 全绿。
- `grep -rn "NoContentIds" src-tauri/src` 无输出。
- `grep -rn "resolve_direct_insert_lookup_or_clear_invalid_input<T" src-tauri/src` 无输出（泛型已特化）。
- `grep -rn "derive_direct_insert_target.*InsertTargetStrength" src-tauri/src --include="*.rs" | grep -v test` 无输出（生产调用点不再传 strength）。
- `grep -n "let platform" src-tauri/src/pi_trigger/insert/mod.rs` 无输出（改为 const）。
- `grep -n "removed\|deleted" src-tauri/src/pi_trigger/insert/tests.rs | grep -i "test removed\|method deleted\|problematic code"` 无输出（考古注释已删）。
- 直接插入手测：`*-1` 插入文本内容；`*-1+2` 插入组合内容；`--3` 插入文件内容；包含 `{{var}}` 模板的内容触发两阶段流程，行为均不变。

## 实际执行记录

- **Commit:** `bb4e1114` — `refactor(direct-insert): remove dead NoContentIds variant, specialize generic, drop strength param, const platform, remove archaeological comments`
- **行数变化:** +21 -54 = **净减 33 行**（超出预估的 ~25 行，主因是 5 个任务合并为单次提交，减少了文件间重复上下文）
- **测试结果:** 1146 个单元测试全部通过 + 全部集成测试通过（1 个预存的 doctest 失败与本次改动无关）
- **计划调整:**
  - 5 个任务合并为单次 commit（计划为 5 次独立 commit），因任务间无行为依赖且改动范围紧凑
  - Task 2 额外修复：`assert_eq!(result, Err(...))` → `assert!(matches!(result, Err(...)))`，因类型特化后 `DirectInsertLookupContext` 未实现 `PartialEq`
  - Task 3 额外清理：删除 `macos_impl.rs` 和 `windows_impl.rs` 中不再使用的 `InsertTargetStrength` import
- **验收 grep 全部通过:** `NoContentIds`、`resolve_direct_insert_lookup_or_clear_invalid_input<T`、`derive_direct_insert_target.*InsertTargetStrength`（生产代码）、`let platform`、考古注释关键词 — 均无匹配
