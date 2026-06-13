# 重构计划：Insert Coordinator 状态机

> 参考：PressInsert `coordinator/` 模式
> 目标：将分散在 `commands.rs` 和 `pi_trigger/insert/mod.rs` 中的插入流程
> 统一到一个显式状态机 Coordinator 中

---

## 一、现状分析

### 当前架构问题

1. **两条插入路径各自编排**：
   - Main Window 路径：`commands.rs::copy_and_paste_content()` 内联 ~80 行流程
   - Direct Insert 路径：`pi_trigger/insert/mod.rs::execute_trigger_job()` 内联 ~60 行流程
   - 两者共享 `execute_insert_sequence()` 但前置/后置逻辑各写一套

2. **状态隐式追踪**：
   - `ShortcutGlobalState` 用 3 个 `Mutex<Option<...>>` 字段追踪状态
   - 没有显式的阶段枚举（SessionPhase）
   - 窗口可见性、会话状态、焦点信息散落在不同 Mutex 中

3. **错误恢复不统一**：
   - Main Window：`InsertSessionGuard` RAII 自动清理
   - Direct Insert：手动 backspace 清理 + 手动 emit 事件
   - 两者的 clipboard watcher resume 时机不同

4. **可测试性差**：
   - 流程逻辑与 Tauri AppHandle / 窗口操作耦合
   - 无法在不启动 Tauri 的情况下测试插入流程的状态转换

### 已有的良好模块化

这些模块设计良好，重构时**保留不动**：

| 模块                        | 职责                         | 状态    |
| --------------------------- | ---------------------------- | ------- |
| `shortcut/insert_step.rs`   | 纯函数：规划 InsertStep 序列 | ✅ 保留 |
| `shortcut/clipboard_ops.rs` | 剪贴板读写 + 等待就绪        | ✅ 保留 |
| `shortcut/paste.rs`         | 平台粘贴模拟                 | ✅ 保留 |
| `shortcut/focus_restore.rs` | 焦点恢复计划构建             | ✅ 保留 |
| `shortcut/foreground/`      | 前台窗口信息获取             | ✅ 保留 |
| `insert_types.rs`           | 共享类型                     | ✅ 保留 |

---

## 二、工程原则

本次重构必须遵守以下原则。它们不是装饰——每条都对应一个具体的失败模式。

### 2.1 KISS（Keep It Simple, Stupid）

> 如果你写 200 行而它本可以是 50 行，重写它。

- Coordinator 的每个方法只做一件事。`execute_main_window_insert()` 如果超过 50 行，说明它应该被拆分。
- 不引入泛型、trait 对象或动态分发来"为将来做准备"。当前只有一种插入流程，不需要 Strategy 模式。
- 阶段枚举用具体的 variant 名（`PreparingClipboard`），不用抽象的 `Step1`/`Step2`。

### 2.2 高内聚、低耦合

- **内聚**：`insert_coordinator/` 模块内的所有类型和函数都服务于「协调插入流程」这一个职责。不要把剪贴板操作、窗口管理、数据库查询塞进 Coordinator。
- **耦合**：Coordinator 通过函数参数接收依赖（`&AppHandle`、`&InsertPart`），不持有全局单例引用。现有的 `shortcut/clipboard_ops.rs`、`shortcut/paste.rs` 等模块保持独立——Coordinator 调用它们，但不修改它们的内部状态。

### 2.3 单一职责原则（SRP）

| 模块                        | 职责                     | 不该做的事                             |
| --------------------------- | ------------------------ | -------------------------------------- |
| `insert_coordinator/mod.rs` | 状态追踪 + 阶段转换      | 不包含剪贴板读写、窗口操作、数据库查询 |
| `insert_session.rs`         | 会话类型定义 + 冲突检测  | 不包含阶段追踪、流程编排               |
| `shortcut/commands.rs`      | Tauri IPC 命令入口       | 不包含业务逻辑（委托给 Coordinator）   |
| `shortcut/insert_flow.rs`   | 流程编排（调用各子模块） | 不包含状态管理                         |

### 2.4 渐进式迁移（Strangler Fig Pattern）

> 不要试图一步到位重写所有代码。

- 第一阶段（已完成）：建立 Coordinator 骨架 + 保持现有代码编译通过
- 第二阶段：在现有函数中添加阶段追踪调用（不改变控制流）
- 第三阶段：将流程逻辑逐步提取到 Coordinator 方法中
- 第四阶段：移除旧代码路径

每个阶段结束后，所有测试必须通过。如果某个阶段引入了 regression，立即回退。

### 2.5 向后兼容

- `ShortcutGlobalState` 作为 Tauri `State<>` 注入的类型不能改变（前端 IPC 契约）
- `#[tauri::command]` 函数签名不能改变（前端调用方不变）
- `InsertSessionGuard` 的 RAII 语义不能改变（Drop 必须清理资源）

通过 newtype + `Deref` 实现透明迁移，而不是破坏性重命名。

### 2.6 可测试性优先

> 如果一个函数不能在不启动 Tauri 的情况下测试，说明它的职责不清晰。

- Coordinator 的状态转换必须是纯逻辑（不依赖 AppHandle、不触发系统调用）
- 现有的 13 个 coordinator 测试运行时间 < 1ms，不依赖任何外部资源
- 未来添加的 Coordinator 方法也应该保持这个标准

### 2.7 RAII 与确定性资源管理

- 系统资源（剪贴板监控暂停、插入会话锁）必须通过 RAII guard 管理
- `Drop` 实现中只做清理，不做可能失败的操作（如网络请求）
- 错误恢复路径必须经过测试——`cancel()` 和 `error()` 方法必须将状态重置到 `Idle`

### 2.8 文档即代码

- 每个阶段转换都关联具体的调用点（`commands.rs:XXX`）
- 复杂的设计决策必须注释「为什么」而非「是什么」
- 重构计划文档（本文档）随代码同步更新——完成一个步骤就标记一个 ✅

---

## 三、目标架构

### 3.1 InsertPhase 状态枚举

```rust
/// 插入流程的显式阶段。
///
/// 状态转换：
/// Idle → PreparingClipboard → WaitingClipboardReady → PreparingFocus
/// → Inserting → Restoring → Idle
///
/// 任意阶段可 → Cancelled → Idle
/// 任意阶段可 → Error → Idle
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum InsertPhase {
    /// 空闲，无正在进行的插入
    Idle,
    /// 正在准备剪贴板内容（写入系统剪贴板）
    PreparingClipboard,
    /// 等待剪贴板内容就绪（轮询确认）
    WaitingClipboardReady,
    /// 正在准备焦点（隐藏主窗口、等待目标窗口获得焦点）
    PreparingFocus,
    /// 正在执行插入（模拟粘贴 / 流式输入）
    Inserting,
    /// 正在恢复状态（恢复窗口、恢复剪贴板监控）
    Restoring,
    /// 已取消
    Cancelled,
    /// 出错
    Error,
}
```

### 3.2 InsertCoordinator 结构体

```rust
/// 插入流程协调器。
///
/// 职责：
/// 1. 维护显式的 InsertPhase 状态
/// 2. 驱动插入流程的每个阶段转换
/// 3. 统一错误恢复逻辑
/// 4. 发射状态事件到前端
/// 5. 记录阶段计时
pub(crate) struct InsertCoordinator {
    phase: Mutex<InsertPhase>,
    session: Mutex<Option<InsertSession>>,
    previous_window: Mutex<Option<ForegroundWindowInfo>>,
    is_window_visible: Mutex<bool>,
    owner: Mutex<Option<InsertSessionOwner>>,
}
```

### 3.3 子模块拆分（参照 PressInsert coordinator/ 模式）

```
insert_coordinator/
├── mod.rs                  # InsertCoordinator 结构体 + 公共接口
├── clipboard_stage.rs      # 剪贴板写入 + 等待就绪
├── focus_stage.rs          # 窗口隐藏 + 焦点准备
├── insert_stage.rs         # 粘贴模拟 / 流式插入
├── restore_stage.rs        # 窗口恢复 + 剪贴板监控恢复
├── error_recovery.rs       # 统一错误恢复逻辑
└── tests.rs                # 状态转换测试
```

---

## 四、实施步骤

### Step 1: 创建 InsertPhase 枚举和 InsertCoordinator 骨架 ✅

**目标**：建立新的 `insert_coordinator/` 模块，定义状态枚举和结构体。

**文件变更**：

- ✅ 新建 `src-tauri/src/insert_coordinator/mod.rs` — `InsertPhase` 枚举 + `InsertCoordinator` 结构体 + `ShortcutGlobalState` newtype wrapper
- ✅ 新建 `src-tauri/src/insert_coordinator/tests.rs` — 13 个单元测试

**验证**：`cargo check` 通过，13 个 coordinator 测试全部通过。

---

### Step 2: 迁移 InsertSession 逻辑到 Coordinator ✅

**目标**：将 `insert_session.rs` 中的会话管理逻辑迁移到 Coordinator。

**文件变更**：

- ✅ `insert_coordinator/mod.rs` — 实现 `begin_session()` / `clear_session()` / `ensure_session_available()` / `prepare_direct_insert_session()` 等方法
- ✅ `insert_session.rs` — 移除 `ShortcutGlobalState` struct（改为 re-export from coordinator），保留类型定义，函数签名改为 `&InsertCoordinator`
- ✅ `lib.rs` — 新增 `pub mod insert_coordinator;`

**关键设计**：

- `ShortcutGlobalState` 是 `InsertCoordinator` 的 newtype wrapper，通过 `Deref` 透明委托
- 现有 Tauri 命令通过 `State<'_, ShortcutGlobalState>` 注入，Deref coercion 自动适配 `&InsertCoordinator`
- `InsertSessionGuard` 存储 `&'a InsertCoordinator`

**验证**：所有现有测试通过（包括 insert_session、insert_flow、pi_trigger 测试）。

---

### Step 3: 将 Main Window 插入流程迁移到 Coordinator ✅ (阶段追踪已接入)

**目标**：将 `commands.rs::copy_and_paste_content()` 的内联逻辑拆分为 Coordinator 的阶段方法。

**已完成**：在 `commands.rs` 的 `copy_and_paste_content` 和 `combo_perform_insert` 中添加了 `InsertPhase` 阶段追踪调用：

- `begin_clipboard_prepare()` → 开始时
- `begin_clipboard_wait()` → 剪贴板写入后
- `begin_focus_prepare()` → 焦点准备前
- `begin_inserting()` → 粘贴模拟前
- `begin_restoring()` → 窗口恢复前
- `reset_to_idle()` → 完成后

**文件变更**：

- `insert_coordinator/clipboard_stage.rs` — 从 `commands.rs` 提取剪贴板操作
- `insert_coordinator/focus_stage.rs` — 从 `commands.rs` 提取窗口隐藏+焦点准备
- `insert_coordinator/insert_stage.rs` — 调用已有的 `execute_insert_sequence()`
- `insert_coordinator/restore_stage.rs` — 从 `commands.rs` 提取窗口恢复逻辑
- `commands.rs::copy_and_paste_content()` — 简化为调用 Coordinator 的驱动方法

**重构前后对比**：

```rust
// Before: commands.rs 内联 ~80 行
#[tauri::command]
pub async fn copy_and_paste_content(...) -> Result<CopyPasteResult, String> {
    ensure_insert_session_available(...)?;
    let _pause_guard = ClipboardMonitoringPauseGuard::pause(...)?;
    let snapshot = previous_window_snapshot(...)?;
    let _guard = begin_main_window_insert_guard(...)?;
    let content = get_content(...)?;
    let part = prepare_insert_part_from_content(...)?;
    copy_insert_part_to_clipboard_with_mode(...)?;
    wait_for_insert_part_clipboard_ready(...)?;
    let (window_session, _) = prepare_main_window_insert(...)?;
    simulate_paste_internal(...)?;
    window_session.restore_if_needed(...)?;
    Ok(result)
}

// After: commands.rs 调用 Coordinator
#[tauri::command]
pub async fn copy_and_paste_content(...) -> Result<CopyPasteResult, String> {
    let coordinator = get_coordinator(&app_handle)?;
    coordinator.execute_main_window_insert(content_id, template_values, &app_handle).await
}
```

**验证**：

- Main Window 插入功能正常
- 单内容插入、多内容 Combo 插入、模板变量插入均通过
- `shortcut/tests.rs` 现有测试通过

---

### Step 4: 将 Direct Insert 流程迁移到 Coordinator ✅

**目标**：将 `pi_trigger/insert/mod.rs::execute_trigger_job()` 的逻辑迁移到 Coordinator。

**已完成**：在 `execute_trigger_job` 中添加了完整的 InsertPhase 阶段追踪调用：

- `begin_clipboard_prepare()` → session guard 创建后
- `begin_clipboard_wait()` → clipboard monitoring pause 后
- `begin_focus_prepare()` → macOS focus restore 前
- `begin_inserting()` → simulate_backspace 前
- `begin_restoring()` → execute_insert_sequence 后
- `reset_to_idle()` → 成功路径末尾
- `error(detail)` → 所有错误路径（validate_focus、lookup、template、build parts、backspace、paste）

**文件变更**：

- `pi_trigger/insert/mod.rs` — 添加阶段追踪 + 错误恢复调用，`?` 运算符改为显式 match + `coordinator.error()`

---

### Step 5: 统一错误恢复 ✅

**目标**：将两条路径的错误恢复逻辑统一到 Coordinator。

**已完成**：两条插入路径（Main Window + Direct Insert）的错误恢复已统一：

- `commands.rs`：通过 `track_err!` 宏在所有 `?` 错误路径调用 `coordinator.error()`，
  成功路径末尾调用 `coordinator.reset_to_idle()`
- `pi_trigger/insert/mod.rs`：所有错误路径显式调用 `coordinator.error()` 后返回 `Err`
- RAII guards (`InsertSessionGuard`, `ClipboardMonitoringPauseGuard`) 继续负责资源清理
- Coordinator 的 `error()` 方法负责状态重置（Error → Idle）

**设计决策**：不需要独立的 `error_recovery.rs` 子模块——错误恢复逻辑足够简单，
`coordinator.error(detail)` + RAII guards 已覆盖所有场景。

---

### Step 6: 添加阶段事件发射 ✅

**目标**：在每个阶段转换时发射 Tauri 事件，前端可订阅用于调试/UX。

**已完成**：

- ✅ `InsertPhaseEvent` 结构体已定义（含 Serialize/Deserialize）
- ✅ `InsertPhase` 枚举已实现 Serialize/Deserialize
- ✅ `set_phase()` 方法已实现日志输出（`tracing::debug!`）
- ✅ `InsertCoordinator` 新增 `app_handle: Mutex<Option<tauri::AppHandle>>` 字段
- ✅ `set_app_handle()` 方法供 app 初始化时调用
- ✅ `set_phase()` 在 tracing 日志后调用 `handle.emit("insert_coordinator:phase_changed", &event)`
- ✅ `main.rs` 在 `.manage()` 后调用 `coord_state.set_app_handle(app.handle().clone())`

**事件格式**：`insert_coordinator:phase_changed`，payload 为 `InsertPhaseEvent { phase, owner, elapsed_ms, detail }`

---

### Step 7: 添加状态转换测试 ✅

**目标**：为 Coordinator 的状态转换编写全面的单元测试。

**文件变更**：

- `insert_coordinator/tests.rs`

**测试矩阵**：

| 测试用例                               | 说明                                                              |
| -------------------------------------- | ----------------------------------------------------------------- |
| `happy_path_main_window`               | Idle → Preparing → Waiting → Focus → Inserting → Restoring → Idle |
| `happy_path_direct_insert`             | 同上，owner = DirectInsert                                        |
| `cancel_during_preparing`              | PreparingClipboard 阶段取消                                       |
| `error_during_insert`                  | Inserting 阶段出错 → Error → Idle                                 |
| `conflict_main_window_while_direct`    | Direct Insert 活跃时请求 Main Window → 报错                       |
| `direct_insert_forces_main_window_end` | Main Window 活跃时 Direct Insert → 强制结束 Main Window           |
| `clipboard_write_failure_recovery`     | 剪贴板写入失败后状态正确清理                                      |
| `focus_timeout_recovery`               | 焦点等待超时后状态正确清理                                        |

**验证**：`cargo test insert_coordinator` 全部通过。

---

### Step 8: 清理旧代码 ✅

**目标**：移除被 Coordinator 替代的旧代码。

**文件变更**：

- ✅ `insert_session.rs` — `ShortcutGlobalState` 已移除（改为 re-export from coordinator），
  保留类型定义（`ForegroundWindowInfo`、`InsertTargetIdentity` 等）
- ✅ `commands.rs` — 阶段追踪已接入，错误恢复通过 `track_err!` 宏统一
- ✅ `pi_trigger/insert/mod.rs` — 已接入 Coordinator 阶段追踪 + 错误恢复
- ✅ `main.rs` — 新增 `set_app_handle()` 初始化调用
- ✅ `insert_coordinator/mod.rs` — `#[cfg(test)]` 修复、`Default` 实现、dead_code 允许注解

**验证**：

- ✅ `cargo test` 全部通过（702 个测试）
- ✅ `cargo clippy` 在变更文件中无警告
- ⏳ 手动测试待执行

---

## 五、文件变更总览

### 新建文件

| 文件                                           | 说明                                                           |
| ---------------------------------------------- | -------------------------------------------------------------- |
| `src-tauri/src/insert_coordinator/mod.rs` ✅   | Coordinator 结构体 + InsertPhase + ShortcutGlobalState wrapper |
| `src-tauri/src/insert_coordinator/tests.rs` ✅ | 13 个状态转换单元测试                                          |

### 修改文件

| 文件                                        | 变更                                                                        |
| ------------------------------------------- | --------------------------------------------------------------------------- |
| `src-tauri/src/lib.rs` ✅                   | 新增 `pub mod insert_coordinator;`                                          |
| `src-tauri/src/insert_session.rs` ✅        | 移除 ShortcutGlobalState（改为 re-export），函数签名改为 &InsertCoordinator |
| `src-tauri/src/shortcut/commands.rs` ✅     | 添加 InsertPhase 阶段追踪 + `track_err!` 错误恢复                           |
| `src-tauri/src/pi_trigger/insert/mod.rs` ✅ | 添加阶段追踪 + 错误恢复调用                                                 |
| `src-tauri/src/main.rs` ✅                  | 新增 `set_app_handle()` 初始化                                              |

### 不变文件

| 文件                                      | 原因                             |
| ----------------------------------------- | -------------------------------- |
| `src-tauri/src/shortcut/insert_step.rs`   | 纯函数，已是良好模块             |
| `src-tauri/src/shortcut/clipboard_ops.rs` | 剪贴板操作，已是良好模块         |
| `src-tauri/src/shortcut/paste.rs`         | 粘贴模拟，已是良好模块           |
| `src-tauri/src/shortcut/focus_restore.rs` | 焦点恢复计划，已是良好模块       |
| `src-tauri/src/shortcut/foreground/`      | 前台窗口信息，已是良好模块       |
| `src-tauri/src/insert_types.rs`           | 共享类型，已是良好模块           |
| 前端所有文件                              | Tauri 命令签名不变，前端无需改动 |

---

## 六、风险与缓解

| 风险                            | 影响           | 缓解措施                                                   |
| ------------------------------- | -------------- | ---------------------------------------------------------- |
| 状态转换遗漏导致流程卡死        | 插入功能不可用 | Step 7 全面测试 + 超时自动回 Idle                          |
| Tauri manage() 注册变更影响前端 | IPC 调用失败   | 保持 ShortcutGlobalState 公共 API 不变                     |
| RAII guard 语义变化             | 资源泄漏       | 保留 InsertSessionGuard + ClipboardPauseGuard 的 RAII 行为 |
| 平台差异（macOS/Windows/Linux） | 某平台插入失败 | 每个平台独立测试 + 保留现有 fallback 逻辑                  |
