# CLAUDE.md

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

Before adding code, stop at the first option that satisfies the requirement:

1. Do not build it if the requirement does not need it.
2. Reuse the existing helper, utility, or established project pattern.
3. Prefer the standard library or a native platform capability.
4. Use an already-installed dependency.
5. Only then add the smallest correct implementation.

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

### Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:

- For bug fixes, trace the root cause and check sibling callers before patching a single symptom.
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

## Agent Collaboration

- Use `$sol-advisor:orchestration` to plan every task, and follow its preflight checks, five-part implementation specification, task-routing rules, primary-agent verification, and final-review requirements.
- Delegate all implementation work according to task shape:
  - Routine, mechanical, or clearly bounded work: `sol_advisor_luna_implementer`
  - Complex, context-heavy, high-risk, or judgment-intensive work: `sol_advisor_terra_implementer`
- Delegate all reviews to `sol_advisor_sol_reviewer`. Implementers must not review their own work, and the reviewer must not participate in implementation.
- The primary agent owns requirement clarification, architecture and task decomposition, implementation-lane routing, inspection of the actual diff, rerunning verification commands, adjudicating reviewer feedback, and final acceptance.
- Do not substitute built-in agents, similarly named agents, or other models for these roles. If a Skill preflight check, role-availability check, or runtime-routing verification fails, stop the affected workflow and report the reason clearly.

---

## Document Management

- When adding new features, removing existing features, or making major changes to features, the README.md file must be updated synchronously
- CLAUDE.md must be updated simultaneously when updating AGENTS.md

---

## 项目结构

| 目录         | 说明                    |
| ------------ | ----------------------- |
| `src/`       | React + TypeScript 前端 |
| `src-tauri/` | Rust 后端               |
| `www/`       | 官网                    |
| `docs/`      | 产品文档                |
| `dist/`      | 构建输出                |

---

## 开发命令

```bash
# 主要开发命令（需要完整 Tauri 桌面环境）
npm run tauri:dev    # 全量桌面应用（前端 HMR + Rust 后端）

# 打包
npm run tauri:build  # 全量桌面应用打包
```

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

## 测试

- 前端：`src/tests/*.test.ts`（Vitest + happy-dom）
- 后端：`src-tauri/tests/`
- 所有行为变更需包含测试和回归用例。
- 浏览器自动化没有抓手去驱动或验证此项目最核心的原生桌面行为，禁止尝试通过浏览器自动化测试此项目。
- 测试套件专注于业务逻辑验证，禁止新增 UI 相关测试用例（界面元素定位、样式验证、交互模拟等）。仅保留并增强针对核心业务代码的测试：纯函数（数据转换/校验/解析/排序）、zustand store（通过 getState 直接断言状态）、Tauri API 包装层（invoke 调用与数据映射）、renderHook 钩子逻辑（无 DOM 断言）、工具函数与类型守卫。

---

## Commit 规范

### Header 行

格式：`type(scope): description`

- **type**（必填）：小写，取值限定为 `feat` | `fix` | `docs` | `refactor` | `test` | `chore` | `style`
- **scope**（建议填写）：小写，用括号包裹，标识本次变更涉及的模块/功能区域（如 `template`、`clipboard`、`content`、`database`、`window`）。当变更跨多个模块且无法归一时，省略 scope（即 `type: description`）
- **description**：祈使句语气动词开头（如 preserve、add、remove、update），**小写首字母**，**不以句号结尾**，描述变更的效果/结果而非实现细节，力求一行内概括

### Body 正文

- Header 行后空一行，再写 body
- 使用 `-` 开头的 bullet 列表，逐条列出本次提交包含的具体变更
- 每条 bullet 以**祈使句动词开头**（如 Remove、Move、Simplify、Add、Replace、Update），与 header description 语气一致
- 每条 bullet 描述一个**具体、可追溯**的变更点，可附带简短的「原因/目的」说明（如 `to match backend render_text behavior`）
- bullet **不以句号结尾**
- 全文使用**英文**

### Footer

- **不写 footer**

### 示例

```
fix(template): preserve whitespace in variable values and improve dialog positioning

- Remove trim() from variable value processing to match backend render_text behavior
- Move dialog window show() call before repositioning check to ensure proper display
- Simplify dialog positioning logic by removing redundant show() calls
- Maintain focus handling only when repositioning occurs successfully
```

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
- `pretauri:build*` 脚本只执行版本同步、i18n 和 API 分层检查，不会修改版本；版本递增只能显式执行 `version:bump:*`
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
