# Press Insert Website

Press Insert 软件的官方网站，采用现代化前端技术栈构建的响应式单页应用。

## 关于 Press Insert

Press Insert 是一款**首创基于 ID 的复用方法**的跨平台桌面效率工具。

### 核心创新：三条 ID 驱动插入链路

Press Insert 以 Rapid ID 为统一入口，提供三条独创的插入路径：

1. **Quick Insert（快速插入）**：在主窗口输入 Rapid ID，按 `Enter` 即可插入
2. **Combo Insert（组合插入）**：用 `+` 连接多个 ID（如 `12+57+309`），一次组装并插入多条文本
3. **Direct Insert（直接插入）**：在任意其他应用中输入 `*-ID` 或 `*-ID+ID+...`，按 `Enter` 直接触发替换

### 核心价值主张与市场竞争力

**价值主张**：将"找内容"转化为"输 ID"，用稳定的数字 ID 替代搜索、滚动和切换窗口，在高频重复输入场景中实现可量化的效率提升。

**市场竞争力（首创优势）**：

- **独创的 ID 驱动复用范式**：首创以 Rapid ID 为统一入口的三条插入链路，形成行业唯一的"ID 语义 → 内容复用"心智模型
- **一体化效率闭环**：文本 snippets 与图像在同一套 ID 体系下管理，无需切换工具即可完成从内容积累到高效复用的完整流程
- **确定性输入路径**：Rapid ID 在全库范围全局唯一且稳定、不受排序影响，一旦记住即可终身复用

### 核心能力

- 全局快捷唤起与快速插入
- 基于库（Library）的文本/图片内容管理
- Quick Insert（按 ID 定位）
- Combo Insert（多段文本组合）
- Direct Insert（`*-ID` / `*-ID+ID+...`）
- 自定义库 JSON 导入导出

许可证策略（当前）：

- 免费版：最多 1 个自定义库
- Pro Lifetime：无限自定义库
- 单设备绑定，不支持用户侧迁移/停用

## 项目特点

- 🚀 基于 Vite 的快速开发体验
- 💎 使用 TypeScript 确保类型安全
- 🎨 采用 Tailwind CSS + shadcn/ui 的现代化 UI 设计
- 📱 完全响应式设计，支持各种设备
- ⚡ 使用 SWC 编译器提供极速构建
- 🔧 完整的开发工具链配置

## 技术栈

### 核心框架

- **React 18.3.1** - 现代化前端框架
- **TypeScript 5.5.3** - 类型安全的 JavaScript 超集
- **Vite 5.4.1** - 下一代前端构建工具

### UI 和样式

- **Tailwind CSS 3.4.11** - 实用优先的 CSS 框架
- **shadcn/ui** - 基于 Radix UI 的高质量组件库
- **Framer Motion 12.4.11** - 强大的动画库
- **Lucide React** - 美观的图标库
- **next-themes** - 主题切换支持

### 状态管理和数据处理

- **TanStack Query (React Query) 5.56.2** - 强大的服务器状态管理
- **React Hook Form 7.53.0** - 高性能表单库
- **Zod 3.23.8** - TypeScript 优先的数据验证库

### 路由和导航

- **React Router DOM 6.26.2** - 声明式路由

### 开发工具

- **ESLint** - 代码质量检查
- **PostCSS** - CSS 后处理器
- **SWC** - 快速的 TypeScript/JavaScript 编译器
- **Bun** - 快速的包管理器

### 组件库依赖

项目使用了完整的 Radix UI 组件生态系统，包括：

- Dialog、Dropdown Menu、Popover 等交互组件
- Accordion、Tabs、Navigation Menu 等布局组件
- Form、Input、Select 等表单组件
- Toast、Alert Dialog 等反馈组件

## 开发环境要求

- Node.js v22.22.0 或 Bun
- 现代浏览器支持 ES2020+

## 快速开始

### 安装依赖

```bash
# 使用 Bun（推荐）
bun install

# 或使用 npm
npm install
```

### 开发模式

```bash
# 启动开发服务器
bun dev
# 或
npm run dev
```

访问 <http://localhost:3000> 查看应用

### 构建部署

```bash
# 生产构建
bun run build
# 或
npm run build

# 预览构建结果
bun run preview
# 或
npm run preview
```

## 项目结构

```
src/
├── components/          # 页面与业务组件（如 Hero、Pricing、BuyNowButton）
│   └── ui/             # shadcn/ui 基础组件
├── hooks/              # 自定义 React Hooks
├── lib/                # 工具函数和 API 客户端
├── pages/              # 路由页面组件
├── tests/              # 单元测试与集成测试
├── App.tsx             # 路由与全局 Provider 入口
└── main.tsx            # 应用挂载入口
```

## 支付与许可链路

- 当前官网支付栈为 **Lemon Squeezy + Supabase Edge Functions**
- Checkout 入口：`supabase/functions/create-checkout`
- Webhook 处理：`supabase/functions/lemon-webhook`
- License 领取：`supabase/functions/claim-license`
- 本地/部署环境变量示例以 `www/.env.example` 为准

## 代码规范

项目配置了完整的代码规范工具：

- ESLint 用于代码质量检查
- TypeScript 严格模式确保类型安全
- Prettier 格式化（通过 ESLint 集成）

运行代码检查：

```bash
bun run lint
# 或
npm run lint
```
