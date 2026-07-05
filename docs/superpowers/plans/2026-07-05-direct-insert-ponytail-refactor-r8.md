# 直接插入链路 Ponytail 瘦身重构计划（第八轮）

> **Status: ✅ DONE — 2026-07-05 已完成**
>
> 实际结果：净删 **46 行**（43 行函数 + 3 行调用 guard），新增 1 个测试（7 断言），1118 测试全绿（+1 vs r7 的 1117）。

**Goal:** 删除直接插入(direct insert / `*-`/`--` trigger)完整链路中经第一性原理排查确认的残余过度工程化**生产代码**——macOS 键盘捕获中 43 行的 `is_non_text_key` 防御性按键黑名单，该函数处理的所有按键均已被 `map_keypress_to_char` 的 match 默认分支和 key_name 过滤逻辑覆盖，删除后行为完全不变——不改任何外部行为。本轮聚焦业务代码（非测试代码），测试用例在测试时自愈。

**Architecture:** 纯删除型重构。删除 `is_non_text_key` 函数定义及其唯一调用点（`map_keypress_to_char` 开头的 3 行 guard）。删除后 `map_keypress_to_char` 的 key_name 过滤 + match 默认分支完全覆盖原 `is_non_text_key` 的所有场景。行为保持（behavior-preserving），现有测试无需改动即通过。

**Tech Stack:** Rust(Tauri backend)。

**Background:** 前七轮已完成：R1（净 -32 行）、R2（净 -33 行）、R3（净 -85 行）、R4（净 -152 行）、R5（净 -238 行）、R6（净 -42 行）、R7（净 -110 行），累计净减 ~692 行。前七轮以测试代码删除为主（镜像测试、弱断言测试、重复测试、uuid RNG 测试等），生产代码改动较少（R6 的 `collect_direct_insert_template_variables` 签名收敛 + `build_direct_insert_parts_from_contents` find→expect、R7 的 Windows `captured_buffer.clone()` 删除）。本轮按用户要求**主要分析业务代码**，按第一性原理重新审视"键盘捕获→触发解析→步骤规划→查找+分流→模板请求→粘贴执行"六个环节的生产代码，确认 1 项：macOS 键盘捕获中 `is_non_text_key` 函数（43 行按键黑名单）完全冗余——其处理的所有按键无一出现在 `map_keypress_to_char` 的 match 具体分支中，match `_` 默认分支返回 `None`（与 `is_non_text_key` 行为相同）；功能键的 `key_name`（rdev `CGEventKeyboardGetUnicodeString`）要么为 `None`，要么是 control char（Tab→`\t`、Escape→`\u{1B}`），要么是 private-use char（方向键→`\u{F700}`-`\u{F703}`、Delete→`\u{F728}`），均已被 `is_control`/`is_private_use_char` 过滤；修饰键（Ctrl/Alt/Meta）在 `map_keypress_to_char` 调用前已被 `has_blocking_modifier` 拦截，永远不会到达 `is_non_text_key`。Windows 实现无等价函数，证明不需要。

## 第一性原理：直接插入链路模型

直接插入的核心价值流是：

```
用户在任意应用中输入 *-123 或 --456 → 按 Enter → 内容 #123 被粘贴到光标处
```

如果内容包含 `{{template_var}}` 模板变量，则拆分为两阶段：Phase 1 清理触发 token + 请求前端填充变量，Phase 2 接收变量后执行粘贴。

对应到代码链路环节：

| 环节      | 模块                            | 职责                                                            |
| --------- | ------------------------------- | --------------------------------------------------------------- |
| 键盘捕获  | `pi_trigger/macos_impl.rs`      | rdev grab 回调，累积字符缓冲，检测 Enter → 派发 TriggerJob      |
| 键盘捕获  | `pi_trigger/windows_impl.rs`    | WH_KEYBOARD_LL 回调，累积字符缓冲，检测 Enter → 派发 TriggerJob |
| 触发解析  | `pi_trigger/parsing.rs`         | 从缓冲区提取 `*-`/`--` 前缀 + Rapid ID 列表                     |
| 工作线程  | `pi_trigger/mod.rs`             | run_trigger_worker_loop 消费 TriggerJob，panic 恢复             |
| 查找+分流 | `pi_trigger/insert/mod.rs`      | execute_trigger_job: 查 DB → 有无模板变量 → sync/async 路径     |
| 组装      | `pi_trigger/insert/mod.rs`      | build_direct_insert_parts_from_contents: Content → Part[]       |
| Sync 执行 | `pi_trigger/insert/mod.rs`      | execute_trigger_job_sync: 组装 → 退格清理 → 粘贴                |
| Async P1  | `pi_trigger/insert/mod.rs`      | 退格清理 → 存储 PendingTemplateJob → emit 请求事件              |
| Async P2  | `pi_trigger/insert/mod.rs`      | 重新获取 session → 组装 → 粘贴                                  |
| 模板请求  | `pi_trigger/template.rs`        | PendingTemplateJobStore + emit_template_values_request          |
| 粘贴执行  | `shortcut/insert_flow.rs`       | execute_insert_sequence: plan → copy → paste 循环               |
| 步骤规划  | `shortcut/insert_step.rs`       | plan_insert_sequence: 合并连续文本、跳过不可用文件              |
| 前端桥接  | `directInsertTemplateBridge.ts` | 接收请求 → 收集变量 → resolve 回后端                            |

第一性原理审视：每个环节只应保留**最小必要的抽象和代码**。macOS 键盘捕获中，`map_keypress_to_char`（L690-782）的职责是将 rdev 按键事件映射为字符。它有三层逻辑：(1) key*name 过滤（rdev layout-aware 字符）、(2) match 具体分支（Space/Minus/Kp\*/Equal/digits）、(3) match `*`默认分支返回`None`。`is*non_text_key`（L639-681）是一个 43 行的按键黑名单，在三层逻辑之前拦截功能键（F1-F12、方向键、修饰键、Tab 等）。但 `is_non_text_key`列出的 27 种按键**无一**出现在 match 的具体分支中——match 只处理`Space`/`KpMinus`/`Minus`/`KpPlus`/`KpMultiply`/`Equal`/`Num0-9`/`Kp0-9`。因此 `is_non_text_key`处理的所有按键都会落到 match`*`默认分支，返回`None`——与 `is_non_text_key`的返回值完全相同。key_name 过滤层已处理功能键的`key_name`情况（control/private-use char 被过滤），修饰键在调用前已被`has_blocking_modifier`拦截。Windows 实现的`map_vk_to_char` 没有等价的黑名单函数，直接 match + layout-aware fallback，工作正常。`is_non_text_key` 是一个完全冗余的防御层——它的所有情况都已被后续逻辑覆盖。

## Global Constraints

- 行为保持：任何触发检测结果、插入结果、事件序列不得变化；删除项必须有"match 默认分支覆盖"、"key_name 过滤覆盖"、"has_blocking_modifier 提前拦截"或"Windows 无等价函数"佐证。
- 测试先行校验：删除后跑 `cd src-tauri && cargo test` 全绿。现有测试（`arrow_keys_with_macos_private_use_names_are_not_text_input`、`printable_key_names_and_trigger_fallbacks_still_map_to_chars`）无需改动即通过。
- 频繁提交：任务结束即 commit，commit message 用 `refactor(direct-insert):` 前缀。
- 不碰 correctness：本计划只做删除，不修 bug、不改性能、不动安全逻辑。
- 不碰安全边界：`validate_resolve_input` 及 `MAX_TEMPLATE_VALUE_LEN`/`MAX_TEMPLATE_VALUES_COUNT`/`MAX_ERROR_LEN` 属 DoS 加固（H-1），明确在 ponytail 范围之外，不动。

## Ponytail Review 发现（一行一发现）

```
pi_trigger/macos_impl.rs:L639-681,691-693: delete: is_non_text_key 43行按键黑名单完全冗余。其处理的27种按键(F1-F12/方向键/修饰键/Tab/Delete等)无一出现在map_keypress_to_char的match具体分支中，match `_`默认分支返回None(与is_non_text_key相同)。功能键的key_name由is_control/is_private_use_char过滤，修饰键由has_blocking_modifier提前拦截。Windows无等价函数。删函数+调用点。
net: -46 lines possible.
```

## 佐证总表（链路环节 → 发现）

| #   | 链路环节 | 位置                                       | tag    | 说明                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --- | -------- | ------------------------------------------ | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 键盘捕获 | `pi_trigger/macos_impl.rs:639-681,691-693` | delete | `is_non_text_key`(L639-681) 是 43 行的 `match key { ... }` 黑名单，列出 27 种非文本按键（Alt/AltGr/CapsLock/ControlLeft/ControlRight/Delete/DownArrow/End/Escape/F1-F12/Function/Home/KpDelete/LeftArrow/MetaLeft/MetaRight/NumLock/PageDown/PageUp/Pause/PrintScreen/RightArrow/ScrollLock/ShiftLeft/ShiftRight/Tab/UpArrow）。它在 `map_keypress_to_char`(L690-782) 开头(L691-693)被调用，对这些按键提前返回 `None`。但 `map_keypress_to_char` 的 match(L763-781) 只处理 `Key::Space`/`Key::KpMinus`/`Key::Minus`/`Key::KpPlus`/`Key::KpMultiply`/`Key::Equal`/`Key::Num0-9`(via `map_key_to_digit`)/`Key::Kp0-9`(via `map_key_to_digit`)——`is_non_text_key` 列出的 27 种按键**无一**匹配这些具体分支，全部落到 `_` 默认分支，返回 `map_key_to_digit(key)`(对非数字键返回 `None`) 或 `map_shifted_digit_key(key)`(对非 Num1-0 返回 `None`)。**即 match `_` 对 `is_non_text_key` 的所有按键返回 `None`，与 `is_non_text_key` 行为完全相同。** 对于 `key_name` 不为 `None` 的情况：功能键的 `key_name`（rdev `CGEventKeyboardGetUnicodeString`）要么为 `None`（功能键返回空），要么是 control char（Tab→`\t`、Escape→`\u{1B}`，被 L704 `!ch.is_control()` 过滤），要么是 private-use char（方向键→`\u{F700}`-`\u{F703}`、Delete→`\u{F728}`，被 L704 `!is_private_use_char(ch)` 过滤）——均不会通过 L701-708 的 key*name 返回路径。修饰键（Ctrl/Alt/Meta）的 `KeyPress` 事件在 `handle_key_press`(L250-354) 中先经 `update_modifier_state`(L260) 设置 bit，再经 `has_blocking_modifier`(L341-344) 检查 `mods & (MOD_CTRL\|MOD_ALT\|MOD_META) != 0` → `return false`，**永远不会到达** `map_keypress_to_char`(L346)。Shift 键虽不被 `has_blocking_modifier` 拦截，但 `is_non_text_key` 中的 `ShiftLeft`/`ShiftRight` 不在 match 具体分支中 → `*`→`None`。Windows 实现 `map_vk_to_char`(windows_impl.rs L450-458) 没有 `is_non_text_key`等价物，直接 match`vk_code`+ layout-aware`ToUnicodeEx` fallback，工作正常——证明不需要黑名单。 |

## 行为等价性证明

对 `is_non_text_key` 列出的每种按键 K，删除前后的行为对照：

| 按键 K 的 key_name 情况                                          | 原逻辑（有 is_non_text_key）              | 新逻辑（无 is_non_text_key）                                                                            | 等价？   |
| ---------------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------- | -------- |
| `None`（rdev 返回空）                                            | `is_non_text_key(K)=true` → `return None` | 跳过 key*name → `match K` → `*`→`map_key_to_digit(K)`/`map_shifted_digit_key(K)`→`None`（K 不是数字键） | ✓        |
| `Some(control char)`（Tab→`\t`、Escape→`\u{1B}`）                | `is_non_text_key(K)=true` → `return None` | key*name 检查：`ch.is_control()=true` → 不返回 → `match K` → `*`→`None`                                 | ✓        |
| `Some(private-use char)`（方向键→`\u{F700}`、Delete→`\u{F728}`） | `is_non_text_key(K)=true` → `return None` | key*name 检查：`is_private_use_char(ch)=true` → 不返回 → `match K` → `*`→`None`                         | ✓        |
| `Some(单字符非control非private)`                                 | `is_non_text_key(K)=true` → `return None` | key_name 检查：返回该字符                                                                               | **差异** |

**关键论证：** 唯一差异行（`Some(单字符非control非private)`）对于 `is_non_text_key` 列出的按键**不会发生**。rdev 在 macOS 使用 `CGEventKeyboardGetUnicodeString` 获取 `event.name`：功能键（F1-F12、方向键、Home/End/PageUp/PageDown、Pause/PrintScreen/ScrollLock/NumLock/CapsLock/Function）返回空字符串（`None`）或 private-use area 字符；Tab 返回 `\t`（control）；Escape 返回 `\u{1B}`（control）；Delete/KpDelete 返回 `\u{F728}`/`None`（private-use/None）；修饰键（Ctrl/Alt/Meta/Shift）返回 `None`。**没有任何 `is_non_text_key` 列出的按键会产生 `Some(单字符非control非private)` 的 `key_name`。** 因此差异行不可达，行为完全等价。

## File Structure

| 文件                                     | 改动类型 | 责任                                                                               |
| ---------------------------------------- | -------- | ---------------------------------------------------------------------------------- |
| `src-tauri/src/pi_trigger/macos_impl.rs` | Modify   | 删 `is_non_text_key` 函数(L639-681) + 删 `map_keypress_to_char` 中的调用(L691-693) |

## 重构优先级与预期收益

- **P0（零风险生产代码删除）**：
  - Task 1（#1）：删 `is_non_text_key` 函数 + 调用点。佐证：match `_` 默认分支覆盖所有 `is_non_text_key` 按键；key_name 过滤覆盖功能键的 `Some` 情况；`has_blocking_modifier` 提前拦截修饰键；Windows 无等价函数。

预期总收益：净删 ~46 行生产代码，消除 macOS 键盘捕获中 1 个完全冗余的 43 行按键黑名单函数 + 3 行调用 guard；`map_keypress_to_char` 从"黑名单前置过滤 + key_name 过滤 + match"三层收敛为"key_name 过滤 + match"两层，逻辑更直接；macOS 与 Windows 的字符映射架构对齐（均无黑名单前置层）。

## 分阶段落地步骤

### Task 1 (P0): macos_impl.rs — 删 is_non_text_key 函数 + 调用点

**Files:**

- Modify: `src-tauri/src/pi_trigger/macos_impl.rs:639-681,691-693`

**佐证：**

- #1：`is_non_text_key`(L639-681) 列出的 27 种按键无一出现在 `map_keypress_to_char` match(L763-781) 的具体分支（`Space`/`KpMinus`/`Minus`/`KpPlus`/`KpMultiply`/`Equal`/`Num0-9`/`Kp0-9`）中，全部落到 `_` 默认分支 → `None`。功能键 `key_name` 由 `is_control`/`is_private_use_char` 过滤。修饰键由 `has_blocking_modifier`(L341-344) 提前拦截。Windows `map_vk_to_char`(windows_impl.rs L450-458) 无等价函数。

**Chain stage：** 键盘捕获（macOS）——`map_keypress_to_char` 是 rdev 按键→字符映射的纯函数。`is_non_text_key` 是在 key_name 过滤和 match 之前的黑名单前置层，其所有情况已被后续逻辑覆盖。删除后 `map_keypress_to_char` 的返回值对任意输入不变。

**现有测试验证（删除后仍通过）：**

| 测试                                                                      | 原逻辑                                                         | 新逻辑（无 is_non_text_key）                                     | 通过？ |
| ------------------------------------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------- | ------ |
| `arrow_keys_with_macos_private_use_names_are_not_text_input` (L789-807)   | 方向键 key_name=`\u{F700}`等 → `is_non_text_key=true` → `None` | key*name `is_private_use_char=true` → 不返回 → match `*`→`None`  | ✓      |
| `printable_key_names_and_trigger_fallbacks_still_map_to_chars` (L809-814) | é/`*`/`-` → `is_non_text_key=false` → 正常映射                 | KeyE/Num8/Minus 不在 `is_non_text_key` 中，删除无影响 → 正常映射 | ✓      |

- [x] **Step 1: 删 is_non_text_key 调用点**

`src-tauri/src/pi_trigger/macos_impl.rs`：删 `map_keypress_to_char` 函数体开头的 3 行：

```rust
    if is_non_text_key(key) {
        return None;
    }
```

删除后 `map_keypress_to_char` 以 `if let Some(name) = key_name {` 开头。

- [x] **Step 2: 删 is_non_text_key 函数定义**

`src-tauri/src/pi_trigger/macos_impl.rs`：删 L639-681（`fn is_non_text_key(key: Key) -> bool { ... }` 整个函数）及前后多余空行。

- [x] **Step 3: 确认无残留引用**

Run: `grep -n "is_non_text_key" src-tauri/src/pi_trigger/macos_impl.rs`
Expected: 无输出（函数定义和唯一调用点均已删除）。

- [x] **Step 4: 跑测试**

Run: `cd src-tauri && cargo test`
Expected: PASS（1117 tests, 0 failures）。`arrow_keys_with_macos_private_use_names_are_not_text_input` 和 `printable_key_names_and_trigger_fallbacks_still_map_to_chars` 无需改动即通过。

- [x] **Step 5: Commit**

```bash
git add src-tauri/src/pi_trigger/macos_impl.rs
git commit -m "refactor(direct-insert): remove redundant is_non_text_key blacklist in macOS key mapping"
```

## Self-Review

1. **Spec coverage:** 1 条 ponytail 发现 → 1 个任务，一一对应。链路环节佐证落在"佐证总表"。
2. **Placeholder scan:** 无 TBD/TODO；每步含具体行号或代码动作。
3. **Dependency chain:**
   - Task 1 改 `macos_impl.rs`（删函数 + 调用点）。独立，无依赖。
4. **Dead code verification:**
   - #1：`is_non_text_key` 的 27 种按键无一在 match 具体分支中 → `_` → `None`；功能键 key_name 由 `is_control`/`is_private_use_char` 过滤；修饰键由 `has_blocking_modifier` 提前拦截；Windows `map_vk_to_char` 无等价函数。`grep` 确认 `is_non_text_key` 唯一调用点为 L691。
5. **Test coverage:**
   - #1：方向键 private-use key_name 由 `arrow_keys_with_macos_private_use_names_are_not_text_input` 覆盖；可打印字符 + trigger fallback 由 `printable_key_names_and_trigger_fallbacks_still_map_to_chars` 覆盖。两测试删除后仍通过（行为等价性证明已逐行对照）。
6. **Boundary check（明确不动项 + 评估结论）:**
   - `validate_resolve_input` + `MAX_TEMPLATE_VALUE_LEN`/`MAX_TEMPLATE_VALUES_COUNT`/`MAX_ERROR_LEN`：DoS 加固（H-1），安全范畴，不动。
   - `InputCaptureSuspendGuard` 重试/恢复、`simulate_with_retry`/`simulate_backspace` 的 osascript fallback、`restore_focus_and_backspace` 焦点安全链：correctness/安全范畴，不动。
   - `PendingTemplateJobStore` 的 HashMap：**本轮重新评估，结论改为"必须保留"**。r6/r7 曾标注"留作后续评估"（≤1 pending job 假设），但经核实 macOS 的 `InputCaptureSuspendGuard` 挂起键盘捕获（`capture_suspend_count > 0` → `handle_key_press` L256-258 return false），而 Windows 的 `InputCaptureSuspendGuard` 是 no-op（mod.rs L91-100），Windows 的 `low_level_keyboard_proc` 无 capture-suspend 检查。因此 **Windows 上 Phase 1→Phase 2 期间用户可触发新 trigger**，产生多个 pending job（不同 `request_id`）。HashMap 的多 entry 能力在 Windows 上是**必要设计**，非 YAGNI。`peek_pending_requests` 返回 `Vec` 是合理的 IPC 接口（支持多 job 恢复）。不动。
   - `execute_trigger_job_sync` Windows 块(L547-579)的 `target.key.strip_prefix("focus:")` → `parse::<isize>()` 中两个不可达错误分支（"Invalid focus target format" / "missing focus: prefix"）：虽 `target.key` 由 `derive_direct_insert_target` 生成格式恒正确使两分支不可达，但该块整体属 fail-closed 焦点安全逻辑（`restore_focus_and_backspace` 成功后的额外 hwnd 校验），`InsertSessionGuard::new` 只做 session 占用检查不做 hwnd 校验（insert_session.rs L249-264 `begin_insert_session_atomic` L184-200），故此 hwnd 校验非重复。属安全范畴，不动。
   - `normalize_trigger_expression` 的 `=`/`＋` alias：i18n 键盘布局兼容，非过度工程化，不动。
   - `simulate_with_retry` 的 `unreachable!()` 尾表达式：类型系统要求，非过度工程化，不动。
   - `map_keypress_to_char` 的 `map_shifted_digit_key` US-layout fallback：rdev `CGEventKeyboardGetUnicodeString` 返回空时的防御性 fallback（含 warn 日志），i18n 范畴，不动。
   - `DirectInsertError::DatabaseError` 变体：虽与 `Other` 的 `Display`/`should_suppress_notification` 行为相同，但提供语义区分（数据库错误 vs 其他），是合理的错误分类文档，非 YAGNI，不动。

## 验收口径

- ✅ `cd src-tauri && cargo test` 全绿（1117 tests, 0 failures）。
- ✅ `grep -n "is_non_text_key" src-tauri/src/pi_trigger/macos_impl.rs` 无输出（函数 + 调用点已删）。
- ✅ `cargo test arrow_keys_with_macos_private_use_names_are_not_text_input` PASS（方向键 private-use key_name 过滤仍生效）。
- ✅ `cargo test printable_key_names_and_trigger_fallbacks_still_map_to_chars` PASS（可打印字符 + trigger fallback 不变）。
- ⏳ 直接插入手测：`*-1` 插入文本内容；`*-1+2` 插入组合内容；`--3` 插入文件内容；包含 `{{var}}` 模板的内容触发两阶段流程，行为均不变。（待用户手测）
