# Legacy Code Archaeology & Modularization — Full Analysis & Implementation Plan

> **分析日期**：2026-06-08
> **项目版本**：v0.2.29
> **代码规模**：前端 ~29,880 行（140 源文件）+ 后端 ~36,850 行（112 源文件）= **66,730 行**
> **前置文档**：[architecture-review-2026-06-08.md](../architecture-review-2026-06-08.md)（六方评审）、[2026-06-08-legacy-archaeology-implementation-plan.md](./2026-06-08-legacy-archaeology-implementation-plan.md)（Phase 1/2 部分任务）

---

## Executive Summary

Press Insert 是一个架构基础扎实的 Tauri v2 桌面应用，经过从单体 store 到 12 个域 store 的渐进式重构，模块边界整体清晰。但深入考古发现了 **3 个系统性架构腐化**、**5 个高耦合热点**、**2 个安全隐患**，以及若干需要在规模扩大前解决的技术债务。

**核心发现**：

| 严重度 | 数量 | 代表性问题 |
|--------|------|-----------|
| P0 安全 | 2 | license 检查标准不一致、数据库未加密 |
| P0 架构 | 2 | AppShell God Component、TypeScript strict:false |
| P1 耦合 | 4 | shortcut↔pi_trigger 双向依赖、跨 store 可变状态协调、API 层混入业务逻辑、内容类型 Shotgun Surgery |
| P2 演进 | 5 | 自定义 i18n 天花板、react-window 过时、数据库迁移手工维护、零可观测性、单 Mutex 瓶颈 |

**综合架构健康度评分**：

| 维度 | 评分 | 说明 |
|------|------|------|
| 模块内聚性 | 7/10 | 大部分模块围绕单一业务能力，但 AppShell 和 useComboInsert 职责过多 |
| 模块耦合度 | 6/10 | 整体依赖方向正确，但 shortcut↔pi_trigger 双向依赖、selectedContentSync 模块级可变状态是隐患 |
| 稳定性 | 6/10 | 单 Mutex 数据库、零可观测性意味着变更影响难以预测 |
| 可复用性 | 7/10 | services 层、ErrorContext trait、db_command! 宏设计良好，可独立复用 |
| 可维护性 | 7/10 | 重构记录好，但 rdev 补丁、Node 版本不一致、无 changelog |
| 长期演进能力 | 6/10 | Tauri v2 unstable feature、自定义 i18n、TypeScript strict:false 都是演进天花板 |

---

## 第一阶段：系统结构分析

### Architecture Overview

系统包含以下核心模块：

#### 前端模块（React + TypeScript）

| 模块 | 文件数 | 行数 | 职责 |
|------|--------|------|------|
| `components/` | 107 | 18,937 | UI 组件（布局、内容展示、模态框、指示器） |
| `hooks/` | 35 | 4,939 | 业务逻辑钩子（插入、搜索、键盘、设置） |
| `store/` | 16 | 2,126 | Zustand 状态管理（12 个域 store） |
| `api/` | 13 | 852 | Tauri IPC 调用封装 |
| `utils/` | 32 | 2,552 | 纯函数工具（搜索、排序、插入执行） |
| `types/` | 3 | 474 | TypeScript 类型定义（含品牌类型） |

#### 后端模块（Rust + Tauri）

| 模块 | 文件数 | 行数 | 职责 |
|------|--------|------|------|
| `database/` | 18 | ~5,500 | SQLite 数据访问层（bootstrap、repository、store traits） |
| `shortcut/` | 12 | ~4,300 | 快捷键注册、插入流程编排、剪贴板操作 |
| `clipboard/` | 8 | ~2,800 | 剪贴板监控、内容持久化、平台特定管理器 |
| `data_exchange/` | 14 | ~6,500 | 导入导出（bundle 组装、验证、媒体处理） |
| `ai_engine/` | 5 | ~1,200 | AI 文本转换引擎（流式、取消、并发控制） |
| `pi_trigger/` | 7 | ~2,400 | 全局快捷键监听、直接插入、模板变量 |
| `screenshot/` | 4 | ~1,100 | 网页截图（URL 验证、SSRF 防护） |
| `services/` | 3 | ~300 | 业务服务层（content、license、settings） |
| `window/` | 6 | ~600 | 窗口行为管理（置顶、隐藏、几何） |
| 其他 | 15 | ~3,000 | 入口、配置、工具、平台特定 |

### 模块依赖关系

```
┌─────────────────────────────────────────────────────────────────┐
│                        main.rs (入口)                            │
│  管理 4 个全局状态: ShortcutGlobalState, DirectInsertTemplateState│
│  AiEngineState, PerformanceMonitor                              │
│  注册 68 个 Tauri 命令                                           │
└──────────────────────────┬──────────────────────────────────────┘
                           │
┌──────────────────────────▼──────────────────────────────────────┐
│                     lib.rs (20 个模块)                           │
│  ErrorContext trait — 全局错误处理基础设施                         │
└──┬────────┬────────┬────────┬────────┬────────┬─────────────────┘
   │        │        │        │        │        │
   ▼        ▼        ▼        ▼        ▼        ▼
┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐
│ 叶模块│ │database│ │services│ │window│ │clipboard│ │shortcut│
│      │ │      │ │      │ │      │ │      │ │      │
│file_ │ │  ▲   │ │  ▲   │ │  ▲   │ │  ▲   │ │  ▲   │
│utils │ │  │   │ │  │   │ │  │   │ │  │   │ │  │   │
│const │ │ 依赖 │ │ 依赖 │ │ 依赖 │ │ 依赖 │ │ 依赖 │
│tmpl  │ │  最多 │ │      │ │      │ │      │ │      │
│secure│ │      │ │      │ │      │ │      │ │      │
│mach_id│ │      │ │      │ │      │ │      │ │      │
│perf  │ │      │ │      │ │      │ │      │ │      │
└──────┘ └──────┘ └──────┘ └──────┘ └──────┘ └──────┘
                           │
                     ┌─────▼─────┐
                     │pi_trigger │ ◄──► shortcut (双向类型引用)
                     └───────────┘
```

**关键依赖路径**：

- `database` 是被依赖最多的模块（被 8 个模块直接依赖）
- `insert_session` 是 `shortcut`、`pi_trigger`、`window` 的共享状态契约
- `services` 层正确地隔离了业务模块与数据库直接访问
- `shortcut` ↔ `pi_trigger` 存在**最紧密的耦合**：`pi_trigger` 使用 `shortcut::paste` 和 `shortcut::types`，而 `shortcut::types::diagnostics` 引用 `pi_trigger::DirectInsertListenerStatus`

### 数据流

```
用户按键 → pi_trigger (全局监听)
                ↓
         insert_session (状态管理)
                ↓
         shortcut/insert_flow (流程编排)
                ↓
    ┌───────────┼───────────┐
    ↓           ↓           ↓
clipboard    paste      focus_restore
(写入剪贴板) (模拟粘贴) (焦点恢复)
    ↓
 database/content_repository (持久化)
    ↓
 services/content_service (业务逻辑)
```

---

## 第二阶段：识别屎山代码

### 2.1 God Object 识别

#### 前端 God Object 候选

| 文件 | 行数 | 严重度 | 问题 |
|------|------|--------|------|
| `AppShell.tsx` | 418 | **P0** | 读取 7 个 store、调用 8 个 hooks、渲染 13 个组件、创建 12+ 回调。是全应用的耦合中心。 |
| `useComboStore.ts` | 458 | P1 | 状态机 + ID 管理 + 工具方法 + 10 个 selector hooks + 2 个 action hooks，职责过多。 |
| `useComboInsert.ts` | 404 | P1 | 键盘事件处理 + 状态机逻辑 + 内容查找 + 插入执行，4 种职责混合。 |
| `ContentList.tsx` | 644 | P2 | 虚拟化列表渲染 + 选择逻辑 + 右键菜单 + 滚动同步。 |
| `icons.tsx` | 959 | 低 | 纯图标定义，虽然行数多但内聚性高，可接受。 |

**AppShell 深度分析**：

```typescript
// AppShell.tsx 的依赖扇出
import { useTheme, useWindowBehavior, useIsPro, ... } from "./store";           // 7 store slices
import { useContentListHeight, useAppNotice, useContentSearch, ... } from "./hooks"; // 8 hooks
import { NavBar, LibraryList, ContentList, ... } from "./components";            // 13 components
import { clearContentSelectionInStores, ... } from "./store/selectedContentSync"; // 跨 store 操作
```

**为什么属于 God Object**：

1. 它是所有 store 数据的汇聚点，任何 store 变更都可能影响它
2. 它创建了大量内联回调（`handleSelectLibrary`、`handleSelectSearchResult`、`handleGoHome` 等），这些回调依赖多个 store 的组合状态
3. 它同时负责布局渲染、事件处理、和模态框 props 传递
4. `ModalManager` 的 `getModalProps()` 返回 `Record<string, any>`，AppShell 传递的 props 完全失去类型安全

**应该拆成哪些模块**：

- `AppShellDataProvider` — 纯数据聚合，不渲染 UI
- `AppShellLayout` — 纯布局渲染，通过 props 接收数据
- `AppShellHandlers` — 事件处理逻辑，可提取为自定义 hooks
- `ModalPropsFactory` — 类型安全的模态框 props 工厂

#### 后端 God Object 候选

| 文件 | 行数 | 严重度 | 问题 |
|------|------|--------|------|
| `ai_engine/mod.rs` | 803 | P1 | Tauri 命令 + 流式逻辑 + 提供者管理 + 任务编排，混合了编排与 I/O。 |
| `data_exchange/export/bundle.rs` | 827 | P2 | 序列化 + 媒体解析 + 路径映射 + 元数据构建，4 种关注点。 |
| `shortcut/insert_flow.rs` | 718 | P2 | 多步骤插入序列编排，复杂但职责单一。 |
| `file_utils.rs` | 691 | P2 | 路径规范化 + MIME 推断 + 文件 I/O，工具函数集合。 |

### 2.2 God Function 识别

| 文件 | 函数 | 问题 | 建议 |
|------|------|------|------|
| `AppShell.tsx` | `handleSelectSearchResult` (28 行) | 4 层 if-else 处理 Shift/Ctrl 组合 | 提取为 `resolveSearchResultSelection()` 纯函数 |
| `ModalManager.tsx` | `getModalProps()` (100+ 行) | 巨型 switch-case，每种 modal 一个 case | 改用 Modal 自注册模式或 `Map<ModalId, PropsFactory>` |
| `useComboInsert.ts` | `buildComboResultFromItems` | 直接访问 `useContentDataStore.getState()` | 通过参数传入 contents，保持纯函数 |
| `database/bootstrap.rs` | schema 创建 + 10 个迁移 | 手写 SQL 迁移，无版本管理框架 | 引入 `sqlx-migrate` 或类似的迁移框架 |

### 2.3 Shotgun Surgery 识别

**问题：添加新内容类型需要修改 14+ 文件**

当前支持 TEXT、IMAGE、VIDEO、AUDIO、URL 五种内容类型。添加新类型（如 PDF）需要修改：

| 层 | 文件 | 修改内容 |
|----|------|----------|
| 类型定义 | `src/types/index.ts` | 添加新 ContentType |
| 常量 | `src/constants/contentType.ts` | 添加新常量 |
| 工具 | `src/utils/contentTypeRegistry.tsx` | 添加图标、颜色、标签 |
| 工具 | `src/utils/contentType.ts` | 添加 `isMediaContent` 判断 |
| 组件 | `ContentItemBody.tsx` | 添加新的预览组件 case |
| 组件 | `SearchPanel.tsx` | 添加新的内容类型过滤选项 |
| API | `api/contents.ts` | 可能需要新的保存/读取函数 |
| 后端模型 | `database/content_type.rs` | 添加新枚举值 |
| 后端仓库 | `content_repository/media.rs` | 添加新媒体类型处理 |
| 后端命令 | `database/commands.rs` | 添加新的保存命令 |
| 后端剪贴板 | `clipboard/content.rs` | 添加新内容检测 |
| 导入导出 | `data_exchange/` | 序列化/反序列化支持 |
| 测试 | 多个测试文件 | 添加新类型测试用例 |

**根因**：ContentType 使用字符串字面量而非枚举分发，没有统一的 `ContentTypeHandler` 接口。

**建议**：引入 `ContentTypeRegistry` 模式，每种类型注册自己的 handler（包含检测、序列化、预览、图标等），新类型只需实现接口并注册。

### 2.4 Feature Envy 识别

| 位置 | 问题 | 建议 |
|------|------|------|
| `selectedContentSync.ts` | 频繁操作 `useContentDataStore` 和 `useSelectionStore` 的内部状态，使用模块级可变标志 `_suppressReactiveClear` 绕过 React | 应该是 store 的一部分，或使用 Zustand middleware |
| `ModalManager.tsx` | 读取 8 个 store 的状态来构建 modal props | Modal 应该自己从 store 读取所需数据 |
| `useDataLoader.ts` | 使用模块级 `globalDataLoaded`/`globalLoadPromise` 防止重复加载 | 应该使用 React Query 或 Zustand middleware 管理 |

### 2.5 Data Clump 识别

| 参数组合 | 出现位置 | 建议 |
|----------|----------|------|
| `contentId + libraryId` | 内容操作 API、store 方法、组件 props | 应该形成 `ContentRef` 领域对象 |
| `app_handle + db` | 几乎所有 Tauri 命令 | 已通过 `with_database()` 模式部分解决 |
| `scope + orderedIds` | `selectedContentSync.ts` 的所有函数 | 应该形成 `SelectionContext` 对象 |

### 2.6 Primitive Obsession 识别

| 当前实现 | 问题 | 建议 Value Object |
|----------|------|-------------------|
| `LibraryId` (branded number) | 已有品牌类型，✅ 好 | 保持 |
| `ContentId` (branded number) | 已有品牌类型，✅ 好 | 保持 |
| `string` 作为 ContentType | 类型安全弱，容易拼写错误 | `ContentType` 枚举 |
| `string` 作为 ModalId | 无编译时检查 | `ModalId` 已有联合类型，✅ 好 |
| `string` 作为 SettingKey | 前后端独立定义，无共享常量 | `SettingKey` 枚举 + 前后端共享 |
| `number` 作为 RapidId | 无语义，容易与其他 number 混淆 | `RapidId` 品牌类型 |
| `string` 作为 AiProviderId | 无编译时检查 | `AiProviderId` 品牌类型 |

---

## 第三阶段：识别架构腐化

### 3.1 Circular Dependency（依赖环路）

**shortcut ↔ pi_trigger 双向耦合**

```
shortcut::types::diagnostics ──引用──► pi_trigger::DirectInsertListenerStatus
pi_trigger::insert ──使用──► shortcut::paste::simulate_paste_for_app
pi_trigger::insert ──使用──► shortcut::types::InsertPart
```

**影响范围**：

- 两个模块无法独立编译和测试
- 修改 `shortcut::types` 可能影响 `pi_trigger`，反之亦然
- 阻碍未来将 `pi_trigger` 独立为可复用模块

**拆解方案**：

1. 将 `InsertPart`、`InsertFlowKind` 等共享类型提取到独立的 `insert_types` 模块
2. 将 `simulate_paste_for_app` 提取到独立的 `paste_engine` 模块
3. `shortcut` 和 `pi_trigger` 都依赖 `insert_types` 和 `paste_engine`，消除直接依赖

### 3.2 Layer Violation（层级违反）

**services 层被绕过**：

| 违反位置 | 直接操作 | 应该通过 |
|----------|----------|----------|
| `shortcut/commands.rs` | `with_database()` 直接查询 | `services/content_service` |
| `pi_trigger/insert.rs` | `with_database()` 直接查询 | `services/content_service` |
| `data_exchange/db.rs` | 直接 SQL 查询 license 表 | `services/license_service` |
| `clipboard/manager/core.rs` | `with_database()` 直接写入 | `services/content_service` |
| `screenshot/mod.rs` | `with_database()` 直接查询 | `services/settings_service` |

**共 8 处 `with_database` 直接调用绕过了 services 层**。

**影响**：

- 业务逻辑（如 premium 检查、去重）在多处重复
- 数据库 schema 变更需要修改多个调用方
- 无法统一添加缓存、日志、或权限检查

**建议**：将所有 `with_database` 调用收敛到 `services` 层，业务模块通过 service 接口访问数据。

### 3.3 Cross Module Leakage（跨模块泄漏）

| 泄漏位置 | 问题 |
|----------|------|
| `ModalManager.tsx` | 直接读取 `useTemplateVariablesStore` 内部状态判断 modal 是否打开 |
| `selectedContentSync.ts` | 直接操作 `useContentDataStore` 和 `useSelectionStore` 内部状态 |
| `useDataLoader.ts` | 使用模块级 `globalDataLoaded` 绕过 React 生命周期 |
| `useContentDataStore.ts` | `inFlightMoveContentIds` 模块级 Set 绕过 store 状态管理 |

### 3.4 Shared Database Anti-pattern（共享数据库反模式）

**`license` 表被 3 个模块直接 SQL 查询**：

| 模块 | 查询方式 | 应该通过 |
|------|----------|----------|
| `license/core.rs` | 直接 SQL | ✅ license_repository |
| `library_repository.rs` | `has_premium_entitlement()` 内联 SQL | ❌ 应该调用 license_service |
| `data_exchange/db.rs` | `is_license_activated_for_data_transfer()` 内联 SQL | ❌ 应该调用 license_service |

**settings 表被 2 个模块直接 SQL 查询**：

| 模块 | 查询方式 | 应该通过 |
|------|----------|----------|
| `settings_repository.rs` | 直接 SQL | ✅ 正确 |
| `ai_config.rs` | 部分通过 settings_repository，部分直接 | ❌ 不一致 |

### 3.5 Hidden Coupling（隐式耦合）

| 耦合类型 | 位置 | 风险 |
|----------|------|------|
| **事件名字符串** | 前后端各自定义 `"clipboard://new"` 等事件名 | 改名时不同步 |
| **Setting Key 字符串** | 前后端独立定义 `"ui.theme"` 等设置键 | 新增 key 时可能不一致 |
| **ContentType 字符串** | `"text"`, `"image"` 等在 14+ 文件中硬编码 | 拼写错误无法编译时捕获 |
| **CSS 类名** | Tailwind 类名在组件中硬编码 | 设计系统变更时全局搜索替换 |
| **Magic Numbers** | `1000`（内容上限）、`250`（剪贴板轮询间隔）、`300`（模板超时秒数） | 散布在代码各处 |

---

## 第四阶段：模块化评估

### 模块化评分矩阵

| 模块 | 内聚性 (1-10) | 耦合度 (1-10) | 稳定性 (1-10) | 可复用性 (1-10) | 综合 |
|------|--------------|--------------|--------------|----------------|------|
| `database/` | 8 | 3 (被依赖最多) | 7 | 8 | 6.5 |
| `services/` | 9 | 5 (依赖 database) | 8 | 9 | 7.8 |
| `shortcut/` | 6 | 4 (依赖多) | 5 | 4 | 4.8 |
| `clipboard/` | 7 | 5 | 7 | 6 | 6.3 |
| `data_exchange/` | 7 | 5 | 6 | 5 | 5.8 |
| `ai_engine/` | 8 | 7 (相对独立) | 7 | 7 | 7.3 |
| `pi_trigger/` | 6 | 4 (与 shortcut 耦合) | 5 | 4 | 4.8 |
| `window/` | 8 | 7 | 8 | 6 | 7.3 |
| `store/` (前端) | 7 | 4 (跨 store 协调) | 6 | 5 | 5.5 |
| `components/` | 6 | 4 (AppShell 中心) | 6 | 5 | 5.3 |
| `hooks/` | 7 | 5 | 7 | 6 | 6.3 |
| `api/` | 9 | 8 (薄封装) | 9 | 8 | 8.5 |

**最差模块**：`shortcut/` 和 `pi_trigger/`（4.8/10）— 双向耦合、职责分散、平台特定代码混杂。

**最佳模块**：`api/`（8.5/10）— 薄封装、职责单一、稳定。

---

## 第五阶段：重构路线图

### Quick Wins（低风险、高收益、1-2 周）

#### QW-01: 统一 license 检查逻辑 [P0 安全]

**预估收益**：消除安全隐患，统一 premium 检查标准
**风险**：低（仅迁移位置，不修改判断逻辑）
**工作量**：2-3 天
**涉及文件**：

- `src-tauri/src/services/license_service.rs` — 新增 `is_premium_entitled()`
- `src-tauri/src/data_exchange/db.rs` — 删除 `is_license_activated_for_data_transfer()`
- `src-tauri/src/database/library_repository.rs` — 移除内联 license 查询
- `src-tauri/src/database/commands.rs` — 调用 license_service

**验收标准**：

- `grep -rn "is_license_activated_for_data_transfer" src-tauri/src/` 返回 0 结果
- `cargo test` 全量通过

#### QW-02: 修复 TauriEvent 类型与运行时脱节 [P0 类型]

**预估收益**：类型安全提升，消除幽灵事件名
**风险**：低（删除未使用的类型定义）
**工作量**：1-2 天
**涉及文件**：

- `src/api/events.ts` — 删除 12 个幽灵事件名，补充 2 个缺失事件
- `src-tauri/src/events.rs` — 新建，集中定义事件名常量
- 多个后端文件 — 替换内联字符串为常量

**验收标准**：

- `TauriEvent` 每个成员都有对应的后端 `emit()` 调用
- `npm run test` + `cargo test` 全量通过

#### QW-03: 提取 shared insert types 模块 [P1 耦合]

**预估收益**：打破 shortcut↔pi_trigger 双向依赖
**风险**：低（纯类型提取，无逻辑变更）
**工作量**：1-2 天
**涉及文件**：

- `src-tauri/src/insert_types.rs` — 新建，包含 `InsertPart`、`InsertFlowKind` 等
- `src-tauri/src/shortcut/types/` — 改为引用 `insert_types`
- `src-tauri/src/pi_trigger/` — 改为引用 `insert_types`

**验收标准**：

- `pi_trigger` 不再直接 import `shortcut` 的任何类型
- `cargo test` 全量通过

#### QW-04: 集中定义 Setting Keys [P2 耦合]

**预估收益**：消除前后端 Setting Key 不一致风险
**风险**：低（纯常量迁移）
**工作量**：1 天
**涉及文件**：

- `src-tauri/src/settings_keys.rs` — 确认已存在并完整
- `src/constants/settingsKeys.ts` — 新建，与后端保持同步
- 前端所有引用硬编码 setting key 的文件

**验收标准**：

- 前端无硬编码 setting key 字符串
- 前后端 setting key 列表完全一致

### Medium Refactoring（需要多个 Sprint）

#### MR-01: AppShell 拆分 [P0 架构]

**预估收益**：降低耦合中心的复杂度，提升可测试性
**风险**：中（需要仔细保持 props 传递正确）
**工作量**：1-2 周
**涉及文件**：

- `src/AppShell.tsx` — 拆分为 3-4 个子组件
- `src/AppShellDataProvider.tsx` — 新建，纯数据聚合
- `src/AppShellLayout.tsx` — 新建，纯布局渲染
- `src/AppShellHandlers.tsx` — 新建，事件处理 hooks

**执行流程**：

1. 提取 `useAppShellData()` hook — 聚合所有 store 读取
2. 提取 `useAppShellHandlers()` hook — 聚合所有事件处理
3. `AppShell` 变为纯布局组件，通过 props 接收数据和 handlers
4. 验证所有功能正常

**验收标准**：

- `AppShell.tsx` 降至 200 行以下
- 每个子组件可独立测试
- `npm run test` 全量通过

#### MR-02: 模态框 Props 类型安全 [P0 架构]

**预估收益**：消除 `Record<string, any>` 类型黑洞
**风险**：中（需要为每个 modal 定义 props 类型）
**工作量**：1 周
**涉及文件**：

- `src/ModalManager.tsx` — 重写 `getModalProps()` 为类型安全版本
- `src/constants/modalRegistry.ts` — 扩展 registry 支持 props 类型
- 各 modal 组件 — 添加 props 接口定义

**执行流程**：

1. 为每个 modal 定义 `XxxModalProps` 接口
2. 扩展 `ModalRegistry` 支持 `PropsFactory<ModalId>` 类型映射
3. 用泛型 `getModalProps<T extends ModalId>(id: T): ModalPropsMap[T]` 替换 `Record<string, any>`
4. 各 modal 从 store 自读数据，减少外部 props 传递

**验收标准**：

- `getModalProps()` 返回类型不再是 `Record<string, any>`
- 编译时捕获 props 不匹配

#### MR-03: 事件名常量集中化 [P1 耦合]

**预估收益**：消除前后端事件名不同步风险
**风险**：低（纯重命名）
**工作量**：3-5 天
**涉及文件**：

- `src-tauri/src/events.rs` — 新建，集中定义所有事件名
- `src/api/events.ts` — 与后端保持同步
- 所有 emit/listen 调用点

**验收标准**：

- 后端所有 `emit()` 引用 `events.rs` 常量
- 前端所有 `listen()` 引用 `TauriEvent` 类型或常量

#### MR-04: services 层补全 [P1 耦合]

**预估收益**：消除 8 处 `with_database` 绕过
**风险**：中（需要确保业务逻辑不丢失）
**工作量**：1-2 周
**涉及文件**：

- `src-tauri/src/services/content_service.rs` — 扩展 API
- `src-tauri/src/services/settings_service.rs` — 扩展 API
- `src-tauri/src/shortcut/commands.rs` — 改用 services
- `src-tauri/src/pi_trigger/insert.rs` — 改用 services
- `src-tauri/src/screenshot/mod.rs` — 改用 services

**验收标准**：

- `grep -rn "with_database" src-tauri/src/` 仅在 `services/` 和 `database/` 中出现
- `cargo test` 全量通过

#### MR-05: selectedContentSync 重构 [P1 耦合]

**预估收益**：消除模块级可变状态，提升可测试性
**风险**：中（跨 store 协调逻辑复杂）
**工作量**：1 周
**涉及文件**：

- `src/store/selectedContentSync.ts` — 重构为 Zustand middleware 或合并到 store
- `src/store/useContentDataStore.ts` — 可能需要扩展
- `src/store/useSelectionStore.ts` — 可能需要扩展

**执行流程**：

1. 分析 `_suppressReactiveClear` 的所有使用场景
2. 将跨 store 协调逻辑封装为 Zustand middleware
3. 消除模块级可变状态
4. 验证选择功能（单选、多选、范围选、全选）正常

**验收标准**：

- `selectedContentSync.ts` 中无模块级 `let` 变量
- 选择功能回归测试全部通过

#### MR-06: TypeScript strict 模式渐进启用 [P0 类型]

**预估收益**：捕获大量潜在 null/undefined bug
**风险**：中（可能需要修复大量类型错误）
**工作量**：2-4 周（渐进式）
**涉及文件**：

- `tsconfig.json` — 修改 strict 设置
- 所有 `.ts`/`.tsx` 文件 — 修复类型错误

**执行流程**：

1. 第一周：启用 `strictNullChecks`，修复所有错误
2. 第二周：启用 `strictFunctionTypes`，修复所有错误
3. 第三周：启用 `strictBindCallApply`，修复所有错误
4. 第四周：启用全量 `strict`，修复剩余错误

**验收标准**：

- `tsc --noEmit` 在 strict 模式下零错误
- `npm run test` 全量通过

### Strategic Refactoring（需要架构升级）

#### SR-01: ContentType 注册表模式 [P1 扩展]

**预估收益**：新内容类型只需实现接口并注册，无需修改 14+ 文件
**风险**：中高（需要重构内容类型分发逻辑）
**工作量**：2-3 周
**涉及文件**：

- `src/types/contentTypeRegistry.ts` — 新建，定义 `ContentTypeHandler` 接口
- `src/utils/contentTypeRegistry.tsx` — 重构为注册表
- `src/components/ContentItemBody.tsx` — 使用注册表分发
- `src-tauri/src/database/content_type.rs` — 对应 Rust 端重构

**`ContentTypeHandler` 接口设计**：
```typescript
interface ContentTypeHandler {
  id: ContentType;
  label: string;
  icon: React.ComponentType;
  color: string;
  isMedia: boolean;
  canCreate: boolean;
  renderPreview: (content: Content) => React.ReactNode;
  getPlaceholder: () => string;
  detectFromClipboard: (data: ClipboardData) => Content | null;
  serialize: (content: Content) => ExportPayload;
  deserialize: (payload: ExportPayload) => Content;
}
```

**验收标准**：

- 添加新内容类型只需：(1) 实现 `ContentTypeHandler` (2) 调用 `registerContentType(handler)`
- 现有 5 种内容类型功能无回归

#### SR-02: Database 读写锁升级 [P1 性能]

**预估收益**：允许并发读，提升高负载场景性能
**风险**：中（需要确保写操作的原子性）
**工作量**：1-2 周
**涉及文件**：

- `src-tauri/src/database/db.rs` — `Mutex<Database>` → `RwLock<Database>`
- 所有 `with_database` 调用点 — 区分读/写操作

**验收标准**：

- 读操作不阻塞其他读操作
- 写操作保持原子性
- `cargo test` 全量通过

#### SR-03: 结构化错误类型 [P1 可维护性]

**预估收益**：前端能区分错误类型，提供更好的错误处理
**风险**：低中（需要定义错误枚举）
**工作量**：1-2 周
**涉及文件**：

- `src-tauri/Cargo.toml` — 添加 `thiserror` 依赖
- `src-tauri/src/lib.rs` — 定义 `PressInsertError` 枚举
- 所有 `#[tauri::command]` 函数 — 返回 `Result<T, PressInsertError>`
- `src/api/types.ts` — 定义对应的前端错误类型

**验收标准**：

- 前端能区分：网络错误、验证错误、权限错误、内部错误
- 错误消息支持 i18n

#### SR-04: SQLite 数据库加密 [P0 安全]

**预估收益**：保护用户剪贴板历史和许可证信息
**风险**：中高（需要数据迁移策略）
**工作量**：2-3 周
**涉及文件**：

- `src-tauri/Cargo.toml` — 添加 SQLCipher 依赖
- `src-tauri/src/database/db.rs` — 使用加密连接
- `src-tauri/src/secure_storage.rs` — 管理加密密钥
- `src-tauri/src/database/bootstrap.rs` — 添加加密迁移逻辑

**执行流程**：

1. 集成 SQLCipher rusqlite 扩展
2. 密钥通过 OS keyring 管理
3. 启动时检测：已加密 → 解密打开；未加密 → 加密迁移
4. 提供手动备份/恢复入口

**验收标准**：

- 数据库文件无法被外部工具直接读取
- 现有数据自动迁移到加密格式
- 性能影响 <20%

#### SR-05: 可观测性基础设施 [P0 可靠性]

**预估收益**：生产环境问题可追踪、可复现
**风险**：低中（需要处理隐私问题）
**工作量**：1-2 周
**涉及文件**：

- `src-tauri/Cargo.toml` — 添加 `sentry-rust` 或 `tracing`
- `src-tauri/src/main.rs` — 配置错误上报
- `src/main.jsx` — 添加前端错误边界上报
- `src-tauri/src/database/` — 自动备份机制

**验收标准**：

- 生产崩溃自动上报，包含堆栈和非敏感上下文
- 剪贴板内容等敏感数据被过滤
- 应用启动时自动创建数据库备份

#### SR-06: 自定义 i18n 迁移到 react-i18next [P2 扩展]

**预估收益**：支持 ICU 消息语法、复数规则、日期格式化
**风险**：中（需要迁移所有翻译键）
**工作量**：2-3 周
**涉及文件**：

- `src/i18n/` — 重构为 react-i18next 格式
- 所有使用 `useTranslation()` 的组件
- `package.json` — 添加 react-i18next 依赖

**验收标准**：

- 所有现有翻译功能正常
- 支持 ICU 消息语法
- 支持 lazy loading 语言包

---

## 第六阶段：目标架构设计

### 推荐方案：Modular Monolith + Hexagonal Ports

**为什么适合当前项目**：

1. **单用户桌面应用**：不需要微服务的部署复杂性
2. **Tauri IPC 天然适配六边形架构**：每个 Tauri command 就是一个 port，业务逻辑通过 services 层（adapters）访问外部资源
3. **渐进式演进**：可以从当前架构逐步迁移到六边形架构，不需要大爆炸重写
4. **团队规模**：1-2 人开发团队，Modular Monolith 的认知负担最低

**目标架构层次**：

```
┌─────────────────────────────────────────────────────────────────┐
│                    Presentation Layer                            │
│  React Components + Hooks + Store (前端)                         │
│  Tauri Commands (后端入口)                                       │
└──────────────────────────┬──────────────────────────────────────┘
                           │ IPC (invoke/listen)
┌──────────────────────────▼──────────────────────────────────────┐
│                    Application Layer                             │
│  Services (content_service, license_service, settings_service)  │
│  Use Cases (insert_flow, combo_insert, data_exchange)           │
└──────────────────────────┬──────────────────────────────────────┘
                           │
┌──────────────────────────▼──────────────────────────────────────┐
│                    Domain Layer                                  │
│  Entities (Content, Library, License)                           │
│  Value Objects (ContentId, LibraryId, RapidId, ContentType)     │
│  Domain Events (ContentCreated, LibraryDeleted)                 │
│  Interfaces (ContentStore, LibraryStore, ClipboardPort)         │
└──────────────────────────┬──────────────────────────────────────┘
                           │
┌──────────────────────────▼──────────────────────────────────────┐
│                    Infrastructure Layer                          │
│  Database (rusqlite + SQLCipher)                                │
│  Platform (macOS FFI, Windows API)                              │
│  External (AI providers, license server)                        │
└─────────────────────────────────────────────────────────────────┘
```

**为什么不适合其他方案**：

| 方案 | 不适合原因 |
|------|-----------|
| **Microservices** | 单用户桌面应用，网络延迟不可接受，部署复杂度过高 |
| **Clean Architecture** | 过度抽象，当前团队规模不支撑严格的依赖规则 |
| **DDD** | 领域复杂度不高（核心是剪贴板管理），DDD 的战略设计价值有限 |
| **Event Sourcing** | 剪贴板内容不需要完整的事件历史，增加复杂度无收益 |

### 关键架构改进

#### 1. 引入 Port/Adapter 模式隔离平台依赖

```rust
// Port (接口)
pub trait ClipboardPort {
    fn read_text(&self) -> Result<Option<String>, ClipboardError>;
    fn write_text(&self, text: &str) -> Result<(), ClipboardError>;
    fn read_image(&self) -> Result<Option<Vec<u8>>, ClipboardError>;
}

// Adapter (实现)
pub struct MacOsClipboard;
pub struct WindowsClipboard;

impl ClipboardPort for MacOsClipboard { ... }
impl ClipboardPort for WindowsClipboard { ... }
```

#### 2. 引入 ContentType 注册表

```typescript
// 每种内容类型注册自己的 handler
const contentTypeRegistry = new Map<ContentType, ContentTypeHandler>();

export function registerContentType(handler: ContentTypeHandler) {
  contentTypeRegistry.set(handler.id, handler);
}

// 使用时通过注册表分发
const handler = contentTypeRegistry.get(content.content_type);
handler?.renderPreview(content);
```

#### 3. 引入 Domain Events 解耦模块间通信

```rust
// 定义领域事件
pub enum DomainEvent {
    ContentCreated { content_id: ContentId, library_id: LibraryId },
    ContentDeleted { content_id: ContentId },
    LibraryCreated { library_id: LibraryId },
}

// 事件总线
pub struct EventBus {
    subscribers: Vec<Box<dyn Fn(&DomainEvent)>>,
}

// 模块订阅感兴趣的事件
event_bus.subscribe(|event| {
    match event {
        DomainEvent::ContentCreated { .. } => { /* 更新搜索索引 */ },
        DomainEvent::ContentDeleted { .. } => { /* 清理媒体文件 */ },
        _ => {},
    }
});
```

---

## Migration Strategy（迁移策略）

### 原则

1. **渐进式迁移**：每个任务独立可交付，不依赖大爆炸重写
2. **测试先行**：每个重构任务先确保测试覆盖，再修改代码
3. **特性标志**：重大变更使用 feature flag，可随时回滚
4. **向后兼容**：数据库迁移必须支持回滚

### 执行规则：Agent 并行协作（Worktree Fan-Out）

> **核心机制**：利用 Git Worktree 隔离 + Subagent 并行，最大化吞吐量。

#### 规则总览

| 规则 | 说明 |
|------|------|
| **R1: Fan-Out 并行** | 同一 Phase 内无依赖关系的任务，必须通过 subagent 并行执行，而非串行 |
| **R2: Worktree 隔离** | 每个 subagent 在独立的 Git Worktree 中工作，避免文件冲突和编译干扰 |
| **R3: 任务完成即提交** | 每个任务完成后，subagent 必须在 worktree 内 `git add` + `git commit`，提交信息遵循 Conventional Commits |
| **R4: 验证后合并** | 提交后运行 `cargo test` / `npm run test` 验证，通过后合并回 main 分支 |
| **R5: Worktree 清理** | 合并完成后立即删除 worktree（`git worktree remove`），保持工作区干净 |
| **R6: 冲突处理** | 若合并时产生冲突，由主 agent 手动解决，不自动覆盖 |

#### 执行流程图

```
Phase N 开始
    │
    ├─► 分析任务依赖关系，识别可并行的任务组
    │
    ├─► 对每个可并行任务：
    │       │
    │       ├─ 1. 创建 Git Worktree
    │       │     git worktree add ../press-insert-<task-id> -b refactor/<task-id>
    │       │
    │       ├─ 2. 启动 Subagent（指定 isolation: "worktree"）
    │       │     Agent({
    │       │       description: "<task-id>: <task description>",
    │       │       prompt: "在 worktree 中执行 <task-id> 任务...",
    │       │       isolation: "worktree",
    │       │       mode: "auto"
    │       │     })
    │       │
    │       ├─ 3. Subagent 执行任务
    │       │     - 修改代码
    │       │     - 运行测试验证
    │       │     - git add + git commit
    │       │       信息格式: refactor(<scope>): <task-id> - <description>
    │       │
    │       └─ 4. 主 agent 合并
    │             git checkout main
    │             git merge refactor/<task-id> --no-ff
    │             git worktree remove ../press-insert-<task-id>
    │             git branch -d refactor/<task-id>
    │
    ├─► 所有并行任务完成
    │
    └─► Phase N 验收
          - 运行全量测试: cargo test + npm run test
          - 检查验收标准
          - 标记 Phase 完成
```

#### 任务依赖分析与并行分组

**Phase 1 (安全止血) — 可全并行**：

```
┌─────────────────┐  ┌─────────────────┐  ┌─────────────────┐
│    QW-01        │  │    QW-02        │  │    QW-03        │
│ license 统一     │  │ TauriEvent 修复  │  │ insert types    │
│                 │  │                 │  │                 │
│ 修改:           │  │ 修改:           │  │ 修改:           │
│ services/       │  │ api/events.ts   │  │ shortcut/types/ │
│ data_exchange/  │  │ events.rs (新)  │  │ pi_trigger/     │
│ library_repo    │  │ 多处 emit 调用  │  │ insert_types.rs │
│                 │  │                 │  │                 │
│ 无文件交叉 ✓    │  │ 无文件交叉 ✓    │  │ 无文件交叉 ✓    │
└─────────────────┘  └─────────────────┘  └─────────────────┘
        │                    │                    │
        └────────────────────┼────────────────────┘
                             ▼
                    合并回 main + 全量测试
```

**Phase 2 (架构止血) — 部分可并行**：

```
┌─────────────────┐  ┌─────────────────┐
│    MR-03        │  │    MR-04        │  ← 可并行（无文件交叉）
│ 事件名集中化     │  │ services 层补全  │
└────────┬────────┘  └────────┬────────┘
         │                    │
         └────────┬───────────┘
                  ▼
┌─────────────────┐  ┌─────────────────┐
│    MR-01        │  │    MR-05        │  ← 可并行（无文件交叉）
│ AppShell 拆分   │  │ selectedSync    │
└────────┬────────┘  └────────┬────────┘
         │                    │
         └────────┬───────────┘
                  ▼
┌─────────────────┐
│    MR-02        │  ← 依赖 MR-01（ModalManager 在 AppShell 拆分后变化）
│ Modal 类型安全   │
└────────┬────────┘
         ▼
┌─────────────────┐
│    MR-06        │  ← 最后执行（影响面最广）
│ TS strict 模式   │
└─────────────────┘
```

**Phase 3 (架构升级) — 可全并行**：

```
┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐
│  SR-01   │ │  SR-02   │ │  SR-03   │ │  SR-04   │
│ContentReg│ │  RwLock  │ │ thiserror│ │ SQLCipher│
│ 前端+后端 │ │  后端     │ │  后端     │ │  后端     │
│          │ │          │ │          │ │          │
│ 独立模块 ✓│ │ 独立文件 ✓│ │ 独立文件 ✓│ │ 独立文件 ✓│
└──────────┘ └──────────┘ └──────────┘ └──────────┘
```

#### Commit 规范

每个 subagent 提交时必须遵循：

```
<type>(<scope>): <task-id> - <description>

[optional body: 验收标准 checklist]

[optional footer: BREAKING CHANGE / 关联文件列表]
```

**示例**：

```
refactor(services): P0-01 - unify license check into license_service

- Removed `is_license_activated_for_data_transfer()` from data_exchange/db.rs
- Added `is_premium_entitled()` to services/license_service.rs
- Updated library_repository.rs to accept is_premium parameter

Verified: cargo test all passed
Closes: #P0-01
```

#### Worktree 命名规范

| 任务 ID | Worktree 路径 | 分支名 |
|---------|---------------|--------|
| QW-01 | `../press-insert-qw01` | `refactor/qw-01-license-unify` |
| QW-02 | `../press-insert-qw02` | `refactor/qw-02-tauri-event-fix` |
| MR-01 | `../press-insert-mr01` | `refactor/mr-01-appshell-split` |
| SR-01 | `../press-insert-sr01` | `refactor/sr-01-content-registry` |

#### 失败回滚策略

| 场景 | 处理方式 |
|------|----------|
| Subagent 测试失败 | 不合并，保留 worktree 供调试，主 agent 分析失败原因后手动修复或重新执行 |
| 合并冲突 | 主 agent 在 main 分支上手动解决冲突，然后完成合并 |
| 任务部分完成 | Subagent 提交已完成部分，commit message 标注 `[partial]`，主 agent 创建后续任务补齐 |
| 全量测试失败 | 回滚最近一次合并（`git revert`），分析失败原因后重新执行 |

### 迁移顺序（含并行分组）

```
Phase 1: 安全止血 (Week 1-2)
│
│  ┌─ 并行组 A（3 个 worktree 同时执行）─────────────────────┐
│  │  QW-01: 统一 license 检查                               │
│  │  QW-02: 修复 TauriEvent 类型                             │
│  │  QW-03: 提取 shared insert types                        │
│  └── 全部完成后合并回 main，运行全量测试 ─────────────────────┘
│

Phase 2: 架构止血 (Week 3-6)
│
│  ┌─ 并行组 B（2 个 worktree）─────────────────────────────┐
│  │  MR-03: 事件名常量集中化                                 │
│  │  MR-04: services 层补全                                  │
│  └── 合并 ─────────────────────────────────────────────────┘
│  │
│  ┌─ 并行组 C（2 个 worktree）─────────────────────────────┐
│  │  MR-01: AppShell 拆分                                    │
│  │  MR-05: selectedContentSync 重构                         │
│  └── 合并 ─────────────────────────────────────────────────┘
│  │
│  ┌─ 串行组 D（依赖 MR-01）────────────────────────────────┐
│  │  MR-02: 模态框 Props 类型安全                             │
│  └── 合并 ─────────────────────────────────────────────────┘
│  │
│  ┌─ 串行组 E（最后执行，影响面最广）────────────────────────┐
│  │  MR-06: TypeScript strict 模式                           │
│  └── 合并 ─────────────────────────────────────────────────┘
│

Phase 3: 架构升级 (Week 7-12)
│
│  ┌─ 并行组 F（4 个 worktree）─────────────────────────────┐
│  │  SR-01: ContentType 注册表模式                            │
│  │  SR-02: Database 读写锁                                  │
│  │  SR-03: 结构化错误类型                                    │
│  │  SR-04: SQLite 加密                                      │
│  └── 全部完成后合并回 main，运行全量测试 ─────────────────────┘
│

Phase 4: 长效机制 (Week 13-16)
│
│  ┌─ 并行组 G（2 个 worktree）─────────────────────────────┐
│  │  SR-05: 可观测性基础设施                                  │
│  │  SR-06: i18n 迁移                                        │
│  └── 合并 ─────────────────────────────────────────────────┘
│
```

**并行收益估算**：

| Phase | 串行预估 | 并行预估 | 加速比 |
|-------|---------|---------|--------|
| Phase 1 | 5 天 | 2 天 | 2.5x |
| Phase 2 | 15 天 | 8 天 | 1.9x |
| Phase 3 | 20 天 | 10 天 | 2.0x |
| Phase 4 | 10 天 | 6 天 | 1.7x |
| **总计** | **50 天** | **26 天** | **1.9x** |

### 风险预防措施

| 风险类型 | 预防措施 | 应对方案 |
|---------|---------|---------|
| **技术风险**: 重构引入 bug | 每个任务必须有测试覆盖 | 先写测试，再改代码；每个 PR 必须通过 CI |
| **进度风险**: 任务依赖阻塞 | 标记关键路径，优先处理 | 任务并行化，减少依赖 |
| **资源风险**: 单人开发瓶颈 | 任务粒度细化，可独立执行 | 优先 P0 任务，P2 延后 |
| **回归风险**: 功能退化 | 每个里程碑有完整的回归测试 | 自动化测试 + 手动验证关键路径 |
| **数据风险**: 数据库迁移失败 | 迁移前自动备份 | 提供回滚脚本 |

---

## 附录：Top 20 最差区域详细清单

| # | 位置 | 问题类型 | 严重度 | 行数 | 说明 |
|---|------|----------|--------|------|------|
| 1 | `src/AppShell.tsx` | God Component | P0 | 418 | 15+ store slice 聚合，14 子组件 props drilling |
| 2 | `src/ModalManager.tsx` | Feature Envy | P0 | 286 | `getModalProps()` 返回 `Record<string, any>`，类型黑洞 |
| 3 | `src/store/selectedContentSync.ts` | Hidden Coupling | P1 | 224 | 模块级可变状态 `_suppressReactiveClear` 绕过 React |
| 4 | `src-tauri/src/data_exchange/db.rs` | Layer Violation | P0 | - | license 检查标准不一致 |
| 5 | `src-tauri/src/shortcut/` ↔ `pi_trigger/` | Circular Dep | P1 | ~6,700 | 双向类型引用，无法独立编译 |
| 6 | `src/store/useComboStore.ts` | God Object | P1 | 458 | 状态机 + ID 管理 + 工具方法 + 12 hooks |
| 7 | `src/hooks/useComboInsert.ts` | God Function | P1 | 404 | 4 种职责混合 |
| 8 | `src/hooks/useDataLoader.ts` | Hidden Coupling | P1 | 340 | 模块级 `globalDataLoaded` 绕过 React |
| 9 | `src-tauri/src/ai_engine/mod.rs` | God Object | P1 | 803 | 命令 + 流式 + 提供者 + 任务编排 |
| 10 | `src/api/events.ts` | Ghost Types | P0 | - | 12 个幽灵事件名，2 个缺失事件 |
| 11 | `src-tauri/src/database/bootstrap.rs` | Primitive Obsession | P2 | 621 | 手写 SQL 迁移，无框架 |
| 12 | `src-tauri/src/file_utils.rs` | God Object | P2 | 691 | 工具函数集合，可按领域拆分 |
| 13 | `src-tauri/src/shortcut/insert_flow.rs` | Complex Flow | P2 | 718 | 多步骤编排，复杂但职责单一 |
| 14 | `src-tauri/src/data_exchange/export/bundle.rs` | God Object | P2 | 827 | 4 种关注点混合 |
| 15 | `src/components/ContentList/ContentList.tsx` | God Component | P2 | 644 | 虚拟化 + 选择 + 右键菜单 + 滚动同步 |
| 16 | `src/utils/contentTypeRegistry.tsx` | Shotgun Surgery | P1 | 228 | 新内容类型需改 14+ 文件 |
| 17 | `src-tauri/src/` (多处) | Layer Violation | P1 | - | 8 处 `with_database` 绕过 services 层 |
| 18 | `tsconfig.json` | Type Safety | P0 | - | `strict: false`，76k 行代码无严格类型检查 |
| 19 | `src-tauri/src/database/db.rs` | Performance | P1 | - | 单 Mutex 数据库，所有操作串行化 |
| 20 | 全项目 | Observability | P0 | - | 零可观测性，生产崩溃不可见 |

---

## 关键术语表

| 术语 | 说明 |
|------|------|
| **God Object** | 承担过多职责的类/组件/模块，通常是系统的耦合中心 |
| **God Function** | 过长或逻辑过于复杂的函数 |
| **Shotgun Surgery** | 一个需求变更需要修改多个不相关文件 |
| **Feature Envy** | 某个模块频繁操作另一个模块的数据 |
| **Data Clump** | 总是一起出现的参数组合，应该形成领域对象 |
| **Primitive Obsession** | 用原始类型（string/number）承担领域语义 |
| **Circular Dependency** | 两个或多个模块互相依赖 |
| **Layer Violation** | 上层模块直接访问下层模块的内部实现 |
| **Hidden Coupling** | 通过字符串、配置、环境变量等隐式形成依赖 |
| **Architectural Erosion** | 架构随时间逐渐偏离原始设计意图 |

---

*本报告基于对 66,730 行代码的全面静态分析生成。建议在执行前进行 PoC 验证关键技术决策，每个里程碑完成后进行回归测试。*
