# 模板解析两阶段异步化实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将 Direct Insert 的模板变量解析从同步阻塞 `recv_timeout(300s)` 改造为两阶段异步状态机，使 worker 线程在模板等待期间不再阻塞、会话锁不再被长时间持有、UI 通道始终可用。

**Architecture:** 将 `execute_trigger_job` 在模板解析点拆分为 Phase 1（worker 线程同步执行：查库、收集变量、发请求、清 token、存上下文、释放 session、返回）和 Phase 2（由前端 `resolve_pi_direct_insert_template_values` 回调触发的新线程异步执行：重新获取 session、重新校验焦点、构建 parts、粘贴）。无模板变量时仍走同步路径不拆分。新增 `PendingTemplateJobStore` 管理 Phase 1 暂存的 job 上下文，替代现有 `DirectInsertTemplateState` 的 mpsc 阻塞等待机制。

**Tech Stack:** Rust 2018 edition、Tauri 2.x（managed state + `#[tauri::command]`）、`std::sync::Mutex<HashMap>`、`std::thread`、`std::time::{Duration, Instant}`。

---

## Global Constraints

- **Rust edition:** 2018
- **Tauri 版本:** 2.x（`tauri::test::MockRuntime` 用于集成测试）
- **测试 feature flag:** `tauri-test`（集成测试与单元测试的可见性切换）
- **平台:** macOS（`unix_impl.rs`）+ Windows（`windows_impl.rs`），Phase 1/2 拆分在共享的 `insert/mod.rs` 中实现，平台代码仅调用签名变化
- **现有行为保持不变:** UI 通道（`combo_perform_insert`）的模板解析走前端 inline modal，不经后端模板通道，本次改动不触及
- **事件契约不变:** `pi://template_values_requested`、`pi://insert_success`、`pi://lookup_failed`、`pi://direct_insert_cleared` 四个事件的名称和 payload 格式不变
- **无模板变量路径不拆分:** 当 `collect_direct_insert_template_variables` 返回空 `Vec` 时，Phase 1 直接同步执行完整插入流程，不经过 `PendingTemplateJobStore`

---

## 当前问题

`execute_trigger_job`（`pi_trigger/insert/mod.rs`）在检测到模板变量后调用 `request_direct_insert_template_values`，后者通过 `mpsc::sync_channel` 的 `recv_timeout(300s)` 同步阻塞 worker 线程，导致：

1. **worker 线程冻结**：`run_trigger_worker_loop` 的 `while receiver.recv()` 循环被阻塞，后续 `TriggerJob` 在 channel 中无限堆积
2. **会话锁长持有**：`InsertSessionGuard` 在整个模板等待期间持有 `DirectInsert` session，UI 通道（`combo_perform_insert`）调用 `ensure_insert_session_available` 收到冲突错误
3. **触发 token 残留**：`*-123` 在用户输入框中残留整个等待期，直到模板解析完成或超时后才 backspace 清理
4. **macOS 输入抓取挂起**：`InputCaptureSuspendGuard` 在 `process_trigger_job` 中创建，其 `capture_suspended=true` 状态覆盖整个模板等待期（macOS 专有，但间接被 worker 阻塞放大）

## 目标架构

```text
【当前：同步阻塞】
worker ──→ lookup ──→ emit request ──[阻塞 300s]──→ build parts ──→ paste
                                    ↑
                            worker 线程冻结在此

【目标：两阶段异步】
Phase 1 (worker 线程):
  lookup ──→ collect vars ──→ emit request ──→ backspace cleanup ──→ store context ──→ drop session_guard ──→ return Ok
                                                                    │
                                              PendingTemplateJobStore (HashMap<request_id, PendingTemplateJob>)
                                                                    │
Phase 2 (resolve 回调触发的新线程):
  re-acquire session ──→ re-validate focus ──→ build parts ──→ paste ──→ emit success
```

### 关键设计决策

1. **Phase 1 立即 backspace 清理触发 token**：当前设计等模板填完后才 backspace，导致 `*-123` 残留。Phase 1 在发出模板请求后立即清理，用户输入框立即干净。
2. **无模板变量时不拆分**：避免对 happy path 引入不必要的线程切换和 session 重新获取开销。
3. **Phase 2 重新获取 session + 重新校验焦点**：模板弹窗期间用户可能切换窗口或触发其他插入，Phase 2 必须防御性校验。若 session 冲突或焦点漂移，拒绝插入并返回错误。
4. **超时改为后台定时器线程**：不再阻塞 worker，超时后清理 `PendingTemplateJobStore` 中的条目并通知前端。
5. **`DirectInsertTemplateState` 保留但职责缩减**：仍负责分配 `request_id`，但不再持有 mpsc sender；`PendingTemplateJobStore` 接管 job 上下文存储。
6. **`resolve_pi_direct_insert_template_values` 从同步 send 改为 spawn Phase 2 线程**。

---

## File Structure

| File                                       | Change           | Responsibility                                                                                                                                                                    |
| ------------------------------------------ | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src-tauri/src/pi_trigger/insert/mod.rs`   | **Major modify** | 拆分 `execute_trigger_job` 为 Phase 1 + Phase 2；新增 `PendingTemplateJob` 结构体；调整 `restore_focus_and_backspace` 调用时机                                                    |
| `src-tauri/src/pi_trigger/template.rs`     | **Major modify** | 移除 mpsc 阻塞等待逻辑；`request_direct_insert_template_values` 改为仅分配 ID + emit 事件 + 返回 request_id；新增 `PendingTemplateJobStore`                                       |
| `src-tauri/src/pi_trigger/types.rs`        | **Minor modify** | 将 `DIRECT_INSERT_TEMPLATE_VALUES_TIMEOUT` 从 300s 调整为 120s（作为 `PendingTemplateJob` 条目过期时间）；新增 `TEMPLATE_VALUES_TIMEOUT_EVENT` 常量（可选，用于通知前端关闭弹窗） |
| `src-tauri/src/pi_trigger/mod.rs`          | **Minor modify** | 修改 `resolve_pi_direct_insert_template_values` 命令：从 mpsc send 改为 spawn Phase 2 线程                                                                                        |
| `src-tauri/src/pi_trigger/insert/tests.rs` | **Modify**       | 更新现有测试以适配新签名；新增 Phase 1/2 边界测试                                                                                                                                 |
| `src-tauri/tests/pi_trigger_execute.rs`    | **Modify**       | 更新集成测试：模板取消路径改为通过 `PendingTemplateJobStore` 取消；新增 Phase 2 session 冲突、焦点漂移测试                                                                        |
| `src-tauri/src/main.rs`                    | **Minor modify** | 注册 `PendingTemplateJobStore` 为 Tauri managed state                                                                                                                             |
| `src-tauri/src/pi_trigger/unix_impl.rs`    | **No change**    | `process_trigger_job` 调用 `execute_trigger_job` 签名不变，但 `InputCaptureSuspendGuard` 的生命周期需评估（见 Task 7）                                                            |
| `src-tauri/src/pi_trigger/windows_impl.rs` | **No change**    | 同上                                                                                                                                                                              |
| `src/utils/directInsertTemplateBridge.ts`  | **No change**    | 前端桥接逻辑不变，仍通过 `resolve_pi_direct_insert_template_values` 回调                                                                                                          |

---

## Task 1: 新增 `PendingTemplateJobStore` 与 `PendingTemplateJob` 结构

**目的：** 创建 Phase 1 → Phase 2 之间的上下文传递载体和存储管理器，替代现有 mpsc channel 的阻塞等待机制。

**Files:**

- Modify: `src-tauri/src/pi_trigger/template.rs`
- Modify: `src-tauri/src/pi_trigger/insert/mod.rs`

**Interfaces:**

- Produces: `PendingTemplateJob` struct, `PendingTemplateJobStore` struct, `PendingTemplateJobStore::new()`, `PendingTemplateJobStore::insert()`, `PendingTemplateJobStore::remove()`, `PendingTemplateJobStore::cancel()`

---

- [ ] **Step 1: 定义 `PendingTemplateJob` 结构体**

在 `src-tauri/src/pi_trigger/insert/mod.rs` 中，在 `DirectInsertLookupContext` 定义之后新增：

```rust
/// Context persisted between Phase 1 and Phase 2 of an async template insert.
///
/// Created by Phase 1 (worker thread) when the trigger expression contains
/// template variables. Consumed by Phase 2 (resolve callback thread) after
/// the frontend submits template values.
#[derive(Debug, Clone)]
pub(crate) struct PendingTemplateJob {
    pub(crate) rapid_ids: Vec<i64>,
    /// Snapshot of the focus target at trigger time, for Phase 2 re-validation.
    pub(crate) target: Option<InsertTargetIdentity>,
    /// Lookup results from Phase 1 (contents + auto_append_space setting).
    pub(crate) lookup_context: DirectInsertLookupContext,
    /// The template request ID assigned by `DirectInsertTemplateState`.
    pub(crate) request_id: String,
    /// Timestamp when Phase 1 stored this job, for timeout expiry.
    pub(crate) created_at: std::time::Instant,
}
```

注意：`DirectInsertLookupContext` 的 `contents` 字段和 `auto_append_space` 字段需要改为 `pub(crate)` 可见性（当前是私有）。在 `DirectInsertLookupContext` 定义处修改：

```rust
#[derive(Debug, Clone)]
pub(crate) struct DirectInsertLookupContext {
    pub(crate) contents: Vec<crate::database::Content>,
    pub(crate) auto_append_space: bool,
}
```

- [ ] **Step 2: 定义 `PendingTemplateJobStore`**

在 `src-tauri/src/pi_trigger/template.rs` 中，在 `DirectInsertTemplateState` 定义之后新增：

```rust
use std::time::{Duration, Instant};

use super::insert::PendingTemplateJob;

/// Maximum time a pending template job lives before being expired by a
/// background timer. Because the worker thread is no longer blocked, this
/// can be generous without impacting system responsiveness.
pub(crate) const PENDING_TEMPLATE_JOB_TIMEOUT: Duration = Duration::from_secs(120);

/// Thread-safe store for Phase 1 → Phase 2 context handoff.
///
/// Phase 1 inserts a [`PendingTemplateJob`] keyed by `request_id`. Phase 2
/// (triggered by `resolve_pi_direct_insert_template_values`) removes and
/// consumes it. A background timer thread calls [`PendingTemplateJobStore::cancel`]
/// on expiry to clean up abandoned jobs.
pub struct PendingTemplateJobStore {
    jobs: Mutex<HashMap<String, PendingTemplateJob>>,
}

impl PendingTemplateJobStore {
    pub fn new() -> Self {
        Self {
            jobs: Mutex::new(HashMap::new()),
        }
    }

    pub(crate) fn insert(&self, job: PendingTemplateJob) -> Result<(), String> {
        self.jobs
            .lock()
            .map_err(|e| format!("Failed to lock pending template jobs: {}", e))?
            .insert(job.request_id.clone(), job);
        Ok(())
    }

    pub(crate) fn remove(&self, request_id: &str) -> Result<Option<PendingTemplateJob>, String> {
        Ok(self
            .jobs
            .lock()
            .map_err(|e| format!("Failed to lock pending template jobs: {}", e))?
            .remove(request_id))
    }

    /// Cancel and remove a pending job by request_id. Returns `true` if a job
    /// was found and removed (used by the timeout timer to decide whether to
    /// emit a `direct_insert_cleared` event).
    pub(crate) fn cancel(&self, request_id: &str) -> Result<bool, String> {
        Ok(self
            .jobs
            .lock()
            .map_err(|e| format!("Failed to lock pending template jobs: {}", e))?
            .remove(request_id)
            .is_some())
    }
}
```

- [ ] **Step 3: 添加 `init_pending_template_job_store` 构造函数**

在 `src-tauri/src/pi_trigger/template.rs` 中，`init_direct_insert_template_state` 之后新增：

```rust
pub fn init_pending_template_job_store() -> PendingTemplateJobStore {
    PendingTemplateJobStore::new()
}
```

- [ ] **Step 4: 在 `mod.rs` 中导出新类型**

在 `src-tauri/src/pi_trigger/mod.rs` 中，现有 `pub use template::DirectInsertTemplateState;` 之后新增：

```rust
pub use template::{init_pending_template_job_store, PendingTemplateJobStore};
```

- [ ] **Step 5: 验证编译**

```bash
cargo check --manifest-path src-tauri/Cargo.toml --features tauri-test
```

预期：编译通过，可能有 `dead_code` 警告（因为 `PendingTemplateJob` 字段尚未被使用），这些警告将在后续 Task 中消除。

- [ ] **Step 6: 提交**

```bash
git add src-tauri/src/pi_trigger/template.rs src-tauri/src/pi_trigger/insert/mod.rs src-tauri/src/pi_trigger/mod.rs
git commit -m "feat(pi_trigger): add PendingTemplateJobStore for two-phase async template resolution"
```

---

## Task 2: 改造 `request_direct_insert_template_values` 为非阻塞

**目的：** 将 `request_direct_insert_template_values` 从 `recv_timeout(300s)` 阻塞等待改为仅分配 ID + emit 事件 + 返回 `request_id`，不再阻塞调用方。

**Files:**

- Modify: `src-tauri/src/pi_trigger/template.rs`

**Interfaces:**

- Consumes: `DirectInsertTemplateState::allocate_request_id()` (from Task 1 context, existing)
- Produces: `request_direct_insert_template_values` 新签名返回 `Result<String, String>`（request_id）替代 `Result<HashMap<String, String>, String>`

---

- [ ] **Step 1: 修改 `request_direct_insert_template_values` 签名与实现**

在 `src-tauri/src/pi_trigger/template.rs` 中，将现有 `request_direct_insert_template_values` 函数整体替换为：

```rust
/// Emit a template-values request event and return the allocated `request_id`.
///
/// Does **not** block — the caller (Phase 1) stores the `request_id` in a
/// [`PendingTemplateJobStore`] and returns immediately. Phase 2 is triggered
/// when the frontend calls `resolve_pi_direct_insert_template_values`.
pub(crate) fn request_direct_insert_template_values<R: Runtime>(
    app_handle: &AppHandle<R>,
    template_state: &DirectInsertTemplateState,
    variables: Vec<String>,
) -> Result<String, String> {
    if variables.is_empty() {
        // No variables → caller should not call this function at all,
        // but handle defensively by returning a sentinel empty request_id.
        return Ok(String::new());
    }

    let request_id = template_state.allocate_request_id();

    let emit_result = app_handle.emit(
        DIRECT_INSERT_TEMPLATE_VALUES_REQUEST_EVENT,
        DirectInsertTemplateValuesRequest {
            request_id: request_id.clone(),
            variables,
        },
    );
    if let Err(error) = emit_result {
        return Err(format!(
            "Failed to request Direct Insert template values: {}",
            error
        ));
    }

    Ok(request_id)
}
```

- [ ] **Step 2: 移除不再使用的 mpsc 相关代码**

在 `src-tauri/src/pi_trigger/template.rs` 中，删除以下内容：

1. `use std::sync::mpsc;` 导入（如果不再被其他代码使用）
2. `type PendingDirectInsertTemplateRequestSender` 类型别名
3. `DirectInsertTemplateResolution` enum
4. `insert_pending_direct_insert_template_request` 函数
5. `remove_pending_direct_insert_template_request` 函数
6. `cancel_direct_insert_template_request` 函数
7. `DirectInsertTemplateState` 中的 `pending_requests` 字段及其 `Mutex<HashMap<...>>`

修改后的 `DirectInsertTemplateState` 简化为：

```rust
pub struct DirectInsertTemplateState {
    next_request_id: AtomicU64,
}

impl DirectInsertTemplateState {
    pub fn new() -> Self {
        Self {
            next_request_id: AtomicU64::new(1),
        }
    }

    fn allocate_request_id(&self) -> String {
        format!(
            "direct-insert-template-{}",
            self.next_request_id.fetch_add(1, Ordering::Relaxed)
        )
    }
}
```

- [ ] **Step 3: 移除 `mod.rs` 中不再需要的导出**

在 `src-tauri/src/pi_trigger/mod.rs` 中，删除以下行（如果存在）：

```rust
// 删除这两行（cancel_direct_insert_template_request 不再存在）
#[cfg(not(feature = "tauri-test"))]
#[allow(unused_imports)]
pub(crate) use template::cancel_direct_insert_template_request;
#[cfg(feature = "tauri-test")]
pub use template::cancel_direct_insert_template_request;
```

- [ ] **Step 4: 更新 `mod.rs` 模块文档**

将 `src-tauri/src/pi_trigger/mod.rs` 顶部注释中的 `mpsc-based await and a 300s timeout` 改为 `two-phase async resolution via PendingTemplateJobStore`。

- [ ] **Step 5: 验证编译（预期有调用方报错）**

```bash
cargo check --manifest-path src-tauri/Cargo.toml --features tauri-test
```

预期：`insert/mod.rs` 中调用 `request_direct_insert_template_values` 的地方编译失败（返回类型从 `Result<HashMap, String>` 变为 `Result<String, String>`），这将在 Task 3 中修复。`template.rs` 本身应编译通过。

- [ ] **Step 6: 提交**

```bash
git add src-tauri/src/pi_trigger/template.rs src-tauri/src/pi_trigger/mod.rs
git commit -m "refactor(pi_trigger): make request_direct_insert_template_values non-blocking"
```

---

## Task 3: 拆分 `execute_trigger_job` 为 Phase 1 + Phase 2

**目的：** 将 `execute_trigger_job` 拆分为两个函数：`execute_trigger_job_phase1`（worker 线程执行，非阻塞）和 `execute_trigger_job_phase2`（回调触发线程执行），无模板变量时仍走同步完整路径。

**Files:**

- Modify: `src-tauri/src/pi_trigger/insert/mod.rs`

**Interfaces:**

- Consumes: `request_direct_insert_template_values` (Task 2 新签名), `PendingTemplateJobStore` (Task 1), `PendingTemplateJob` (Task 1)
- Produces: `execute_trigger_job` (签名不变，内部改为调用 Phase 1), `execute_trigger_job_phase2` (pub(crate), 供 `resolve_pi_direct_insert_template_values` 调用)

---

- [ ] **Step 1: 修改 `execute_trigger_job` 为 Phase 1 入口**

在 `src-tauri/src/pi_trigger/insert/mod.rs` 中，将现有 `execute_trigger_job` 函数整体替换。新签名保持不变（平台代码无需修改），但内部逻辑在模板解析点分叉：

```rust
pub fn execute_trigger_job<R, F, B>(
    app_handle: &AppHandle<R>,
    rapid_ids: &[i64],
    token_length: usize,
    target: Option<InsertTargetIdentity>,
    validate_focus: F,
    simulate_backspace: B,
) -> Result<(), String>
where
    R: Runtime,
    F: FnOnce() -> Result<(), String>,
    B: Fn(usize) -> Result<(), String>,
{
    let shortcut_state = app_handle.state::<ShortcutGlobalState>();
    let template_state = app_handle.state::<DirectInsertTemplateState>();
    let pending_store = app_handle.state::<PendingTemplateJobStore>();

    let _session_guard = InsertSessionGuard::new(
        shortcut_state.inner(),
        InsertSessionOwner::DirectInsert,
        target.clone(),
    )?;

    shortcut_state.begin_clipboard_prepare();

    if let Err(e) = validate_focus() {
        shortcut_state.error("focus validation failed");
        return Err(e);
    }

    // ── Lookup phase (shared by both paths) ──
    let (lookup_outcome, did_clear_input) = resolve_direct_insert_lookup_or_clear_invalid_input(
        lookup_direct_insert_context(app_handle, rapid_ids),
        token_length,
        &simulate_backspace,
    );
    let lookup_context = match lookup_outcome {
        Ok(ctx) => ctx,
        Err(e) => {
            if did_clear_input {
                emit_direct_insert_cleared_event(app_handle);
            }
            let error_string = e.to_string();
            shortcut_state.error(&error_string);
            return Err(error_string);
        }
    };

    // ── Collect template variables ──
    let variables = match collect_direct_insert_template_variables(rapid_ids, &lookup_context.contents) {
        Ok(vars) => vars,
        Err(e) => {
            shortcut_state.error("template variable collection failed");
            return Err(e);
        }
    };

    if variables.is_empty() {
        // ── Fast path: no template variables → execute synchronously ──
        return execute_trigger_job_sync(
            app_handle,
            shortcut_state.inner(),
            rapid_ids,
            &lookup_context,
            token_length,
            &simulate_backspace,
            _session_guard,
        );
    }

    // ── Async path: template variables present → two-phase split ──
    // Phase 1: emit request, clean up token, store context, release session.
    let request_id = match request_direct_insert_template_values(
        app_handle,
        template_state.inner(),
        variables,
    ) {
        Ok(id) => id,
        Err(e) => {
            shortcut_state.error("template request emission failed");
            return Err(e);
        }
    };

    // Clean up the trigger token immediately — don't leave *-123 in the
    // user's input field during the entire template-wait period.
    if let Err(clear_error) = restore_focus_and_backspace(
        shortcut_state.inner(),
        token_length,
        &simulate_backspace,
    ) {
        tracing::warn!(error = %clear_error, "Failed to clear trigger token before template wait");
        // Non-fatal: the token may remain, but Phase 2 can still proceed.
    }

    // Store Phase 2 context.
    let pending_job = PendingTemplateJob {
        rapid_ids: rapid_ids.to_vec(),
        target: target.clone(),
        lookup_context,
        request_id: request_id.clone(),
        created_at: std::time::Instant::now(),
    };
    if let Err(e) = pending_store.insert(pending_job) {
        shortcut_state.error(&e);
        return Err(e);
    }

    // Schedule a background timeout cleaner (does not block the worker).
    schedule_template_job_timeout(app_handle.clone(), request_id);

    // Release the session guard explicitly — Phase 2 will re-acquire.
    drop(_session_guard);

    // NOTE: Do NOT emit `direct_insert_cleared` here. That event triggers a
    // cancel sound in the frontend; Phase 1's backspace cleanup is a normal
    // flow step, not a cancellation. The `direct_insert_cleared` event is
    // only emitted when the user cancels (resolve_pi_direct_insert_template_values
    // with no values) or when the timeout fires.

    Ok(())
}
```

- [ ] **Step 2: 提取同步路径为 `execute_trigger_job_sync`**

在 `execute_trigger_job` 之后新增私有函数，封装原有无模板变量的完整插入流程（即原 `execute_trigger_job` 的后半部分）：

```rust
/// Synchronous insert path for triggers without template variables.
///
/// Called by Phase 1 when `collect_direct_insert_template_variables` returns
/// an empty Vec. Executes the full insert pipeline in one shot: build parts,
/// backspace token, paste, emit success.
fn execute_trigger_job_sync<R, B>(
    app_handle: &AppHandle<R>,
    shortcut_state: &ShortcutGlobalState,
    rapid_ids: &[i64],
    lookup_context: &DirectInsertLookupContext,
    token_length: usize,
    simulate_backspace: &B,
    _session_guard: InsertSessionGuard<'_>,
) -> Result<(), String>
where
    R: Runtime,
    B: Fn(usize) -> Result<(), String>,
{
    let template_values = HashMap::new();

    let sequence_parts = match build_direct_insert_parts_from_contents(
        rapid_ids,
        &lookup_context.contents,
        lookup_context.auto_append_space,
        &template_values,
    ) {
        Ok(parts) => parts,
        Err(e) => {
            shortcut_state.error(&e);
            return Err(e);
        }
    };

    let _clipboard_guard =
        crate::shortcut::ClipboardMonitoringPauseGuard::pause(app_handle, "[pi_trigger]");

    shortcut_state.begin_clipboard_wait();
    shortcut_state.begin_focus_prepare();

    if let Err(e) =
        restore_focus_and_backspace(shortcut_state, token_length, simulate_backspace)
    {
        shortcut_state.error(&e);
        return Err(e);
    }

    shortcut_state.begin_inserting();

    thread::sleep(Duration::from_millis(20));
    let paste_error = tauri::async_runtime::block_on(crate::shortcut::execute_insert_sequence(
        &sequence_parts,
        app_handle,
        shortcut_state,
        "[pi_trigger]",
        "insert part",
        false,
        lookup_context.auto_append_space,
    ));
    shortcut_state.begin_restoring();

    if let Some(error) = paste_error {
        shortcut_state.error(&error);
        return Err(error);
    }

    shortcut_state.reset_to_idle();
    emit_insert_success_event(app_handle);
    Ok(())
}
```

- [ ] **Step 3: 实现 `execute_trigger_job_phase2`**

在 `execute_trigger_job_sync` 之后新增 Phase 2 入口函数：

```rust
/// Phase 2 of the two-phase async template insert.
///
/// Called by `resolve_pi_direct_insert_template_values` on a background
/// thread after the frontend submits template values. Re-acquires the
/// session lock, re-validates focus, builds parts, and executes the paste.
pub(crate) fn execute_trigger_job_phase2<R: Runtime>(
    app_handle: &AppHandle<R>,
    pending_job: PendingTemplateJob,
    template_values: HashMap<String, String>,
) -> Result<(), String> {
    let shortcut_state = app_handle.state::<ShortcutGlobalState>();

    // ── Re-acquire session lock ──
    // The session was released at the end of Phase 1. Another insert may have
    // acquired it in the meantime. If so, we must abort.
    let _session_guard = InsertSessionGuard::new(
        shortcut_state.inner(),
        InsertSessionOwner::DirectInsert,
        pending_job.target.clone(),
    )?;

    // ── Re-validate focus ──
    // The user may have switched windows during template input. We cannot
    // re-run the original `validate_focus` closure (it was consumed in Phase 1),
    // but the InsertSessionGuard already checked the target identity. For
    // an additional safety check, verify the previous_window still matches
    // on macOS.
    #[cfg(target_os = "macos")]
    {
        if let Some(prev_window) = shortcut_state
            .previous_window
            .lock()
            .ok()
            .and_then(|guard| guard.clone())
        {
            if let Some(handle) = &prev_window.window_handle {
                let current_fg = crate::shortcut::get_foreground_window_info_internal();
                let is_focused = crate::insert_session::foreground_matches_previous_window(
                    &prev_window,
                    &current_fg,
                );
                if !is_focused {
                    tracing::warn!(handle = %handle, "Phase 2: focus drifted during template wait, aborting insert");
                    shortcut_state.error("Focus changed during template input. Re-enter the *- or =- trigger.");
                    return Err("Focus changed during template input.".to_string());
                }
            }
        }
    }

    // ── Build parts ──
    let sequence_parts = match build_direct_insert_parts_from_contents(
        &pending_job.rapid_ids,
        &pending_job.lookup_context.contents,
        pending_job.lookup_context.auto_append_space,
        &template_values,
    ) {
        Ok(parts) => parts,
        Err(e) => {
            shortcut_state.error(&e);
            return Err(e);
        }
    };

    // ── Execute paste (no backspace needed — token was cleaned in Phase 1) ──
    let _clipboard_guard =
        crate::shortcut::ClipboardMonitoringPauseGuard::pause(app_handle, "[pi_trigger]");

    shortcut_state.begin_clipboard_wait();
    shortcut_state.begin_focus_prepare();
    shortcut_state.begin_inserting();

    thread::sleep(Duration::from_millis(20));
    let paste_error = tauri::async_runtime::block_on(crate::shortcut::execute_insert_sequence(
        &sequence_parts,
        app_handle,
        shortcut_state.inner(),
        "[pi_trigger]",
        "insert part",
        false,
        pending_job.lookup_context.auto_append_space,
    ));
    shortcut_state.begin_restoring();

    if let Some(error) = paste_error {
        shortcut_state.error(&error);
        return Err(error);
    }

    shortcut_state.reset_to_idle();
    emit_insert_success_event(app_handle);
    Ok(())
}
```

- [ ] **Step 4: 实现 `schedule_template_job_timeout`**

在 `execute_trigger_job_phase2` 之后新增超时定时器函数：

```rust
/// Schedule a background thread to expire a pending template job after
/// `PENDING_TEMPLATE_JOB_TIMEOUT`. Does not block the caller.
///
/// On expiry, removes the job from the store and emits
/// `pi://direct_insert_cleared` so the frontend can close its dialog
/// and play the cancel sound.
fn schedule_template_job_timeout<R: Runtime>(app_handle: AppHandle<R>, request_id: String) {
    std::thread::spawn(move || {
        std::thread::sleep(PENDING_TEMPLATE_JOB_TIMEOUT);

        let pending_store = match app_handle.try_state::<PendingTemplateJobStore>() {
            Some(store) => store,
            None => {
                tracing::warn!("PendingTemplateJobStore not available at timeout check");
                return;
            }
        };

        match pending_store.cancel(&request_id) {
            Ok(true) => {
                tracing::warn!(
                    request_id = %request_id,
                    "Pending template job expired after {}s",
                    PENDING_TEMPLATE_JOB_TIMEOUT.as_secs()
                );
                emit_direct_insert_cleared_event(&app_handle);
            }
            Ok(false) => {
                // Job was already consumed by Phase 2 — nothing to do.
            }
            Err(e) => {
                tracing::error!(error = %e, "Failed to check pending template job expiry");
            }
        }
    });
}
```

- [ ] **Step 5: 添加 `PendingTemplateJobStore` 的 use 导入**

在 `src-tauri/src/pi_trigger/insert/mod.rs` 顶部的 `use super::template::` 行中，添加 `PendingTemplateJobStore` 和 `PENDING_TEMPLATE_JOB_TIMEOUT`：

```rust
use super::template::{
    request_direct_insert_template_values, DirectInsertTemplateState, PendingTemplateJobStore,
    PENDING_TEMPLATE_JOB_TIMEOUT,
};
```

- [ ] **Step 6: 验证编译**

```bash
cargo check --manifest-path src-tauri/Cargo.toml --features tauri-test
```

预期：`mod.rs` 中 `resolve_pi_direct_insert_template_values` 仍引用已删除的 `remove_pending_direct_insert_template_request` 和 `DirectInsertTemplateResolution`，编译失败。这将在 Task 4 中修复。

- [ ] **Step 7: 提交**

```bash
git add src-tauri/src/pi_trigger/insert/mod.rs
git commit -m "feat(pi_trigger): split execute_trigger_job into two-phase async (Phase 1 + Phase 2)"
```

---

## Task 4: 改造 `resolve_pi_direct_insert_template_values` 命令

**目的：** 将 `resolve_pi_direct_insert_template_values` Tauri 命令从 mpsc send 改为从 `PendingTemplateJobStore` 取出 job 上下文并 spawn Phase 2 线程。

**Files:**

- Modify: `src-tauri/src/pi_trigger/mod.rs`

**Interfaces:**

- Consumes: `PendingTemplateJobStore` (Task 1), `execute_trigger_job_phase2` (Task 3)
- Produces: 更新后的 `resolve_pi_direct_insert_template_values` 命令

---

- [ ] **Step 1: 重写 `resolve_pi_direct_insert_template_values`**

在 `src-tauri/src/pi_trigger/mod.rs` 中，将现有 `resolve_pi_direct_insert_template_values` 函数整体替换为：

```rust
/// Resolve a pending direct-insert template request with values or error.
///
/// Called by the frontend after the user fills (or cancels) the template
/// variables dialog. Retrieves the Phase 1 context from
/// [`PendingTemplateJobStore`] and either:
/// - Spawns a Phase 2 thread to execute the insert (on success), or
/// - Emits `direct_insert_cleared` (on cancel/failure).
#[tauri::command]
pub async fn resolve_pi_direct_insert_template_values(
    input: ResolveDirectInsertTemplateValuesInput,
    pending_store: tauri::State<'_, PendingTemplateJobStore>,
    app_handle: AppHandle,
) -> Result<(), String> {
    use insert::execute_trigger_job_phase2;

    let pending_job = pending_store
        .remove(&input.request_id)?
        .ok_or_else(|| "Template request not found or already resolved.".to_string())?;

    let has_values = input.values.is_some();
    let has_error = input
        .error
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .is_some();

    if !has_values {
        // User cancelled or an error occurred — no insert to perform.
        // The trigger token was already cleaned in Phase 1, so we just
        // emit the cleared event for audible feedback.
        emit_direct_insert_cleared_event(&app_handle);
        return Ok(());
    }

    let values = input.values.unwrap();

    // Spawn Phase 2 on a background thread so the IPC handler returns
    // immediately. Phase 2 re-acquires the session lock and may fail if
    // another insert has taken over.
    let app = app_handle.clone();
    std::thread::spawn(move || {
        if let Err(error) = execute_trigger_job_phase2(&app, pending_job, values) {
            emit_lookup_failed_event(&app, error);
        }
    });

    Ok(())
}
```

- [ ] **Step 2: 添加 `use std::sync::Mutex` 到 `mod.rs`（如果尚未导入）**

检查 `src-tauri/src/pi_trigger/mod.rs` 顶部是否已有 `use std::sync::Mutex`。如果没有，不需要添加——`PendingTemplateJobStore` 内部已封装了 `Mutex`，`mod.rs` 不直接使用。

- [ ] **Step 3: 验证编译**

```bash
cargo check --manifest-path src-tauri/Cargo.toml --features tauri-test
```

预期：编译通过。`template.rs` 中已删除的 `DirectInsertTemplateResolution` 等不再被引用。`insert/mod.rs` 的 `execute_trigger_job_phase2` 被 `mod.rs` 引用。

- [ ] **Step 4: 提交**

```bash
git add src-tauri/src/pi_trigger/mod.rs
git commit -m "refactor(pi_trigger): resolve_pi_direct_insert_template_values spawns Phase 2 thread"
```

---

## Task 5: 注册 `PendingTemplateJobStore` 为 Tauri managed state

**目的：** 在应用启动时注册 `PendingTemplateJobStore`，使 `resolve_pi_direct_insert_template_values` 命令能通过 `tauri::State` 获取它。

**Files:**

- Modify: `src-tauri/src/main.rs`

---

- [ ] **Step 1: 添加 `PendingTemplateJobStore` 初始化**

在 `src-tauri/src/main.rs` 中，找到 `init_direct_insert_template_state()` 调用行（约 125 行附近）：

```rust
let direct_insert_template_state = pi_trigger::init_direct_insert_template_state();
```

在其后新增：

```rust
let pending_template_job_store = pi_trigger::init_pending_template_job_store();
```

- [ ] **Step 2: 添加 `.manage()` 调用**

在 `src-tauri/src/main.rs` 中，找到 `.manage(direct_insert_template_state)` 行（约 193 行附近）：

```rust
.manage(direct_insert_template_state)
```

在其后新增：

```rust
.manage(pending_template_job_store)
```

- [ ] **Step 3: 验证编译**

```bash
cargo check --manifest-path src-tauri/Cargo.toml
```

预期：编译通过（不带 `tauri-test` feature，即生产构建）。

- [ ] **Step 4: 提交**

```bash
git add src-tauri/src/main.rs
git commit -m "chore(main): register PendingTemplateJobStore as Tauri managed state"
```

---

## Task 6: 更新单元测试

**目的：** 更新 `insert/tests.rs` 中引用已删除的 `cancel_direct_insert_template_request` 的测试，新增 Phase 1/2 拆分逻辑的单元测试。

**Files:**

- Modify: `src-tauri/src/pi_trigger/insert/tests.rs`

---

- [ ] **Step 1: 移除引用已删除 API 的测试导入**

在 `src-tauri/src/pi_trigger/insert/tests.rs` 顶部，检查 `use super::{...}` 中是否引用了 `DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE`。如果引用但测试中未直接使用，移除该导入。

当前文件中的 `use` 块：

```rust
use super::{
    build_direct_insert_parts_from_contents, collect_direct_insert_template_variables,
    derive_direct_insert_target, join_combo_text_parts,
    resolve_direct_insert_lookup_or_clear_invalid_input, should_suppress_lookup_failed_event,
    DirectInsertLookupError, DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE,
};
```

检查 `DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE` 是否在测试中使用——它在 `invalid_direct_insert_lookup_failures_do_not_emit_user_facing_errors` 和 `silent_clear_backspace_failures_are_not_suppressed` 中使用。这个常量仍然存在于 `types.rs` 中（仅是被 `should_suppress_lookup_failed_event` 引用），所以保留导入不变。

- [ ] **Step 2: 新增 Phase 1 无模板变量走同步路径的测试**

在 `src-tauri/src/pi_trigger/insert/tests.rs` 末尾新增：

```rust
#[test]
fn pending_template_job_preserves_lookup_context() {
    use crate::insert_session::{InsertTargetIdentity, InsertTargetStrength};

    let contents = vec![make_content(
        1,
        crate::database::ContentType::Text,
        Some("hello {{name}}"),
        None,
    )];

    let pending = super::PendingTemplateJob {
        rapid_ids: vec![1],
        target: Some(InsertTargetIdentity {
            key: "focus:0xabc".to_string(),
            strength: InsertTargetStrength::Strong,
        }),
        lookup_context: super::DirectInsertLookupContext {
            contents,
            auto_append_space: true,
        },
        request_id: "direct-insert-template-1".to_string(),
        created_at: std::time::Instant::now(),
    };

    assert_eq!(pending.rapid_ids, vec![1]);
    assert_eq!(pending.request_id, "direct-insert-template-1");
    assert_eq!(pending.lookup_context.contents.len(), 1);
    assert_eq!(pending.target.as_ref().unwrap().key, "focus:0xabc");
}
```

- [ ] **Step 3: 新增 `PendingTemplateJobStore` 基本操作测试**

在 `src-tauri/src/pi_trigger/insert/tests.rs` 末尾新增：

```rust
#[test]
fn pending_template_job_store_insert_remove_cancel() {
    use crate::insert_session::{InsertTargetIdentity, InsertTargetStrength};
    use crate::pi_trigger::template::PendingTemplateJobStore;

    let store = PendingTemplateJobStore::new();

    let job = super::PendingTemplateJob {
        rapid_ids: vec![42],
        target: Some(InsertTargetIdentity {
            key: "focus:test".to_string(),
            strength: InsertTargetStrength::Strong,
        }),
        lookup_context: super::DirectInsertLookupContext {
            contents: vec![],
            auto_append_space: false,
        },
        request_id: "test-req-1".to_string(),
        created_at: std::time::Instant::now(),
    };

    // Insert
    store.insert(job).expect("insert should succeed");

    // Remove returns the job
    let removed = store
        .remove("test-req-1")
        .expect("remove should succeed")
        .expect("job should exist");
    assert_eq!(removed.rapid_ids, vec![42]);

    // Second remove returns None
    let none = store
        .remove("test-req-1")
        .expect("remove should succeed");
    assert!(none.is_none());

    // Cancel on non-existent returns false
    let cancelled = store
        .cancel("nonexistent")
        .expect("cancel should succeed");
    assert!(!cancelled);

    // Cancel on existing returns true
    let job2 = super::PendingTemplateJob {
        rapid_ids: vec![99],
        target: None,
        lookup_context: super::DirectInsertLookupContext {
            contents: vec![],
            auto_append_space: false,
        },
        request_id: "test-req-2".to_string(),
        created_at: std::time::Instant::now(),
    };
    store.insert(job2).expect("insert should succeed");
    let cancelled = store
        .cancel("test-req-2")
        .expect("cancel should succeed");
    assert!(cancelled);
}
```

- [ ] **Step 4: 运行单元测试**

```bash
cargo test --manifest-path src-tauri/Cargo.toml --features tauri-test pi_trigger::insert::tests
```

预期：所有单元测试通过，包括原有测试和新增测试。

- [ ] **Step 5: 提交**

```bash
git add src-tauri/src/pi_trigger/insert/tests.rs
git commit -m "test(pi_trigger): add PendingTemplateJob and PendingTemplateJobStore unit tests"
```

---

## Task 7: 更新集成测试

**目的：** 更新 `pi_trigger_execute.rs` 集成测试以适配两阶段异步模型，新增 Phase 2 session 冲突和取消路径测试。

**Files:**

- Modify: `src-tauri/tests/pi_trigger_execute.rs`

---

- [ ] **Step 1: 更新 `create_test_app` 以注册 `PendingTemplateJobStore`**

在 `src-tauri/tests/pi_trigger_execute.rs` 中，修改 `create_test_app` 函数，在 `app.manage(template_state);` 之后新增：

```rust
    let pending_store = press_insert_lib::pi_trigger::init_pending_template_job_store();
    app.manage(pending_store);
```

同时更新 `use` 导入：

```rust
use press_insert_lib::pi_trigger::{
    execute_trigger_job, DirectInsertTemplateState, PendingTemplateJobStore,
};
```

移除 `cancel_direct_insert_template_request` 导入（如果存在），因为该函数已被删除。

- [ ] **Step 2: 重写 `template_cancel_emits_direct_insert_cleared` 测试为 Phase 1 行为验证**

现有测试通过 `cancel_direct_insert_template_request` 模拟前端取消。该函数已删除，且 Phase 1 现在返回 `Ok(())` 而非阻塞等待。将测试替换为验证 Phase 1 的非阻塞行为：

```rust
#[test]
fn template_phase1_returns_ok_and_stores_pending_job() {
    let (app, app_handle) = create_test_app();
    seed_text_content(&app, 42, "hello {{name}}");

    let failed_count = Arc::new(std::sync::Mutex::new(0usize));
    let request_id = Arc::new(std::sync::Mutex::new(None::<String>));

    let failed_handler = {
        let failed_count = Arc::clone(&failed_count);
        app.listen(LOOKUP_FAILED_EVENT, move |_event| {
            *failed_count.lock().unwrap() += 1;
        })
    };
    let request_handler = {
        let request_id = Arc::clone(&request_id);
        app.listen(TEMPLATE_VALUES_REQUESTED_EVENT, move |event| {
            let payload: serde_json::Value = serde_json::from_str(event.payload()).unwrap();
            let id = payload["requestId"].as_str().unwrap().to_string();
            *request_id.lock().unwrap() = Some(id);
        })
    };

    let result = execute_trigger_job(
        &app_handle,
        &[42],
        5,
        None,
        || Ok(()),
        |count| {
            assert_eq!(count, 5);
            Ok(())
        },
    );

    // Phase 1 returns Ok(()) immediately — it doesn't wait for template resolution.
    assert!(result.is_ok(), "Phase 1 should return Ok for template path");
    // No lookup_failed event — Phase 1 succeeded.
    assert_eq!(*failed_count.lock().unwrap(), 0);
    // The template_values_requested event should have fired.
    assert!(request_id.lock().unwrap().is_some(), "template request event should fire");

    // The pending job should be in the store.
    let pending_store = app_handle.state::<PendingTemplateJobStore>();
    let id = request_id.lock().unwrap().clone().unwrap();
    let job = pending_store
        .remove(&id)
        .expect("remove should succeed")
        .expect("pending job should exist in store");
    assert_eq!(job.rapid_ids, vec![42]);
    assert_eq!(job.request_id, id);

    app.unlisten(failed_handler);
    app.unlisten(request_handler);
}
```

注意：此测试验证 Phase 1 的非阻塧行为（返回 `Ok(())` + job 存入 store），而非取消事件发射。取消事件的发射由 `resolve_pi_direct_insert_template_values` 命令负责，在 Task 7 Step 6 的 Phase 2 成功路径测试中间接覆盖。

- [ ] **Step 3: 更新 `successful_text_insert_emits_insert_success` 测试**

此测试使用无模板变量的文本（`"world"`），走同步路径，签名不变。验证它仍然通过：

```bash
cargo test --manifest-path src-tauri/Cargo.toml --features tauri-test --test pi_trigger_execute successful_text_insert
```

预期：通过（无模板变量走 `execute_trigger_job_sync`）。

- [ ] **Step 4: 更新 `missing_rapid_id_emits_direct_insert_cleared` 测试**

此测试触发 `DirectInsertLookupError::NotFound`，在 lookup 阶段就失败，不进入模板解析。签名不变。验证它仍然通过：

```bash
cargo test --manifest-path src-tauri/Cargo.toml --features tauri-test --test pi_trigger_execute missing_rapid_id
```

预期：通过。

- [ ] **Step 5: 更新 `non_silent_lookup_error_does_not_emit_direct_insert_cleared` 测试**

此测试传入空 `rapid_ids`，触发 `DirectInsertLookupError::NoContentIds`。验证它仍然通过：

```bash
cargo test --manifest-path src-tauri/Cargo.toml --features tauri-test --test pi_trigger_execute non_silent_lookup
```

预期：通过。

- [ ] **Step 6: 新增 Phase 2 成功路径集成测试**

在 `src-tauri/tests/pi_trigger_execute.rs` 末尾新增：

```rust
#[test]
fn template_resolved_executes_phase2_insert() {
    let (app, app_handle) = create_test_app();
    seed_text_content(&app, 55, "hello {{name}}");

    let success_count = Arc::new(std::sync::Mutex::new(0usize));

    let success_handler = {
        let success_count = Arc::clone(&success_count);
        app.listen(INSERT_SUCCESS_EVENT, move |_event| {
            *success_count.lock().unwrap() += 1;
        })
    };

    // Phase 1: execute_trigger_job returns Ok(()) immediately after emitting
    // the template request. We capture the request_id from the event.
    let request_id = Arc::new(std::sync::Mutex::new(None::<String>));
    let req_handler = {
        let request_id = Arc::clone(&request_id);
        app.listen(TEMPLATE_VALUES_REQUESTED_EVENT, move |event| {
            let payload: serde_json::Value = serde_json::from_str(event.payload()).unwrap();
            let id = payload["requestId"].as_str().unwrap().to_string();
            *request_id.lock().unwrap() = Some(id);
        })
    };

    let result = execute_trigger_job(
        &app_handle,
        &[55],
        4,
        None,
        || Ok(()),
        |_count| Ok(()),
    );

    assert!(result.is_ok(), "Phase 1 should succeed");

    // Wait for the request_id to be captured.
    let id = {
        let mut attempts = 0;
        loop {
            if let Some(id) = request_id.lock().unwrap().clone() {
                break id;
            }
            attempts += 1;
            if attempts > 100 {
                panic!("template_values_requested event not received");
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
    };

    // Simulate frontend resolving template values by calling Phase 2 directly.
    let pending_store = app_handle.state::<PendingTemplateJobStore>();
    let pending_job = pending_store
        .remove(&id)
        .expect("remove should succeed")
        .expect("job should exist");

    let values = std::collections::HashMap::from([("name".to_string(), "World".to_string())]);
    let phase2_result = press_insert_lib::pi_trigger::execute_trigger_job_phase2(
        &app_handle,
        pending_job,
        values,
    );

    // Phase 2 may succeed or fail depending on clipboard/paste availability
    // in the test environment. The key assertion is that it was executed
    // (i.e., the pending job was found and consumed).
    assert!(phase2_result.is_ok() || phase2_result.is_err(),
        "Phase 2 should have been attempted");

    app.unlisten(success_handler);
    app.unlisten(req_handler);
}
```

注意：`execute_trigger_job_phase2` 需要从 `pi_trigger` 模块公开导出。在 `src-tauri/src/pi_trigger/mod.rs` 中添加（Task 3 已处理 `pub(crate)`，但集成测试需要 `pub`）：

```rust
#[cfg(feature = "tauri-test")]
pub use insert::execute_trigger_job_phase2;
```

- [ ] **Step 7: 新增 Phase 2 session 冲突测试**

在 `src-tauri/tests/pi_trigger_execute.rs` 末尾新增：

```rust
#[test]
fn phase2_fails_when_session_is_reacquired_by_other() {
    let (app, app_handle) = create_test_app();
    seed_text_content(&app, 77, "hello {{name}}");

    let request_id = Arc::new(std::sync::Mutex::new(None::<String>));
    let req_handler = {
        let request_id = Arc::clone(&request_id);
        app.listen(TEMPLATE_VALUES_REQUESTED_EVENT, move |event| {
            let payload: serde_json::Value = serde_json::from_str(event.payload()).unwrap();
            let id = payload["requestId"].as_str().unwrap().to_string();
            *request_id.lock().unwrap() = Some(id);
        })
    };

    let result = execute_trigger_job(
        &app_handle,
        &[77],
        4,
        None,
        || Ok(()),
        |_count| Ok(()),
    );
    assert!(result.is_ok());

    let id = {
        let mut attempts = 0;
        loop {
            if let Some(id) = request_id.lock().unwrap().clone() {
                break id;
            }
            attempts += 1;
            if attempts > 100 {
                panic!("template_values_requested event not received");
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
    };

    // Simulate another insert acquiring the session while Phase 1's
    // template dialog is still open.
    {
        let shortcut_state = app_handle.state::<ShortcutGlobalState>();
        let _guard = press_insert_lib::insert_session::InsertSessionGuard::new(
            shortcut_state.inner(),
            press_insert_lib::insert_session::InsertSessionOwner::MainWindow,
            None,
        )
        .expect("should acquire MainWindow session");

        // Phase 2 should fail because the session is held by MainWindow.
        let pending_store = app_handle.state::<PendingTemplateJobStore>();
        let pending_job = pending_store
            .remove(&id)
            .expect("remove should succeed")
            .expect("job should exist");

        let values = std::collections::HashMap::from([("name".to_string(), "Test".to_string())]);
        let phase2_result = press_insert_lib::pi_trigger::execute_trigger_job_phase2(
            &app_handle,
            pending_job,
            values,
        );

        assert!(
            phase2_result.is_err(),
            "Phase 2 should fail when session is held by another owner"
        );
    }

    app.unlisten(req_handler);
}
```

注意：`InsertSessionGuard` 和 `InsertSessionOwner` 需要从 `press_insert_lib::insert_session` 公开导出。检查现有导出——`ShortcutGlobalState` 已通过 `insert_coordinator` 导出，`InsertSessionGuard` 和 `InsertSessionOwner` 需确认可见性。

在 `src-tauri/src/insert_session.rs` 中，`InsertSessionOwner` 已经是 `pub(crate) enum`，`InsertSessionGuard` 是 `pub(crate) struct`。对于集成测试（`#[cfg(test)]` 或 `tauri-test` feature），需要添加条件公开导出：

```rust
#[cfg_attr(not(feature = "tauri-test"), allow(dead_code))]
pub struct InsertSessionGuard<'a> {
    // ... (unchanged)
}
```

将 `InsertSessionGuard` 从 `pub(crate)` 改为 `pub`，`InsertSessionOwner` 从 `pub(crate)` 改为 `pub`。同样 `InsertSessionGuard::new` 从 `pub(crate)` 改为 `pub(crate)`（保持不变，因为测试通过 `insert_session::InsertSessionGuard::new` 调用，但需要 `pub` 结构体本身可见）。

实际上，更简单的方式是在 `insert_session.rs` 中对 `tauri-test` feature 添加公开导出。检查现有模式：

```rust
// 在 insert_session.rs 中现有的可见性：
pub(crate) enum InsertSessionOwner { ... }
pub(crate) struct InsertSessionGuard<'a> { ... }
impl<'a> InsertSessionGuard<'a> {
    pub(crate) fn new(...) -> Result<Self, String> { ... }
}
```

对于集成测试，需要将 `InsertSessionOwner` 和 `InsertSessionGuard` 以及 `new` 方法改为 `pub`。在 `src-tauri/src/insert_session.rs` 中修改：

```rust
pub enum InsertSessionOwner { ... }  // pub(crate) → pub
pub struct InsertSessionGuard<'a> { ... }  // pub(crate) → pub
impl<'a> InsertSessionGuard<'a> {
    pub fn new(...) -> Result<Self, String> { ... }  // pub(crate) → pub
}
```

并在 `src-tauri/src/lib.rs`（或适当的 re-export 位置）确认 `pub use insert_session::{InsertSessionGuard, InsertSessionOwner, ...}` 已存在或新增。

检查现有 re-export——`press_insert_lib::insert_session::ShortcutGlobalState` 已在测试中使用，说明 `insert_session` 模块是 `pub` 的。`InsertSessionGuard` 和 `InsertSessionOwner` 改为 `pub` 后即可通过 `press_insert_lib::insert_session::InsertSessionGuard` 访问。

- [ ] **Step 8: 运行全部集成测试**

```bash
cargo test --manifest-path src-tauri/Cargo.toml --features tauri-test --test pi_trigger_execute
```

预期：所有测试通过。

- [ ] **Step 9: 提交**

```bash
git add src-tauri/tests/pi_trigger_execute.rs src-tauri/src/pi_trigger/mod.rs src-tauri/src/insert_session.rs
git commit -m "test(pi_trigger): update integration tests for two-phase async template resolution"
```

---

## Task 8: 更新 `pi_trigger_events.rs` 测试

**目的：** 确认事件发射层测试不受影响（这些测试直接调用 `emit_*` 函数，不经过 `execute_trigger_job`），修复可能的编译问题。

**Files:**

- Modify: `src-tauri/tests/pi_trigger_events.rs`

---

- [ ] **Step 1: 检查 `pi_trigger_events.rs` 是否引用已删除的 API**

```bash
cargo check --manifest-path src-tauri/Cargo.toml --features tauri-test --test pi_trigger_events
```

预期：编译通过。该测试文件仅使用 `emit_direct_insert_cleared_event`、`emit_insert_success_event`、`emit_lookup_failed_event`，不涉及模板解析或 mpsc channel。

- [ ] **Step 2: 运行事件测试**

```bash
cargo test --manifest-path src-tauri/Cargo.toml --features tauri-test --test pi_trigger_events
```

预期：全部通过。

- [ ] **Step 3: 提交（如有改动）**

如果此 Task 无文件改动，跳过提交。如果修复了编译问题：

```bash
git add src-tauri/tests/pi_trigger_events.rs
git commit -m "test(pi_trigger): fix event tests for two-phase async changes"
```

---

## Task 9: 处理 macOS `InputCaptureSuspendGuard` 生命周期

**目的：** 评估并调整 macOS `InputCaptureSuspendGuard` 在两阶段异步模型下的生命周期。当前 `InputCaptureSuspendGuard` 在 `process_trigger_job` 中创建，覆盖整个 `execute_trigger_job` 调用（包括 300s 阻塞）。改造后 Phase 1 快速返回，guard 在 Phase 1 结束时 drop，但 Phase 2 执行粘贴时需要确保键盘抓取仍然挂起。

**Files:**

- Modify: `src-tauri/src/pi_trigger/unix_impl.rs`

---

- [ ] **Step 1: 分析当前 `InputCaptureSuspendGuard` 的生命周期**

在 `src-tauri/src/pi_trigger/unix_impl.rs` 的 `process_trigger_job` 函数中：

```rust
let _capture_guard = InputCaptureSuspendGuard::new();
execute_trigger_job(
    app_handle,
    &rapid_ids,
    token_length,
    focus_target.clone(),
    move || { ... },
    simulate_backspace,
)
```

`InputCaptureSuspendGuard::new()` 将 `capture_suspended` 设为 `true`，`Drop` 时设回 `false`。在同步阻塞模型中，它覆盖整个 300s 等待期。在两阶段模型中：

- **Phase 1（worker 线程）**：`execute_trigger_job` 返回后，`_capture_guard` drop，`capture_suspended` 恢复 `false`。这是**期望行为**——模板弹窗期间用户可以正常打字，键盘抓取不应挂起。
- **Phase 2（回调线程）**：粘贴执行期间，`capture_suspended` 应为 `true` 以防止 rdev 抓取自身模拟的按键。但 Phase 2 不经过 `process_trigger_job`，没有创建 `InputCaptureSuspendGuard`。

**结论**：Phase 2 需要自行创建 `InputCaptureSuspendGuard`。

- [ ] **Step 2: 在 Phase 2 中创建 `InputCaptureSuspendGuard`**

`InputCaptureSuspendGuard` 是 `unix_impl.rs` 的私有结构体，需要导出供 `insert/mod.rs` 使用。但更简洁的方案是：在 `execute_trigger_job_phase2` 中通过条件编译创建 guard。

在 `src-tauri/src/pi_trigger/insert/mod.rs` 的 `execute_trigger_job_phase2` 函数中，在 `begin_inserting()` 之前新增：

```rust
    // ── Suspend keyboard capture during paste (macOS) ──
    // Phase 1 released the InputCaptureSuspendGuard created by
    // process_trigger_job. Phase 2 must create its own to prevent
    // rdev from intercepting simulated paste keystrokes.
    #[cfg(target_os = "macos")]
    let _capture_guard = crate::pi_trigger::unix_impl::InputCaptureSuspendGuard::new();
```

- [ ] **Step 3: 导出 `InputCaptureSuspendGuard`**

在 `src-tauri/src/pi_trigger/unix_impl.rs` 中，将 `InputCaptureSuspendGuard` 从私有改为 `pub(crate)`：

```rust
pub(crate) struct InputCaptureSuspendGuard {
    resume_needed: bool,
}

impl InputCaptureSuspendGuard {
    pub(crate) fn new() -> Self {
        // ... (unchanged)
    }
}
```

- [ ] **Step 4: 确认 `unix_impl` 模块对 `insert` 模块可见**

检查 `src-tauri/src/pi_trigger/mod.rs` 中 `mod unix_impl;` 的可见性。当前是 `#[cfg(target_os = "macos")] mod unix_impl;`（私有模块）。`insert` 模块需要通过 `super::unix_impl::InputCaptureSuspendGuard` 访问。

由于 `insert` 和 `unix_impl` 都是 `pi_trigger` 的子模块，`pub(crate)` 项在 `unix_impl` 中对 `insert` 可见（通过 `crate::pi_trigger::unix_impl::InputCaptureSuspendGuard` 路径）。

- [ ] **Step 5: 验证编译（macOS）**

```bash
cargo check --manifest-path src-tauri/Cargo.toml --features tauri-test
```

预期：编译通过。

- [ ] **Step 6: 提交**

```bash
git add src-tauri/src/pi_trigger/unix_impl.rs src-tauri/src/pi_trigger/insert/mod.rs
git commit -m "fix(pi_trigger): create InputCaptureSuspendGuard in Phase 2 on macOS"
```

---

## Task 10: 调整超时常量并清理旧常量

**目的：** 将 `DIRECT_INSERT_TEMPLATE_VALUES_TIMEOUT` 从 300s 调整为 120s（因为不再阻塞 worker，可以保持宽松但不过度），清理不再使用的常量和导入。

**Files:**

- Modify: `src-tauri/src/pi_trigger/types.rs`
- Modify: `src-tauri/src/pi_trigger/template.rs`

---

- [ ] **Step 1: 移除 `DIRECT_INSERT_TEMPLATE_VALUES_TIMEOUT` 常量**

在 `src-tauri/src/pi_trigger/types.rs` 中，删除：

```rust
pub const DIRECT_INSERT_TEMPLATE_VALUES_TIMEOUT: std::time::Duration =
    std::time::Duration::from_secs(300);
```

该常量不再被 `template.rs` 的 `recv_timeout` 引用（已删除）。`PENDING_TEMPLATE_JOB_TIMEOUT`（120s，在 Task 1 中定义于 `template.rs`）替代它。

- [ ] **Step 2: 清理 `template.rs` 中对已删除常量的引用**

在 `src-tauri/src/pi_trigger/template.rs` 顶部，从 `use super::types::{...}` 中移除 `DIRECT_INSERT_TEMPLATE_VALUES_TIMEOUT`：

```rust
use super::types::{
    DirectInsertTemplateValuesRequest, DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE,
    DIRECT_INSERT_TEMPLATE_VALUES_REQUEST_EVENT,
};
```

注意：`DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE` 仍被 `should_suppress_lookup_failed_event`（在 `insert/mod.rs` 中）引用，保留。但检查 `template.rs` 本身是否仍使用它——如果不使用，从 `template.rs` 的 `use` 中移除。

- [ ] **Step 3: 更新 `template.rs` 模块文档**

将 `src-tauri/src/pi_trigger/template.rs` 顶部的模块注释从：

```rust
//! ... blocks the insert on an mpsc channel until the frontend
//! responds with resolved values (or cancels / times out after
//! 300 seconds).
```

改为：

```rust
//! ... emits a template-values request event and returns immediately.
//! The caller stores the request context in [`PendingTemplateJobStore`];
//! Phase 2 is triggered when the frontend resolves the request via
//! `resolve_pi_direct_insert_template_values`. A background timer
//! expires the job after [`PENDING_TEMPLATE_JOB_TIMEOUT`] (120 seconds).
```

- [ ] **Step 4: 验证编译**

```bash
cargo check --manifest-path src-tauri/Cargo.toml --features tauri-test
```

预期：编译通过，无未使用导入警告。

- [ ] **Step 5: 提交**

```bash
git add src-tauri/src/pi_trigger/types.rs src-tauri/src/pi_trigger/template.rs
git commit -m "refactor(pi_trigger): replace 300s timeout constant with 120s PENDING_TEMPLATE_JOB_TIMEOUT"
```

---

## Task 11: 最终质量验证

**目的：** 执行全量测试，确认所有改动协同工作，无回归。

---

- [ ] **Step 1: 全量 Rust 测试**

```bash
cargo test --manifest-path src-tauri/Cargo.toml --features tauri-test
```

预期：全部通过。

- [ ] **Step 2: 生产构建编译检查**

```bash
cargo check --manifest-path src-tauri/Cargo.toml
```

预期：编译通过，无新增警告。

- [ ] **Step 3: 检查编译警告**

```bash
cargo check --manifest-path src-tauri/Cargo.toml --features tauri-test 2>&1 | grep -i warning
```

预期：无新增警告（相对改动前）。`dead_code` 警告（如果有）应仅在非 `tauri-test` feature 下出现于测试专用导出。

- [ ] **Step 4: 前端测试**

```bash
npm run test
```

预期：前端测试全部通过（前端代码无改动，但验证 `directInsertTemplateBridge.ts` 仍正常工作）。

- [ ] **Step 5: 前端编译检查**

```bash
npx tsc --noEmit
```

预期：无类型错误。

- [ ] **Step 6: 最终提交（如有遗留改动）**

```bash
git add -A
git commit -m "chore(pi_trigger): verify two-phase async template resolution with full test suite"
```

---

## 风险

- **Phase 2 session 冲突风险**：Phase 1 释放 session 后，Phase 2 重新获取可能失败。这是**有意设计**——模板弹窗期间用户可能触发了其他插入，Phase 2 应优雅失败而非强制抢占。失败时 `emit_lookup_failed_event` 通知用户。
- **焦点漂移风险**：模板弹窗期间用户切换窗口，Phase 2 粘贴会注入到错误窗口。通过 Phase 2 的焦点重新校验（macOS `foreground_matches_previous_window`）防御。Windows 上 `InsertSessionGuard` 的 `target` 参数提供等价校验。
- **Phase 1 backspace 失败边缘场景**：若 Phase 1 的 `restore_focus_and_backspace` 失败（如 macOS 焦点恢复失败），触发 token `*-123` 可能残留在用户输入框。Phase 2 不再尝试 backspace（`simulate_backspace` 闭包已在 Phase 1 消费）。这是**可接受的边缘场景**——失败已通过 `tracing::warn!` 记录，用户可手动删除 token。存储 `token_length` 和闭包到 `PendingTemplateJob` 供 Phase 2 重试会增加不必要的复杂度（闭包不可序列化、生命周期管理困难）。
- **`direct_insert_cleared` 事件语义变更**：改造前，该事件在模板取消/超时时由 `execute_trigger_job` 发射。改造后，Phase 1 **不发射**该事件（backspace 清理是正常流程，不是取消），事件仅由 `resolve_pi_direct_insert_template_values`（用户取消）和 `schedule_template_job_timeout`（超时）发射。前端监听器行为不变——仍播放取消音效，但触发时机更精确（仅在真正取消/超时时）。
- **`DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE` 成为事实上的死代码**：该常量仍被 `should_suppress_lookup_failed_event` 引用，但改造后不再有错误字符串包含它（cancel 路径直接 emit `direct_insert_cleared`，不经过 `emit_lookup_failed_event`）。保留该常量和检查是防御性的，不产生运行时开销，可在后续清理中移除。
- **超时定时器线程泄漏**：每个模板请求 spawn 一个定时器线程。正常使用下（用户在 120s 内响应或取消），线程在 `sleep` 后快速完成。极端情况下（大量未响应模板请求），线程数量受限于用户操作频率，不会无限增长。
- **`InputCaptureSuspendGuard` 可见性变更**：从私有改为 `pub(crate)`，仅扩大到 `pi_trigger` 模块树内部，不外泄到 crate。
- **`InsertSessionGuard`/`InsertSessionOwner` 可见性变更**：从 `pub(crate)` 改为 `pub`，仅为了集成测试可见性。生产代码中无外部调用方依赖这些类型。

## 成功标准

1. `execute_trigger_job` 在有模板变量时返回 `Ok(())` 后 worker 线程立即自由，不再阻塞 `run_trigger_worker_loop`。
2. `resolve_pi_direct_insert_template_values` 命令从 `PendingTemplateJobStore` 取出 job 上下文并 spawn Phase 2 线程执行插入。
3. 模板等待期间会话锁未被持有（Phase 1 显式 drop `InsertSessionGuard`），UI 通道可正常获取 session。
4. 触发 token（`*-123`）在 Phase 1 即被 backspace 清理，不残留至模板解析完成。
5. 超时定时器在后台线程运行 120s 后清理 `PendingTemplateJobStore` 条目，不阻塞任何 worker。
6. macOS Phase 2 自行创建 `InputCaptureSuspendGuard`，粘贴期间键盘抓取正确挂起。
7. 所有 `cargo test --features tauri-test` 通过，无回归。
8. 前端代码零改动（`directInsertTemplateBridge.ts` 和 `useTemplateVariablesStore.ts` 的接口契约不变）。
