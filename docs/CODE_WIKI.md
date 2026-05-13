# Press Insert Code Wiki

## 1. 项目概述

Press Insert 是一款基于 Tauri 2 构建的跨平台桌面应用程序，核心功能是**通过全局快捷键实现 ID 优先的文本与图片快速插入**。用户可以将常用文本、图片、视频、音频组织到内容库（Library）中，通过 Rapid ID（数字编号）或搜索快速定位，并在任意输入框中一键插入。

**版本**: 0.2.11
**技术栈**: React 18 + TypeScript (前端) / Rust (Tauri 后端)
**数据库**: SQLite (rusqlite)
**状态管理**: Zustand
**构建工具**: Vite + Tauri CLI

---

## 2. 项目结构

```
press-insert/
├── src/                          # React + TypeScript 前端
│   ├── api/                      # Tauri 命令封装层
│   ├── components/               # UI 组件库
│   │   ├── ContentList/          # 内容列表组件（含拖拽、虚拟化）
│   │   ├── modals/               # 弹窗组件群
│   │   └── ui/                   # 通用 UI 控件
│   ├── constants/                # 前端常量
│   ├── hooks/                    # React 自定义 Hooks
│   ├── i18n/                     # 国际化 (中/英)
│   ├── store/                    # Zustand 状态管理
│   ├── tests/                    # Vitest 测试用例
│   ├── types/                    # TypeScript 类型定义
│   ├── utils/                    # 纯函数工具库
│   ├── App.tsx                   # 应用根组件
│   └── main.jsx                  # 前端入口
├── src-tauri/                    # Rust Tauri 后端
│   ├── src/
│   │   ├── database/             # 数据库层（Repository 模式）
│   │   ├── main.rs               # Tauri 应用入口
│   │   ├── lib.rs                # 共享库模块导出
│   │   ├── clipboard.rs          # 剪贴板监控
│   │   ├── shortcut.rs           # 快捷键与窗口注入
│   │   ├── license.rs            # 授权管理
│   │   ├── ai_engine.rs          # AI 引擎
│   │   └── ...                   # 其他后端模块
│   ├── tests/                    # Rust 集成测试
│   ├── Cargo.toml                # Rust 依赖配置
│   └── tauri.conf.json           # Tauri 应用配置
├── www/                          # 独立官网与支付站点
├── docs/                         # 产品文档
└── package.json                  # 前端依赖配置
```

---

## 3. 整体架构

### 3.1 架构设计

应用采用**前后端分离的 Tauri 架构**：

```
┌─────────────────────────────────────────────────────┐
│                    React 前端 (Vite)                 │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐           │
│  │  Zustand  │  │  Hooks   │  │Components│           │
│  │  Store    │  │  Layer   │  │   Layer  │           │
│  └────┬─────┘  └────┬─────┘  └────┬─────┘           │
│       └─────────────┼─────────────┘                  │
│                     │ Tauri invoke()                  │
└─────────────────────┼───────────────────────────────┘
                      │ IPC
┌─────────────────────┼───────────────────────────────┐
│              Rust Tauri 后端                         │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐           │
│  │  Tauri   │  │ Database │  │Clipboard │           │
│  │ Commands │◄─┤ Layer    │  │ Shortcut │           │
│  └──────────┘  └──────────┘  └──────────┘           │
│                     │                                │
│              ┌──────┴──────┐                         │
│              │   SQLite    │   File System            │
│              │  Database   │   (media files)          │
│              └─────────────┘                         │
└─────────────────────────────────────────────────────┘
```

### 3.2 核心数据流

1. **前端发起操作**: 用户 UI 触发 → Hook 处理 → 调用 `api/tauri.ts` 封装的 API
2. **IPC 通信**: 前端通过 Tauri `invoke()` 发送命令到 Rust 后端
3. **后端处理**: Rust 命令执行数据库操作、剪贴板读写、窗口控制等
4. **结果返回**: Rust 返回序列化数据 → 前端 Store 更新 → React 组件重渲染
5. **事件推送**: 后端通过 Tauri `emit()` 推送事件（如 `clipboard://new`），前端通过 `useTauriEventListener` 监听

---

## 4. 前端模块详解

### 4.1 组件层 (Components)

#### 4.1.1 核心布局组件

| 组件                                  | 职责                                       |
| ------------------------------------- | ------------------------------------------ |
| `App.tsx`                             | 根组件，编排所有功能模块、Hooks 和弹窗     |
| `NavBar.tsx`                          | 顶部导航栏，含主题切换、窗口行为、设置入口 |
| `LibraryList.tsx`                     | 库列表展示，支持拖拽排序                   |
| `ContentList.tsx`                     | 内容列表，支持虚拟化渲染、拖拽排序、多选   |
| `SearchPanel.tsx`                     | 搜索面板，支持标签过滤、Rapid ID 匹配      |
| `EmptyState.tsx` / `LoadingState.tsx` | 空状态与加载状态展示                       |

#### 4.1.2 ContentList 子模块

位于 `src/components/ContentList/`，实现了高性能的内容列表：

| 文件                        | 职责                                  |
| --------------------------- | ------------------------------------- |
| `ContentList.tsx`           | 列表容器，管理虚拟化与拖拽上下文      |
| `SortableContentItem.tsx`   | 可拖拽排序的单项容器                  |
| `BaseContentItem.tsx`       | 内容项基础结构                        |
| `ContentItemBody.tsx`       | 内容项主体渲染（文本/图片/视频/音频） |
| `VirtualizedContentRow.tsx` | react-window 虚拟化行组件             |
| `DragOverlayItem.tsx`       | 拖拽叠加层显示                        |
| `contentUtils.ts`           | 内容列表纯函数工具                    |
| `dragUtils.ts`              | 拖拽交互工具函数                      |
| `selectionScroll.ts`        | 选中区域滚动定位                      |
| `constants.ts`              | 列表布局常量                          |
| `types.ts`                  | 列表类型定义                          |

#### 4.1.3 弹窗组件 (Modals)

位于 `src/components/modals/`：

| 弹窗                                                                           | 职责                               |
| ------------------------------------------------------------------------------ | ---------------------------------- |
| `CreateContentModal.tsx`                                                       | 创建新内容（文本/图片/视频/音频）  |
| `EditContentModal.tsx`                                                         | 编辑已有内容                       |
| `DeleteContentModal.tsx`                                                       | 删除内容确认                       |
| `MoveContentModal.tsx`                                                         | 移动内容到其他库                   |
| `CreateLibraryModal.tsx`                                                       | 创建新库                           |
| `RenameLibraryModal.tsx`                                                       | 重命名库                           |
| `DeleteLibraryModal.tsx`                                                       | 删除库确认                         |
| `LibraryImportExportWizardModal.tsx`                                           | 库导入导出向导                     |
| `SettingsCenterModal.tsx`                                                      | 设置中心（AI、主题、快捷键、授权） |
| `FullTextEditorModal.tsx`                                                      | 全文编辑器                         |
| `TemplateVariablesModal.tsx`                                                   | 模板变量输入                       |
| `UserGuideModal.tsx`                                                           | 用户引导                           |
| `ImagePreviewDialog.tsx` / `VideoPreviewDialog.tsx` / `AudioPreviewDialog.tsx` | 媒体预览                           |

#### 4.1.4 其他关键组件

| 组件                       | 职责                       |
| -------------------------- | -------------------------- |
| `ComboIndicator.tsx`       | Combo 插入模式指示器       |
| `InputIndicator.tsx`       | Quick Insert 输入指示器    |
| `NotificationCenter.tsx`   | 通知中心                   |
| `LicenseManager.tsx`       | 授权管理界面               |
| `LibraryDndContext.tsx`    | 跨库拖拽上下文（@dnd-kit） |
| `DroppableLibraryZone.tsx` | 可放置内容的库区域         |
| `CreateContentButton.tsx`  | 浮动创建内容按钮           |

### 4.2 状态管理 (Store)

使用 **Zustand** 进行状态管理，采用多个独立 store 的设计：

| Store                             | 文件                                 | 职责                                                             |
| --------------------------------- | ------------------------------------ | ---------------------------------------------------------------- |
| `useAppStore`                     | `useAppStore.ts`                     | 全局应用状态：库列表、内容列表、主题、窗口行为、授权状态、设置项 |
| `useModalStore`                   | `useModalStore.ts`                   | 所有弹窗的开关状态与参数                                         |
| `useContentStore`                 | `useContentStore.ts`                 | 内容选择、拖拽状态                                               |
| `useSelectionStore`               | `useSelectionStore.ts`               | 选中作用域（content-list vs search-results）                     |
| `useComboStore`                   | `useComboStore.ts`                   | Combo 插入模式状态                                               |
| `useNotificationStore`            | `useNotificationStore.ts`            | 通知队列管理                                                     |
| `useTemplateVariablesStore`       | `useTemplateVariablesStore.ts`       | 模板变量输入状态                                                 |
| `useContentDragSelectionStore`    | `useContentDragSelectionStore.ts`    | 拖拽选择状态                                                     |
| `useProjectedDropPlacementStore`  | `useProjectedDropPlacementStore.ts`  | 拖拽放置预测                                                     |
| `useProjectedLibraryReorderStore` | `useProjectedLibraryReorderStore.ts` | 库重排序预测                                                     |

**核心工具函数**：

- `selectedContentSync.ts`: 跨 store 同步内容选中状态（`toggleSingleContentInStores`, `toggleCtrlSelectedContentInStores`, `clearContentSelectionInStores`）
- `librarySelectionUtils.ts`: 库选中状态验证

### 4.3 自定义 Hooks

| Hook                                      | 职责                                                         |
| ----------------------------------------- | ------------------------------------------------------------ |
| `useQuickInsert`                          | Rapid ID 快速插入：监听数字键输入，1.5s 防抖，定位并插入内容 |
| `useQuickInsertKeyHandler`                | Quick Insert 按键仲裁与执行                                  |
| `useQuickInsertWindow`                    | Quick Insert 窗口行为同步                                    |
| `useComboInsert`                          | Combo 模式插入（多内容组合插入）                             |
| `useContentSearch`                        | 内容搜索：标签过滤、文本匹配、Rapid ID 匹配                  |
| `useDataLoader`                           | 应用启动数据加载（库、内容、设置）                           |
| `useAppInitialization`                    | 应用初始化流程                                               |
| `useLibraryRefresh`                       | 库数据刷新（导入后重载等）                                   |
| `useAiEngineConfig`                       | AI 引擎配置管理                                              |
| `useDesktopSettings`                      | 桌面设置（开机自启、粘贴热键等）                             |
| `useWindowBehaviorSync`                   | 窗口行为同步（置顶、始终可见等）                             |
| `useGlobalAppShortcuts`                   | 全局快捷键注册                                               |
| `useGlobalKeydown`                        | 全局键盘事件基础 Hook                                        |
| `useTauriEventListener`                   | Tauri 事件监听封装                                           |
| `useLicenseCheck` / `useLicenseLifecycle` | 授权检查与生命周期管理                                       |
| `useInsertTimingLog`                      | 插入性能计时                                                 |
| `useContentListCalibration`               | 内容列表高度校准工具                                         |
| `useUserGuidePreference`                  | 用户引导偏好管理                                             |
| `useResolvedElement`                      | DOM 元素解析工具                                             |

### 4.4 API 层

位于 `src/api/`，封装与 Rust 后端的 IPC 通信：

| 文件         | 职责                                                        |
| ------------ | ----------------------------------------------------------- |
| `tauri.ts`   | 核心 Tauri 命令封装，包含库/内容的 CRUD、AI、设置等所有 API |
| `content.ts` | 内容相关 API（前端逻辑层）                                  |
| `library.ts` | 库相关 API（前端逻辑层）                                    |
| `license.ts` | 授权相关 API                                                |
| `index.ts`   | 统一导出                                                    |

### 4.5 工具函数 (Utils)

位于 `src/utils/`，提供纯函数工具：

| 工具                                        | 职责                    |
| ------------------------------------------- | ----------------------- |
| `contentRapidId.ts`                         | Rapid ID 索引构建与查找 |
| `rapidIdBuffer.ts`                          | 数字输入缓冲与防抖      |
| `insertExecution.ts`                        | 内容插入执行逻辑        |
| `contentSearch.ts`                          | 搜索过滤与排序          |
| `contentPlacement.ts`                       | 内容放置位置计算        |
| `contentReorder.ts`                         | 内容重排序算法          |
| `contentImage.ts`                           | 内容图片处理            |
| `contentType.ts`                            | 内容类型判断            |
| `tags.ts`                                   | 标签处理                |
| `templateInsert.ts`                         | 模板变量插入            |
| `templateVariableValues.ts`                 | 模板变量值解析          |
| `templateVariablesDetachedDialog.ts`        | 模板变量弹窗管理        |
| `directInsertTemplateBridge.ts`             | 直接插入模板桥接        |
| `comboInsertKeys.ts` / `comboInsertText.ts` | Combo 插入键值处理      |
| `digitKeys.ts`                              | 数字键映射              |
| `keyboardTarget.ts`                         | 键盘目标元素判断        |
| `domFocus.ts`                               | DOM 焦点管理            |
| `textTruncation.ts`                         | 文本截断                |
| `imageSrc.ts`                               | 图片源 URL 处理         |
| `libraryContentSync.ts`                     | 库内容同步              |
| `libraryReorder.ts`                         | 库重排序                |
| `moveSelection.ts`                          | 选中项移动              |
| `starToggle.ts`                             | 星标切换                |
| `contentListLayout.ts`                      | 列表布局计算            |
| `tauriEnvironment.ts`                       | Tauri 环境检测          |
| `externalLinks.ts`                          | 外部链接处理            |

### 4.6 类型定义

位于 `src/types/`：

| 文件       | 主要类型                                                                                      |
| ---------- | --------------------------------------------------------------------------------------------- |
| `index.ts` | `Library`, `Content`, `ThemeMode`, `WindowBehavior`, `InputMode`, `License`, `LicenseInfo` 等 |
| `ai.ts`    | `AiEngineConfig`, `AiTaskInput`, `AiStartTaskResult`, `AiValidateProviderResult` 等           |

### 4.7 国际化 (i18n)

位于 `src/i18n/`：

- `en.ts` — 英文语言包
- `zh.ts` — 中文语言包
- `I18nProvider.tsx` — React Context 提供者
- `index.ts` — 统一导出与 `useI18n()` Hook

---

## 5. 后端模块详解 (Rust)

### 5.1 入口与架构

#### `main.rs` — Tauri 应用入口

负责应用初始化流程，分为三个阶段：

1. **关键初始化**: 数据库 Schema/Migration、窗口状态、系统托盘
2. **重要初始化**: 剪贴板监控管理器
3. **后台初始化**: 快捷键注册、`*-` 直接插入触发器

注册所有 Tauri 命令到 `invoke_handler`，处理应用生命周期事件（退出时持久化窗口几何尺寸）。

#### `lib.rs` — 共享库模块

导出所有后端模块供 `main.rs` 和集成测试使用。

### 5.2 数据库层 (Database)

位于 `src-tauri/src/database/`，采用 Repository 模式：

| 模块                     | 职责                                                                                           |
| ------------------------ | ---------------------------------------------------------------------------------------------- |
| `database.rs`            | 核心文件：数据模型 (`Library`, `Content`, `License`)、输入类型、数据库连接管理、Tauri 命令暴露 |
| `bootstrap.rs`           | 数据库初始化、Schema 创建与 Migration                                                          |
| `library_repository.rs`  | 库的 CRUD、类型验证、数量限制（免费版 1 个自定义库）                                           |
| `content_repository.rs`  | 内容的 CRUD、Rapid ID 分配、位置管理、星标、标签、跨库移动                                     |
| `media_store.rs`         | 媒体文件存储（图片/视频/音频），含大小限制（图片 12MB，视频/音频 500MB）                       |
| `settings_repository.rs` | 应用设置键值存储                                                                               |
| `license_repository.rs`  | 授权数据持久化                                                                                 |

**关键数据模型**：

```rust
pub struct Library {
    id: i64,
    name: String,
    library_type: String,  // "clipboard" | "custom"
    position: i64,
    created_at: i64,
    updated_at: i64,
}

pub struct Content {
    id: i64,
    rapid_id: i64,          // 快速插入编号
    library_id: i64,
    content_type: ContentType,  // Text | Image | Video | Audio
    text_value: Option<String>,
    image_path: Option<String>,
    video_path: Option<String>,
    audio_path: Option<String>,
    note_text: Option<String>,
    note_image_path: Option<String>,
    tags: Vec<String>,
    is_starred: bool,
    position: i64,
    created_at: i64,
    updated_at: i64,
}
```

**数据库设计要点**：

- SQLite 数据库，Schema 版本管理（当前 v8）
- 并发安全的 Rapid ID 和 position 分配
- 内容去重（剪贴板文本基于 content_fingerprint）
- 图片文件引用计数清理
- 跨库移动时媒体文件自动迁移
- 每库最多 1000 条内容

### 5.3 剪贴板模块 (Clipboard)

`clipboard.rs` — 跨平台剪贴板监控：

**核心功能**：

- 后台轮询监控剪贴板变化
- 支持内容类型：文本、图片（PNG/GIF/WebP/BMP/DIB）、视频、音频
- 内容哈希去重，避免重复保存
- 自适应轮询间隔（活跃期 250ms → 空闲期最长 1000ms）
- Windows 优化：使用 Clipboard Sequence Number 减少无效读取
- 文件拖拽支持（CF_HDROP），自动识别图片/视频/音频文件

**平台差异**：

- **Windows**: 使用 `clipboard-win` + `windows` crate，支持 GIF 原生格式、PNG、WebP、DIB、CF_BITMAP 等多种格式读取
- **macOS**: 使用 `arboard` 通用库
- 图片统一转为 PNG 格式存储

### 5.4 快捷键与注入模块 (Shortcut)

`shortcut.rs` — 快捷键管理与内容注入：

**核心功能**：

- 全局快捷键注册/注销
- 快速插入窗口显示/隐藏
- 前台窗口信息获取（窗口标题、进程名、焦点控件矩形）
- 内容注入：剪贴板写入 + 模拟粘贴
- Combo 模式注入：多内容组合写入剪贴板并粘贴
- 焦点恢复计划：注入后恢复原始焦点位置

**注入流程**：

1. 获取前台窗口信息与焦点控件
2. 将内容写入剪贴板
3. 模拟 Ctrl+V 粘贴
4. 恢复原始焦点

### 5.5 授权模块 (License)

`license.rs` — Lemon Squeezy 授权管理：

**核心功能**：

- 在线激活：调用 Lemon Squeezy API 验证许可证
- 离线验证：7 天宽限期，最多 30 次连续失败
- 机器码绑定：许可证与设备绑定，不支持迁移
- 开发超级许可证：debug 模式下 `super-license` 密钥可用
- 授权状态：`active` / `inactive` / `offline_grace_expired` / `pending_deactivation_sync`

**相关模块**：

- `machine_id.rs` — 机器码生成
- `secure_storage.rs` — 安全存储（keyring）

### 5.6 AI 引擎

| 文件           | 职责                                                     |
| -------------- | -------------------------------------------------------- |
| `ai_engine.rs` | AI 任务管理：启动/取消任务、调用 OpenAI 兼容 API         |
| `ai_config.rs` | AI 配置持久化（Provider、Model、API Key、System Prompt） |

### 5.7 其他后端模块

| 模块                | 职责                                                      |
| ------------------- | --------------------------------------------------------- |
| `template.rs`       | 模板变量提取与渲染                                        |
| `pi_trigger.rs`     | `*-` 直接插入触发器（监听特定键盘序列触发内容插入）       |
| `insert_session.rs` | 插入会话管理                                              |
| `window.rs`         | 窗口状态管理：显示/隐藏、置顶、几何尺寸持久化、单实例恢复 |
| `tray.rs`           | 系统托盘初始化与管理                                      |
| `autostart.rs`      | 开机自启管理                                              |
| `data_exchange.rs`  | 库导入导出（JSON 格式检测、导入、导出）                   |
| `file_utils.rs`     | 文件工具：扩展名判断（图片/视频/音频）、文件校验          |
| `performance.rs`    | 性能监控：启动耗时测量                                    |
| `constants.rs`      | 全局常量：环境变量名、日志前缀、启动参数                  |

### 5.8 依赖关系

```
main.rs
├── database (SQLite via rusqlite)
│   ├── library_repository
│   ├── content_repository
│   ├── media_store
│   ├── settings_repository
│   └── license_repository
├── clipboard (arboard, clipboard-win, image)
├── shortcut (windows/cocoa platform APIs)
├── license (reqwest, keyring)
├── ai_engine (reqwest)
├── pi_trigger
├── template
├── window
├── tray
├── autostart
├── data_exchange
├── performance
└── machine_id
```

---

## 6. Tauri 命令清单

### 6.1 库操作

| 命令                      | 参数                         | 返回           | 描述           |
| ------------------------- | ---------------------------- | -------------- | -------------- |
| `create_library`          | `CreateLibraryInput`         | `Library`      | 创建新库       |
| `get_libraries`           | —                            | `Vec<Library>` | 获取全部库     |
| `get_library`             | `id: i64`                    | `Library`      | 获取单个库     |
| `update_library`          | `UpdateLibraryInput`         | `Library`      | 更新库信息     |
| `delete_library`          | `id: i64`                    | —              | 删除库         |
| `update_library_position` | `UpdateLibraryPositionInput` | —              | 更新库排序位置 |

### 6.2 内容操作

| 命令                          | 参数                           | 返回           | 描述                |
| ----------------------------- | ------------------------------ | -------------- | ------------------- |
| `create_content`              | `CreateContentInput`           | `Content`      | 创建新内容          |
| `get_contents`                | `library_id: i64`              | `Vec<Content>` | 获取库内容          |
| `get_contents_bulk`           | `GetContentsBulkInput`         | `Vec<Content>` | 批量获取多库内容    |
| `get_content`                 | `id: i64`                      | `Content`      | 获取单个内容        |
| `update_content`              | `UpdateContentInput`           | `Content`      | 更新内容            |
| `delete_content`              | `id: i64`                      | —              | 删除内容            |
| `set_content_tags`            | `UpdateContentTagsInput`       | `Content`      | 设置内容标签        |
| `update_content_position`     | `UpdateContentPositionInput`   | —              | 更新内容位置        |
| `update_contents_positions`   | `UpdateContentPositionsInput`  | —              | 批量更新内容位置    |
| `update_content_starred`      | `UpdateContentStarredInput`    | `Content`      | 更新星标状态        |
| `move_content_to_library`     | `MoveContentInput`             | `Content`      | 移动内容到其他库    |
| `save_content_image`          | `SaveContentImageInput`        | `String`       | 保存图片文件        |
| `save_content_video`          | `SaveContentVideoInput`        | `String`       | 保存视频文件        |
| `save_content_audio`          | `SaveContentAudioInput`        | `String`       | 保存音频文件        |
| `read_content_image_data_url` | `ReadContentImageDataUrlInput` | `String`       | 读取图片为 Data URL |

### 6.3 剪贴板操作

| 命令                              | 返回             | 描述                 |
| --------------------------------- | ---------------- | -------------------- |
| `start_clipboard_monitoring`      | —                | 启动剪贴板监控       |
| `stop_clipboard_monitoring`       | —                | 停止剪贴板监控       |
| `is_clipboard_monitoring_enabled` | `bool`           | 检查监控状态         |
| `get_clipboard_max_items`         | `usize`          | 获取剪贴板最大条目数 |
| `get_clipboard_text`              | `String`         | 获取剪贴板文本       |
| `set_clipboard_text`              | —                | 设置剪贴板文本       |
| `get_clipboard_image`             | `Option<String>` | 获取剪贴板图片       |

### 6.4 窗口与快捷键

| 命令                                                                                                          | 描述                |
| ------------------------------------------------------------------------------------------------------------- | ------------------- |
| `show_main_window` / `hide_main_window`                                                                       | 显示/隐藏主窗口     |
| `toggle_always_on_top`                                                                                        | 切换置顶            |
| `set_window_behavior` / `get_window_behavior`                                                                 | 设置/获取窗口行为   |
| `register_insert_shortcut` / `unregister_insert_shortcut`                                                     | 注册/注销插入快捷键 |
| `show_insert_window` / `hide_insert_window`                                                                   | 显示/隐藏插入窗口   |
| `get_foreground_window_info`                                                                                  | 获取前台窗口信息    |
| `get_previous_focus_anchor_rect` / `get_previous_focus_anchor_context`                                        | 获取焦点锚点信息    |
| `copy_and_paste_content`                                                                                      | 执行复制粘贴注入    |
| `combo_write_clipboard` / `combo_simulate_paste` / `combo_return_to_previous_window` / `combo_perform_insert` | Combo 模式注入      |

### 6.5 其他命令

| 命令                                                                                                                                                        | 描述               |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| `get_setting` / `set_setting`                                                                                                                               | 设置读写           |
| `get_ai_engine_config` / `set_ai_engine_config`                                                                                                             | AI 配置读写        |
| `ai_start_task` / `ai_cancel_task` / `ai_validate_provider`                                                                                                 | AI 任务管理        |
| `activate_license_command` / `validate_license_command` / `check_is_premium_command` / `get_license_info_command`                                           | 授权管理           |
| `is_autostart_enabled` / `set_autostart_enabled`                                                                                                            | 开机自启管理       |
| `get_machine_code_command`                                                                                                                                  | 获取机器码         |
| `resolve_pi_direct_insert_template_values`                                                                                                                  | 解析直接插入模板值 |
| `extract_template_variables` / `render_template_text`                                                                                                       | 模板处理           |
| `export_custom_libraries_json` / `export_custom_libraries_to_file` / `save_export_json_file` / `detect_import_json_format` / `import_custom_libraries_json` | 导入导出           |

---

## 7. 关键设计模式与约定

### 7.1 内容类型系统

```
ContentType
├── Text      — 纯文本内容
├── Image     — 图片内容（PNG/GIF 存储）
├── Video     — 视频内容
└── Audio     — 音频内容
```

每种类型有不同的 note 字段规则：

- **Text**: `note_text` 为空，`note_image_path` 可用
- **Image/Video/Audio**: `note_text` 可用，`note_image_path` 为空

### 7.2 Rapid ID 机制

- 每个库内的内容自动分配递增的 `rapid_id`（从 1 开始）
- 用户通过输入数字键快速定位内容
- 最大支持 6 位数字（1-999999）
- 1.5 秒输入防抖

### 7.3 剪贴板历史库

- 系统自动创建 "Clipboard History" 库（类型为 `clipboard`）
- 始终排在库列表第一位（position = 0）
- 自动监控并保存剪贴板变化
- 文本内容自动去重（基于 content_fingerprint）

### 7.4 拖拽系统

使用 `@dnd-kit` 实现：

- 库之间拖拽排序
- 内容在库内拖拽排序
- 跨库拖拽移动内容
- 拖拽放置位置预测

### 7.5 Modal 快捷键管理

- `useModalStore` 管理的弹窗通过 `isAnyModalOpen()` 检查
- 全局快捷键在弹窗打开时必须禁用
- 本地 state 管理的对话框需调用 `registerExternalDialog()` / `unregisterExternalDialog()`

### 7.6 虚拟化渲染

ContentList 使用 `react-window` 实现虚拟化，仅渲染可视区域内的内容项，支持大量内容的高性能展示。

### 7.7 主题系统

- 支持 Light / Dark / System 三种模式
- 使用 Tailwind CSS 的 dark mode 类策略
- 系统主题变化自动响应
- 启动时从 Zustand 持久化存储恢复，避免闪烁

---

## 8. 项目运行方式

### 8.1 开发环境

```bash
# 安装依赖
npm install

# 前端开发服务器
npm run dev

# 全量桌面应用开发模式（前端 + Tauri）
npm run tauri:dev

# 安全启动（处理端口冲突）
npm run dev:safe
```

### 8.2 生产构建

```bash
# 前端构建
npm run build

# 全平台打包
npm run tauri:build

# Windows 打包 (NSIS)
npm run tauri:build:win

# macOS 打包 (Universal)
npm run tauri:build:mac
```

### 8.3 测试

```bash
# 前端测试
npm run test            # 监听模式
npm run test:run        # 单次运行
npm run test:ui         # UI 界面
npm run test:coverage   # 覆盖率

# 特定测试组
npm run test:windows-insert

# Rust 测试
cargo test --manifest-path src-tauri/Cargo.toml
```

### 8.4 版本管理

```bash
npm run version:bump:patch   # 0.2.11 → 0.2.12
npm run version:bump:minor   # 0.2.11 → 0.3.0
npm run version:bump:major   # 0.2.11 → 1.0.0
```

自动同步 `package.json` / `Cargo.toml` / `tauri.conf.json` 版本号。

### 8.5 Node.js 版本要求

Node.js 22.22.0（在 `package.json` engines 中指定）

---

## 9. 技术依赖

### 9.1 前端依赖

| 依赖                     | 用途                         |
| ------------------------ | ---------------------------- |
| `react` / `react-dom`    | UI 框架                      |
| `zustand`                | 状态管理                     |
| `@tauri-apps/api`        | Tauri 前端 API               |
| `@dnd-kit/*`             | 拖拽系统                     |
| `react-window`           | 虚拟化列表                   |
| `react-hotkeys-hook`     | 键盘快捷键                   |
| `@radix-ui/react-dialog` | 对话框基础组件               |
| `@fontsource-variable/*` | 字体 (Outfit, Space Grotesk) |
| `tailwindcss`            | CSS 框架                     |
| `vite`                   | 构建工具                     |
| `vitest`                 | 测试框架                     |

### 9.2 Rust 依赖

| 依赖                      | 用途                             |
| ------------------------- | -------------------------------- |
| `tauri` (v2)              | 桌面应用框架                     |
| `rusqlite`                | SQLite 数据库                    |
| `arboard`                 | 跨平台剪贴板                     |
| `reqwest`                 | HTTP 客户端（授权验证、AI 调用） |
| `tokio`                   | 异步运行时                       |
| `serde` / `serde_json`    | 序列化                           |
| `image`                   | 图片处理                         |
| `keyring`                 | 系统密钥链                       |
| `chrono`                  | 时间处理                         |
| `clipboard-win` (Windows) | Windows 剪贴板 API               |
| `windows` (Windows)       | Windows SDK                      |
| `objc` / `cocoa` (macOS)  | macOS 原生 API                   |

---

## 10. 安全与配置

### 10.1 敏感配置

- 不提交 Supabase 或其他第三方密钥
- 敏感配置通过环境变量或本地专用配置文件管理
- 柠檬授权密钥通过 `LEMON_SQUEEZY_API_KEY` 环境变量管理
- 许可相关实现在 `src-tauri/src/license.rs`
- AI provider / function 配置由桌面端设置中心管理，持久化到本地设置

### 10.2 CSP 策略

```
default-src 'self'
img-src 'self' asset: http://asset.localhost https://asset.localhost data: blob:
script-src 'self' 'unsafe-eval' 'unsafe-inline'
style-src 'self' 'unsafe-inline'
connect-src 'self'
font-src 'self'
media-src 'self'
object-src 'none'
frame-src 'none'
```

### 10.3 资产协议范围

允许访问的本地文件路径：

- `$APPDATA/content_images/**`
- `$APPDATA/content_videos/**`
- `$APPDATA/content_audios/**`
- `$APPDATA/clipboard_images/**`
- `$APPDATA/clipboard_videos/**`
- `$APPDATA/clipboard_audios/**`
- `$APPDATA/imported_media/**`
- `$APPDATA/imported_images/**`

---

## 11. 命名规范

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

## 12. Commit 规范

采用 Conventional Commits 格式：

- `feat(scope):` — 新功能
- `fix(scope):` — Bug 修复
- `refactor:` — 重构
- `docs:` — 文档
- `test:` — 测试

保持 scope 单一，提交信息为英文。
