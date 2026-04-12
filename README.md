# Press Insert

Press Insert 是一个基于 `Tauri 2 + React + Rust` 的跨平台桌面效率工具，核心理念是 **ID-First content reuse**：

- 每条可复用内容都有稳定的 `Display ID`
- 用户可以通过输入 ID，而不是搜索内容，完成快速插入
- 支持文本与媒体内容的统一管理、组合插入与跨应用触发插入

当前仓库同时包含：

- 桌面应用前端：`src/`
- Tauri / Rust 后端：`src-tauri/`
- 独立官网与支付站点：`www/`

支持平台：`Windows`、`macOS`

## 当前实现的核心能力

### 1. ID 驱动插入

- **Quick Insert**：在主窗口输入 `Display ID`，按 `Enter` 插入
- **Combo Insert**：使用 `12+57+309` 这样的表达式按顺序组合插入多个内容项
- **Direct Insert**：在其他应用中输入 `#-ID` 或 `#-ID+ID+...`，按 `Enter` 直接触发替换插入

### 2. 内容与库管理

- 库类型：`clipboard`、`custom`
- 内容类型：`text`、`image`、`video`、`audio`
- 支持星标优先、拖拽排序、跨库移动、批量位置更新
- 自定义库支持 `JSON` 导入 / 导出

### 3. 剪贴板与全局交互

- 自动监听剪贴板并写入剪贴板历史库
- 全局快捷键唤起主窗口
- 系统托盘集成
- 窗口行为模式：`normal`、`minimize`、`always-on-top`
- 支持开机自启设置

### 4. 模板变量与 AI 文本处理

- 文本模板变量提取与渲染
- 模板变量支持独立窗口 / 内联弹窗填写
- 同一会话内会回填最近一次确认过的同名模板变量值，减少重复输入
- 每条内容可触发 AI 动作
- 内置 AI 功能包括：
  - `translation`
  - `writing_improve`
  - `prompt_optimize`
  - `tiktok_script`
  - `x_post`
- 支持自定义 AI function 与 provider 配置
- 自定义 AI function 的 `user prompt template` 不能为空，且必须显式包含 `{{input}}`，避免请求静默丢掉当前内容文本
- 缺少 `{{input}}` 的自定义 AI function 会在设置页保持 `DISABLED`，直到模板恢复引用当前内容文本
- 当前 provider 类型覆盖：`openai`、`anthropic`、`openrouter`、`ollama`、`custom`

### 5. 许可与付费能力

- Lemon Squeezy 许可激活与校验
- 免费版当前限制为 **1 个自定义库**
- 激活许可后可解锁无限自定义库
- 当前产品策略为 **单设备生命周期绑定**，迁移 / 停用不对用户开放

## 仓库结构

```text
.
├─ src/                    桌面应用前端（Vite + React）
│  ├─ components/          UI 组件、模态框、独立窗口
│  ├─ hooks/               Quick Insert、Combo Insert、初始化、窗口行为等
│  ├─ store/               Zustand 状态管理
│  ├─ api/                 Tauri 命令封装
│  ├─ tests/               桌面端 Vitest 测试
│  └─ utils/               前端工具函数
├─ src-tauri/              Tauri / Rust 后端
│  ├─ src/                 数据库、剪贴板、快捷键、窗口、托盘、许可等模块
│  ├─ tests/               Rust 集成测试
│  ├─ capabilities/        Tauri capability 定义
│  └─ tauri.conf.json      Tauri 配置
├─ scripts/                仓库级脚本（安全启动、版本同步、打包辅助等）
├─ www/                    官网 / 下载 / 支付 / 许可领取站点
│  ├─ src/                 网站前端
│  ├─ src/tests/           网站测试
│  ├─ supabase/functions/  Edge Functions（checkout / webhook / claim）
│  └─ scripts/             网站部署与校验脚本
├─ docs/                   产品、架构、发布、许可等文档
└─ dist/                   桌面前端构建产物
```

## 技术栈

### Desktop frontend

- `React 18`
- `Vite`
- `TypeScript`
- `Zustand`
- `@dnd-kit/*`
- `@radix-ui/react-dialog`
- `react-window`
- `Vitest` + `Testing Library` + `happy-dom`

### Tauri backend

- `Rust`
- `Tauri 2`
- `rusqlite`（SQLite）
- `arboard`
- `reqwest`
- `tokio`
- `tauri-plugin-dialog`
- `tauri-plugin-shell`
- `tauri-plugin-global-shortcut`
- `tauri-plugin-single-instance`
- `tauri-plugin-autostart`

### Website

- `React`
- `Vite`
- `Tailwind CSS v3`
- `Supabase`
- `Vitest`
- `ESLint`

## 环境要求

- `Node 22.22.0`
- `npm`
- `Rust` stable toolchain
- 构建桌面应用时需要本机满足对应平台的 Tauri 依赖

说明：

- 根项目与 `www/` 当前都以 `Node 22.22.0` 为目标版本

## 快速开始

### 1. 安装根项目依赖

```bash
npm install
```

### 2. 启动桌面前端开发服务器

```bash
npm run dev
```

### 3. 启动完整桌面应用（推荐）

```bash
npm run tauri:dev
```

### 4. 构建桌面前端

```bash
npm run build
```

### 5. 单独开发官网

```bash
cd www
npm install
npm run dev
```

## 常用命令

### 根项目（桌面端）

```bash
npm run dev
npm run dev:safe
npm run tauri:dev
npm run build
npm run preview

npm run test
npm run test:ui
npm run test:run
npm run test:coverage
npm run test:windows-insert
npm run check:windows-insert

npm run version:sync
npm run check:version-sync
npm run insertion-smoke:extract -- path/to/tauri.log

npm run tauri:build
npm run tauri:build:win
npm run tauri:build:mac
```

### Rust 校验

```bash
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml
```

### 网站项目（在 `www/` 下执行）

```bash
npm run dev
npm run build
npm run lint
npm run preview

npm run test
npm run test:ui
npm run test:run
npm run test:coverage

npm run check:download-links
```

## 开发注意事项

- `src/main.jsx` 当前仍是桌面前端入口，除非有明确原因，不要改成其他入口形式
- `pretauri:build*` 脚本会自动执行补丁版本号递增，不要把它当作普通本地校验命令随便运行
- 版本号需要在以下文件间保持同步：
  - `package.json`
  - `src-tauri/Cargo.toml`
  - `src-tauri/tauri.conf.json`
- 根项目与网站项目是两个独立的 `npm` 工作区，需要分别安装依赖

## 文档维护约定

- `README.md`：说明仓库结构、当前实现能力、开发入口和常用命令
- `docs/USER_GUIDE.md`：说明用户如何使用当前产品
- `docs/ARCHITECTURE_DESIGN.md`：说明当前代码结构与关键实现链路
- `docs/PRD.md`：说明当前产品定义、功能边界与约束
- `docs/ROADMAP.md`：说明后续方向，不冒充已实现能力
- `docs/CHANGELOG.md`：记录已发生的变更，不承担 TODO 作用
- `docs/TODO.md`：只记录当前待办，不保留历史已完成事项

维护原则：

- 文档与代码不一致时，先以代码实现为准，再回头修正文档
- 新增功能、删除功能或行为变化时，应同步更新对应文档，而不是只改一处
- 已完成事项应写入 `docs/CHANGELOG.md`，不应继续挂在 `docs/TODO.md`
- 需要继续推进路线图时，先同步阅读 `docs/ROADMAP.md` 与 `docs/TODO.md`，再从当前最高优先级待办里选择一个最小可验证切片
- 带版本号的文档说明应和当前桌面版本保持一致
- 涉及授权、AI、模板变量等高变动区域时，应优先核对 `src/api/tauri.ts` 与 `src-tauri/src/main.rs`

## 配置与安全

- 不要提交真实的 Lemon Squeezy、Supabase 或其他第三方密钥
- 敏感配置请放入环境变量或本地专用配置文件
- 许可相关实现位于：`src-tauri/src/license.rs`
- AI provider / function 配置由桌面端设置中心管理，并持久化到本地设置中

## 相关文档

- `docs/USER_GUIDE.md`
- `docs/ARCHITECTURE_DESIGN.md`
- `docs/LEMON_SQUEEZY_SETUP.md`
- `docs/RELEASE_CHECKLIST.md`
- `docs/CHANGELOG.md`
- `docs/ROADMAP.md`
- `docs/TODO.md`

## 许可证

当前仓库产品许可证声明为 `Proprietary`。

- 见 `src-tauri/Cargo.toml`
- 仓库根目录当前没有单独的开源 `LICENSE` 文件

## 项目状态说明

本文档以当前代码库实现为准。

如果 `README`、`docs/` 与实际代码行为不一致，应以以下实现入口为准：

- 前端入口：`src/App.tsx`
- Tauri 命令注册：`src-tauri/src/main.rs`
- 类型化前端 API：`src/api/tauri.ts`
