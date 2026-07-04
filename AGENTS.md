# AGENTS.md

## Behavioral Guidelines

### Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:

- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

### Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

### Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:

- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:

- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

### Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:

- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:

```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

### Plan Execution Discipline

**Plans are hypotheses, not contracts. Audit them against the core goal.**

When executing an external plan (docs/\*.md, spec, or user-supplied task list):

- **Audit before executing.** Re-read the plan's stated goal, then scan every task asking: "Does this directly serve the goal, or is it speculative infrastructure?" Tasks labeled "for future", "foundation for", "预留", "基础设施" are red flags — surface them to the user before implementation, do not silently build them.
- **Zero-caller ban.** A new module, function, or type must have at least one business caller in the same change. "Will be used later" is not a caller. If no caller exists, do not create it — propose it as a future task instead.
- **Goal vs. task distinction.** "All 14 tasks done" ≠ "goal achieved". Before declaring success, verify the goal itself against runtime behavior, not just task checkboxes. If a task is done but the goal is unmet, the task list was incomplete — say so.
- **No filler follow-ups.** When writing evaluation reports or "next steps" lists, every item must trace to a concrete, demonstrated gap or pain point. Padding a list for "completeness" is itself over-engineering. If there is nothing to recommend, say "no further work" — do not invent items.
- **No tautological tests.** A test must exercise runtime behavior. Tests that only assert what the compiler already guarantees (Default impl values, match arms exhaustive, struct field assignment) are dead weight. If a module's only tests are tautological, the module is likely dead code.

When in doubt, defer to `Simplicity First` above. A plan that violates it is a plan to push back on, not a plan to obey.

---

## Document Management

- When adding new features, removing existing features, or making major changes to features, the README.md file must be updated synchronously
- CLAUDE.md must be updated simultaneously when updating AGENTS.md

---

## 项目结构

| 目录         | 说明                                                                   |
| ------------ | ---------------------------------------------------------------------- |
| `src/`       | React + TypeScript 前端（components, hooks, store, api, utils, types） |
| `src-tauri/` | Rust 后端（database, clipboard, shortcut, window 等模块）              |
| `www/`       | 独立官网与支付站点                                                     |
| `docs/`      | 产品文档（含 `researches/i18n-glossary.md` 术语对照表）                |
| `dist/`      | 构建输出                                                               |

---

## 开发命令

```bash
# 主要开发命令（需要完整 Tauri 桌面环境）
npm run tauri:dev    # 全量桌面应用（前端 HMR + Rust 后端）

# 前端独立构建（不含 Tauri 后端，仅用于静态检查/构建产出）
npm run dev          # Vite 开发服务器（仅 UI 预览，无后端数据）
npm run build        # 前端生产构建

# 打包
npm run tauri:build  # 全量桌面应用打包（win/mac）

# 测试
npm run test         # Vitest 测试（前端）
npm run i18n:check   # 验证 i18n 中英文件键结构一致
worldnpm run i18n:unused  # 检测源码中未引用的 i18n key
cargo test --manifest-path src-tauri/Cargo.toml --features tauri-test   # Rust 测试（含 tauri-test 集成测试）
```

> **注意**：`npm run dev` 仅启动 Vite 开发服务器，不包含 Tauri Rust 后端。
> 数据加载、剪贴板监听、文件系统操作等功能需要完整的 `npm run tauri:dev` 环境。
> 所有开发和调试应以 `npm run tauri:dev` 为主要入口。

版本管理：`npm run version:bump:patch|minor|major`（自动同步 package.json / Cargo.toml / tauri.conf.json）。

---

## 命名规范

| 类型       | 规范                 | 示例                                           |
| ---------- | -------------------- | ---------------------------------------------- |
| React 组件 | PascalCase.tsx       | `QuickInsertPanel.tsx`                         |
| Hooks      | useSomething.ts      | `useQuickInsert.ts`                            |
| Stores     | useSomethingStore.ts | `useModalStore.ts`                             |
| Rust 模块  | snake_case.rs        | `database.rs`                                  |
| Tauri 命令 | snake_case           | `get_libraries`                                |
| 前端事件   | `://` 分隔           | `clipboard://new`                              |
| 前端 API   | CamelCase 包装       | `createLibrary()` → `invoke("create_library")` |

---

## 关键规则

### **内容语义模型**：三类顶层类型 + FILE 子分类

- 三个顶层内容类型（`content_type` ∈ `"text" | "url" | "file"`）：
  - `TEXT` — 文本内容
  - `URL` — 链接内容（顶层类型，**不是** media）
  - `FILE` — 文件内容（含图片/视频/音频/文档等）
- `FILE` 的 media/non-media 子分类在**预览层**按扩展名判定，不在数据库或注册表中建模：
  - 前端：`getPreviewCategory(filePath)` 返回 `"image" | "video" | "audio" | "generic"`（见 `src/utils/filePreview.ts`）
  - 后端：`is_known_media_extension(ext)`（见 `src-tauri/src/file_utils.rs`）
- `contentTypeRegistry.isFile(type)` 仅对 `FILE` 返回 `true`；`isFileContent(content)` 是运行时判定函数（见 `src/utils/contentType.ts`）
- "is media extension" 与 "is FILE" 是不同概念：前者按文件扩展名判定，后者按 `content_type` 判定

### **Modal 快捷键管理**：全局快捷键在 modal/dialog 打开时必须禁用

- `useModalStore` 管理的 modals：状态已由 `isAnyModalOpen()` 检查
- 本地 state 管理的 dialogs：需调用 `registerExternalDialog()` / `unregisterExternalDialog()`

### **useEffect 清理**

```typescript
// CORRECT — cleanup 在 if 块内返回
useEffect(() => {
  if (isOpen) {
    register();
    return () => unregister();
  }
}, [isOpen]);

// WRONG — cleanup 中的条件判断会导致 stale closure
```

### 多个独立 dialog 使用独立的 useEffect

### **zustand v5 API**：选择器 + 浅比较必须用 `useShallow`

```typescript
// CORRECT — zustand v5
import { useShallow } from "zustand/react/shallow";
useStore(useShallow((state) => ({ a: state.a, b: state.b })));

// WRONG — zustand v4 旧 API，v5 中会导致无限渲染循环，页面白屏
import { shallow } from "zustand/shallow";
useStore(selector, shallow);
```

---

## 架构决策记录（ADR）

> 本节记录已确认的架构决策，防止后续开发或审查中产生决策漂移。新增条目时请注明日期与来源。

### ADR-0001：跨库 Rapid ID 隔离——有意设计，非缺陷

- **日期**：2026-07-03
- **来源**：`docs/组合插入功能对抗性审查报告.md` R4
- **决策**：`get_contents_by_rapid_ids` 的 SQL 查询不做 `library_id` 过滤，允许跨库命中 Rapid ID。
- **理由**：Rapid ID 是全局唯一标识符，通过数据库索引 `idx_contents_rapid_id`（`CREATE UNIQUE INDEX ... ON contents(rapid_id)`，见 `src-tauri/src/database/content_repository/mutations/rapid_id.rs`）保证跨库不重复。跨库命中是预期行为，而非安全缺陷。
- **约束**：不得在 `get_contents_by_rapid_ids` 中添加 `library_id` 过滤条件，除非 Rapid ID 的全局唯一性保证被废除。
- **审查提示**：后续鲁棒性/对抗性审查不应再将"跨库 Rapid ID 命中"列为风险项。

### ADR-0002：FILE 路径无沙箱限制——有意设计，非缺陷

- **日期**：2026-07-03
- **来源**：`docs/组合插入功能对抗性审查报告.md` R8
- **决策**：`detect_skippable_file_path_error`（`src-tauri/src/shortcut/types/insert_part.rs`）仅检查文件存在性，不做路径范围限制（无白名单/沙箱）。
- **理由**：`file_path` 由用户在管理内容时自行指定，应用定位为个人效率工具，不应限制用户引用任意路径的文件。添加路径白名单会破坏用户已有工作流（如引用系统目录下的文件）。
- **约束**：不得在 `detect_skippable_file_path_error` 或相关逻辑中添加路径范围限制，除非内容管理模型发生根本变化（如引入多用户/共享场景）。
- **审查提示**：后续鲁棒性/对抗性审查不应再将"FILE 路径无沙箱"列为风险项。

### ADR-0003：重复 Rapid ID 不去重——有意设计，非缺陷

- **日期**：2026-07-03
- **来源**：`docs/组合插入功能对抗性审查报告.md` R9；`docs/直接插入功能鲁棒性对抗审查报告.md` P2-3
- **决策**：从解析到插入的全链路不对 Rapid ID 去重。`parse_trigger_expression`（`src-tauri/src/pi_trigger/parsing.rs:31-51`）将 `*-1+1+1` 解析为 `[1, 1, 1]`，`build_direct_insert_parts_from_contents`（`src-tauri/src/pi_trigger/insert/mod.rs`）对每个 ID 独立查找并添加到 parts，不做去重，每个 ID 出现一次就产生一次粘贴。
- **理由**：重复 ID 是用户主动选择的行为——用户可能需要将同一段文字或同一个文件连续粘贴多次。去重会移除这一能力，且"什么算重复"的判定标准因场景而异，强制去重反而会引入意外行为。
- **约束**：不得在 `parse_trigger_expression` 或 `build_direct_insert_parts_from_contents` 中添加去重逻辑，除非有明确的用户需求要求改变此行为。
- **审查提示**：后续鲁棒性/对抗性审查不应再将"重复 Rapid ID 不去重"列为风险项。

### ADR-0004：模板弹窗无超时——事件驱动终止，非定时器清理

- **日期**：2026-07-03
- **来源**：`docs/superpowers/reports/2026-07-03-template-async-two-phase-adversarial-review.md` → 用户决策
- **决策**：两阶段异步模板解析中，`PendingTemplateJob` 不设超时。不使用后台定时器线程（`schedule_template_job_timeout`）或超时常量（`PENDING_TEMPLATE_JOB_TIMEOUT`）清理过期任务。弹窗一直等待，直到用户主动操作或新的插入操作接管。
- **终止条件**（覆盖所有实际场景）：
  1. 用户填完模板点插入 → `resolve_pi_direct_insert_template_values` → `pending_store.remove()`
  2. 用户关闭弹窗 / 按 Escape → 弹窗 destroyed → bridge 调 `resolve(id, null)` → `remove()`
  3. 新的直接插入（带模板）→ `requestTemplateVariablesDetached` 先调 `closeExistingDialogWindow()`，旧弹窗关闭触发清理链
  4. 新的直接插入（无模板）/ 组合插入 / 快速插入 → `EVENT_PI_INSERT_SUCCESS` → `cancelInflightDetached()`
  5. 查找失败 → `EVENT_PI_LOOKUP_FAILED` → `cancelInflightDetached()`
- **理由**：
  - `PendingTemplateJob` 是轻量数据结构（几个 i64 + String + Vec<Content>），即使无限期驻留内存占用可忽略。
  - 强制超时（无论 120s 还是 300s）要求用户在固定时间内完成填写，体验不佳。
  - 事件驱动终止覆盖所有实际使用场景；唯一"永不终止"的场景是用户走开且永不回来，此时内存占用仍可忽略，应用重启自动清零。
- **约束**：不得重新引入超时常量或后台定时器清理机制。如需限制 pending job 生命周期，应通过增加新的终止事件（而非定时器）实现。
- **审查提示**：后续鲁棒性/对抗性审查不应再将"无超时导致资源泄漏"列为风险项。

### ADR-0005：Phase 2 焦点重新校验——平台对等性要求

- **日期**：2026-07-03（2026-07-04 更新：同步 ADR-0007 实现细节）
- **来源**：`docs/superpowers/reports/2026-07-03-template-async-two-phase-adversarial-review.md` P1
- **决策**：`execute_trigger_job_phase2`（`src-tauri/src/pi_trigger/insert/mod.rs`）在执行粘贴前必须重新校验前台窗口焦点。macOS 使用 `validate_phase2_focus_target` 比较 `pending_job.target` 中记录的触发时稳定窗口标识符（`kCGWindowNumber`，格式 `focus:bundle:com.app#wid:<u32>`，见 ADR-0007）与当前前台窗口；Windows 使用 `is_same_foreground_window` 比较触发时捕获的 HWND（从 `pending_job.target.key` 提取）。
- **理由**：模板弹窗期间用户可能切换窗口。若不校验，Phase 2 粘贴会注入到错误窗口，造成数据泄露或误操作。`InsertSessionGuard` 仅检查 session 冲突，不比较 target 与当前前台窗口，不能替代焦点校验。
- **约束**：Phase 2 焦点校验必须同时覆盖 macOS 和 Windows。macOS 校验必须使用稳定窗口标识符（`kCGWindowNumber`），不得回退到可变窗口标题比较（见 ADR-0007）。新增平台支持时必须提供等价校验。不得移除焦点校验或将其降级为仅 `InsertSessionGuard` 的 target 检查。
- **审查提示**：后续鲁棒性/对抗性审查不应将"Phase 2 焦点漂移"列为风险项（已有防御），但应检查平台覆盖完整性。

### ADR-0006：Phase 1 coordinator 状态一致性——根因修复（P2-5）

- **日期**：2026-07-03（2026-07-03 更新：P2-5 根因修复）
- **来源**：`docs/superpowers/reports/2026-07-03-template-async-two-phase-adversarial-review.md` P0 + `docs/直接插入功能鲁棒性对抗审查报告.md` P2-5
- **决策**：`begin_clipboard_prepare()` 仅在同步路径（`execute_trigger_job_sync`）中调用，不得在 `execute_trigger_job` 的共享入口处调用。异步路径（有模板变量）在整个 Phase 1 期间保持 `Idle` 状态，因为 Phase 1 不执行任何剪贴板操作。`execute_trigger_job` 异步路径返回 `Ok(())` 前仍保留 `reset_to_idle()` 作为防御性 no-op。Phase 2 的所有错误出口路径必须调用 `shortcut_state.error(&e)`（`Error → Idle` 转换）。
- **理由**：原设计在 `execute_trigger_job` 入口处调用 `begin_clipboard_prepare()`，导致异步路径在 `PreparingClipboard` 状态下停留整个 Phase 1 期间（lookup、收集变量、发射请求、backspace、存储 job），但实际上没有剪贴板操作。根因修复将 `begin_clipboard_prepare()` 移至 `execute_trigger_job_sync`，使 coordinator phase 在两条路径中都准确反映实际操作。
- **约束**：任何修改 Phase 1/Phase 2 控制流的代码必须保证所有出口路径（成功、失败、取消）都正确恢复 coordinator 到 `Idle`。不得在 `begin_clipboard_prepare()` 之后、`reset_to_idle()` 之前引入新的提前返回路径（同步路径内）。异步路径不得调用 `begin_clipboard_prepare()`。
- **审查提示**：后续审查应验证 Phase 1/Phase 2 所有 `return` 语句前 coordinator 状态是否一致。异步路径不应观察到 `PreparingClipboard` 状态。

### ADR-0007：macOS 窗口身份使用 `kCGWindowNumber` 而非窗口标题

- **日期**：2026-07-04
- **来源**：`docs/直接插入功能第一性原理对抗审查报告-20260704.md` P1-3
- **决策**：macOS 使用 `kCGWindowNumber`（`CGWindowListCopyWindowInfo` 返回的稳定整数窗口 ID）作为窗口身份标识，替代可变的窗口标题文本。`ForegroundWindowInfo` 新增 `window_id: Option<u32>` 字段承载该 ID；`focus_handle` 格式从 `bundle:com.app#window:Title` 改为 `bundle:com.app#wid:<u32>`；`validate_phase2_focus_target` 比较整数 `wid` 而非标题字符串。Windows 已使用稳定 `HWND`（`window_handle`），策略保持不变，`window_id` 在 Windows 上为 `None`。
- **理由**：窗口标题是可变显示文本，保存文件、显示脏标记、切换标签页、导航 URL 等都会使其变化，不能作为稳定的窗口身份依据。`kCGWindowNumber` 在窗口生命周期内稳定，且与 Windows 使用 `HWND` 的策略对等，使跨平台焦点校验都基于 OS 提供的稳定标识符。
- **约束**：不得将窗口标题重新作为 macOS Phase 2 焦点校验的主要依据；不得在 `#wid:` 格式之外重新引入 `#window:Title` 作为窗口身份标识；新增平台支持时必须提供等价稳定窗口标识符，并在 `window_id`/`window_handle` 中承载。`is_terminal_target` 等依赖 `focus_handle` 后缀的解析逻辑必须使用 `split('#')` 等通用方式剥离后缀，不得硬编码 `#window:`。
- **审查提示**：后续鲁棒性/对抗性审查不应再将"macOS 窗口标题变化导致 Phase 2 焦点校验失败"列为风险项。

---

## 测试

- 前端：`src/tests/*.test.ts`（Vitest + happy-dom）
- 后端：`src-tauri/tests/`
- 所有行为变更需包含测试和回归用例。
- 浏览器自动化没有抓手去驱动或验证此项目最核心的原生桌面行为，禁止尝试通过浏览器自动化测试此项目。
- 测试套件专注于业务逻辑验证，禁止新增 UI 相关测试用例（界面元素定位、样式验证、交互模拟等）。仅保留并增强针对核心业务代码的测试：纯函数（数据转换/校验/解析/排序）、zustand store（通过 getState 直接断言状态）、Tauri API 包装层（invoke 调用与数据映射）、renderHook 钩子逻辑（无 DOM 断言）、工具函数与类型守卫。

---

## Commit 规范

- Conventional Commits：`fix(ui):`, `refactor:` 等。保持 scope 单一。

---

## 平台同步规范（macOS & Windows）

### 同步追踪机制

| 命令                       | 用途                 |
| -------------------------- | -------------------- |
| `npm run platform:compare` | 生成平台代码差异报告 |
| `npm run platform:diff`    | 仅生成平台 diff      |
| `npm run platform:report`  | 生成进度报告         |

### 平台差异文件

| 模块       | macOS                      | Windows                          |
| ---------- | -------------------------- | -------------------------------- |
| 快捷键触发 | `pi_trigger/macos_impl.rs` | `pi_trigger/windows_impl.rs`     |
| 依赖       | `objc`, `cocoa`, `rdev`    | `clipboard-win`, `windows` crate |

### 同步检查清单

**功能开发时**：

- [ ] 新功能是否需要平台特定实现？
- [ ] 若是，需同时实现 macOS 和 Windows 版本
- [ ] 使用 `#[cfg(target_os = "macos")]` 和 `#[cfg(windows)]` 条件编译

**测试验证时**：

- [ ] 在两个平台分别运行 `npm run test`
- [ ] Rust 测试：`cargo test --manifest-path src-tauri/Cargo.toml`
- [ ] 检查 `npm run platform:compare` 报告无新增差异

**版本发布时**：

- [ ] 运行 `npm run platform:compare` 确认平台代码同步
- [ ] 版本号已同步（`package.json` / `Cargo.toml` / `tauri.conf.json`）
- [ ] 两个平台的构建命令均成功：
  - `npm run tauri:build:mac`
  - `npm run tauri:build:win`

### 进度追踪文档

- 进度模板：`docs/platform-sync/progress-template.md`
- 差异报告：`docs/platform-sync/platform-diff-report.md`
- 当前报告：`docs/platform-sync/progress-report.md`

---

## 开发注意事项

- `src/main.jsx` 当前仍是桌面前端入口，除非有明确原因，不要改成其他入口形式
- `pretauri:build*` 脚本会自动执行补丁版本号递增，不要把它当作普通本地校验命令随便运行
- 版本号需要在以下文件间保持同步：
  - `package.json`
  - `src-tauri/Cargo.toml`
  - `src-tauri/tauri.conf.json`
- 根项目与网站项目是两个独立的 `npm` 工作区，需要分别安装依赖

---

## 配置与安全

- 不要提交真实的 Supabase 或其他第三方密钥
- 敏感配置请放入环境变量或本地专用配置文件
- 许可相关实现位于：`src-tauri/src/license.rs`
- AI provider / function 配置由桌面端设置中心管理，并持久化到本地设置中
