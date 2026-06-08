# Press Insert 架构审查报告

**审查日期**: 2026-06-08
**审查委员会**: 架构评审委员会
**项目版本**: v0.2.29
**代码规模**: 前端 76,367 行 (TypeScript/React) + 后端 ~24,000 行 (Rust)

---

## 一、项目概况

Press Insert 是一个基于 Tauri v2 的桌面应用，用于基于 ID 的文本、图片、视频、音频和 URL 内容插入，支持全局快捷键。

**技术栈**:

- 前端: React 18 + TypeScript + Zustand v5 + Vite 7 + Tailwind CSS 3 + Radix UI
- 后端: Tauri v2 + Rust + SQLite (rusqlite) + 平台原生 API
- 网站: React 18 + Supabase + Vercel + Lemon Squeezy
- 测试: Vitest (前端 43,523 行测试) + Rust 集成测试 (~9,000 行)

**架构特征**:

- 68 个 Tauri IPC 命令
- 11 个 Zustand 域 store
- 14 个懒加载模态框
- 自定义 i18n 系统 (中英双语)
- 平台特定代码 (macOS: ObjC FFI, Windows: Win32 API)
- 许可证系统 (Lemon Squeezy + 机器绑定)

---

## 二、六方评审

### 2.1 首席架构师 (Principal Architect)

**优势**:

1. **清晰的领域边界**: Rust 后端通过 trait (ContentStore, LibraryStore, LicenseStore, SettingsStore) 强制模块边界，前端通过 API 层抽象 Tauri IPC，`check-api-layer.mjs` 自动化验证
2. **渐进式重构记录**: 从单体 store 成功迁移到 11 个域 store，有活跃的重构计划文档
3. **合理的缓存策略**: 剪贴板内容哈希去重、文件哈希缓存、AI 实例并发限制
4. **务实的乐观更新**: `moveContentsBetweenLibraries` 实现乐观更新 + 回滚，用户体验良好

**劣势**:

1. **架构债务集中**: `AppShell.tsx` (418 行) 读取多个 store、创建大量回调，是可读性瓶颈
2. **跨 store 协调缺乏模式**: `selectedContentSync.ts` 使用模块级可变状态 (`_suppressReactiveClear`, `_prevSelectedContentId`)，绕过 React 渲染模型
3. **类型安全断层**: `getModalProps()` 返回 `Record<string, any>`，Modal 属性失去类型安全；TypeScript strict 模式关闭
4. **数据库演进风险**: SQLite schema 迁移通过硬编码 SQL 实现，无正式迁移框架，10 个版本的手写迁移已接近维护极限

**隐藏风险**:

1. **模块级可变状态**: `useDataLoader.ts` 中的 `globalDataLoaded`/`globalLoadPromise`、`useContentDataStore.ts` 中的 `inFlightMoveContentIds` — 这些在 HMR 和测试隔离时会导致难以调试的状态泄漏
2. **Tauri v2 不稳定性**: 使用了 `unstable` feature flag，API 可能在小版本间 breaking change
3. **单数据库连接瓶颈**: `Mutex<Database>` 意味着所有 IPC 命令串行化数据库访问，68 个命令共享同一锁

**挑战假设**:

- "单用户桌面应用不需要连接池" — 如果 AI 流式任务和剪贴板监控同时触发数据库写入，Mutex 竞争会成为瓶颈
- "TypeScript strict:false 可以接受" — 76k 行代码关闭 strict 模式意味着大量潜在的 null/undefined bug 未被编译器捕获
- "自定义 i18n 足够" — 当需要支持更多语言时，自定义方案缺乏复数规则、日期/数字格式化、ICU 消息语法

**替代设计**:

1. 引入 `@tanstack/react-query` 管理异步状态，替代 store 中混杂的加载状态
2. 考虑 `tauri-plugin-sql` 替代手写 rusqlite 封装，获得内置迁移支持
3. 使用 XState 或状态机模式统一 combo insert、content insertion 等复杂流程

---

### 2.2 资深后端工程师 (Staff Backend Engineer)

**优势**:

1. **严格的输入验证**: 导入验证覆盖大小、数量、类型、路径遍历；截图 SSRF 防护全面（DNS 解析、私有 IP 检测、HEAD 预检）
2. **平台隔离清晰**: `clipboard/manager/{macos,windows,core}.rs` 通过 cfg 属性隔离平台代码，避免条件编译混乱
3. **优雅的错误处理**: `ErrorContext` trait 提供统一的错误上下文前缀，领域错误类型 (`LibraryError`, `LicenseError`) 覆盖关键路径
4. **合理的安全分层**: AI API 密钥存 OS keyring，许可证存 SQLite，媒体文件限制在 app_data 子目录

**劣势**:

1. **`Result<T, String>` 反模式**: 所有 Tauri 命令返回 `Result<T, String>`，丢失结构化错误信息。前端无法区分错误类型，只能做字符串匹配
2. **Mutex 锁粒度过粗**: 整个 `Database` 对象被单一 Mutex 保护，读操作也被串行化
3. **测试覆盖不均匀**: `data_exchange` 有 3,426 行测试，但 `ai_engine`、`screenshot`、`pi_trigger` 测试覆盖薄弱
4. **依赖版本滞后**: `reqwest 0.11` (最新 0.12+)、`objc 0.2`、`cocoa 0.25` 都不是最新版本

**隐藏风险**:

1. **SQLite WAL 模式下的并发写入**: 虽然 WAL 允许并发读，但写入仍然串行。剪贴板监控的持久化 + 用户主动操作可能产生写入竞争
2. **`rdev` 本地补丁维护负担**: macOS 15+ 的 `dispatch_assert_queue` 修复需要持续跟踪上游变化
3. **剪贴板轮询的 CPU 成本**: 250ms-1000ms 自适应轮询在低电量模式下仍然不够省电

**挑战假设**:

- "单 Mutex 足够" — 当 AI 任务写入结果、剪贴板监控保存新内容、用户编辑内容同时发生时，锁竞争会成为延迟瓶颈
- "Tauri 命令的 10 秒超时足够" — AI 流式任务和大文件导入可能超过此限制

**替代设计**:

1. 读写锁 (`RwLock<Database>`) 替代 `Mutex<Database>`，允许并发读
2. 引入 `thiserror` crate 替代手写错误类型和 `Result<T, String>`
3. 使用 `tokio::sync::Semaphore` 限制并发数据库写入，而非全局 Mutex

---

### 2.3 资深前端工程师 (Staff Frontend Engineer)

**优势**:

1. **精细的 selector 模式**: 每个 store 导出细粒度 selector hooks (`useTheme`, `useIsPro`) 和 action-only hooks，最小化重渲染
2. **模态框注册表模式**: `ModalRegistryClass` + `React.lazy()` 实现按需加载 14 个模态框，添加新模态框只需注册一行
3. **键盘导航架构**: 优先级分发 (quick insert 60, combo insert 70) 解决了快捷键冲突
4. **品牌类型**: `LibraryId` 和 `ContentId` 的品牌类型在编译时防止 ID 混用

**劣势**:

1. **缺乏 ESLint**: 前端项目只有 Prettier (格式化)，没有 ESLint (代码质量)。76k 行代码没有 lint 规则保护
2. **`useEffect` + `setTimeout` hack**: `App.tsx` 中 500ms setTimeout 隐藏加载动画，是 timing hack 而非正确的数据就绪信号
3. **单一 ErrorBoundary**: 整个主内容区只有一个 ErrorBoundary，任何组件崩溃都会导致整个 UI 白屏
4. **`react-window` 已过时**: 使用的是 v2，但 `@tanstack/react-virtual` 提供更好的 API 和维护

**隐藏风险**:

1. **Zustand v5 的 `useShallow` 迁移不完整**: CLAUDE.md 警告了 v4 旧 API 会导致无限渲染，但没有自动化检测工具确保所有选择器都正确使用了 `useShallow`
2. **`react-window` 的键盘导航限制**: 虚拟化列表的键盘导航需要手动管理滚动位置，`react-window` 的 `scrollToItem` API 不够灵活
3. **i18n 性能**: 自定义 i18n 系统每次渲染都进行 dot-path 遍历，没有缓存

**挑战假设**:

- "自定义 i18n 比 react-i18next 更轻量" — 真实代价是缺乏 ICU 消息语法、复数规则、日期格式化，以及未来国际化扩展的天花板
- "React 18 够用" — React 19 的 Server Components 和 use() hook 对桌面应用价值有限，但 Compiler (自动 memo) 会显著减少手动优化工作

**替代设计**:

1. 引入 `@tanstack/react-virtual` 替代 `react-window`，获得更好的动态高度支持
2. 考虑 `jotai` 替代 Zustand，原子化状态管理更适合细粒度更新场景
3. 使用 `react-i18next` 替代自定义 i18n，获得 ICU 消息语法和 lazy loading 支持

---

### 2.4 站点可靠性工程师 (SRE)

**优势**:

1. **CI 质量门禁**: 质量检查 (类型检查 + 测试 + i18n + API 层验证 + 构建) 在 PR 合并前强制执行
2. **版本同步自动化**: `sync-version.js` + `pretauri:build` 自动化版本管理，减少人为错误
3. **网站安全头**: X-Content-Type-Options, X-Frame-Options, Referrer-Policy, Permissions-Policy 全部配置

**劣势**:

1. **零可观测性**: 桌面应用没有 Sentry、LogRocket 或任何错误追踪。生产环境崩溃完全不可见
2. **无结构化日志**: Rust 后端使用标准 `log` crate，但没有结构化日志 (JSON 格式)、没有日志聚合
3. **Node 版本不一致**: `.nvmrc` (24.15.0) vs `package.json` engines (22.22.0)，本地开发和 CI 可能使用不同 Node 版本
4. **无正式变更日志**: 版本发布仅靠 git tags，没有 CHANGELOG.md 或自动化 release notes

**隐藏风险**:

1. **SQLite 数据库损坏无恢复机制**: WAL 模式下突然断电可能导致数据库损坏，没有自动备份或恢复策略
2. **`pretauri:build` 自动 patch 版本递增**: 如果意外运行，会创建不需要的版本号，且难以回退
3. **网站 Edge Functions 不完整**: 仓库中缺失实际的 checkout/webhook/claim 函数实现

**挑战假设**:

- "桌面应用不需要 APM" — 当用户报告"插入失败"时，没有错误追踪意味着无法复现和修复
- "GitHub Actions 足够" — 没有构建缓存优化，每次 CI 都从零开始 `npm ci` + `cargo check`

**替代设计**:

1. 集成 Sentry (有 Tauri SDK) 进行错误追踪和性能监控
2. 引入 `tracing` crate 替代 `log`，获得结构化日志和 span 追踪
3. 使用 `cargo-chef` 或 GitHub Actions cache 优化 Rust 构建时间

---

### 2.5 安全架构师 (Security Architect)

**优势**:

1. **SSRF 防护全面**: 截图模块的 DNS 解析 + 私有 IP 检测 + HEAD 预检是教科书级实现
2. **路径遍历防护**: 导入模块的 `has_unsafe_path_components` + `resolve_allowed_restore_path` 白名单
3. **ZIP 炸弹防护**: 25% 设备 RAM 上限 + 64KB 分块读取
4. **AI API 密钥存 keyring**: 正确使用 OS keychain 而非明文存储

**劣势**:

1. **SQLite 数据库未加密**: 包含许可证密钥、所有剪贴板内容、媒体文件路径。任何有文件系统访问权限的进程都能读取
2. **许可证密钥明文存储**: `license` 表中的 `license_key` 是明文
3. **CSP 使用 `unsafe-eval` + `unsafe-inline`**: 虽然 `connect-src 'self'` 限制了网络外泄，但大幅削弱了 XSS 防护
4. **AI 端点不要求 HTTPS**: 用户可配置 HTTP 端点，API 密钥会以明文传输

**隐藏风险**:

1. **剪贴板数据注入**: 任何应用都可以写入系统剪贴板，监控循环会读取并持久化任意剪贴板内容。恶意应用可以注入超大内容耗尽存储
2. **导出文件无加密**: 导出的 ZIP/JSON 包含所有内容，无密码保护或加密选项
3. **`shell:default` 权限**: 允许打开外部 URL，结合 UI 漏洞可用于钓鱼攻击

**挑战假设**:

- "桌面应用不需要数据加密" — 笔记本电脑被盗时，app_data 目录中的所有剪贴板历史都是明文可读的
- "CSP `unsafe-eval` 是 Tauri 的限制" — 生产构建应该移除 dev tool 相关的 CSP 放松

**替代设计**:

1. 使用 SQLCipher (rusqlite 的加密扩展) 加密 SQLite 数据库
2. 为导出文件添加 AES-256-GCM 加密选项
3. AI 端点强制 HTTPS (至少在 UI 层警告 HTTP 风险)

---

### 2.6 平台工程师 (Platform Engineer)

**优势**:

1. **Tauri v2 选型正确**: 相比 Electron (150MB+)，Tauri 包体积小 (~10MB)、内存占用低、原生性能
2. **平台代码隔离好**: macOS (ObjC FFI + CoreGraphics) 和 Windows (Win32 API + COM) 代码通过 cfg 属性清晰分离
3. **Vercel + Supabase 组合**: 网站部署零运维，Edge Functions 提供服务端逻辑

**劣势**:

1. **`unsafe` 代码量大**: 约 50+ 个 unsafe 块，集中在平台 FFI 代码中。虽然都有必要且有防护，但审计成本高
2. **`rdev` 本地补丁**: 维护自己的 fork 意味着需要持续跟踪上游安全补丁
3. **无容器化开发环境**: 依赖原生工具链 (Tauri CLI + Node + Rust)，新开发者 setup 成本高

**隐藏风险**:

1. **Tauri v2 `unstable` feature**: 使用不稳定 API 意味着小版本升级可能 breaking
2. **macOS 权限模型变化**: macOS 持续收紧辅助功能 API 权限，pi_trigger 的 rdev 依赖可能在未来 macOS 版本中失效
3. **Windows WebView2 运行时依赖**: 不是所有 Windows 系统都预装 WebView2

**挑战假设**:

- "Tauri 会持续发展" — Tauri 的生态系统相比 Electron 仍然较小，插件生态有限
- "桌面应用是最终形态" — 未来可能需要 Web 版本或移动端，当前架构完全绑定 Tauri

**替代设计**:

1. 评估 Tauri v2 stable 版本迁移路径，消除 `unstable` feature 依赖
2. 为 `rdev` 补丁建立自动化 CI 测试，确保上游更新不会破坏修复
3. 考虑 Flutter 或 React Native 作为未来跨平台扩展路径

---

## 三、交叉评审与辩论

### 3.1 前端 vs 后端: 数据同步策略

**前端工程师**: "应该引入 `@tanstack/react-query` 管理 IPC 调用的缓存和失效，当前 Zustand store 中混杂了服务端数据和 UI 状态。"

**后端工程师**: "不需要。Tauri IPC 是本地调用，延迟 <1ms，缓存收益微乎其微。引入 react-query 会增加不必要的复杂性。"

**裁决**: 部分同意前端。对于频繁调用的 `get_contents`，react-query 的 stale-while-revalidate 策略有价值。但对于大多数命令，IPC 延迟确实不是问题。建议：仅对 `get_contents` 和 `get_libraries` 引入查询缓存。

### 3.2 安全 vs 可用性: 数据加密

**安全架构师**: "SQLite 必须加密。剪贴板历史包含密码、API 密钥、私人对话。明文存储是不可接受的安全风险。"

**平台工程师**: "SQLCipher 会增加 ~2MB 包体积、~20% 数据库操作延迟、以及密钥管理复杂性。大多数竞品 (Paste, Maccy) 都不加密本地数据库。"

**裁决**: 安全优先。但实施应分阶段：首先加密 license 表，然后对 contents 表启用可选加密 (用户可在设置中开启)。

### 3.3 可靠性 vs 复杂度: 可观测性

**SRE**: "必须集成 Sentry。生产环境的不可见性是最大的可靠性风险。"

**首席架构师**: "Sentry 意味着用户数据发送到第三方服务。对于剪贴板管理工具，这是隐私灾难。"

**裁决**: 使用 Sentry 的 `beforeSend` 钩子过滤敏感数据，仅发送错误堆栈和非敏感上下文。或者自建错误收集服务 (Supabase Edge Function)。

### 3.4 前端 vs 平台: 组件框架

**前端工程师**: "React 18 够用，升级 React 19 Compiler 就能解决大部分性能问题。"

**平台工程师**: "Tauri webview 对 React DevTools 支持有限，性能调试困难。考虑 Preact 或 Solid.js 获得更好的运行时性能。"

**裁决**: 保持 React。迁移成本远大于收益。React Compiler 是正确的优化路径。

---

## 四、共识评分

| 维度 | 评分 (1-10) | 说明 |
|------|------------|------|
| 架构清晰度 | 7/10 | 模块边界好，但 AppShell 和跨 store 协调是瓶颈 |
| 代码质量 | 6/10 | 测试覆盖好，但 strict:false、无 ESLint、类型安全断层 |
| 安全性 | 7/10 | 输入验证优秀，但数据静止保护弱、CSP 有漏洞 |
| 可靠性 | 5/10 | 零可观测性、无错误追踪、无数据库备份策略 |
| 可扩展性 | 6/10 | 1000 内容项限制、单 Mutex 数据库、无连接池 |
| 可维护性 | 7/10 | 重构记录好，但 rdev 补丁、Node 版本不一致、无 changelog |
| 开发者体验 | 6/10 | 自动化好，但 setup 成本高、无容器化、CI 无缓存 |
| 用户体验 | 8/10 | 乐观更新、键盘导航、全局快捷键体验流畅 |

**综合评分: 6.5/10** — 架构基础扎实，但可靠性、安全加固、和可扩展性需要显著改进才能支撑 100x 用户增长。

---

## 五、关键风险

### P0 - 立即处理

| # | 风险 | 影响 | 概率 |
|---|------|------|------|
| 1 | 生产环境零可观测性 | 无法诊断用户报告的崩溃和功能故障 | 高 |
| 2 | SQLite 数据库无备份/恢复 | 数据丢失无法恢复，用户信任崩塌 | 中 |
| 3 | 许可证密钥明文存储 | 笔记本被盗/恶意软件可提取许可证 | 中 |
| 4 | TypeScript strict:false | 大量潜在 null/undefined bug 未被捕获 | 高 |

### P1 - 短期处理

| # | 风险 | 影响 | 概率 |
|---|------|------|------|
| 5 | 单 Mutex 数据库瓶颈 | 高并发场景下 IPC 延迟增加 | 中 |
| 6 | AI 端点不要求 HTTPS | API 密钥明文传输风险 | 中 |
| 7 | 无 ESLint 规则 | 代码质量退化无防护 | 高 |
| 8 | `rdev` 本地补丁维护负担 | macOS 更新可能破坏功能 | 中 |

### P2 - 中期处理

| # | 风险 | 影响 | 概率 |
|---|------|------|------|
| 9 | 自定义 i18n 天花板 | 国际化扩展受限 | 低 |
| 10 | Tauri v2 unstable feature | 升级可能 breaking | 低 |
| 11 | react-window 过时 | 虚拟化性能和 API 受限 | 低 |
| 12 | CSP unsafe-eval | XSS 防护削弱 | 低 |

---

## 六、架构演进计划

### 阶段 1: 可靠性基础 (1-2 个月)

**目标**: 建立生产环境可观测性和数据安全基础。

#### 任务 1.1: 集成 Sentry 错误追踪 [P0]

- **范围**: 前端 + Rust 后端
- **前端**: 安装 `@sentry/react`，配置 `beforeSend` 过滤剪贴板内容
- **后端**: 安装 `sentry-rust`，配置 panic hook 和错误上报
- **关键文件**: `src/main.jsx`, `src-tauri/Cargo.toml`, `src-tauri/src/main.rs`
- **验收标准**: 生产崩溃自动上报，包含堆栈和非敏感上下文

#### 任务 1.2: SQLite 数据库自动备份 [P0]

- **范围**: Rust 后端
- **方案**: 应用启动时执行 `VACUUM INTO` 创建备份，保留最近 3 个备份
- **关键文件**: `src-tauri/src/database/bootstrap.rs`, `src-tauri/src/database/db.rs`
- **验收标准**: 应用启动时自动备份，设置中提供手动备份/恢复入口

#### 任务 1.3: 启用 TypeScript strict 模式 [P0]

- **范围**: 前端
- **方案**: 渐进式启用 — 先 `strictNullChecks`，再 `strictFunctionTypes`，最后全量 `strict`
- **关键文件**: `tsconfig.json`, 所有 `.ts`/`.tsx` 文件
- **验收标准**: `tsc --noEmit` 在 strict 模式下零错误

#### 任务 1.4: 集成 ESLint [P0]

- **范围**: 前端
- **方案**: 使用 `@eslint/js` + `typescript-eslint` + `react-hooks` + `react-refresh`
- **关键文件**: `eslint.config.js`, `package.json`
- **验收标准**: CI 中 ESLint 检查通过，现有代码零 warning

### 阶段 2: 安全加固 (2-3 个月)

**目标**: 加密敏感数据，强化 CSP，规范安全基线。

#### 任务 2.1: SQLite 数据库加密 [P0]

- **范围**: Rust 后端
- **方案**: 集成 `rusqlite` 的 SQLCipher 扩展，密钥通过 OS keyring 管理
- **关键文件**: `src-tauri/Cargo.toml`, `src-tauri/src/database/db.rs`, `src-tauri/src/secure_storage.rs`
- **验收标准**: 数据库文件无法被外部工具直接读取

#### 任务 2.2: 移除生产环境 CSP unsafe-eval [P1]

- **范围**: Tauri 配置
- **方案**: 区分 dev 和 prod CSP 策略，生产构建移除 `unsafe-eval`
- **关键文件**: `src-tauri/tauri.conf.json`
- **验收标准**: 生产构建 CSP 不含 `unsafe-eval`

#### 任务 2.3: AI 端点 HTTPS 强制/警告 [P1]

- **范围**: 前端 + 后端
- **方案**: 非 HTTPS 端点显示安全警告，未来版本强制 HTTPS
- **关键文件**: `src/components/modals/SettingsCenter.tsx`, `src-tauri/src/ai_engine/provider.rs`
- **验收标准**: HTTP 端点配置时显示明确的安全警告

#### 任务 2.4: 导出文件加密选项 [P2]

- **范围**: Rust 后端 + 前端
- **方案**: AES-256-GCM 加密导出 ZIP，密码由用户设置
- **关键文件**: `src-tauri/src/data_exchange/export/bundle.rs`, `src-tauri/src/data_exchange/import/mod.rs`
- **验收标准**: 导出时可选密码保护，导入时解密验证

### 阶段 3: 性能与可扩展性 (3-4 个月)

**目标**: 解决数据库瓶颈，优化虚拟化，支持更大数据集。

#### 任务 3.1: 数据库读写锁 [P1]

- **范围**: Rust 后端
- **方案**: `Mutex<Database>` → `RwLock<Database>`，允许并发读
- **关键文件**: `src-tauri/src/database/db.rs`, `src-tauri/src/database/commands.rs`
- **验收标准**: 读操作不阻塞，写操作等待时间 <10ms

#### 任务 3.2: 替换 react-window 为 @tanstack/react-virtual [P2]

- **范围**: 前端
- **方案**: 渐进式迁移 ContentList 组件
- **关键文件**: `src/components/ContentList/`, `package.json`
- **验收标准**: 虚拟化列表支持动态高度，键盘导航无回归

#### 任务 3.3: 提升内容项上限 [P2]

- **范围**: 前端 + 后端
- **方案**: 分页加载 + 懒加载媒体，移除硬编码 1000 项限制
- **关键文件**: `src-tauri/src/database/content_repository/`, `src/store/useContentDataStore.ts`
- **验收标准**: 单库支持 10,000+ 项，加载时间 <2s

#### 任务 3.4: Rust 结构化错误 [P1]

- **范围**: Rust 后端
- **方案**: 引入 `thiserror`，为 IPC 命令定义结构化错误枚举
- **关键文件**: `src-tauri/src/lib.rs`, 所有 `#[tauri::command]` 函数
- **验收标准**: 前端能区分错误类型 (网络错误、验证错误、权限错误)

### 阶段 4: 开发者体验 (4-6 个月)

**目标**: 降低贡献门槛，加速 CI，规范化流程。

#### 任务 4.1: Node 版本统一 [P1]

- **范围**: 配置
- **方案**: 统一 `.nvmrc` 和 `package.json` engines 为同一版本
- **关键文件**: `.nvmrc`, `package.json`
- **验收标准**: CI 和本地开发使用相同 Node 版本

#### 任务 4.2: 自动化 CHANGELOG [P2]

- **范围**: CI/CD
- **方案**: 使用 `conventional-changelog` 或 `release-please` 自动生成
- **关键文件**: `.github/workflows/ci.yml`, `package.json`
- **验收标准**: 每个 release tag 自动生成 CHANGELOG

#### 任务 4.3: Rust 构建缓存 [P2]

- **范围**: CI/CD
- **方案**: GitHub Actions cache 缓存 `target/` 目录和 Cargo registry
- **关键文件**: `.github/workflows/ci.yml`
- **验收标准**: Rust 构建时间减少 50%+

#### 任务 4.4: 统一注释语言 [P2]

- **范围**: 全部代码
- **方案**: 所有代码注释统一为英文
- **关键文件**: 所有包含中文注释的文件
- **验收标准**: 代码库中无中文注释

---

## 七、Build vs Buy 推荐

| 组件 | 当前方案 | Buy 推荐 | 理由 |
|------|---------|---------|------|
| 错误追踪 | 无 | **Sentry** | 行业标准，有 Tauri SDK，免费 tier 够用 |
| i18n | 自定义 | **react-i18next** | ICU 语法、复数规则、社区生态 |
| 状态管理 | Zustand | **保持 Zustand** | 迁移成本高，当前方案足够好 |
| 数据库 | rusqlite | **保持 rusqlite + SQLCipher** | 需要加密扩展，但不需要 ORM |
| 虚拟化 | react-window | **@tanstack/react-virtual** | 维护更活跃，API 更好 |
| 表单 | 手写 | **react-hook-form + zod** | 减少表单验证 boilerplate |
| CI/CD | GitHub Actions | **保持 GitHub Actions** | 够用，优化缓存即可 |
| 分析 | GA4 (网站) | **保持 GA4** | 桌面应用不需要分析 |

---

## 八、技术替换推荐

| 替换 | 优先级 | 风险 | 收益 |
|------|--------|------|------|
| react-window → @tanstack/react-virtual | P2 | 低 | 更好的 API 和维护 |
| 自定义 i18n → react-i18next | P2 | 中 | ICU 语法、扩展性 |
| react 18 → react 19 + Compiler | P2 | 中 | 自动 memo，减少手动优化 |
| reqwest 0.11 → 0.12 | P1 | 低 | 安全补丁、性能改进 |
| rdev 补丁 → 上游贡献 | P2 | 低 | 减少维护负担 |
| hand-written migrations → sqlx-migrate | P2 | 中 | 迁移管理自动化 |
| tsconfig strict:false → strict:true | P0 | 中 | 类型安全显著提升 |

---

## 九、应创建的架构决策记录 (ADRs)

| # | ADR | 状态 | 说明 |
|---|-----|------|------|
| 1 | ADR-001: 选择 Tauri v2 而非 Electron | 已决定 | 记录选型理由、权衡、和退出策略 |
| 2 | ADR-002: Zustand 单体 store 拆分策略 | 已决定 | 记录从 useAppStore 到 11 个域 store 的迁移路径 |
| 3 | ADR-003: 自定义 i18n vs react-i18next | 待决定 | 当前方案的限制和未来迁移触发条件 |
| 4 | ADR-004: SQLite 加密策略 | 待决定 | SQLCipher vs 应用层加密 vs 不加密的权衡 |
| 5 | ADR-005: 错误追踪隐私策略 | 待决定 | Sentry 数据过滤规则、自建 vs 第三方 |
| 6 | ADR-006: 数据库并发模型 | 待决定 | Mutex vs RwLock vs 连接池的权衡 |
| 7 | ADR-007: AI 端点安全基线 | 待决定 | HTTPS 强制策略、密钥轮转机制 |
| 8 | ADR-008: 前端状态管理边界 | 待决定 | 服务端数据 (react-query) vs UI 状态 (Zustand) 的边界 |
| 9 | ADR-009: rdev 补丁维护策略 | 待决定 | 本地补丁 vs 上游贡献 vs 替代方案 |
| 10 | ADR-010: 桌面应用可观测性架构 | 待决定 | Sentry vs 自建、数据脱敏规则、采样率 |

---

## 十、未来 2 年最重要的 10 个决策

1. **是否加密本地数据库** — 直接影响用户隐私承诺和安全合规
2. **是否引入错误追踪** — 决定生产环境的问题发现和修复速度
3. **TypeScript strict 模式迁移时机** — 越晚迁移，修复成本越高
4. **Tauri v2 → v3 迁移路径** — Tauri 3.0 预计 2027 年，需要提前规划
5. **AI 功能的架构定位** — 是核心功能还是可选增强，决定了投入深度
6. **是否支持 Web 版本** — 影响技术栈选择和架构分层
7. **数据库并发模型** — 决定高负载场景下的性能上限
8. **i18n 国际化扩展路径** — 是否需要支持更多语言
9. **团队规模增长计划** — 10x 团队需要更严格的代码规范和 CI
10. **商业化策略** — 免费/付费功能边界影响架构设计 (如云同步)

---

## 十一、里程碑计划

### M1: 可靠性基础 (第 4 周)

- [ ] Sentry 集成完成，生产错误自动上报
- [ ] SQLite 自动备份上线
- [ ] TypeScript strict 模式启用 (至少 strictNullChecks)
- [ ] ESLint 配置完成，CI 通过

**验收标准**: 生产崩溃可追踪，数据库有备份，类型安全提升

### M2: 安全加固 (第 8 周)

- [ ] SQLCipher 加密上线
- [ ] 生产 CSP 移除 unsafe-eval
- [ ] AI 端点 HTTPS 警告
- [ ] Rust 结构化错误 (thiserror)

**验收标准**: 数据库加密，CSP 强化，错误类型可区分

### M3: 性能优化 (第 12 周)

- [ ] RwLock 替代 Mutex
- [ ] react-virtual 替换 react-window
- [ ] 内容项上限提升
- [ ] reqwest 0.12 升级

**验收标准**: 并发读性能提升，虚拟化更灵活，10k 内容项支持

### M4: 开发者体验 (第 16 周)

- [ ] Node 版本统一
- [ ] 自动化 CHANGELOG
- [ ] Rust 构建缓存
- [ ] 注释语言统一

**验收标准**: CI 时间减少 50%，新人 setup 时间 <30 分钟

---

## 十二、风险预防措施

| 风险类型 | 预防措施 | 应对方案 |
|---------|---------|---------|
| 技术风险: SQLCipher 集成困难 | 提前在分支 PoC 验证 | 降级为应用层 AES 加密 |
| 技术风险: strict 模式修复量大 | 渐进式启用，按模块分批 | 设定 2 周时间盒，未修复的用 `@ts-expect-error` 标记 |
| 进度风险: 任务依赖阻塞 | 标记关键路径，优先处理 | 任务并行化，减少依赖 |
| 资源风险: 单人开发瓶颈 | 任务粒度细化，可独立执行 | 优先 P0 任务，P2 延后 |
| 回归风险: 重构引入 bug | 每个任务必须有测试覆盖 | 先写测试，再改代码 |

---

*本报告由架构评审委员会生成，基于对代码库的全面静态分析。建议在执行前进行 PoC 验证关键技术决策。*
