# 直接插入链路 Ponytail 瘦身重构计划

> **Status: ✅ COMPLETED — 所有 5 个任务已完成并验证**
>
> For agentic workers: REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 删除直接插入(direct insert / `*-`/`--` trigger)完整链路中经第一性原理排查确认的过度工程化代码——重复的 Text/Url 渲染分支、单用常量、丢弃参数的闭包工厂、冗余 match 的单调用者函数、死守卫——不改任何外部行为。
worldhello World
**Architecture:** 纯删除/合并/内联型重构。按"死码先行、内联次之、模式收敛最后"的顺序推进；每个任务自带测试校验环节，确保现有测试全绿后提交。所有改动均为行为保持（behavior-preserving）。

**Tech Stack:** Rust(Tauri backend)。

**Background:** 组合插入(combo insert)链路已完成三轮 ponytail 重构（共删 ~120 行）。本轮首次覆盖直接插入(direct insert)链路——即 `*-123` / `--456` 触发器系统——聚焦 `pi_trigger` 模块及其直接依赖中经第一性原理确认的 5 项过度工程化问题。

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

- 行为保持：任何触发检测结果、插入结果、事件序列不得变化；删除项必须有"零消费/零可达"或"单调用者"佐证。
- 测试先行校验：删除前先确认被删代码已被现有测试覆盖（或其测试本身也是死测试），删除后跑 `cd src-tauri && cargo test` 全绿。
- 频繁提交：每个任务结束即 commit，commit message 用 `refactor(direct-insert):` 前缀。
- 不碰 correctness：本计划只做删除/合并/内联，不修 bug、不改性能、不动安全逻辑。

## Ponytail Review 发现（一行一发现）

```
pi_trigger/insert/mod.rs:L208-230: shrink: Text/Url 两个 match arm 逐行复制，仅 text_value→url_value 不同。renderable_text_for_content(L276) 已为 collect_direct_insert_template_variables 统一了同一模式，此处却没用。合并为一个 if let。
pi_trigger/insert/mod.rs:L74-75: yagni: DIRECT_INSERT_NOT_FOUND_ERROR_PREFIX/SUFFIX 两个常量仅 Display impl(L109-111) 使用；L206、L257 同样格式化 "Content ID {} was not found." 却用内联 format!，"保持同步"目标未达成。内联 write!(f, "Content ID {rapid_id} was not found.")，删常量。
pi_trigger/macos_impl.rs:L606-608: delete: map_simulate_error 返回忽略 SimulateError 参数的闭包，L594 创建后立即调用、error 丢弃。format!("Failed to simulate {}", stage) 内联。
pi_trigger/insert/mod.rs:L174-181: shrink: build_direct_media_insert_part 8 行函数、1 调用者(L232)，内部 match content_type 但调用者已在 File 分支，_ => None 永远死路径。内联 trim_non_empty + FilePath 构造。
pi_trigger/template.rs:L114-116: delete: emit_template_values_request 的 if variables.is_empty() return Ok 守卫是死代码——唯一调用者 execute_trigger_job(L506) 仅在 variables 非空时进入异步路径（L458-470 已将空变量导向 sync 路径）。删守卫。

net: ~-32 lines possible.
```

## 佐证总表（链路环节 → 发现）

| #   | 链路环节 | 位置                                   | tag    | 说明                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --- | -------- | -------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | 组装     | `pi_trigger/insert/mod.rs:208-230`     | shrink | `build_direct_insert_parts_from_contents` 的 `ContentType::Text` 分支(L209-218)和 `ContentType::Url` 分支(L220-230)逐行复制，唯一差异是 `content.text_value` vs `content.url_value`。同文件的 `renderable_text_for_content`(L276-282) 已为 `collect_direct_insert_template_variables`(L258) 统一了同一模式——Text 返回 `text_value`，Url 返回 `url_value`，File 返回 `None`——但 `build_direct_insert_parts_from_contents` 没有使用它。                                   |
| 2   | 错误类型 | `pi_trigger/insert/mod.rs:74-75`       | yagni  | `DIRECT_INSERT_NOT_FOUND_ERROR_PREFIX`("Content ID ")和 `DIRECT_INSERT_NOT_FOUND_ERROR_SUFFIX`(" was not found.")两个 `pub(crate)` 常量仅在 `DirectInsertError::Display` impl(L109-111)中使用。但 `build_direct_insert_parts_from_contents`(L206)和 `collect_direct_insert_template_variables`(L257)同样格式化 `"Content ID {} was not found."`，却使用内联 `format!`，不引用这两个常量。注释声称"format changes stay in sync"但实际未达成——3 处格式化只有 1 处用常量。 |
| 3   | 键盘捕获 | `pi_trigger/macos_impl.rs:606-608`     | delete | `map_simulate_error(stage)` 返回 `impl Fn(rdev::SimulateError) -> String`，闭包体 `move                                                                                                                                                                                                                                                                                                                                                                                 | \_  | format!("Failed to simulate {}", stage)`完全忽略`SimulateError`参数。唯一调用点 L594`return Err(map_simulate_error(stage)(error));`先创建闭包再立即调用，`error`参数被丢弃。等价于`return Err(format!("Failed to simulate {}", stage));`。 |
| 4   | 组装     | `pi_trigger/insert/mod.rs:174-181,232` | shrink | `build_direct_media_insert_part(content)` 是 8 行函数，内部 `match content.content_type { File => ..., _ => None }`。唯一调用点 L232 在 `build_direct_insert_parts_from_contents` 的 `ContentType::File` 分支内，即调用时 `content_type` 必为 `File`。`_ => None` 分支永远不可达。内联 `trim_non_empty(content.file_path.as_deref()).map(DirectInsertPart::FilePath)` 即可。                                                                                            |
| 5   | 模板请求 | `pi_trigger/template.rs:114-116`       | delete | `emit_template_values_request` 的 `if variables.is_empty() { return Ok(()) }` 守卫。`grep -rn "emit_template_values_request" src-tauri/src` 确认唯一调用者在 `execute_trigger_job`(L506)。该调用位于 `if variables.is_empty()` 检查(L458)的 else 分支中——即 `variables` 非空才会到达 L506。守卫永远不触发。                                                                                                                                                             |

## File Structure

| 文件                                       | 改动类型 | 责任                                                                                     |
| ------------------------------------------ | -------- | ---------------------------------------------------------------------------------------- |
| `src-tauri/src/pi_trigger/insert/mod.rs`   | Modify   | 合并 Text/Url 分支(#1)；删常量+内联 Display(#2)；内联 build_direct_media_insert_part(#4) |
| `src-tauri/src/pi_trigger/macos_impl.rs`   | Modify   | 删 map_simulate_error，内联 format!(#3)                                                  |
| `src-tauri/src/pi_trigger/template.rs`     | Modify   | 删 variables.is_empty() 死守卫(#5)                                                       |
| `src-tauri/src/pi_trigger/insert/tests.rs` | Modify   | 如有断言引用被删常量则适配（预期无需改动）                                               |

## 重构优先级与预期收益

- **P0（零风险死码，先做）**：
  - Task 1（#3）：删 `map_simulate_error` 闭包工厂，内联 `format!`。佐证：闭包忽略参数、单调用者立即调用。
  - Task 2（#5）：删 `emit_template_values_request` 死守卫。佐证：唯一调用者保证 `variables` 非空。
- **P1（低风险内联/合并）**：
  - Task 3（#2）：删 `DIRECT_INSERT_NOT_FOUND_ERROR_PREFIX/SUFFIX` 常量，Display 内联。佐证：单用常量、其他位置已内联。
  - Task 4（#4）：内联 `build_direct_media_insert_part`。佐证：单调用者、`_ => None` 死路径。
- **P2（中风险模式收敛）**：
  - Task 5（#1）：合并 Text/Url 分支为 `renderable_text_for_content` 统一路径。佐证：同文件已有统一函数，两分支逐行复制。

预期总收益：净删 ~32 行，消除 1 处重复渲染分支（12 行）、2 个单用常量（4 行+2 行格式参数）、1 个丢弃参数的闭包工厂（3 行）、1 个冗余 match 的单调用者函数（8 行）、1 个死守卫（3 行）；直接插入链路组装环节从"Text/Url 分支复制 + media 辅助函数 + 常量间接"收敛为"renderable_text 统一入口 + 直接内联"。

## 分阶段落地步骤

### Task 1 (P0): 删除 `map_simulate_error` 闭包工厂

**Files:**

- Modify: `src-tauri/src/pi_trigger/macos_impl.rs:594,606-608`

**佐证：** `map_simulate_error(stage)` 返回 `impl Fn(rdev::SimulateError) -> String`，闭包体 `move |_| format!("Failed to simulate {}", stage)` 完全忽略 `SimulateError` 参数。唯一调用点 L594 `return Err(map_simulate_error(stage)(error));` 先创建闭包再立即调用，`error` 参数被丢弃。

**Chain stage：** 键盘捕获——`simulate_with_retry` 在重试耗尽后调用 `map_simulate_error(stage)(error)` 格式化错误。`SimulateError` 的信息从未进入错误消息。

- [x] **Step 1: 内联 format! 替换闭包调用**

`src-tauri/src/pi_trigger/macos_impl.rs`：

- L594 `return Err(map_simulate_error(stage)(error));` → `return Err(format!("Failed to simulate {}", stage));`
- 删 L606-608 `fn map_simulate_error(stage: &'static str) -> impl Fn(rdev::SimulateError) -> String { move |_| format!("Failed to simulate {}", stage) }`

注意：`error` 变量在 `simulate_with_retry` 中来自 `simulate(event_type)` 的 `Err(error)`，删除后 `error` 不再被读。如果 Rust 编译器报 unused variable warning，将 `Err(error)` 改为 `Err(_)`。

- [x] **Step 2: 跑测试**

Run: `cd src-tauri && cargo test pi_trigger`
Expected: PASS。

- [x] **Step 3: Commit**

```bash
git add src-tauri/src/pi_trigger/macos_impl.rs
git commit -m "refactor(direct-insert): inline map_simulate_error closure factory"
```

### Task 2 (P0): 删除 `emit_template_values_request` 死守卫

**Files:**

- Modify: `src-tauri/src/pi_trigger/template.rs:114-116`

**佐证：** `emit_template_values_request` 的 `if variables.is_empty() { return Ok(()) }` 守卫。`grep -rn "emit_template_values_request" src-tauri/src --include="*.rs"` 确认唯一调用者在 `execute_trigger_job`（`pi_trigger/insert/mod.rs:506`）。该调用位于 `if variables.is_empty()` 检查（L458-470）的 else 分支之后——即 `variables` 非空才会到达 L506。守卫永远不触发。

**Chain stage：** 模板请求——`emit_template_values_request` 通知前端打开模板变量对话框。该函数仅在异步路径（有模板变量）中被调用。

- [x] **Step 1: 删除死守卫**

`src-tauri/src/pi_trigger/template.rs`：

- 删 L114-116 `if variables.is_empty() { return Ok(()) }`

- [x] **Step 2: 跑测试**

Run: `cd src-tauri && cargo test pi_trigger`
Expected: PASS。

- [x] **Step 3: Commit**

```bash
git add src-tauri/src/pi_trigger/template.rs
git commit -m "refactor(direct-insert): remove dead empty-variables guard in emit_template_values_request"
```

### Task 3 (P1): 删除 `DIRECT_INSERT_NOT_FOUND_ERROR_PREFIX/SUFFIX` 常量

**Files:**

- Modify: `src-tauri/src/pi_trigger/insert/mod.rs:70-75,107-112`

**佐证：** `DIRECT_INSERT_NOT_FOUND_ERROR_PREFIX`("Content ID ")和 `DIRECT_INSERT_NOT_FOUND_ERROR_SUFFIX`(" was not found.")两个 `pub(crate)` 常量仅在 `DirectInsertError::Display` impl(L109-111)中使用。但同文件 L206 `format!("Content ID {} was not found.", rapid_id)` 和 L257 `format!("Content ID {} was not found.", rapid_id)` 使用内联 `format!`，不引用这两个常量。注释（L70-73）声称"format changes stay in sync"但实际未达成。

**Chain stage：** 错误类型——`DirectInsertError` 的 `Display` impl 为 `NotFound` 变体格式化错误消息。常量引入了不必要的间接层。

- [x] **Step 1: 内联 Display impl**

`src-tauri/src/pi_trigger/insert/mod.rs`：

- L107-112 的 `Self::NotFound { rapid_id } => write!(f, "{prefix}{rapid_id}{suffix}", prefix = DIRECT_INSERT_NOT_FOUND_ERROR_PREFIX, suffix = DIRECT_INSERT_NOT_FOUND_ERROR_SUFFIX,)` → `Self::NotFound { rapid_id } => write!(f, "Content ID {rapid_id} was not found.")`

- [x] **Step 2: 删除常量和注释**

- 删 L70-75（注释 + 两个常量定义）

- [x] **Step 3: 确认无其他引用**

Run: `grep -rn "DIRECT_INSERT_NOT_FOUND_ERROR_PREFIX\|DIRECT_INSERT_NOT_FOUND_ERROR_SUFFIX" src-tauri/src`
Expected: 无输出。

- [x] **Step 4: 跑测试**

Run: `cd src-tauri && cargo test pi_trigger`
Expected: PASS。（`direct_insert_error_display_preserves_messages` 测试断言 `"Content ID 42 was not found."`，内联后行为不变。）

- [x] **Step 5: Commit**

```bash
git add src-tauri/src/pi_trigger/insert/mod.rs
git commit -m "refactor(direct-insert): inline NotFound error format, remove single-use constants"
```

### Task 4 (P1): 内联 `build_direct_media_insert_part`

**Files:**

- Modify: `src-tauri/src/pi_trigger/insert/mod.rs:174-181,231-234`

**佐证：** `build_direct_media_insert_part(content)` 是 8 行函数，内部 `match content.content_type { File => Some(...), _ => None }`。唯一调用点 L232 在 `build_direct_insert_parts_from_contents` 的 `ContentType::File` 分支内。调用时 `content_type` 必为 `File`，`_ => None` 永远不可达。

**Chain stage：** 组装——`build_direct_insert_parts_from_contents` 为每个 Rapid ID 查找内容并构建 `DirectInsertPart`。File 类型的处理被提取为独立函数，但只有一个调用者且调用上下文已确定类型。

- [x] **Step 1: 内联 File 分支**

`src-tauri/src/pi_trigger/insert/mod.rs`：

- L231-234 的 `crate::database::ContentType::File => { if let Some(media_part) = build_direct_media_insert_part(content) { sequence_parts.push(media_part); } }` → `crate::database::ContentType::File => { if let Some(path) = crate::insert_session::trim_non_empty(content.file_path.as_deref()) { sequence_parts.push(DirectInsertPart::FilePath(path)); } }`

- [x] **Step 2: 删除函数**

- 删 L174-181 `fn build_direct_media_insert_part(content: &crate::database::Content) -> Option<DirectInsertPart> { ... }`

- [x] **Step 3: 确认无其他引用**

Run: `grep -rn "build_direct_media_insert_part" src-tauri/src`
Expected: 无输出。

- [x] **Step 4: 跑测试**

Run: `cd src-tauri && cargo test pi_trigger`
Expected: PASS。

- [x] **Step 5: Commit**

```bash
git add src-tauri/src/pi_trigger/insert/mod.rs
git commit -m "refactor(direct-insert): inline build_direct_media_insert_part into caller"
```

### Task 5 (P2): 合并 Text/Url 渲染分支

**Files:**

- Modify: `src-tauri/src/pi_trigger/insert/mod.rs:208-235`

**依赖：** 建议在 Task 4（内联 `build_direct_media_insert_part`）之后执行，因为 Task 4 修改了同一 match 的 File 分支。

**佐证：** `build_direct_insert_parts_from_contents` 的 `ContentType::Text` 分支(L209-218)和 `ContentType::Url` 分支(L220-230)逐行复制，唯一差异是 `content.text_value` vs `content.url_value`。同文件的 `renderable_text_for_content`(L276-282) 已为 `collect_direct_insert_template_variables`(L258) 统一了这一模式：Text 返回 `text_value`，Url 返回 `url_value`，File 返回 `None`。

**Chain stage：** 组装——每个 Rapid ID 对应的内容根据类型（Text/Url/File）构建 `DirectInsertPart`。Text 和 Url 的处理逻辑完全相同（取值 → 非空检查 → 模板渲染 → 非空检查 → push），只是取值字段不同。

- [x] **Step 1: 用 renderable_text_for_content 合并 Text/Url 分支**

`src-tauri/src/pi_trigger/insert/mod.rs`：

将 L208-235 的三路 match 替换为：

```rust
match content.content_type {
    crate::database::ContentType::Text | crate::database::ContentType::Url => {
        if let Some(text) = renderable_text_for_content(content) {
            if !text.is_empty() {
                let rendered = crate::template::render_text(text, &sanitized_values)
                    .map_err(|e| format!("Template rendering failed: {}", e))?;
                if !rendered.is_empty() {
                    sequence_parts.push(DirectInsertPart::Text(rendered));
                }
            }
        }
    }
    crate::database::ContentType::File => {
        if let Some(path) = crate::insert_session::trim_non_empty(content.file_path.as_deref()) {
            sequence_parts.push(DirectInsertPart::FilePath(path));
        }
    }
}
```

注意：若 Task 4 已执行，File 分支已内联；此处只需替换 Text/Url 分支。

- [x] **Step 2: 跑测试**

Run: `cd src-tauri && cargo test pi_trigger`
Expected: PASS。（现有测试覆盖 Text 和 File 路径；`collect_direct_insert_template_variables_extracts_from_url_value` 间接验证 Url 路径通过 `renderable_text_for_content` 正确取值。）

- [x] **Step 3: Commit**

```bash
git add src-tauri/src/pi_trigger/insert/mod.rs
git commit -m "refactor(direct-insert): unify Text/Url branches via renderable_text_for_content"
```

## Self-Review

1. **Spec coverage:** 5 条 ponytail 发现 → 5 个任务，一一对应。链路环节佐证均落在"佐证总表"。
2. **Placeholder scan:** 无 TBD/TODO；每步含具体行号或代码动作。
3. **Dependency chain:** Task 5 建议在 Task 4 之后执行（同一 match 的 File 分支）；Task 1、2、3 互相独立。全部任务不依赖外部状态变更。
4. **Dead code verification:** #3 `map_simulate_error` 有 grep 佐证（单调用者、参数丢弃）；#5 死守卫有调用链佐证（唯一调用者在非空分支）；#2 常量有 grep 佐证（单用、其他位置内联）；#4 有调用上下文佐证（`_ => None` 不可达）；#1 有逐行对比佐证（两分支仅字段名不同）+ 已有统一函数佐证。
5. **Test coverage:** `direct_insert_error_display_preserves_messages` 覆盖 Display impl（Task 3）；`build_direct_insert_parts_*` 系列测试覆盖组装逻辑（Task 4、5）；`simulate_with_retry` 由集成测试间接覆盖（Task 1）；`emit_template_values_request` 由 `pi_trigger_execute.rs` 集成测试覆盖（Task 2）。

## 验收口径

- `cd src-tauri && cargo test` 全绿。
- `grep -rn "map_simulate_error" src-tauri/src` 无输出。
- `grep -rn "DIRECT_INSERT_NOT_FOUND_ERROR_PREFIX\|DIRECT_INSERT_NOT_FOUND_ERROR_SUFFIX" src-tauri/src` 无输出。
- `grep -rn "build_direct_media_insert_part" src-tauri/src` 无输出。
- `grep -rn "Content ID.*was not found" src-tauri/src/pi_trigger/insert/mod.rs` 命中 3 处（Display impl + L206 + L257），格式一致。
- 直接插入手测：`*-1` 插入文本内容；`*-1+2` 插入组合内容；`--3` 插入文件内容；包含 `{{var}}` 模板的内容触发两阶段流程，行为均不变。
