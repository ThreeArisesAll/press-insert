# Press Insert

Press Insert 是一个基于 `Tauri 2 + React + Rust` 的跨平台桌面效率工具，核心理念是 **ID-First content reuse**：

- 每条可复用内容都有稳定的 `Rapid ID`
- 用户可以通过输入 ID，而不是搜索内容，完成快速插入
- 支持文本与媒体内容的统一管理、组合插入与跨应用触发插入

当前仓库同时包含：

- 桌面应用前端：`src/`
- Tauri / Rust 后端：`src-tauri/`
- 独立官网与支付站点：`www/`

支持平台：`Windows`、`macOS`

## 核心功能

### 1. ID 驱动插入

- **Direct Insert**：在其他应用中输入 `*-Rapid ID` 或 `*-Rapid ID+Rapid ID+...`，按 `Enter` 直接触发插入
- **Quick Insert**：在主窗口输入 `Rapid ID`，按 `Enter` 插入到其他应用
- **Combo Insert**：使用 `Rapid ID+Rapid ID+Rapid ID` 表达式按顺序组合插入多个内容项到其他应用
- 在内容列表与搜索结果中，鼠标中键点击内容项会直接触发插入：单选时插入当前内容项；多选时，只要点击的是任一已选内容项，就会按当前选择顺序插入全部已选内容项（仅 `normal` 输入模式生效；在按钮、输入框等交互控件上不会触发该插入）
- 在主内容列表与搜索结果中，按住 `Ctrl` 可按点击顺序多选内容项；多选后按 `Enter`，也会按该选择顺序将全部已选内容项插入到其他应用
- 在主内容列表与搜索结果中，按 `Ctrl/Cmd + A` 可选中当前视图内的全部内容项；若当前视图内容已全选，则取消全选（支持内容列表与搜索结果两种视图）
- 在主内容列表与搜索结果中，`ArrowUp` / `ArrowDown` 可按当前显示顺序循环导航，`Home` 可直接跳到首项，`End` 可直接跳到末项，`PageUp` / `PageDown` 可固定跳跃 `10` 项；分页跳跃到达边界时会停在首项或末项。若当前是多选，以上键盘导航会收敛为目标单项选择
- 对于 `text`、`image`、`video`、`audio` 这几类内容，Press Insert 负责按内容本身准备剪贴板载荷并触发粘贴，不会预判目标应用“是否支持”该类型；最终是否能被接收，由目标应用自己决定

### 2. 内容与库管理

- 库类型：`clipboard`、`custom`
- 内容类型：`text`、`image`、`video`、`audio`
- 支持星标内容、拖拽排序、跨库移动；当主内容列表中同库拖拽任一已选内容项时，会按当前列表显示顺序把同星标分组内的多选内容当作一个整体块重排；当主内容列表或搜索结果中存在多选时，在任一已选内容项上触发 Move 会按当前选择集合批量跨库移动；在主内容列表中拖拽任一已选内容项到其他库时，也会批量跨库移动当前完整选择集合，并且从开始拖拽起，当前这组选中项会整体隐藏并同步进入统一的拖拽视觉态
- 当主内容列表或搜索结果中存在多选时，在任一已选内容项上触发 Delete，或按 `Del` 键，也会按当前选择集合批量删除全部已选内容项
- 内容项卡片支持右键菜单，菜单包含 `Star / Edit / Insert / Move / AI Actions / Delete`；其中 `Insert` 会复用现有插入逻辑：单项时插入当前内容，若在已选内容项上触发则按当前多选顺序批量插入；`AI Actions` 以二级菜单方式呈现并复用现有 AI 动作项
- 按住 `Alt/Option` 拖拽内容时，同库重排会被临时抑制，以减少内容列表滚动或行间碰撞对跨库操作的干扰
- **媒体文件存储**：用户选择的媒体文件（图片/视频/音频）只保存原始路径，不复制到应用目录；剪贴板捕获的媒体内容和页面缩略图仍会保存到应用目录
- 自定义库支持 Press Insert `ZIP` 导入 / 导出（ZIP 内包含 JSON 清单与媒体文件，导入后按清单中的原始媒体路径还原，如果原始路径不可用则保存到 `imported_media` 目录）
- 自定义库导入/导出需先激活许可证；未激活时会阻止导入和导出并提示先激活
- 剪贴板历史库与每个自定义库当前均保留最多 `1000` 条内容，超限时自动淘汰最旧条目

### 3. 剪贴板与全局交互

- 自动监听剪贴板并写入剪贴板历史库
- 全局快捷键唤起主窗口
- 系统托盘集成
- 窗口行为模式：`normal`、`minimize`、`always-on-top`
- 关闭主窗口时始终最小化到系统托盘（不退出程序）
- 应用退出时会持久化主窗口位置与尺寸；下次启动时自动恢复，若上次保存的位置已超出当前屏幕范围，则回退到默认窗口布局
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
- 自定义 AI function 的 `user prompt template` 需要包含 `{{input}}`；缺少时会在设置页保持 `DISABLED`，直到模板恢复引用当前内容文本
- 当前 provider 类型覆盖：`openai`、`anthropic`、`openrouter`、`ollama`、`custom`

### 5. 许可与付费能力

- 免费版当前限制为 **1 个自定义库**
- 激活许可后可解锁无限自定义库
- 当前产品为 **单设备许可**，迁移 / 停用入口不开放

## 项目结构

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
├─ docs/                   产品文档
└─ dist/                   桌面前端构建产物
```

## 可观测性

### 结构化日志

应用使用 `tracing` + `tracing-subscriber` 进行结构化日志记录：

- **日志文件**：`<app_data_dir>/logs/press_insert.log`（每日轮转，保留 30 天）
- **日志级别**：release = INFO，debug = DEBUG
- **环境变量覆盖**：`PRESS_INSERT_LOG=debug` 可临时调整日志级别
- **敏感数据保护**：剪贴板内容（text_value 等字段）不会出现在日志中

### 数据库自动备份

应用启动时自动备份数据库：

- 备份路径：`<app_data_dir>/backups/`
- 备份间隔：7 天（最近一次备份超过 7 天才触发新备份）
- 保留数量：最多 5 个备份，超出自动清理最旧的

## 技术栈

### Desktop frontend

- `React 18`
- `Vite`
- `TypeScript`
- `Zustand v5`（选择器浅比较使用 `useShallow`，见 AGENTS.md）
- `@radix-ui/react-dialog`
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
npm run e2e:insert:notepad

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
