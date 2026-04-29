# AGENTS.md

## IRON LAWS

- IF A SKILL APPLIES TO YOUR TASK, YOU DO NOT HAVE A CHOICE. YOU MUST USE IT. This is not negotiable. This is not optional. You cannot rationalize your way out of it
- Simplicity First: ALWAYS adhere to the KISS principle and YAGNI principle, NEVER OVER-ENGINEER
- Essential Thinking: FIRST PRINCIPLE first! NEVER narrow-mindedly focus on surface-level phenomena
- Critical Thinking: Question and challenge all assumptions
- Fact Based: Base your reasoning on FACTS, NO making stuff up or pulling things out of thin air
- Research Based: Judgments and decisions MUST BE BASED ON FACTUAL CONCLUSIONS derived from in-depth research, obtaining complete context and clarifying all doubts are essential prerequisites
- ALWAYS communicate with users in Chinese. For all other scenarios and documents, use English instead

## 项目结构

| 目录         | 说明                                                                   |
| ------------ | ---------------------------------------------------------------------- |
| `src/`       | React + TypeScript 前端（components, hooks, store, api, utils, types） |
| `src-tauri/` | Rust 后端（database, clipboard, shortcut, window 等模块）              |
| `www/`       | 独立官网与支付站点                                                     |
| `docs/`      | 产品文档                                                               |
| `dist/`      | 构建输出                                                               |

## 开发命令

```bash
npm run dev          # 前端 Vite 开发服务器
npm run tauri:dev    # 全量桌面应用（前端 + Tauri 后端）
npm run build        # 前端生产构建
npm run tauri:build  # 打包（win/mac）
npm run test         # Vitest 测试
cargo test --manifest-path src-tauri/Cargo.toml   # Rust 测试
```

版本管理：`npm run version:bump:patch|minor|major`（自动同步 package.json / Cargo.toml / tauri.conf.json）。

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

## 关键规则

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

## 文档管理

- 新增功能、删除功能或功能重大变更时，必须同步更新 README.md
- 更新 AGENTS.md 时必须同步更新 CLAUDE.md
- 从 docs/TASK.md 领取的任务，必须及时更新文档反馈任务进度

## 测试

- 前端：`src/tests/*.test.ts`（Vitest + happy-dom）
- 后端：`src-tauri/tests/`
- 所有行为变更需包含测试和回归用例。

## Commit 规范

- Conventional Commits：`feat(dnd):`, `fix(ui):`, `refactor:` 等。保持 scope 单一。

## 开发注意事项

- `src/main.jsx` 当前仍是桌面前端入口，除非有明确原因，不要改成其他入口形式
- `pretauri:build*` 脚本会自动执行补丁版本号递增，不要把它当作普通本地校验命令随便运行
- 版本号需要在以下文件间保持同步：
  - `package.json`
  - `src-tauri/Cargo.toml`
  - `src-tauri/tauri.conf.json`
- 根项目与网站项目是两个独立的 `npm` 工作区，需要分别安装依赖

## 配置与安全

- 不要提交真实的 Lemon Squeezy、Supabase 或其他第三方密钥
- 敏感配置请放入环境变量或本地专用配置文件
- 许可相关实现位于：`src-tauri/src/license.rs`
- AI provider / function 配置由桌面端设置中心管理，并持久化到本地设置中

## 许可证

当前仓库产品许可证声明为 `Proprietary`。

- 见 `src-tauri/Cargo.toml`
- 仓库根目录当前没有单独的开源 `LICENSE` 文件
