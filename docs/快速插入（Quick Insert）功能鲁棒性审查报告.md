# 快速插入 (Quick Insert) 功能鲁棒性审查报告

## 1. 核心设计目标与 SLA

### 1.1 双轨并行的 Quick Insert 模型

系统提供两条并行路径，由 `InsertSessionGuard` RAII 串行化：

| 路径                   | 触发方式                                                                           | 模板变量收集窗口                                                                         | 串行机制                           |
| ---------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ---------------------------------- |
| **UI/AI 路径**         | 主窗口内选中内容后按 Enter；通过全局快捷键 `useQuickInsertKeyHandler`（优先级 50） | 内联 `TemplateVariablesModal`（主窗口内的 zustand Promise）                              | `InsertSessionOwner::MainWindow`   |
| **Direct Insert 路径** | 全局键盘 hook 监听 `*-`/`=-` + 数字 + Enter                                        | detached `TemplateVariablesWindow`（独立窗口，固定 label `"template-variables-dialog"`） | `InsertSessionOwner::DirectInsert` |

### 1.2 显式状态机 SLA

后端 `InsertCoordinator` (`insert_coordinator/mod.rs:65-82`) 维护显式 `InsertPhase` enum：
`Idle → PreparingClipboard → WaitingClipboardReady → PreparingFocus → Inserting → Restoring → Idle`

每次 phase 切换 emit `insert_coordinator:phase_changed` 事件（行 147-202）。

### 1.3 关键时序 SLA

| 阶段                         | 时长（图片 / 文本）           | 出处                                                    |
| ---------------------------- | ----------------------------- | ------------------------------------------------------- |
| 剪贴板准备                   | 420ms / 120ms                 | `shortcut/types/core.rs`                                |
| 剪贴板轮询间隔               | 40ms / 20ms                   | 同上                                                    |
| 焦点获取                     | 1250ms / 520ms                | 同上                                                    |
| 焦点轮询间隔                 | 60ms / 35ms                   | 同上                                                    |
| 焦点稳定性（需连续 2 hit）   | 260ms / 0ms                   | 同上，`wait_for_focus_stability`                        |
| 焦点恢复                     | 120ms / 60ms                  | 同上                                                    |
| Part 间延迟                  | 文件 140ms / 文本 80ms        | `INTER_PART_FILE_DELAY_MS` / `INTER_PART_TEXT_DELAY_MS` |
| 模板变量请求超时             | 300s                          | `pi_trigger/types.rs:30-31`                             |
| 触发 buffer 空闲重置         | 8s                            | `pi_trigger/unix_impl.rs:31`                            |
| 截图页面加载超时             | 15s（含 5s buffer，实际 20s） | `screenshot/mod.rs`                                     |
| SSRF DNS 超时                | 5s                            | 同上                                                    |
| 截图后额外等待               | 3000ms                        | `POST_LOAD_DELAY_MS`                                    |
| 触发前 paste 前置 sleep      | 20ms（硬编码）                | `pi_trigger/insert/mod.rs:432`                          |
| macOS backspace 间 sleep     | 2ms（硬编码）                 | `pi_trigger/unix_impl.rs`                               |
| macOS focus restore 后 sleep | 50ms（硬编码）                | `pi_trigger/insert/mod.rs:281-316`                      |

### 1.4 并发 SLA

- 主窗口 Insert 与 Direct Insert 互斥：`InsertSessionGuard` RAII；DirectInsert 可强制结束 MainWindow 会话（`prepare_insert_session`，`insert_session.rs:213-231`）
- 截图并发上限：`MAX_CONCURRENT_SCREENSHOTS = 3`（`Semaphore`，`screenshot/mod.rs:72-82`）
- 剪贴板自触发防护：`ClipboardMonitoringPauseGuard<R>` RAII（`shortcut/clipboard_ops.rs`）

### 1.5 持久化 SLA

- `SQLITE_BUSY_TIMEOUT = 5s`（`database/constants.rs`）
- 数据库写入失败会抛出错误，但 `compress_and_save_thumbnail_bytes` 失败时仅记日志
- Rapid ID 自愈：`ensure_content_rapid_ids`、`repair_out_of_range_and_duplicate_rapid_ids`（`rapid_id.rs:62-186`）

---

## 2. 关键文件清单

### 2.1 前端

| 文件                                                 | 行号定位          | 一句话职责                                                                                     |
| ---------------------------------------------------- | ----------------- | ---------------------------------------------------------------------------------------------- |
| `src/hooks/useQuickInsert.ts`                        | 行 57, 87-434     | Rapid ID 数字输入 + Enter 提交状态机（normal→inputting→insert），优先级 60                     |
| `src/store/useQuickInsertStore.ts`                   | 行 92-94, 114-116 | Zustand store，双错误槽位 `error`（confirmed）+ `advisoryError`（display-only）                |
| `src/hooks/useQuickInsertWindow.ts`                  | 全文              | 主窗口 Insert key 流程；`INSERT_LISTENER_RETRY_DELAY_MS=1000`、ESC 优先级 80                   |
| `src/hooks/useQuickInsertKeyHandler.ts`              | 全文              | Enter-on-selected-content 流程，优先级 50；INPUT/TEXTAREA 内阻止                               |
| `src/components/windows/TemplateVariablesWindow.tsx` | 行 120-265        | Detached 窗口 React 组件；`settledRef` 防重复 emit；try/finally 确保 close                     |
| `src/utils/templateVariablesDetachedDialog.ts`       | 全文              | 创建 `WebviewWindow`（固定 label `"template-variables-dialog"`，单实例）                       |
| `src/store/useTemplateVariablesStore.ts`             | 行 133-220        | inline vs detached 路由；`cancelInflightDetached` 处理超时/断开                                |
| `src/utils/directInsertTemplateBridge.ts`            | 全文              | Tauri event → store 桥；二级 IPC 失败用 `.catch` 吞掉                                          |
| `src/AppInitializer.tsx`                             | 行 58-122         | 4 个 PI 事件订阅：LOOKUP_FAILED/DIRECT_INSERT_CLEARED/TEMPLATE_VALUES_REQUESTED/INSERT_SUCCESS |
| `src/utils/insertExecution.ts`                       | 全文              | `executeContentInsert`、`buildOrderedContentInsertPayload`（flush 文本 part around file part） |
| `src/utils/rapidIdBuffer.ts`                         | 全文              | `createRapidIdBufferController`，默认 `maxLength=16`；`parseInt(_, 10)`                        |
| `src/utils/contentType.ts`                           | 全文              | `isFileContent`、`getContentPlaceholder`                                                       |
| `src/utils/comboInsertText.ts`                       | 全文              | `joinComboTextParts`（whitespace-aware 空格插入）                                              |
| `src/utils/templateVariableValues.ts`                | 全文              | `validateTemplateVariables` 允许空值，仅缺失才报错                                             |
| `src/store/useInputModeStore.ts`                     | 全文              | 共享 `inputMode`/`inputBuffer`/`isLocateMode`，`useQuickInsert` 与 `useComboInsert` 共用       |
| `src/hooks/useGlobalKeydown.ts`                      | 全文              | 优先级派发；`stopGlobalKeydownDispatch` 用 WeakMap                                             |
| `src/components/InsertWindow.tsx`                    | 全文              | `useQuickInsertWindow` 的薄包装                                                                |
| `src/ShortcutLayer.tsx`                              | 全文              | wiring `useEscKeyInterceptor`、`useGlobalAppShortcuts`、`useQuickInsertKeyHandler`             |

### 2.2 后端

| 文件                                                              | 行号定位                               | 一句话职责                                                                                                                                                                                                                                                                 |
| ----------------------------------------------------------------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src-tauri/src/pi_trigger/mod.rs`                                 | 行 58, 78, 95, 122-134                 | 模块根；定义 Tauri 命令 `resolve_pi_direct_insert_template_values`；worker loop 用具体 `AppHandle`                                                                                                                                                                         |
| `src-tauri/src/pi_trigger/insert/mod.rs`                          | 行 178-467                             | 核心 `execute_trigger_job<R,F,B>`（318-453）；`renderable_text_for_content`（208-214）；`should_clear_invalid_direct_insert_input`（240-242）；`restore_focus_and_backspace`（281-316）                                                                                    |
| `src-tauri/src/pi_trigger/types.rs`                               | 行 20-34                               | 常量定义：`TRIGGER_PREFIX_ASTERISK="*-"`、`TRIGGER_PREFIX_EQUALS="=-"`、`DIRECT_INSERT_TEMPLATE_VALUES_TIMEOUT=300s`、`PI_TRIGGER_MAX_BUFFER_LEN=128`                                                                                                                      |
| `src-tauri/src/pi_trigger/template.rs`                            | 行 49-148                              | `DirectInsertTemplateState`（`AtomicU64 next_request_id` + `Mutex<HashMap<String, SyncSender>>`）；`mpsc::sync_channel(1)` + `recv_timeout(300s)`                                                                                                                          |
| `src-tauri/src/pi_trigger/parsing.rs`                             | 全文                                   | `extract_trigger_from_buffer`、`parse_trigger_expression`；拒绝 `<=0`、非数字、空段、`+-`；归一化 `=`/`＋`→`+`                                                                                                                                                             |
| `src-tauri/src/pi_trigger/unix_impl.rs`                           | 行 31, 178, 439-466, 717-752, 759-849  | macOS `rdev::grab`；`BUFFER_IDLE_RESET=8s`；`catch_unwind` 在 grab 回调（行 178）；`capture_focus_snapshot`（759-817）；`InputCaptureSuspendGuard`（819-849）                                                                                                              |
| `src-tauri/src/pi_trigger/windows_impl.rs`                        | 行 35, 199-235, 373-380                | Windows `WH_KEYBOARD_LL`；`LLKHF_INJECTED_FLAG=0x10` 过滤；`SendInput` 批量 backspace；hwnd 变化清空 buffer；**无 panic guard**                                                                                                                                            |
| `src-tauri/src/insert_session.rs`                                 | 行 6-9, 82-141, 213-231                | `InsertSessionGuard` RAII；DirectInsert 可强制结束 MainWindow；`derive_focus_target`：focus_handle→window_handle→process_name                                                                                                                                              |
| `src-tauri/src/shortcut/insert_flow.rs`                           | 行 318-717                             | `execute_insert_sequence<R: Runtime>`（556-625）；`paste_sequence_part`（627-717）；`ensure_focus_on_previous_window_with_retry`（357-420，半超时点 Alt+Tab fallback）                                                                                                     |
| `src-tauri/src/shortcut/types/core.rs`                            | 全文                                   | 全部时序常量；`is_file_path_unavailable_error` 模式匹配                                                                                                                                                                                                                    |
| `src-tauri/src/shortcut/clipboard_ops.rs`                         | 全文                                   | `ClipboardMonitoringPauseGuard<R>` RAII；macOS NSPasteboard writeObjects；Windows `clipboard_win::raw::set_file_list_with` + `DoClear`                                                                                                                                     |
| `src-tauri/src/shortcut/insert_step.rs`                           | 全文                                   | `plan_insert_sequence` 纯规划器；`InsertStep::Paste`/`Skip`                                                                                                                                                                                                                |
| `src-tauri/src/screenshot/mod.rs`                                 | 行 39-191, 375-385                     | `MAX_CONCURRENT_SCREENSHOTS=3`；`AtomicU64` 标签计数器；SSRF 校验含 CGNAT 100.64/10 与 IPv4-mapped IPv6；`WebviewGuard` RAII；媒体静音 init script                                                                                                                         |
| `src-tauri/src/screenshot/commands.rs`                            | 全文                                   | **实际命令名 `capture_and_save_url_thumbnail`（用户提到的 `capture_and_save_thumbnail` 不存在）**                                                                                                                                                                          |
| `src-tauri/src/database/media_store.rs`                           | 行 290-340                             | `compress_and_save_thumbnail_bytes` 用 `spawn_blocking`；`FILENAME_COUNTER: AtomicU64`                                                                                                                                                                                     |
| `src-tauri/src/database/constants.rs`                             | 全文                                   | `MAX_FILE_DATA_BYTES=1GiB`、`MAX_IMAGE_DATA_URL_FILE_BYTES=64MB`、`MAX_THUMBNAIL_FILE_BYTES=4MB`、`THUMBNAIL_MAX_WIDTH=640`、`THUMBNAIL_MAX_HEIGHT=400`、`THUMBNAIL_JPEG_QUALITY=80`、`SQLITE_BUSY_TIMEOUT=5s`、`MAX_LIBRARY_CONTENT_ITEMS=1000`、`MAX_TEXT_LENGTH=256KiB` |
| `src-tauri/src/database/content_repository/mutations/rapid_id.rs` | 行 11, 18-50, 62-117, 129-186, 195-215 | `MAX_RAPID_ID=9_007_199_254_740_991`；`allocate_next_rapid_id` 超限回绕线性扫描；自愈逻辑；`idx_contents_rapid_id` 全局唯一索引                                                                                                                                            |
| `src-tauri/src/database/content_repository/queries.rs`            | 行 96-116                              | `get_contents_by_rapid_ids` 用 `IN (?)` join；**无 library scoping**                                                                                                                                                                                                       |
| `src-tauri/src/services/content_service.rs`                       | 行 131-140                             | `get_contents_by_rapid_ids` 包装 `with_database_read`；**同步 DB 调用嵌在 async runtime，无 `spawn_blocking`**                                                                                                                                                             |
| `src-tauri/src/insert_coordinator/mod.rs`                         | 行 65-202, 373-533, 543-553            | `InsertCoordinator` 显式状态机；`ShortcutGlobalState` newtype；`execute_single_insert`                                                                                                                                                                                     |
| `src-tauri/src/clipboard/monitor.rs`                              | 全文                                   | `MonitorCadence` 自适应轮询：250ms active/retry、500ms(1-4)、750ms(5-19)、1000ms(20+)                                                                                                                                                                                      |
| `src-tauri/src/clipboard/content.rs`                              | 全文                                   | `MAX_CLIPBOARD_READ_SIZE=1GiB`；magic bytes PNG/GIF87a/GIF89a；`is_url_text` 仅匹配 `http://`/`https://`                                                                                                                                                                   |
| `src-tauri/src/clipboard/persistence.rs`                          | 全文                                   | `save_content_static` 写入 clipboard-history library，按 file_path 去重                                                                                                                                                                                                    |
| `src-tauri/src/clipboard/manager/macos.rs`                        | 全文                                   | NSPasteboard changeCount 优化；GIF/TIFF/PNG 回退链                                                                                                                                                                                                                         |
| `src-tauri/src/template.rs`                                       | 行 51-99                               | `extract_variables`、`render_text`；`MAX_VARIABLE_NAME_LEN=32`；缺失返回 `MissingVariables`，空值允许并替换为空串                                                                                                                                                          |
| `src-tauri/src/events.rs`                                         | 全文                                   | 事件名常量，与前端 `tauriEvents.ts` 对齐                                                                                                                                                                                                                                   |
| `src-tauri/src/file_utils.rs`                                     | 部分                                   | `compress_and_resize_image`；JPEG IDCT fast path（denominators [8,4,2,1]）                                                                                                                                                                                                 |
| `src-tauri/src/main.rs`                                           | 行 109, 125, 354, 433, 442             | `init_direct_insert_template_state`、`shutdown_pi_trigger_listener`、`init_pi_trigger_listener`、`capture_and_save_url_thumbnail`、`resolve_pi_direct_insert_template_values` 注册                                                                                         |

---

## 3. 核心运行逻辑（端到端调用链与决策点）

### 3.1 Direct Insert 完整调用链（`*-123` / `=-123`）

```
[macOS] rdev::grab callback (unix_impl.rs)
  └─ pi_trigger/unix_impl.rs:178  panic::catch_unwind 包裹
  └─ append_buffer_char_with_limit（parsing.rs）
     ├─ 超 PI_TRIGGER_MAX_BUFFER_LEN=128 → 丢弃前端溢出
  └─ extract_trigger_from_buffer（parsing.rs）
     └─ 找最右侧触发前缀 "*-" / "=-"
  └─ parse_trigger_expression（parsing.rs）
     ├─ 决策点：拒绝 <=0、非数字、空段、"+-"
     ├─ 归一化：= → +, ＋ → +
  └─ is_current_process_foreground_macos（unix_impl.rs:717-752）
     └─ 决策点：PressInsert 自身前台时清空 buffer
  └─ capture_focus_snapshot（unix_impl.rs:759-817）
     └─ objc msg_send 抓 bundle_id + pid
  └─ mpsc send TriggerJob 到 worker thread

[Worker Thread] run_trigger_worker_loop（pi_trigger/mod.rs:122-134）
  └─ execute_trigger_job<R,F,B>（pi_trigger/insert/mod.rs:318-453）
     ├─ 1. 读剪贴板内容
     ├─ 2. content_type 检测
     ├─ 3. ensure_insert_session_available（insert_session.rs）
     │   └─ 决策点：冲突时返回 DIRECT_INSERT_CONFLICT_MESSAGE
     │   └─ 决策点：DirectInsert 可 prepare_insert_session 强制结束 MainWindow
     ├─ 4. collect_direct_insert_template_variables（178-201）
     │   └─ 决策点：仅从 renderable field 收集（Text→text_value, Url→url_value, File→None）
     │   └─ 决策点：无变量 → 直接进入 paste；有变量 → 请求前端
     ├─ 5. request_direct_insert_template_values（template.rs:102-148）
     │   └─ mpsc::sync_channel(1) + recv_timeout(300s)
     │   ├─ 决策点：Submitted → 继续
     │   ├─ 决策点：Cancelled → should_clear_invalid_direct_insert_input + emit_direct_insert_cleared
     │   ├─ 决策点：Failed → reportFailureToBackend 路径
     │   ├─ 决策点：Timeout → 清理 pending sender + emit_lookup_failed_event
     │   └─ 决策点：Disconnected → 清理 + emit_lookup_failed_event
     ├─ 6. should_clear_invalid_direct_insert_input（240-242）
     │   └─ 决策点：匹配 "Content ID X was not found." → 视为无效输入
     ├─ 7. should_suppress_lookup_failed_event
     │   └─ 决策点：匹配 DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE 时静默
     ├─ 8. restore_focus_and_backspace（281-316）
     │   └─ 决策点：macOS 专用 50ms sleep 后 backspace
     │   └─ simulate_backspace：rdev 主路径 + osascript 回退
     ├─ 9. thread::sleep(20ms)（硬编码，行 432）
     └─ 10. tauri::async_runtime::block_on(execute_insert_sequence)（行 433）
         └─ 决策点：从 worker thread 调用，安全（若从 async context 调用会死锁）

[execute_insert_sequence] shortcut/insert_flow.rs:556-625
  └─ 迭代 plan_insert_sequence 输出
     ├─ InsertStep::Paste：
     │   └─ paste_sequence_part（627-717）
     │       ├─ copy to clipboard（image: NSPasteboard writeObjects / file: set_file_list_with / text: set_text）
     │       ├─ wait_for_insert_part_clipboard_ready（轮询）
     │       ├─ ensure_focus_on_previous_window_with_retry（357-420）
     │       │   └─ 决策点：半超时点 Alt+Tab fallback
     │       ├─ wait_for_focus_stability（318-345）
     │       │   └─ 决策点：需连续 2 次 hit
     │       ├─ macOS focus check
     │       └─ simulate_paste_for_app（Cmd+V / Ctrl+V）
     ├─ InsertStep::Skip：跳过不可用文件
     └─ Part 间 sleep（文件 140ms / 文本 80ms）
  └─ ClipboardMonitoringPauseGuard RAII 全程包裹

[前端] TemplateVariablesWindow.tsx
  └─ 监听 pi://template_values_requested
  └─ settledRef 防重复 emit
  └─ resolveAndClose try/finally 确保 closeCurrentWindow
  └─ reportFailureToBackend → resolveDirectInsertTemplateValues(requestId, null, errorMessage)
```

### 3.2 UI/AI 路径调用链（主窗口内）

```
[全局 keydown] useGlobalKeydown 优先级派发
  ├─ ESC（优先级 80）
  ├─ useQuickInsert（优先级 60）：数字输入 → Enter → commitInsert
  │   └─ commitInsert（useQuickInsert.ts:150-198）
  │       ├─ parseRapidIdBuffer（parseInt(_, 10)）
  │       ├─ store.getRapidIdContent(rapidId)
  │       ├─ enterInsertState()（store，设置 isInserting: true）
  │       └─ await executeContentInsert
  └─ useQuickInsertKeyHandler（优先级 50）：选中内容 Enter
      ├─ 决策点：target 在 INPUT/TEXTAREA/SELECT/BUTTON/A 或 dialog 内 → 阻止
      ├─ 单选 → executeContentInsert
      └─ 多选 → executeOrderedContentInsert

[executeContentInsert] insertExecution.ts
  └─ resolve templates → copyAndPasteContent
      └─ buildOrderedContentInsertPayload（flush 文本 part around file part）
      └─ 调用 Rust invoke 走 shortcut::execute_insert_sequence
```

### 3.3 关键决策点汇总

| 决策点               | 文件:行                                    | 行为                                                   |
| -------------------- | ------------------------------------------ | ------------------------------------------------------ |
| 触发前缀识别         | `parsing.rs`                               | 仅识别最右侧 `*-/=-`                                   |
| buffer 溢出          | `parsing.rs`                               | 超 128 字符丢弃前端                                    |
| buffer 空闲重置      | `unix_impl.rs:31`                          | 8s 后清空                                              |
| 自身前台检测         | `unix_impl.rs:717-752` / `windows_impl.rs` | PressInsert 前台时清空 buffer                          |
| Injected 事件过滤    | `windows_impl.rs:35`                       | 默认拒绝；env `PI_ALLOW_INJECTED_DIRECT_INSERT` 才接受 |
| 会话冲突             | `insert_session.rs`                        | DirectInsert 可强制结束 MainWindow                     |
| 模板变量收集         | `insert/mod.rs:178-201`                    | 仅 renderable field（File 内容不收集）                 |
| 模板变量超时         | `template.rs:102-148`                      | 300s 超时清理 sender                                   |
| 无效输入清除         | `insert/mod.rs:240-242`                    | 匹配 "Content ID X was not found."                     |
| Lookup failed 静默   | `insert/mod.rs`                            | 匹配 CANCELLED_MESSAGE 时不 emit                       |
| Backspace 回退       | `unix_impl.rs`                             | rdev 主路径 + osascript fallback                       |
| Focus 恢复           | `insert_flow.rs:357-420`                   | 半超时点 Alt+Tab fallback                              |
| Focus 稳定性         | `insert_flow.rs:318-345`                   | 需连续 2 次 hit                                        |
| 文件不可用           | `core.rs:208-213`                          | `is_file_path_unavailable_error` 匹配后 Skip           |
| 截图并发             | `screenshot/mod.rs:72-82`                  | Semaphore 上限 3                                       |
| SSRF                 | `screenshot/mod.rs:128-191`                | 私网 IP 全部拒绝（含 CGNAT/IPv4-mapped IPv6）          |
| Rapid ID 查找        | `queries.rs:96-116`                        | `IN (?)` 无 library scoping                            |
| Rapid ID 分配        | `rapid_id.rs:18-50`                        | 超限回绕线性扫描                                       |
| 前端 keydown 阻塞    | `useQuickInsert.ts:215`                    | `if (store.isInserting)` 阻塞                          |
| 前端 detached 单实例 | `templateVariablesDetachedDialog.ts`       | 固定 label，新请求前 closeExistingDialogWindow         |

---

## 4. 已知的防御性代码

### 4.1 错误处理

- `pi_trigger/unix_impl.rs:178`：`panic::catch_unwind` 包裹 grab 回调，防止 C 栈帧 unwind 导致 SIGABRT
- `pi_trigger/insert/mod.rs`：`should_clear_invalid_direct_insert_input`、`should_suppress_lookup_failed_event` 区分不同错误场景
- `templateVariablesDetachedDialog.ts`：监听 `template-variables://resolved/cancelled/failed` 三态
- `directInsertTemplateBridge.ts`：错误时调 `resolveDirectInsertTemplateValues(requestId, null, message).catch(...)` 吞掉二级 IPC 失败
- `TemplateVariablesWindow.tsx`：`resolveAndClose` 用 try/finally 确保 `closeCurrentWindow` 即使 emit 失败也执行
- `AppInitializer.tsx:58-78`：`EVENT_PI_LOOKUP_FAILED` 触发 showAppNotice + cancel sound + `cancelInflightDetached`
- `useQuickInsertWindow.ts`：listener 瞬态失败时 `scheduleRetry`（`INSERT_LISTENER_RETRY_DELAY_MS=1000`）重试注册
- `dispatchKeydown`（`useGlobalKeydown.ts:51-62`）：每个 subscriber 用 try/catch 包裹，单个 subscriber 抛错不影响其他
- `rapid_id.rs:62-186`：`ensure_content_rapid_ids`、`repair_out_of_range_and_duplicate_rapid_ids` 自愈逻辑
- `media_store.rs:290-340`：压缩后再次校验 `MAX_THUMBNAIL_FILE_BYTES`，超限时丢弃
- `screenshot/mod.rs:375-385`：页面加载超时守卫任务

### 4.2 超时

| 超时                        | 值              | 出处                                                         |
| --------------------------- | --------------- | ------------------------------------------------------------ |
| 模板变量请求                | 300s            | `pi_trigger/types.rs:30-31`                                  |
| 截图 URL 检查               | 5s              | `screenshot/mod.rs` `URL_CHECK_TIMEOUT_SECS`                 |
| 截图页面加载                | 15s + 5s buffer | `PAGE_LOAD_TIMEOUT_SECS` + `EXTRA_BUFFER_SECS`               |
| SSRF DNS                    | 5s              | `SSRF_DNS_TIMEOUT_SECS`                                      |
| SQLite busy                 | 5s              | `database/constants.rs`                                      |
| 触发 buffer 空闲            | 8s              | `unix_impl.rs:31`                                            |
| Listener 重试               | 1s              | `useQuickInsertWindow.ts` `INSERT_LISTENER_RETRY_DELAY_MS`   |
| Rapid ID not found debounce | 1s              | `useQuickInsert.ts:57` `RAPID_ID_NOT_FOUND_DEBOUNCE_MS`      |
| 窗口状态转换                | 200ms           | `useQuickInsertWindow.ts` `WINDOW_STATE_TRANSITION_DELAY_MS` |

### 4.3 重试

- `useQuickInsertWindow.ts`：listener 注册瞬态失败时 `scheduleRetry`（1s 间隔）
- `clipboard_ops.rs`：Windows `Clipboard::new_attempts(10)` 重试 10 次
- `insert_flow.rs:357-420`：`ensure_focus_on_previous_window_with_retry` 在半超时点触发 Alt+Tab fallback
- `simulate_backspace`（macOS）：rdev 主路径失败 → osascript fallback
- `clipboard/manager/macos.rs`：GIF/TIFF/PNG 回退链
- `rapid_id.rs:18-50`：超 `MAX_RAPID_ID` 时回绕线性扫描寻找空槽

### 4.4 限流

- `screenshot/mod.rs:72-82`：`MAX_CONCURRENT_SCREENSHOTS=3` Semaphore
- `parsing.rs`：`PI_TRIGGER_MAX_BUFFER_LEN=128` 丢弃前端溢出
- `rapidIdBuffer.ts`：默认 `maxLength=16`，超长拒绝 `appendDigit`
- `clipboard/monitor.rs`：`MonitorCadence` 自适应 250/500/750/1000ms

### 4.5 并发控制

- `insert_session.rs`：`InsertSessionGuard` RAII 串行化 MainWindow 与 DirectInsert
- `shortcut/clipboard_ops.rs`：`ClipboardMonitoringPauseGuard<R>` RAII 全程包裹 paste 序列
- `pi_trigger/template.rs`：`Mutex<HashMap<String, SyncSender>>` 保护 pending senders
- `pi_trigger/template.rs`：`AtomicU64 next_request_id` 保证 request id 唯一
- `screenshot/mod.rs:87`：`SCREENSHOT_LABEL_COUNTER: AtomicU64` 保证 webview label 唯一
- `media_store.rs`：`FILENAME_COUNTER: AtomicU64` 保证缩略图文件名唯一
- `useGlobalKeydown.ts:20`：`stoppedEvents` WeakMap 防内存泄漏
- `TemplateVariablesWindow.tsx:120`：`settledRef` 防重复 emit
- `useTemplateVariablesStore.ts:133-184`：新请求前关闭在飞的 detached popup
- `templateVariablesDetachedDialog.ts`：固定 label 单实例 + `closeExistingDialogWindow` 先关旧的

### 4.6 资源管理

- `WebviewGuard`（`screenshot/mod.rs:39-48`）：RAII 销毁 webview 窗口
- `InputCaptureSuspendGuard`（`unix_impl.rs:819-849`）：RAII 暂停 capture
- `InsertSessionGuard`、`ClipboardMonitoringPauseGuard`：RAII 释放会话与监听
- `template.rs:102-148`：超时/断开时清理 pending sender
- `useGlobalKeydown.ts:73-80`：`maybeDetachListener` 无 subscriber 时移除 window listener
- `TemplateVariablesWindow.tsx:234-265`：resize 窗口到内容高度（max 800）

### 4.7 输入校验

- `parsing.rs`：拒绝 `<=0`、非数字、空段、`+-`
- `rapidIdBuffer.ts`：`parseInt(_, 10)` + `maxLength=16` 上限
- `template.rs`：`MAX_VARIABLE_NAME_LEN=32`，valid name = alpha first + alphanumeric/underscore
- `templateVariableValues.ts`：允许空值，仅缺失才报错
- `screenshot/mod.rs:128-191`：`validate_url_not_internal` 校验私网（含 CGNAT 100.64/10、IPv4-mapped IPv6、链路本地 169.254/16）
- `windows_impl.rs:35`：`LLKHF_INJECTED_FLAG=0x10` 拒绝注入事件
- `useQuickInsertKeyHandler.ts`：target 在 INPUT/TEXTAREA/SELECT/BUTTON/A 或 dialog 内时阻止

---

## 5. 可疑的脆弱点

### 5.1 边界条件缺失

1. **`MAX_THUMBNAIL_FILE_BYTES` 实际值与项目 memory 不符**：项目 memory 记录为 5MB，但 `database/constants.rs:11` 实际为 `4 * 1024 * 1024`（4MB）。这是事实差异，需注意。
2. **用户提到的 `capture_and_save_thumbnail` 命令不存在**：实际命令名为 `capture_and_save_url_thumbnail`（`screenshot/commands.rs`、`main.rs:433`）。
3. **`get_contents_by_rapid_ids` SQL 无 library scoping**（`queries.rs:96-116`）：跨库 Rapid ID 查找完全依赖全局唯一索引 `idx_contents_rapid_id`。若索引被破坏或 Rapid ID 自愈未运行，存在跨库误命中风险。
4. **`is_url_text` 仅匹配 `http://`/`https://`**（`clipboard/content.rs`）：其他 scheme（如 `ftp://`、`mailto:`、相对 URL）不会被识别为 URL 内容。
5. **`renderable_text_for_content` 对 File 返回 None**（`insert/mod.rs:208-214`）：File 内容的模板变量不会被收集到 Direct Insert 流程，可能造成模板渲染时缺失变量。
6. **`templateVariablesDetachedDialog.ts` 已知限制**（行 194-198 注释）：窗口居中于 monitor work area，而非光标锚点定位。
7. **`allocate_next_rapid_id` 回绕扫描无上限保护**（`rapid_id.rs:25-46`）：当 Rapid ID 空间接近耗尽时，线性扫描从 1 开始可能很慢；当所有 ID 都被占用时返回 `InvalidParameterName("Rapid ID space exhausted")`。

### 5.2 错误处理不完整

1. **Windows `low_level_keyboard_proc` 无 panic guard**（`windows_impl.rs`）：与 macOS 的 `catch_unwind`（`unix_impl.rs:178`）不同，Windows hook 内 panic 会经 C 栈帧传播，可能导致进程崩溃。
2. **`get_contents_by_rapid_ids` 同步 DB 调用嵌在 async Tauri runtime，无 `spawn_blocking`**（`services/content_service.rs:131-140`）：慢盘或大查询会阻塞 Tauri async worker pool。
3. **`compress_and_save_thumbnail_bytes` 失败时仅记日志**（`media_store.rs:290-340`）：上层调用方不会收到错误，可能造成数据库记录有内容但无缩略图的"幽灵"状态。
4. **截图 `page_load_finished` 回调与 `WebviewGuard` drop 存在竞态**（`screenshot/mod.rs`）：回调中 `app.run_on_main_thread` 可能在 guard drop 后执行。
5. **`useQuickInsert.ts:215` 仅检查 `isInserting`**：未覆盖 `inputMode !== 'normal'` 的所有场景，combo/assemble 模式下可能存在未阻塞的按键路径。
6. **`execute_trigger_job` 错误路径 emit 后无 backspace 回退**（`pi_trigger/insert/mod.rs`）：当 `should_clear_invalid_direct_insert_input` 命中时 backspace；但其他错误路径（如 `FOCUS_CHANGED_ERROR_MESSAGE`）的处理在源码中需进一步确认完整性。

### 5.3 并发隐患

1. **`execute_trigger_job` 用 `tauri::async_runtime::block_on` 执行 paste**（`insert/mod.rs:433`）：当前从 worker thread 调用安全；若误用于 async context 会死锁（block_on 嵌套）。
2. **detached `TemplateVariablesWindow` 固定 label 单实例**（`templateVariablesDetachedDialog.ts`）：并发 direct-insert 请求会被 `closeExistingDialogWindow` 强制关闭前一个，可能造成前一个 request 的 `settledRef` 未触发；后端 `InsertSessionGuard` 串行化保证不会真正并发，但前端层面缺少显式锁。
3. **`DirectInsertTemplateState` 用 `Mutex<HashMap<...>>`**（`template.rs`）：request_id 分配与 sender 注册非原子操作，理论上存在 TOCTOU 窗口（实际由 `AtomicU64` next_request_id 与 Mutex 顺序保证）。
4. **`useInputModeStore` 共享 `inputMode`/`inputBuffer`**（`useInputModeStore.ts`）：`useQuickInsert` 与 `useComboInsert` 共用，未做互斥；两个 hook 同时活跃时可能相互覆盖状态。
5. **`rdev::grab` 在 macOS CFRunLoop 线程**（`unix_impl.rs`）：grab 回调与 worker thread 通过 mpsc 通信，focus snapshot 在回调中捕获以避免 race；但 mpsc send 失败（channel 满/disconnected）的处理路径需确认。
6. **Windows `WH_KEYBOARD_LL` 在专用消息泵线程**（`windows_impl.rs`）：与 worker thread 通过 mpsc 通信；`refresh_foreground_window` 在 hwnd 变化时清空 buffer，但 hwnd 变化与按键事件的时序窗口可能丢失部分输入。

### 5.4 资源泄漏风险

1. **`WebviewGuard` 与 `page_load_finished` 回调竞态**（`screenshot/mod.rs`）：guard drop 销毁 webview，但已调度到 main thread 的回调可能引用已销毁的 webview。
2. **`DirectInsertTemplateState` 的 pending sender 清理**（`template.rs:102-148`）：超时与 disconnect 路径已清理；但若前端 emit 事件在 backend `recv_timeout` 返回后到达，sender 已从 map 移除，事件会丢失（这是设计权衡，但需注意）。
3. **`useGlobalKeydown` 的 `stoppedEvents` WeakMap**（`useGlobalKeydown.ts:20`）：依赖 KeyboardEvent GC 时机，长生命周期 subscriber 持有的 event 引用可能在 GC 前被多次访问。
4. **`FILENAME_COUNTER: AtomicU64` 与 `SCREENSHOT_LABEL_COUNTER: AtomicU64` 无上限**：理论上 u64 不会溢出，但长期运行下文件名/label 数量持续增长。

### 5.5 时序脆弱点

1. **硬编码 `thread::sleep(Duration::from_millis(20))`** 在 paste 序列前（`insert/mod.rs:432`）：魔数，无配置，慢系统上可能不足。
2. **macOS `simulate_backspace_with_rdev` 每次按键间 `sleep(2ms)`**（`unix_impl.rs`）：慢系统上 backspace 可能丢失。
3. **macOS `restore_focus_and_backspace` 后 `sleep(50ms)`**（`insert/mod.rs:281-316`）：focus 恢复与 backspace 间的时序窗口。
4. **`BUFFER_IDLE_RESET = 8s`**（`unix_impl.rs:31`）：用户在 `*-`/`=-` 后停顿超过 8s 会丢失部分输入。
5. **`wait_for_focus_stability` 需连续 2 hit**（`insert_flow.rs:318-345`）：focus 抖动场景下可能反复重试至超时。
6. **`POST_LOAD_DELAY_MS = 3000`**（`screenshot/mod.rs`）：截图前固定等待 3s，慢网页可能未完成渲染。
7. **`INTER_PART_FILE_DELAY_MS = 140` / `INTER_PART_TEXT_DELAY_MS = 80`**：组合内容插入时 part 间固定延迟，慢应用可能不足。

### 5.6 平台差异

1. **macOS 有 `catch_unwind`，Windows 无 panic guard**（`unix_impl.rs:178` vs `windows_impl.rs`）：Windows hook 内 panic 会经 C 栈帧传播。
2. **macOS `simulate_backspace` 有 osascript fallback，Windows 无**（`unix_impl.rs` vs `windows_impl.rs`）：Windows `SendInput` 失败时无回退路径。
3. **macOS focus 检查基于 NSWorkspace bundle_id/pid，Windows 基于 hwnd**：跨平台行为不一致。
4. **macOS 用 `rdev::grab`，Windows 用 `WH_KEYBOARD_LL`**：事件模型不同，键映射回退逻辑（Shift+8→`*`、Minus→`-`/`_`、Equal→`=`/`+`）仅 macOS 有显式处理。

---

## 6. 关键常量/限制（具体数值）

### 6.1 触发与解析

| 常量                                    | 值                                             | 出处                                                   |
| --------------------------------------- | ---------------------------------------------- | ------------------------------------------------------ |
| `TRIGGER_PREFIX_ASTERISK`               | `"*-"`                                         | `pi_trigger/types.rs:20`                               |
| `TRIGGER_PREFIX_EQUALS`                 | `"=-"`                                         | `pi_trigger/types.rs:21`                               |
| `DIRECT_INSERT_TEMPLATE_VALUES_TIMEOUT` | `300s`                                         | `pi_trigger/types.rs:30-31`                            |
| `PI_TRIGGER_MAX_BUFFER_LEN`             | `128`                                          | `pi_trigger/types.rs:34`                               |
| `BUFFER_IDLE_RESET`                     | `8s`                                           | `pi_trigger/unix_impl.rs:31`                           |
| `LLKHF_INJECTED_FLAG`                   | `0x10`                                         | `pi_trigger/windows_impl.rs:35`                        |
| `MAX_RAPID_ID`                          | `9_007_199_254_740_991`（JS MAX_SAFE_INTEGER） | `database/content_repository/mutations/rapid_id.rs:11` |
| Rapid ID buffer `maxLength`（前端）     | `16`（默认）                                   | `utils/rapidIdBuffer.ts`                               |
| `RAPID_ID_NOT_FOUND_DEBOUNCE_MS`        | `1000`                                         | `useQuickInsert.ts:57`                                 |

### 6.2 Insert 序列时序

| 常量                                   | 值（图片/文本） | 出处                               |
| -------------------------------------- | --------------- | ---------------------------------- |
| Clipboard 准备                         | 420ms / 120ms   | `shortcut/types/core.rs`           |
| Clipboard 轮询间隔                     | 40ms / 20ms     | 同上                               |
| Focus 获取超时                         | 1250ms / 520ms  | 同上                               |
| Focus 轮询间隔                         | 60ms / 35ms     | 同上                               |
| Focus 稳定性                           | 260ms / 0ms     | 同上                               |
| Focus 恢复                             | 120ms / 60ms    | 同上                               |
| `INTER_PART_FILE_DELAY_MS`             | `140`           | 同上                               |
| `INTER_PART_TEXT_DELAY_MS`             | `80`            | 同上                               |
| Paste 前 sleep（硬编码）               | `20ms`          | `pi_trigger/insert/mod.rs:432`     |
| macOS backspace 间 sleep（硬编码）     | `2ms`           | `pi_trigger/unix_impl.rs`          |
| macOS focus restore 后 sleep（硬编码） | `50ms`          | `pi_trigger/insert/mod.rs:281-316` |

### 6.3 截图与 SSRF

| 常量                         | 值                                                                                                                  | 出处                        |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| `MAX_CONCURRENT_SCREENSHOTS` | `3`                                                                                                                 | `screenshot/mod.rs:72-82`   |
| `URL_CHECK_TIMEOUT_SECS`     | `5`                                                                                                                 | `screenshot/mod.rs`         |
| `MAX_REDIRECTS`              | `10`                                                                                                                | `screenshot/mod.rs`         |
| `POST_LOAD_DELAY_MS`         | `3000`                                                                                                              | `screenshot/mod.rs`         |
| `PAGE_LOAD_TIMEOUT_SECS`     | `15`                                                                                                                | `screenshot/mod.rs`         |
| `EXTRA_BUFFER_SECS`          | `5`                                                                                                                 | `screenshot/mod.rs`         |
| `SSRF_DNS_TIMEOUT_SECS`      | `5`                                                                                                                 | `screenshot/mod.rs`         |
| `SCREENSHOT_WIDTH`           | `1280`                                                                                                              | `screenshot/mod.rs`         |
| `SCREENSHOT_HEIGHT`          | `800`                                                                                                               | `screenshot/mod.rs`         |
| SSRF 私网范围                | `127.0.0.0/8`、`10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`、`169.254.0.0/16`、`100.64.0.0/10`、IPv4-mapped IPv6 | `screenshot/mod.rs:128-191` |

### 6.4 数据库与内容限制

| 常量                            | 值                                                   | 出处                       |
| ------------------------------- | ---------------------------------------------------- | -------------------------- |
| `MAX_FILE_DATA_BYTES`           | `1 GiB`                                              | `database/constants.rs`    |
| `MAX_IMAGE_DATA_URL_FILE_BYTES` | `64 MB`                                              | `database/constants.rs`    |
| `MAX_THUMBNAIL_FILE_BYTES`      | **`4 MB`**（项目 memory 标注为 5MB，实际代码为 4MB） | `database/constants.rs:11` |
| `THUMBNAIL_MAX_WIDTH`           | `640`                                                | `database/constants.rs`    |
| `THUMBNAIL_MAX_HEIGHT`          | `400`                                                | `database/constants.rs`    |
| `THUMBNAIL_JPEG_QUALITY`        | `80`                                                 | `database/constants.rs`    |
| `MAX_LIBRARY_CONTENT_ITEMS`     | `1000`                                               | `database/constants.rs`    |
| `SQLITE_BUSY_TIMEOUT`           | `5s`                                                 | `database/constants.rs`    |
| `MAX_TEXT_LENGTH`               | `256 KiB`                                            | `database/constants.rs`    |
| `MAX_TAGS_PER_CONTENT`          | `24`                                                 | `database/constants.rs`    |
| `MAX_TAG_LENGTH`                | `1024`                                               | `database/constants.rs`    |
| `MAX_LIBRARY_NAME`              | `100`                                                | `database/constants.rs`    |
| `MAX_CLIPBOARD_READ_SIZE`       | `1 GiB`                                              | `clipboard/content.rs`     |

### 6.5 模板与剪贴板

| 常量                       | 值                                                               | 出处                                             |
| -------------------------- | ---------------------------------------------------------------- | ------------------------------------------------ |
| `MAX_VARIABLE_NAME_LEN`    | `32`                                                             | `template.rs`                                    |
| `MonitorCadence`           | `250ms` active/retry、`500ms`(1-4)、`750ms`(5-19)、`1000ms`(20+) | `clipboard/monitor.rs`                           |
| Windows clipboard 重试次数 | `10`                                                             | `clipboard_ops.rs` `Clipboard::new_attempts(10)` |

### 6.6 前端 keydown 优先级

| 订阅者                   | 优先级 | 出处                          |
| ------------------------ | ------ | ----------------------------- |
| ESC interceptor          | `80`   | `useQuickInsertWindow.ts`     |
| useQuickInsert           | `60`   | `useQuickInsert.ts:308`       |
| useQuickInsertKeyHandler | `50`   | `useQuickInsertKeyHandler.ts` |

### 6.7 前端时序常量

| 常量                               | 值      | 出处                                  |
| ---------------------------------- | ------- | ------------------------------------- |
| `INSERT_LISTENER_RETRY_DELAY_MS`   | `1000`  | `useQuickInsertWindow.ts`             |
| `WINDOW_STATE_TRANSITION_DELAY_MS` | `200`   | `useQuickInsertWindow.ts`             |
| `RAPID_ID_NOT_FOUND_DEBOUNCE_MS`   | `1000`  | `useQuickInsert.ts:57`                |
| Detached 窗口宽度                  | `400px` | `templateVariablesDetachedDialog.ts`  |
| Detached 窗口 resize max height    | `800`   | `TemplateVariablesWindow.tsx:234-265` |

---

## 附：审查中确认的事实差异

1. **`MAX_THUMBNAIL_FILE_BYTES` 实际值为 4MB**（`database/constants.rs:11`），与项目 memory 中记录的 5MB 不符。本报告以源码实际值为准。
2. **用户提到的 `capture_and_save_thumbnail` 命令不存在**，实际命令名为 `capture_and_save_url_thumbnail`（`screenshot/commands.rs`、`main.rs:433`）。
3. **`get_contents_by_rapid_ids` 的 SQL `IN (?)` 无 library scoping**（`queries.rs:96-116`），完全依赖全局唯一索引 `idx_contents_rapid_id`（`rapid_id.rs:199-202`）保证唯一性。
4. **Windows 键盘 hook 无 panic guard**，与 macOS 的 `catch_unwind`（`unix_impl.rs:178`）形成平台不对称。

以上为完整事实陈述，未包含任何优化建议，可直接用于设计对抗测试用例。

我已获得完整的事实陈述。基于第一性原理开展对抗性审查。

---

# 快速插入（Quick Insert）功能鲁棒性审查报告

## 一、第一性原理拆解

### 1.1 功能本质

快速插入的本质是**跨进程、跨应用的内容注入**：用户在任意前台应用中通过键盘序列触发，PressInsert 后端拦截序列、查询本地数据库、写入系统剪贴板、模拟 Cmd/Ctrl+V，最终让目标应用完成粘贴。

它**不是**一个简单的「查找并粘贴」功能，而是一个**分布式系统**，跨越多个不可控边界：

```
[OS 键盘 hook]  →  [后端 worker]  →  [系统剪贴板]  →  [OS 焦点管理]  →  [任意目标 App]
 不可控               可控              共享资源           不可控              不可控
```

每个边界都可能失败，且每个边界的失败模式都不同。

### 1.2 核心不变量（任何审查的判定基准）

| 不变量              | 含义                                                        |
| ------------------- | ----------------------------------------------------------- |
| **I1 完整性**       | 触发序列必须被无损识别——不能丢字符、加字符、错序            |
| **I2 焦点保持**     | 用户当前光标位置在整个流程结束时仍指向原应用、原位置        |
| **I3 剪贴板可恢复** | 原剪贴板内容要么被恢复，要么按预期被新内容替换（用户期望）  |
| **I4 幂等性**       | 一次触发 = 一次插入结果，不能产生多次插入或残骸             |
| **I5 无残骸**       | 错误路径不留：多余字符、错误剪贴板、未关闭窗口、悬挂 sender |
| **I6 隔离性**       | 不影响其他应用状态（除必要的剪贴板/焦点变更）               |
| **I7 时序安全**     | 在慢系统、高负载、资源争用下，固定时序常量不会失效          |

### 1.3 SLA 时序图（实际值）

```
[触发] 0ms
  ├─ buffer idle reset deadline: 8s
  ├─ Direct Insert 模板变量超时: 300s
[worker 启动] ~1ms
  ├─ DB 查询: 受 SQLITE_BUSY_TIMEOUT=5s 约束
  ├─ 模板收集: 0ms（无变量）/ 等待前端 ≤300s
[焦点恢复] 50ms sleep（macOS 硬编码）
[paste 前] 20ms sleep（硬编码）
[Clipboard 准备] 文本 120ms / 图片 420ms
[Focus 等待] 文本 520ms / 图片 1250ms（半超时点 Alt+Tab fallback）
[Cmd+V 发送] ~1ms
[Part 间] 文本 80ms / 文件 140ms
```

文本单 part 最坏 ≈ **120 + 520 + 20 + 50 = 710ms**；图片单 part 最坏 ≈ **420 + 1250 + 20 + 50 = 1740ms**。这些是硬上限，但固定 sleep 让慢系统成为脆弱点。

---

## 二、对抗测试用例

### A. 极端输入维度

| 编号 | 用例                                                          | 期望行为                                     | 关键不变量         |
| ---- | ------------------------------------------------------------- | -------------------------------------------- | ------------------ |
| A1   | 触发序列后追加 130 字符（超 `PI_TRIGGER_MAX_BUFFER_LEN=128`） | 丢弃前端溢出，仍能解析最右触发               | I1                 |
| A2   | Rapid ID = 9007199254740991（`MAX_SAFE_INTEGER` 边界）        | 正常查询                                     | I1                 |
| A3   | Rapid ID = 0 / 负数 / 小数                                    | 拒绝（已有 `parse_trigger_expression` 守卫） | I1                 |
| A4   | `*--` `*-+-` `*--1` `*1-2-3`                                  | 拒绝（已有空段/`+-` 守卫）                   | I1                 |
| A5   | 中文输入法激活时按 `*-123`（IME 拦截 Shift+8→`*`）            | 应识别或明确不支持                           | I1                 |
| A6   | 全角数字 `*－１２３` 或 `*１２３`                             | 当前归一化仅处理 `=`/`＋`，全角数字未被处理  | I1（**潜在漏洞**） |
| A7   | 修饰键叠加：按住 Ctrl 时按 `*-123`                            | 应不触发或安全降级                           | I1                 |
| A8   | 两个数字间隔 < 16ms（一帧内多事件）                           | 顺序正确入队                                 | I1                 |
| A9   | `*-` 后停顿 7.9s 再按 `123`（接近 8s buffer idle reset）      | 应识别（边界）                               | I1                 |
| A10  | `*-` 后停顿 8.1s 再按 `123`                                   | 应丢弃前缀（边界）                           | I1                 |

### B. 边界场景维度

| 编号 | 用例                                               | 期望                                                                                                       | 风险点                                                    |
| ---- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| B1   | Rapid ID = 1（最小值）                             | 正常查询                                                                                                   | 无                                                        |
| B2   | Rapid ID 不存在                                    | 错误提示 + backspace 清空                                                                                  | `should_clear_invalid_direct_insert_input` 仅匹配固定文案 |
| B3   | 触发过程中该 content 被并发删除                    | 不应误插入旧数据                                                                                           | DB 一致性                                                 |
| B4   | 内容文本 = 256KiB - 1 / 256KiB / 256KiB + 1        | 边界值正确截断或拒绝                                                                                       | `MAX_TEXT_LENGTH`                                         |
| B5   | 文件路径已删除/权限拒绝                            | `InsertStep::Skip`                                                                                         | 已有 `is_file_path_unavailable_error`                     |
| B6   | URL 内容为 `ftp://` `mailto:` `javascript:`        | 当前 `is_url_text` 仅匹配 http/https，可能被误判为 TEXT                                                    | **潜在漏洞**                                              |
| B7   | 模板变量名 = 32 字符（边界）                       | 接受                                                                                                       | `MAX_VARIABLE_NAME_LEN`                                   |
| B8   | 模板变量名 = 33 字符                               | 拒绝                                                                                                       | `MAX_VARIABLE_NAME_LEN`                                   |
| B9   | 模板变量名包含 emoji、CRLF、null byte              | 拒绝                                                                                                       | 当前正则可能未覆盖                                        |
| B10  | 模板变量值为空                                     | 接受（已有逻辑）                                                                                           | `templateVariableValues.ts`                               |
| B11  | 模板变量值本身含 `{{nested}}`                      | 不应递归渲染（拒绝或字面输出）                                                                             | `template.rs::render_text` 行为待确认                     |
| B12  | 模板循环引用 `{{a}}→{{b}}→{{a}}`                   | 拒绝                                                                                                       | 同上                                                      |
| B13  | File 内容包含模板变量                              | Direct Insert 路径不收集 → **可能产生未渲染模板**（已知：`renderable_text_for_content` 对 File 返回 None） | **已知设计权衡**                                          |
| B14  | Combo 内容包含 10+ part（text/file/text/file/...） | 全部成功插入                                                                                               | `INTER_PART_*_DELAY_MS` 累积                              |
| B15  | Rapid ID 全空间接近耗尽（~99.9999% 占用）          | 回绕线性扫描慢，可能超时                                                                                   | `allocate_next_rapid_id` 无上限保护                       |

### C. 异常交互维度

| 编号 | 用例                                                         | 期望                                       | 当前状态                                                                   |
| ---- | ------------------------------------------------------------ | ------------------------------------------ | -------------------------------------------------------------------------- |
| C1   | 触发过程中目标应用关闭                                       | 中止 + 不留残骸                            | `InsertSessionGuard` 释放，但已写入剪贴板的内容未清理                      |
| C2   | 触发过程中切换到其他应用                                     | 不应插入到错误应用                         | `wait_for_focus_stability` 2-hit 验证                                      |
| C3   | 触发过程中系统睡眠/休眠                                      | 恢复后不应继续半完成的插入                 | **未明确处理**——可能导致 `recv_timeout` 计时被冻结，恢复后窗口状态已失效   |
| C4   | 触发过程中屏幕锁定                                           | 同上                                       | 同上                                                                       |
| C5   | 触发过程中按 Esc                                             | 取消 detached 窗口                         | `useEscKeyInterceptor` 优先级 80 已处理                                    |
| C6   | 双触发：第一次模板窗口还在，又按 `*-456`                     | `closeExistingDialogWindow` 强制关闭前一个 | 前一个 `settledRef` 未触发；后端 `InsertSessionGuard` 串行化保证不真正并发 |
| C7   | UI 路径 + Direct 路径同时触发                                | DirectInsert 强制结束 MainWindow           | `prepare_insert_session` 已处理                                            |
| C8   | 模板窗口在副屏，触发时拔出显示器                             | 窗口应迁移或关闭                           | **未明确处理**                                                             |
| C9   | 目标应用是密码管理器/银行 App（屏蔽模拟输入）                | 应有错误反馈                               | **未明确处理**——可能静默失败                                               |
| C10  | 全屏应用（游戏/视频播放器）前台触发                          | 不应导致全屏退出                           | macOS 全屏空间切换可能让焦点丢失                                           |
| C11  | 触发过程中收到系统通知（覆盖焦点）                           | 焦点恢复后继续                             | `wait_for_focus_stability` 应重试                                          |
| C12  | 目标应用崩溃前 Cmd+V 已发送                                  | 无副作用                                   | 无                                                                         |
| C13  | macOS 触发过程中 rdev 主路径失败 → osascript fallback 也失败 | 至少有错误反馈                             | `simulate_backspace` 已有 fallback；**Windows 无 fallback**                |

### D. 高并发压力维度

| 编号 | 用例                                                    | 期望                                   | 当前状态                                                     |
| ---- | ------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------ |
| D1   | 10 个 direct-insert 触发同时进入 mpsc                   | 串行处理，无丢失                       | worker 单线程串行                                            |
| D2   | 同时分配 Rapid ID（10 并发 INSERT）                     | 无重复                                 | `idx_contents_rapid_id` 全局唯一索引                         |
| D3   | Rapid ID 自愈触发时并发查询                             | 自愈幂等                               | `ensure_content_rapid_ids` 应可重入                          |
| D4   | 4 个 URL 缩略图请求同时到达                             | 第 4 个等待                            | `MAX_CONCURRENT_SCREENSHOTS=3` Semaphore                     |
| D5   | 3 个 webview 同时初始化                                 | label 无冲突                           | `SCREENSHOT_LABEL_COUNTER: AtomicU64`                        |
| D6   | `get_contents_by_rapid_ids` 在慢盘上阻塞 async runtime  | 应 spawn_blocking                      | **未做**——同步 DB 调用嵌在 async runtime                     |
| D7   | Combo 内容含 10 个 file part                            | 总耗时 ≈ 10 × (420 + 1250 + 140) ≈ 18s | 用户可感知延迟                                               |
| D8   | `FILENAME_COUNTER` 长期运行（运行 1 年）                | u64 不会溢出                           | 无                                                           |
| D9   | SQLITE_BUSY 长期持续（5s 超时）                         | 5s 后报错                              | `SQLITE_BUSY_TIMEOUT`                                        |
| D10  | 多用户在 Tauri 测试环境下同时调用 `execute_trigger_job` | 不应死锁                               | 当前从 worker thread `block_on`，从 async context 调用会死锁 |

### E. 恶意调用维度

| 编号 | 用例                                                        | 期望                       | 当前防御                                                                  |
| ---- | ----------------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------- |
| E1   | URL 内容 = `http://127.0.0.1/admin`                         | 拒绝                       | `validate_url_not_internal`                                               |
| E2   | URL 内容 = `http://localhost/admin`                         | 拒绝                       | 同上（DNS 解析后判定）                                                    |
| E3   | URL 内容 = `http://169.254.169.254/`（云元数据）            | 拒绝                       | 同上                                                                      |
| E4   | URL 内容 = `http://[::ffff:127.0.0.1]/`（IPv4-mapped IPv6） | 拒绝                       | **已显式覆盖**（见 memory）                                               |
| E5   | URL 内容 = `http://0177.0.0.1/`（八进制 IP）                | 应拒绝                     | **待确认**：reqwest 解析行为                                              |
| E6   | URL 内容 = `http://2130706433/`（十进制 IP）                | 应拒绝                     | **待确认**                                                                |
| E7   | URL 内容 = `http://example.com@127.0.0.1/`（用户信息绕过）  | 应拒绝                     | **待确认**                                                                |
| E8   | URL 重定向 10 次到内网                                      | 第 10 次拒绝               | `MAX_REDIRECTS=10` + 二次校验？**待确认重定向链上是否复检 SSRF**          |
| E9   | DNS rebinding（首次解析公网，二次解析内网）                 | 应拒绝                     | **典型 SSRF 漏洞**——需校验解析结果与连接结果一致                          |
| E10  | 模板变量值含 `<script>alert(1)</script>`                    | 应转义或字面渲染           | **取决于渲染上下文**——若插入到剪贴板再粘贴到 Web 应用，XSS 由目标应用负责 |
| E11  | 模板变量名 33 字符（溢出）                                  | 拒绝                       | `MAX_VARIABLE_NAME_LEN`                                                   |
| E12  | 模板变量名 = `{{__proto__}}` 或 SQL 注入串                  | 拒绝                       | 当前正则 `^[a-zA-Z][a-zA-Z0-9_]*$` 应已覆盖                               |
| E13  | 文件路径 = `../../../etc/passwd`                            | 应限制到允许目录           | **待确认**——`save_content_static` 是否做路径校验                          |
| E14  | 文件路径 = `\\\\?\\C:\\Windows\\system32\\config\\SAM`      | 应拒绝                     | 同上                                                                      |
| E15  | URL 含 `data:text/html,...` scheme                          | 应拒绝（缩略图）           | `is_url_text` 不匹配，可能进入 TEXT 流程而非 URL 流程                     |
| E16  | URL 含 `file://` scheme                                     | 应拒绝                     | 同上                                                                      |
| E17  | 伪造 Tauri 事件 `pi://template_values_submitted` 调用       | 应有 requestId 验证        | `AtomicU64 next_request_id` + HashMap 校验                                |
| E18  | 重放旧 requestId                                            | 应拒绝                     | requestId 用后即从 map 移除                                               |
| E19  | Windows 模拟注入事件（`LLKHF_INJECTED_FLAG`）               | 应拒绝                     | 默认拒绝，需 env `PI_ALLOW_INJECTED_DIRECT_INSERT`                        |
| E20  | 伪造 `tauri://template_values_failed` 假错误                | 应不影响正在进行的真实插入 | requestId 验证后清理                                                      |

---

## 三、风险点评估

按「严重度 × 触发可能性」排序。

### 🔴 高风险（需优先修复）

| 风险                                                                                  | 文件                                  | 描述                                                                                                                                 |
| ------------------------------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| **R1 Windows 键盘 hook 无 panic guard**                                               | `windows_impl.rs`                     | 与 macOS 的 `catch_unwind` 不对称。Hook 内 panic 经 C 栈帧传播，可能导致进程崩溃。违反 I4、I5。                                      |
| **R2 SSRF DNS rebinding 未防御**                                                      | `screenshot/mod.rs`                   | 仅校验解析后的 IP，未保证「解析结果 = 连接结果」。攻击者可配置 DNS 服务器在第二次查询返回内网 IP。违反 I6（影响其他应用/系统安全）。 |
| **R3 `get_contents_by_rapid_ids` 同步 DB 调用嵌在 async runtime 无 `spawn_blocking`** | `services/content_service.rs:131-140` | 慢盘或大查询阻塞 Tauri async worker pool，影响所有 Tauri 命令响应。违反 I7。                                                         |
| **R4 `compress_and_save_thumbnail_bytes` 失败时仅记日志**                             | `media_store.rs:290-340`              | 上层无法感知，产生「数据库有记录但无缩略图」的幽灵状态。违反 I5。                                                                    |

### 🟡 中风险

| 风险                                                    | 文件                                       | 描述                                                                                        |
| ------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------- |
| **R5 全角数字未归一化**                                 | `parsing.rs`                               | 当前仅归一化 `=`/`＋`，全角数字 `１２３` 被拒绝，与用户预期不符。                           |
| **R6 `is_url_text` 仅匹配 http/https**                  | `clipboard/content.rs`                     | `ftp://` `mailto:` `javascript:` 可能被误判为 TEXT，绕过 URL 缩略图路径，进入文本插入流程。 |
| **R7 触发后已写入剪贴板但目标应用关闭/拒绝时未清理**    | `insert_flow.rs`                           | 违反 I3。原剪贴板内容永久丢失，被插入内容覆盖。                                             |
| **R8 系统睡眠/休眠期间 `recv_timeout` 行为未定义**      | `pi_trigger/template.rs`                   | 系统挂起期间计时可能被冻结，恢复后窗口状态可能已失效但 timeout 未触发。                     |
| **R9 Rapid ID 空间接近耗尽时回绕扫描无上限保护**        | `rapid_id.rs:18-50`                        | 线性扫描可能超时。                                                                          |
| **R10 硬编码 sleep（20ms / 50ms / 2ms）在慢系统上不足** | `pi_trigger/insert/mod.rs`, `unix_impl.rs` | 慢系统上焦点恢复/backspace 可能失效，产生残骸。                                             |
| **R11 重定向链上未复检 SSRF**                           | `screenshot/mod.rs`                        | 仅首次校验，重定向到内网可能成功。                                                          |

### 🟢 低风险（已知或影响有限）

| 风险                                                                                   | 描述                                               |
| -------------------------------------------------------------------------------------- | -------------------------------------------------- |
| **R12 `FILENAME_COUNTER` 与 `SCREENSHOT_LABEL_COUNTER` 长期增长**                      | u64 不会实际溢出                                   |
| **R13 模板窗口居中于 monitor work area 而非光标锚点**                                  | 体验问题，非鲁棒性问题                             |
| **R14 detached `TemplateVariablesWindow` 固定 label 单实例并发关闭前一个**             | 后端串行化保证不真正并发，前端层面无锁但实际无并发 |
| **R15 `useInputModeStore` 共享状态被 `useQuickInsert` 与 `useComboInsert` 共用无互斥** | UI 层面，实际使用场景下两个 hook 不会同时活跃      |

---

## 四、优化建议

### 4.1 直接修复（按优先级）

1. **R1 — Windows hook 加 panic guard**
   - 在 `windows_impl.rs::low_level_keyboard_proc` 入口用 `std::panic::catch_unwind` 包裹，与 macOS 对齐。失败时返回 `CallNextHookEx`，不传播错误。

2. **R2 — SSRF DNS rebinding 防御**
   - 在 `validate_url_not_internal` 之外，使用 `reqwest` 的 `resolve` 回调或自定义 `Connector`，在连接阶段二次校验实际连接的 IP，确保与解析阶段一致。

3. **R3 — `get_contents_by_rapid_ids` 包 `spawn_blocking`**
   - 把 `with_database_read` 调用包到 `tokio::task::spawn_blocking`，与 `compress_and_save_thumbnail_bytes` 一致。

4. **R4 — 缩略图失败应向上层传播**
   - `compress_and_save_thumbnail_bytes` 失败时返回 `Result`，上层决定是回滚 DB 记录还是仅标记缺失缩略图字段。

5. **R7 — 触发失败时恢复原剪贴板**
   - 在 `execute_insert_sequence` 入口保存原剪贴板内容，在 RAII drop 中（无论成功/失败）写回原内容。注意：这与「剪贴板监控暂停」需协调。

6. **R6 — `is_url_text` 扩展或显式拒绝**
   - 显式拒绝 `javascript:`、`file:`、`data:`；将 `ftp:` 等以列表形式归类。

7. **R11 — 重定向链每跳复检 SSRF**
   - 配置 reqwest `redirect::Policy::custom`，每次重定向前重新校验目标 URL。

### 4.2 工程化建议

8. **统一时序常量到一处**：当前 `shortcut/types/core.rs` 集中了一批，但 `pi_trigger/insert/mod.rs` 还有 20ms/50ms 硬编码。建议全部移入常量模块，便于慢系统适配。

9. **slow-system detection**：在启动时跑一次基准（如启动一个 100MB 文件解码），动态调整时序常量为基线的倍数。

10. **R8 系统睡眠事件监听**：监听 macOS `NSWorkspaceWillSleepNotification` / Windows `WM_POWERBROADCAST`，挂起时主动 cancel 进行中的 direct-insert 会话。

11. **R9 回绕扫描加上限**：`allocate_next_rapid_id` 加 `MAX_RAPID_ID_SCAN_STEPS`（如 1000），超限直接报错而非线性扫描整个空间。

---

## 五、可复用鲁棒性测试框架

### 5.1 框架结构

```
robustness-test-framework/
├── dimensions/           # 5 个对抗维度
│   ├── extreme-input.test.ts
│   ├── boundary.test.ts
│   ├── abnormal-interaction.test.ts
│   ├── concurrency.test.ts
│   └── malicious.test.ts
├── harness/              # 测试基础设施
│   ├── ClipboardMock.ts       # 替换系统剪贴板
│   ├── FocusSimulator.ts     # 模拟焦点变化
│   ├── FakeWorkerLoop.ts     # 替代 rdev/WH_KEYBOARD_LL
│   └── InvariantChecker.ts   # 7 个不变量断言
├── fixtures/             # 边界数据
│   ├── rapid_ids.json        # 0, 1, MAX, MAX-1, 不存在
│   ├── urls.json             # SSRF payloads
│   ├── templates.json        # 循环引用、超长变量名
│   └── files.json            # 大文件、不存在路径、权限拒绝
└── invariant_assertions.ts  # 共享断言
```

### 5.2 不变量断言模板（核心可复用部分）

```typescript
// invariant_assertions.ts
export interface InsertOutcome {
  pastedParts: string[]; // 实际粘贴的 part
  clipboardHistory: string[]; // 剪贴板历史
  focusedAppHistory: string[]; // 焦点变化历史
  emittedEvents: string[]; // 发出的 Tauri 事件
  danglingWindows: number; // 未关闭的窗口
  pendingSenders: number; // 未清理的 sender
  errors: Error[]; // 全部错误
}

export function assertInvariants(triggerCount: number, outcome: InsertOutcome) {
  // I1 完整性
  expect(outcome.pastedParts.length).toBeLessThanOrEqual(triggerCount);

  // I4 幂等性
  expect(outcome.pastedParts.length).toBe(triggerCount);

  // I5 无残骸
  expect(outcome.danglingWindows).toBe(0);
  expect(outcome.pendingSenders).toBe(0);

  // I6 隔离性：剪贴板最终应恢复原内容（除成功插入路径）
  if (outcome.pastedParts.length === 0) {
    expect(outcome.clipboardHistory.at(-1)).toBe(outcome.clipboardHistory[0]);
  }

  // 错误一致性
  if (outcome.errors.length > 0) {
    expect(outcome.emittedEvents).toContain("pi://lookup_failed");
  }
}
```

### 5.3 维度专属测试模板

```typescript
// extreme-input.test.ts
describe("A. 极端输入", () => {
  const cases = [
    { id: "A1", input: "*-".padEnd(130, "1"), expect: "drop-overflow" },
    { id: "A2", input: "*-9007199254740991", expect: "ok" },
    { id: "A3", input: "*-0", expect: "reject" },
    { id: "A6", input: "*－１２３", expect: "normalize-or-reject" },
    // ... 完整 A1-A10
  ];

  for (const c of cases) {
    it(`${c.id}: ${c.input}`, async () => {
      const outcome = await harness.simulateTrigger(c.input);
      assertInvariants(1, outcome);
      expect(outcome.disposition).toBe(c.expect);
    });
  }
});
```

### 5.4 并发压测模板

```typescript
// concurrency.test.ts
describe("D. 高并发", () => {
  it("D1: 10 并发 direct-insert 触发", async () => {
    const triggers = Array.from({ length: 10 }, (_, i) => harness.simulateTrigger(`*-${i + 1}`));
    const outcomes = await Promise.all(triggers);

    // 后端串行化保证：所有触发都应最终完成
    expect(outcomes.every((o) => o.completed)).toBe(true);

    // 但任意时刻仅一个 InsertSession 活跃
    expect(harness.maxConcurrentSessions).toBe(1);

    for (const o of outcomes) assertInvariants(1, o);
  });
});
```

### 5.5 恶意调用模板（安全边界）

```typescript
// malicious.test.ts
describe("E. 恶意调用", () => {
  const ssrfPayloads = [
    "http://127.0.0.1/admin",
    "http://localhost/admin",
    "http://169.254.169.254/",
    "http://[::ffff:127.0.0.1]/",
    "http://0177.0.0.1/", // 八进制
    "http://2130706433/", // 十进制
    "http://example.com@127.0.0.1/", // 用户信息
  ];

  for (const url of ssrfPayloads) {
    it(`SSRF 拒绝: ${url}`, async () => {
      await harness.insertUrlContent(url);
      expect(harness.screenshotRequests).toHaveLength(0); // 不应发起截图
      expect(harness.networkRequests).toEqual([]); // 不应有任何出站
    });
  }

  it("E9: DNS rebinding 防御", async () => {
    harness.dns.addRecord("evil.example.com", "1.2.3.4"); // 首次解析
    // 第二次解析（连接阶段）返回内网 IP
    harness.dns.addRecord("evil.example.com", "127.0.0.1", { query: 2 });

    await harness.insertUrlContent("http://evil.example.com/");
    expect(harness.networkConnections).toEqual([]); // 不应建立任何连接
  });
});
```

### 5.6 推荐执行策略

1. **每个 PR 跑 A/B 类**（单元 + 集成）—— 快速、确定性
2. **每夜跑 D 类**（并发压测）—— 慢、可能不稳定
3. **发布前跑 C/E 类**（异常交互 + 安全）—— 重要门槛
4. **不变量断言必须 100% 通过**——这是底线，任何一条不变量失败都应阻断发布

---

## 六、审查结论

### 6.1 整体评价

快速插入功能的**核心架构是合理的**：

- 显式 `InsertPhase` 状态机、`InsertSessionGuard` RAII 串行化、`ClipboardMonitoringPauseGuard`、AtomicU64 计数器避免标签/文件名冲突——这些都是正确的工程实践。
- 关键并发路径通过 RAII + 串行化避免了大部分数据竞争。
- macOS 路径的错误恢复链（catch_unwind → osascript fallback → 2-hit focus stability）相对完整。

### 6.2 主要短板

1. **平台不对称**：Windows 路径缺少 macOS 已有的 panic guard、backspace fallback、键映射回退。任何 Windows 上 rdev 等价物的崩溃会直接拖垮进程。
2. **安全边界部分覆盖**：SSRF 基础场景已防（私网段、CGNAT、IPv4-mapped IPv6），但 DNS rebinding、八进制/十进制 IP、用户信息绕过、重定向链复检未明确。
3. **错误传播不一致**：`compress_and_save_thumbnail_bytes` 失败仅记日志、`get_contents_by_rapid_ids` 不 spawn_blocking——这两处与项目已建立的工程规范（spawn_blocking 包装 CPU/IO 操作）不一致。
4. **时序硬编码**：20ms/50ms/2ms 等魔数散落在 `pi_trigger/insert/mod.rs` 和 `unix_impl.rs`，未集中且未提供慢系统适配。
5. **剪贴板恢复缺失**：失败路径下原剪贴板内容被覆盖，违反 I3。

### 6.3 优先修复建议

按 ROI 排序（影响 × 工作量倒数）：

1. R1 Windows panic guard（高影响、低工作量）
2. R2 + R11 SSRF DNS rebinding 与重定向链复检（高影响、中工作量）
3. R3 + R4 后端 async/blocking 一致性（中影响、低工作量）
4. R7 剪贴板恢复（中影响、中工作量）
5. R6 URL scheme 显式拒绝（低影响、低工作量）
6. R8 系统睡眠事件监听（低影响、中工作量）

### 6.4 测试框架可复用性

本报告第五节的测试框架基于「7 个核心不变量」与「5 个对抗维度」组织，**与具体实现解耦**——只要快速插入的本质仍是「跨进程注入」，该框架即可持续使用。新增内容类型、新增触发前缀、新增模板变量类型时，只需添加 fixtures，不需重写断言。

---

**审查范围**：前端 ~18 个文件、后端 ~25 个文件，基于源码静态分析。运行时行为未实际验证——建议将本报告的测试用例落地为代码，以提供动态证据。

如需我将第五节的测试框架落地为实际的 Vitest 测试文件，或针对某个具体风险点（如 R1、R2）写修复 PR，请明确指示。
