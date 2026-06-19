# hotkey.rs 模块化重构实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将 `src-tauri/src/hotkey.rs`（约 1,198 行）按单一职责原则拆分为 `src/hotkey/` 目录下的内聚子模块，在保持原有公共 API 与业务逻辑不变的前提下，降低耦合、提升可维护性，并通过完整测试验证。

**Architecture:** 将单文件拆为 4 个文件：`mod.rs`（公共 API + 平台分发）、`shared.rs`（跨平台共享状态与引导逻辑）、`macos.rs`（macOS CGEventTap 实现）、`windows.rs`（Windows 低层键盘 hook 实现）。通过 `pub use` 与 `use ... as platform` 别名保持 `crate::hotkey::{HotkeyEvent, HotkeyMonitor, HotkeyAdapter}` 调用路径零改动。

**Tech Stack:** Rust 2018 edition、core-graphics/core-foundation FFI（macOS）、windows crate（Windows）、parking_lot、std::sync。

---

## 当前问题

- `hotkey.rs` 同时承载三类职责：① 公共 API（`HotkeyEvent`/`HotkeyAdapter`/`HotkeyMonitor`）与跨平台共享状态/引导逻辑；② macOS CGEventTap FFI 与事件回调；③ Windows `WH_KEYBOARD_LL` hook 与事件分发。
- 单文件 1,198 行，平台实现与共享逻辑混杂，并行开发困难、单测与被测代码距离过远（macOS 测试在 655-743 行，Windows 测试在 1054-1197 行）。
- 共享状态结构 `Shared` 与平台回调上下文 `CallbackContext` 在同一文件中难以独立审视。

## 目标架构

将 `hotkey.rs` 改造为 `src/hotkey/` 目录模块，内部按职责拆分：

```text
src/hotkey/
├── mod.rs        # 模块入口：HotkeyEvent、HotkeyAdapter trait、HotkeyMonitor + Drop、capability()、平台分发别名
├── shared.rs     # Shared 结构体、install_error、send_or_log、StartupTx、ListenerThread、start_listener_thread、update_shared_*、reset_shared_held_state 及其单测
├── macos.rs      # macOS 平台实现：CGEventTap FFI、MacHotkeyAdapter、tap_callback、handle_*、trigger_to_* 及其单测
└── windows.rs    # Windows 平台实现：WH_KEYBOARD_LL hook、WindowsHotkeyAdapter、dispatch_keyboard_event、trigger_to_vk_code 及其单测
```

### 职责映射

| 原始位置（hotkey.rs 行号）                            | 目标文件     | 说明                                   |
| ----------------------------------------------------- | ------------ | -------------------------------------- |
| 1-8 模块文档                                          | `mod.rs`     | 保留                                   |
| 20-29 `HotkeyEvent`                                   | `mod.rs`     | 公共 API                               |
| 99-109 `HotkeyAdapter` trait                          | `mod.rs`     | 公共 API                               |
| 124-171 `HotkeyMonitor` + `Drop`                      | `mod.rs`     | 公共 API                               |
| 31-97 顶层共享状态单测                                | `shared.rs`  | 随实现迁移                             |
| 111-122 `Shared`                                      | `shared.rs`  | 跨平台共享状态                         |
| 173-178 `install_error`                               | `shared.rs`  | 错误构造                               |
| 180-184 `send_or_log`                                 | `shared.rs`  | 事件发送                               |
| 186 `StartupTx`、188-191 `ListenerThread`             | `shared.rs`  | 监听线程引导                           |
| 193-226 `start_listener_thread`                       | `shared.rs`  | 监听线程引导                           |
| 228-274 `update_shared_*` / `reset_shared_held_state` | `shared.rs`  | 状态更新                               |
| 278-744 `#[cfg(target_os="macos")] mod platform`      | `macos.rs`   | macOS 实现（去 `mod platform` 包裹）   |
| 748-1197 `#[cfg(target_os="windows")] mod platform`   | `windows.rs` | Windows 实现（去 `mod platform` 包裹） |

### API 兼容性保证

`src/hotkey/mod.rs` 通过模块声明与别名保持现有调用路径不变：

```rust
mod shared;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "windows")]
mod windows;

#[cfg(target_os = "macos")]
use macos as platform;
#[cfg(target_os = "windows")]
use windows as platform;
```

- `HotkeyEvent`、`HotkeyMonitor`、`HotkeyAdapter` 仍由 `mod.rs` 直接定义，`crate::hotkey::{HotkeyEvent, HotkeyMonitor}` 路径不变。
- `HotkeyMonitor::start` 内部 `platform::start_adapter(binding, tx)?` 调用因 `use ... as platform` 别名而零改动。
- 平台模块对共享项的引用由 `super::{...}` 改为 `super::shared::{...}`（共享项标记为 `pub(super)`），`HotkeyAdapter`/`HotkeyEvent` 仍走 `super::{...}`。
- 调用方 `coordinator.rs`、`coordinator/hotkey_supervisors.rs` 无需改动。

## 重构前后对比分析

### 重构前

- **文件**：`src-tauri/src/hotkey.rs`，单文件 1,198 行。
- **职责混杂度**：3 类职责（公共 API + 共享逻辑 / macOS FFI / Windows FFI）共存于一个文件。
- **测试位置**：顶层共享状态测试（31-97）、macOS 测试（655-743）、Windows 测试（1054-1197）三段分散，与各自被测代码距离远。
- **可见性**：共享项为文件私有，平台模块通过 `super::{...}` 引用。

### 重构后

- **文件**：`src/hotkey/{mod,shared,macos,windows}.rs`，4 个文件，预估行数：`mod.rs` ~110、`shared.rs` ~210、`macos.rs` ~470、`windows.rs` ~450。
- **职责单一**：每个文件单一职责，平台实现与共享逻辑物理隔离。
- **测试位置**：测试随实现迁移到对应子模块（`shared.rs`/`macos.rs`/`windows.rs`），单测与被测代码同文件。
- **可见性**：共享项标记 `pub(super)`，封装在 `hotkey` 模块树内部，不外泄到 crate。
- **行为/性能**：纯文件移动 + `use` 路径调整，零业务逻辑、判断条件、默认值变更；运行时行为与性能与重构前完全一致（无新分配、无新调用层）。

---

## 任务清单

### Task 1: 建立基线并整体迁移 hotkey.rs → hotkey/mod.rs

**目的**：先将单文件原样迁移为目录模块入口，确保纯重命名后构建与测试全绿，为后续逐模块抽取打基础。

**文件：**

- 创建：`src-tauri/src/hotkey/mod.rs`（内容 = 原 `hotkey.rs` 全文，原样拷贝，不改任何字符）
- 删除：`src-tauri/src/hotkey.rs`

**步骤：**

- [ ] **Step 1: 建立基线**

```bash
cargo test --manifest-path src-tauri/Cargo.toml hotkey
```

预期：现有 hotkey 测试全部通过（macOS 上仅运行 macos 平台测试 + 顶层共享状态测试；Windows 平台测试因 `#[cfg(target_os="windows")]` 不编译）。记录通过用例数作为基线。

- [ ] **Step 2: 创建目录与 mod.rs**

新建 `src-tauri/src/hotkey/mod.rs`，将原 `hotkey.rs` 全文内容原样拷入（包括模块文档、所有 `use`、`HotkeyEvent`、`HotkeyAdapter`、`Shared`、`HotkeyMonitor`、`install_error`、`send_or_log`、`start_listener_thread`、`update_shared_*`、`reset_shared_held_state`、两个 `mod platform` 块、所有 `#[cfg(test)] mod tests`）。不改任何代码字符。

- [ ] **Step 3: 删除原文件**

删除 `src-tauri/src/hotkey.rs`（Rust 2018 不允许 `hotkey.rs` 与 `hotkey/mod.rs` 同时存在，必须删除）。

- [ ] **Step 4: 验证编译与测试**

```bash
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml hotkey
```

预期：编译通过，测试用例数与 Step 1 基线一致。

- [ ] **Step 5: 提交**

```bash
git add src-tauri/src/hotkey/mod.rs src-tauri/src/hotkey.rs
git commit -m "refactor(hotkey): convert monolithic hotkey.rs to hotkey/mod.rs directory module"
```

---

### Task 2: 提取 shared.rs —— 跨平台共享状态与引导逻辑

**目的**：将 `Shared` 结构体、监听线程引导、共享状态更新函数及其单测抽离到 `shared.rs`，`mod.rs` 仅保留公共 API 与平台分发。

**文件：**

- 创建：`src-tauri/src/hotkey/shared.rs`
- 修改：`src-tauri/src/hotkey/mod.rs`

**内容迁移（从 `mod.rs` 迁到 `shared.rs`）：**

- `Shared` 结构体（含字段文档注释）
- `install_error` 函数
- `send_or_log` 函数
- `type StartupTx<T>` 别名
- `ListenerThread<T>` 结构体
- `start_listener_thread` 函数
- `update_shared_binding` 函数
- `update_shared_modifier_shortcuts` 函数
- `reset_shared_held_state` 函数
- 原 `mod.rs` 顶层 `#[cfg(test)] mod tests`（测试 `reset_shared_held_state` / `update_shared_binding` / `update_shared_modifier_shortcuts` 的三个用例）整体迁入 `shared.rs`

**可见性调整（行为不变，仅可见性）：**

`shared.rs` 中上述项由文件私有改为 `pub(super)`，使其对 `hotkey` 模块树内部（`mod.rs`、`macos.rs`、`windows.rs`）可见，对外仍封装：

```rust
pub(super) struct Shared { ... }
pub(super) fn install_error(...) -> HotkeyInstallError { ... }
pub(super) fn send_or_log(tx: &Sender<HotkeyEvent>, evt: HotkeyEvent) { ... }
pub(super) type StartupTx<T> = mpsc::Sender<Result<T, HotkeyInstallError>>;
pub(super) struct ListenerThread<T> { ... }
pub(super) fn start_listener_thread<T, F>(...) -> Result<ListenerThread<T>, HotkeyInstallError> { ... }
pub(super) fn update_shared_binding(shared: &Shared, binding: HotkeyBinding) { ... }
pub(super) fn update_shared_modifier_shortcuts(...) { ... }
pub(super) fn reset_shared_held_state(shared: &Shared) { ... }
```

`Shared` 的各字段亦需标记为 `pub(super)`（平台模块的 `CallbackContext` 持有 `Arc<Shared>` 并直接读写其字段）。

**mod.rs 调整：**

- 顶部新增 `mod shared;`（私有子模块，`pub(super)` 项不外泄）。
- 删除被迁出的定义。
- `mod.rs` 的 `HotkeyMonitor` 不直接引用 `shared` 项，无需新增 `use`。
- 保留 `HotkeyEvent`、`HotkeyAdapter`、`HotkeyMonitor`、`Drop`、`capability`、两个 `mod platform` 块。

**步骤：**

- [ ] **Step 1: 创建 shared.rs 并迁入实现**

将上述项迁入 `src-tauri/src/hotkey/shared.rs`，添加模块文档 `//! Cross-platform shared state and listener-thread bootstrap ...`，补齐 `use`（`parking_lot::RwLock`、`std::sync::atomic::AtomicBool`、`std::sync::mpsc::{self, Sender}`、`std::sync::Arc`、`std::time::Duration`、`crate::types::{HotkeyBinding, HotkeyInstallError}`、`super::HotkeyEvent`）。可见性改为 `pub(super)`，`Shared` 字段改 `pub(super)`。

- [ ] **Step 2: 从 mod.rs 删除已迁出项**

删除 `Shared`、`install_error`、`send_or_log`、`StartupTx`、`ListenerThread`、`start_listener_thread`、`update_shared_binding`、`update_shared_modifier_shortcuts`、`reset_shared_held_state` 及顶层 `#[cfg(test)] mod tests`。新增 `mod shared;`。清理 `mod.rs` 中因此变成未使用的 `use`（如 `parking_lot::RwLock`、`std::sync::mpsc::{self, Sender}`、`std::sync::Arc`、`std::time::Duration`、`AtomicBool` 等仅被迁出项使用的导入）。

- [ ] **Step 3: 修正平台模块对共享项的引用**

两个 `mod platform` 块内的 `use super::{install_error, reset_shared_held_state, send_or_log, start_listener_thread, update_shared_binding, update_shared_modifier_shortcuts, HotkeyAdapter, HotkeyEvent, Shared, StartupTx};` 拆为：

```rust
use super::shared::{
    install_error, reset_shared_held_state, send_or_log, start_listener_thread,
    update_shared_binding, update_shared_modifier_shortcuts, Shared, StartupTx,
};
use super::{HotkeyAdapter, HotkeyEvent};
```

- [ ] **Step 4: 验证编译与测试**

```bash
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml hotkey
```

预期：编译通过，无新增警告；测试用例数与 Task 1 基线一致（共享状态测试现在位于 `shared::tests`）。

- [ ] **Step 5: 提交**

```bash
git add src-tauri/src/hotkey/shared.rs src-tauri/src/hotkey/mod.rs
git commit -m "refactor(hotkey): extract shared state and listener bootstrap to shared.rs"
```

---

### Task 3: 提取 macos.rs —— macOS CGEventTap 实现

**目的**：将 macOS 平台实现从 `mod.rs` 内联的 `#[cfg(target_os="macos")] mod platform { ... }` 抽离为独立 `macos.rs`。

**文件：**

- 创建：`src-tauri/src/hotkey/macos.rs`
- 修改：`src-tauri/src/hotkey/mod.rs`

**内容迁移：**

将 `mod.rs` 中 `#[cfg(target_os = "macos")] mod platform { ... }` 整块（原 278-744 行内容）去掉外层 `mod platform { }` 包裹，迁入 `src-tauri/src/hotkey/macos.rs`，并：

- 添加模块文档 `//! macOS global hotkey listener via CGEventTap ...`。
- `pub(super) fn start_adapter(...) -> Result<Box<dyn HotkeyAdapter>, HotkeyInstallError>`（由原 `pub fn` 改 `pub(super)`，仅供 `mod.rs` 平台分发调用）。
- 其余项（`MacShutdownHandles`、`MacHotkeyAdapter`、FFI 类型/常量/extern 块、`CallbackContext`、`run_listen_loop`、`tap_callback`、`handle_flags_changed`、`handle_optional_modifier_trigger`、`handle_key_down`、`trigger_to_keycode`、`trigger_to_flag_mask`、`#[cfg(test)] mod tests`）保持私有（文件内可见）。
- 修正引用：`use super::shared::{...}` + `use super::{HotkeyAdapter, HotkeyEvent};`（同 Task 2 Step 3 形态）。

**mod.rs 调整：**

- 删除 `#[cfg(target_os = "macos")] mod platform { ... }` 整块。
- 顶部模块声明区改为：

```rust
mod shared;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "windows")]
mod windows;

#[cfg(target_os = "macos")]
use macos as platform;
#[cfg(target_os = "windows")]
use windows as platform;
```

（`mod windows;` 与 `use windows as platform;` 在本任务先以注释或直接写入均可；为避免 Task 4 时再改一次，本任务仅写入 macos 相关声明，windows 相关声明留待 Task 4。实际操作：本任务写入 `#[cfg(target_os="macos")] mod macos;` 与 `#[cfg(target_os="macos")] use macos as platform;`，保留原 windows `mod platform` 块不动。）

**注意**：本任务期间 `mod.rs` 同时存在 `#[cfg(target_os="macos")] use macos as platform;` 与 `#[cfg(target_os="windows")] mod platform { ... }`，两者因 `cfg` 互斥不冲突。

- `HotkeyMonitor::start` 中 `platform::start_adapter(binding, tx)?` 调用不变（macos 上 `platform` 别名指向 `macos`）。

**步骤：**

- [ ] **Step 1: 创建 macos.rs**

迁入 macOS 平台实现，去 `mod platform` 包裹，加模块文档，`start_adapter` 改 `pub(super)`，修正 `use` 路径为 `super::shared::{...}` + `super::{HotkeyAdapter, HotkeyEvent}`。

- [ ] **Step 2: 从 mod.rs 删除 macos platform 块并加别名**

删除 `mod.rs` 中 `#[cfg(target_os = "macos")] mod platform { ... }`，新增 `#[cfg(target_os = "macos")] mod macos;` 与 `#[cfg(target_os = "macos")] use macos as platform;`。

- [ ] **Step 3: 验证编译与测试（macOS）**

```bash
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml hotkey
```

预期：编译通过；macOS 平台测试（`macos::tests`）与共享状态测试通过，用例数与基线一致。

> **Windows 验证说明**：`macos.rs` 在 Windows 上因 `#[cfg(target_os="macos")]` 不编译，无需在 Windows 验证；Windows CI 会单独跑 `windows.rs`（Task 4 后）。

- [ ] **Step 4: 提交**

```bash
git add src-tauri/src/hotkey/macos.rs src-tauri/src/hotkey/mod.rs
git commit -m "refactor(hotkey): extract macOS CGEventTap implementation to macos.rs"
```

---

### Task 4: 提取 windows.rs —— Windows 低层键盘 hook 实现

**目的**：将 Windows 平台实现抽离为独立 `windows.rs`，完成模块化拆分。

**文件：**

- 创建：`src-tauri/src/hotkey/windows.rs`
- 修改：`src-tauri/src/hotkey/mod.rs`

**内容迁移：**

将 `mod.rs` 中 `#[cfg(target_os = "windows")] mod platform { ... }` 整块（原 748-1197 行内容）去掉外层包裹，迁入 `src-tauri/src/hotkey/windows.rs`，并：

- 添加模块文档 `//! Windows global hotkey listener via WH_KEYBOARD_LL ...`。
- `pub(super) fn start_adapter(...)`（由 `pub fn` 改 `pub(super)`）。
- 其余项（`WindowsHotkeyAdapter`、`CallbackContext`、`HOOK_CONTEXT`、`run_listen_loop`、`low_level_keyboard_proc`、`callback_context`、`dispatch_keyboard_event`、`handle_optional_modifier_trigger`、`trigger_to_vk_code`、`accept_injected_events`、常量、`#[cfg(test)] mod tests`）保持私有。
- 修正引用：`use super::shared::{...}` + `use super::{HotkeyAdapter, HotkeyEvent};`。

**mod.rs 调整：**

- 删除 `#[cfg(target_os = "windows")] mod platform { ... }` 整块。
- 新增 `#[cfg(target_os = "windows")] mod windows;` 与 `#[cfg(target_os = "windows")] use windows as platform;`。
- 至此 `mod.rs` 顶部模块声明区最终形态：

```rust
mod shared;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "windows")]
mod windows;

#[cfg(target_os = "macos")]
use macos as platform;
#[cfg(target_os = "windows")]
use windows as platform;
```

**步骤：**

- [ ] **Step 1: 创建 windows.rs**

迁入 Windows 平台实现，去 `mod platform` 包裹，加模块文档，`start_adapter` 改 `pub(super)`，修正 `use` 路径。

- [ ] **Step 2: 从 mod.rs 删除 windows platform 块并加别名**

删除 `mod.rs` 中 `#[cfg(target_os = "windows")] mod platform { ... }`，新增 `#[cfg(target_os = "windows")] mod windows;` 与 `#[cfg(target_os = "windows")] use windows as platform;`。

- [ ] **Step 3: 验证编译（macOS）**

```bash
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml hotkey
```

预期：macOS 上编译通过（`windows.rs` 因 cfg 不编译），macOS 测试用例数与基线一致。

> **Windows 验证说明**：`windows.rs` 的编译与测试需在 Windows 平台执行 `cargo test --manifest-path src-tauri/Cargo.toml hotkey`，确认 `windows::tests` 全部通过。macOS 无法编译验证 Windows 代码——此为重构前既有限制，非本次引入。

- [ ] **Step 4: 提交**

```bash
git add src-tauri/src/hotkey/windows.rs src-tauri/src/hotkey/mod.rs
git commit -m "refactor(hotkey): extract Windows low-level keyboard hook to windows.rs"
```

---

### Task 5: 补充边界测试并运行完整测试套件

**目的**：在保持原有测试全部迁移的基础上，为 `shared.rs` 纯函数补充少量边界测试以满足覆盖率要求，并运行完整测试验证模块间协作。

**文件：**

- 修改：`src-tauri/src/hotkey/shared.rs`（新增边界测试）

**新增测试（仅针对纯函数，不引入新逻辑假设）：**

- `update_shared_binding_ignores_unchanged_binding_keeps_held_latch`：验证当传入与当前完全相同的 binding 时，`trigger_held` 不被重置（覆盖原 232-238 行的早返回分支）。
- `update_shared_modifier_shortcuts_clears_existing_triggers`：验证从 `Some` 传 `None` 能正确清空 `qa_trigger` / `translation_trigger`。
- `reset_shared_held_state_is_idempotent`：连续调用两次 `reset_shared_held_state`，所有 latch 仍为 false。

**步骤：**

- [ ] **Step 1: 编写并运行新增边界测试**

在 `shared.rs` 的 `#[cfg(test)] mod tests` 中追加上述三个测试。

```bash
cargo test --manifest-path src-tauri/Cargo.toml hotkey::shared
```

预期：新增测试通过。

- [ ] **Step 2: 运行完整 Rust 测试**

```bash
cargo test --manifest-path src-tauri/Cargo.toml
```

预期：全部通过，无回归。

- [ ] **Step 3: 检查编译警告**

```bash
cargo check --manifest-path src-tauri/Cargo.toml 2>&1 | grep -i warning
```

预期：无新增警告（相对重构前）。

- [ ] **Step 4: 平台差异检查**

```bash
npm run platform:compare
```

预期：无新增平台差异（macOS/Windows 拆分对称）。

- [ ] **Step 5: 提交**

```bash
git add src-tauri/src/hotkey/shared.rs
git commit -m "test(hotkey): add boundary tests for shared state helpers"
```

---

### Task 6: 最终质量验证与对比报告

**目的**：执行最终全量验证，确认重构满足全部交付标准。

**步骤：**

- [ ] **Step 1: 全量测试**

```bash
cargo test --manifest-path src-tauri/Cargo.toml
npm run test
```

预期：Rust 与前端测试全部通过。

- [ ] **Step 2: 确认调用方零改动**

```bash
git diff HEAD~5 -- src-tauri/src/coordinator.rs src-tauri/src/coordinator/hotkey_supervisors.rs src-tauri/src/lib.rs
```

预期：这些文件无改动（`pub mod hotkey;` 路径不变）。

- [ ] **Step 3: 确认原 hotkey.rs 已删除**

```bash
ls src-tauri/src/hotkey.rs 2>&1 | grep -i "no such file"
ls src-tauri/src/hotkey/
```

预期：`hotkey.rs` 不存在；`hotkey/` 含 `mod.rs shared.rs macos.rs windows.rs`。

- [ ] **Step 4: 生成对比报告**

向用户输出重构前后对比（见本计划「重构前后对比分析」章节），包含：文件结构、行数、职责映射、API 兼容性、性能声明。

> **性能声明**：本次重构为纯文件移动 + `use` 路径调整，未引入新的运行时分配、间接调用或抽象层；编译产物行为与重构前等价，性能无变化，无需单独性能基准。

- [ ] **Step 5: 最终提交（如有遗留改动）**

```bash
git add -A
git commit -m "chore(hotkey): verify modular refactor with full test suite"
```

---

## 风险与回滚

- **API 兼容性风险**：通过 `mod.rs` 直接定义 `HotkeyEvent`/`HotkeyAdapter`/`HotkeyMonitor` 与 `use ... as platform` 别名，保持 `crate::hotkey::{HotkeyEvent, HotkeyMonitor}` 路径不变；每步 `cargo check` 可即时发现缺失导出。
- **可见性变更风险**：`shared` 项由文件私有改为 `pub(super)`，仅扩大到 `hotkey` 模块树内部可见，不外泄到 crate，行为不变。
- **行为变更风险**：本次重构仅做物理文件移动、`use` 路径调整与可见性收窄，不修改任何业务逻辑、判断条件、默认值或 FFI 调用。
- **平台验证风险**：macOS 上无法编译验证 `windows.rs`，需 Windows CI 兜底——此为重构前既有限制。
- **回滚**：每个 Task 均有独立提交，任一阶段失败可 `git revert <commit>` 回退。

## 成功标准

1. `src-tauri/src/hotkey.rs` 被删除，功能完整迁移到 `src/hotkey/{mod,shared,macos,windows}.rs`。
2. 所有 `cargo test` 通过，测试用例数 ≥ 重构前基线。
3. `coordinator.rs`、`coordinator/hotkey_supervisors.rs`、`lib.rs` 等调用方零改动。
4. 无新增编译警告。
5. `npm run platform:compare` 无新增平台差异。
6. 每个拆分步骤形成独立 conventional commit。
