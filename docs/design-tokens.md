# PressInsert Design Tokens

> 本文档描述设置中心模态框元素间距、圆角、字号、颜色等设计令牌的命名、取值与使用规则。

---

## 定义

- 一级标题：样式特征 text-xs text-foreground font-semibold
- 二级标题：样式特征 text-xs text-foreground
- 描述：样式特征 text-xs text-foreground-variant

---

## 1. 间距（Spacing）

项目使用 Tailwind CSS 间距尺度。以下是从代码中提取的实际使用令牌。

### 1.1 间距尺度映射

| Token     | Tailwind 类 | 计算值        | 用途                     |
| --------- | ----------- | ------------- | ------------------------ |
| `space-1` | `*-1`       | 4px (0.25rem) | 紧凑行内间距、标题→描述  |
| `space-2` | `*-2`       | 8px (0.5rem)  | 同级元素间距、表单项间距 |
| `space-4` | `*-4`       | 16px (1rem)   | 区块间距、卡片内边距     |
| `space-6` | `*-6`       | 24px (1.5rem) | 未使用（预留）           |

### 1.2 层级化间距规则

#### 区块级间距（Section → Section）

```
ModalSection / tabpanel 内容区
├── space-y-4 (16px)    ← 区块卡片之间的间距
```

**适用场景**：`aiCard` 卡片之间、`aiCard` 与 `Switch`/`SegmentedControl` 等独立组件之间。

#### 卡片内边距（Card Padding）

| 容器                   | Tailwind 类 | 计算值 | CSS 定义               |
| ---------------------- | ----------- | ------ | ---------------------- |
| 外层卡片 `aiCard`      | `p-4`       | 16px   | `STYLES.aiCard`        |
| 内层卡片 `aiCardInner` | `p-4`       | 16px   | `STYLES.aiCardInner`   |
| 通用卡片 `Card`        | `p-4`       | 16px   | `shared.tsx` Card 组件 |
| Switch 行              | `p-4`       | 16px   | `Switch.tsx`           |
| SegmentedControl       | `p-4`       | 16px   | `SegmentedControl.tsx` |

> **规则**：所有卡片/行容器的内边距统一为 `16px`。

#### 卡片内部子元素间距

| 容器类型                  | 子元素间距  | Tailwind 类     | 示例                                                       |
| ------------------------- | ----------- | --------------- | ---------------------------------------------------------- |
| `aiCard`（多项）          | 16px        | `space-y-4`     | `Providers.tsx`, `RecordingInputOutput.tsx`                |
| `aiCardInner`（多项）     | 8px         | `space-y-2`     | `Providers.tsx`, `MacosPermissions.tsx`, `DataStorage.tsx` |
| `aiCardInner`（单项紧凑） | 手动 margin | `mt-1` + `mt-2` | `LanguageVariants.tsx`, `RecordingInputOutput.tsx`         |

> **规则**：外层卡片 `aiCard` 用 `space-y-4`；内层卡片 `aiCardInner` 用 `space-y-2`。

#### 标题 → 描述 → 内容 紧凑组合

```
标题 (text-foreground)
  ↓ mt-1 (4px)
描述 (text-foreground-variant)
  ↓ mt-2 (8px)
内容 / 控件
```

**标准模式**（`mt-*` 向下拉）：

```tsx
<p className="text-xs text-foreground">{title}</p>
<p className="mt-1 text-xs text-foreground-variant">{description}</p>
<div className="mt-2 ...">{content}</div>
```

**适用场景**：`LanguageVariants.tsx`、`RecordingInputOutput.tsx`（粘贴快捷键）、`SegmentedControl.tsx`、`Switch.tsx`、`SettingRow`（description 字段）。

> **禁止模式**：不要使用 `mb-1`/`mb-2`（向下推），统一使用 `mt-1`/`mt-2`（向下拉）。

#### SectionTitle → 内容间距

```
SectionTitle (text-xs font-semibold)
  ↓ mb-4 (16px)
内容
```

**定义**：`shared.tsx` 中 `SectionTitle` 组件内置 `mb-4`。

#### SettingRow 网格间距

| 属性   | 值                                | 说明                        |
| ------ | --------------------------------- | --------------------------- |
| 列间距 | `gap-2` (8px)                     | `grid gap-2`                |
| 列模板 | `minmax(0, 240px) minmax(0, 1fr)` | 标签列 240px + 内容列自适应 |

#### 表单字段间距

```
字段标签 (text-xs)
  ↓ space-y-2 (8px)
输入框 / 选择器
```

**适用场景**：`AiActionProviders.tsx`、`CustomAiActions.tsx` 中的表单字段组。

#### 网格列表项间距

| 场景       | 间距 | Tailwind 类                                   |
| ---------- | ---- | --------------------------------------------- |
| 2列网格    | 8px  | `grid grid-cols-2 gap-2`                      |
| 3列网格    | 8px  | `grid grid-cols-3 gap-2`                      |
| 自适应网格 | 8px  | `grid grid-cols-[repeat(auto-fit,...)] gap-2` |
| Flex 换行  | 8px  | `flex flex-wrap gap-2`                        |

#### 按钮组间距

| 场景              | 间距 | Tailwind 类 |
| ----------------- | ---- | ----------- |
| 按钮组（并列）    | 8px  | `gap-2`     |
| 图标+文字（行内） | 4px  | `gap-1`     |

---

## 2. 圆角（Border Radius）

### 2.1 基础变量

```css
--radius: 0.75rem; /* 12px */
```

### 2.2 圆角尺度

| Token         | Tailwind 类    | 计算值 | CSS 来源                    | 用途                                        |
| ------------- | -------------- | ------ | --------------------------- | ------------------------------------------- |
| `radius-sm`   | `rounded-sm`   | 2px    | `calc(var(--radius) - 4px)` | 输入框、按钮、分段按钮                      |
| `radius-md`   | `rounded-md`   | 10px   | `calc(var(--radius) - 2px)` | （未广泛使用）                              |
| `radius-lg`   | `rounded-lg`   | 12px   | `var(--radius)`             | 内层卡片 `aiCardInner`                      |
| `radius-xl`   | `rounded-xl`   | 12px   | Tailwind 默认 (0.75rem)     | 外层卡片 `aiCard`、Switch、SegmentedControl |
| `radius-2xl`  | `rounded-2xl`  | 16px   | Tailwind 默认 (1rem)        | Section 容器                                |
| `radius-full` | `rounded-full` | 9999px | —                           | Pill、Chip、圆形按钮                        |

### 2.3 圆角层级规则

```
Section（rounded-2xl / 16px）
  └── aiCard（rounded-xl / 12px）         ← 外层卡片
        └── aiCardInner（rounded-lg / 12px）  ← 内层卡片
              └── input / button（rounded-sm / 2px）  ← 控件
```

> **规则**：层级越深，圆角越小或相等。控件统一使用 `rounded-sm`。

---

## 3. 字体与字号（Typography）

### 3.1 字体族

```css
font-family: "Outfit Variable", "Outfit", sans-serif;
```

等宽字体（凭据、代码）：`font-mono`（Tailwind 默认）

### 3.2 字号尺度

| Token      | Tailwind 类 | 计算值      | 用途                                 |
| ---------- | ----------- | ----------- | ------------------------------------ |
| `text-xs`  | `text-xs`   | 12px / 16px | **全局基准**——标签、描述、按钮、正文 |
| `text-sm`  | `text-sm`   | 14px / 20px | （未使用）                           |
| `text-lg`  | `text-lg`   | 18px / 28px | （未使用）                           |
| `text-xl`  | `text-xl`   | 20px / 28px | 概览页数值                           |
| `text-2xl` | `text-2xl`  | 24px / 32px | 概览页大数值                         |

> **规则**：设置中心几乎所有文本统一使用 `text-xs`（12px），仅概览页的数值使用 `text-xl`/`text-2xl`。

### 3.3 字重

| Token           | Tailwind 类          | 用途                           |
| --------------- | -------------------- | ------------------------------ |
| `font-normal`   | `font-normal` (默认) | 正文、描述                     |
| `font-semibold` | `font-semibold`      | SectionTitle、卡片标题、标签页 |

---

## 4. 颜色（Colors）

### 4.1 颜色体系

所有颜色以 HSL CSS 变量定义，通过 Tailwind 语义名引用。

#### 背景层级（由浅到深）

| Token             | CSS 变量            | 浅色值        | 深色值       | 用途                         |
| ----------------- | ------------------- | ------------- | ------------ | ---------------------------- |
| `background`      | `--background`      | `250 5% 100%` | `250 5% 10%` | 最底层背景                   |
| `surface`         | `--surface`         | `250 5% 95%`  | `250 5% 15%` | 卡片背景（`aiCard`、Switch） |
| `surface-variant` | `--surface-variant` | `250 5% 85%`  | `250 5% 25%` | 输入框背景、内层卡片背景     |

#### 文本层级

| Token                | CSS 变量               | 浅色值       | 深色值       | 用途           |
| -------------------- | ---------------------- | ------------ | ------------ | -------------- |
| `foreground`         | `--foreground`         | `250 5% 5%`  | `250 5% 95%` | 主文本、标题   |
| `foreground-variant` | `--foreground-variant` | `250 5% 50%` | `250 5% 50%` | 辅助文本、描述 |

#### 语义色

| Token         | CSS 变量        | 浅色值       | 用途                      |
| ------------- | --------------- | ------------ | ------------------------- |
| `primary`     | `--primary`     | `15 65% 55%` | 悬停态、激活态            |
| `secondary`   | `--secondary`   | `15 65% 65%` | 激活按钮、强调卡片        |
| `tertiary`    | `--tertiary`    | `15 65% 75%` | （预留）                  |
| `destructive` | `--destructive` | `0 80% 40%`  | 错误、删除按钮            |
| `error`       | `--error`       | `0 70% 45%`  | 错误状态                  |
| `border`      | `--border`      | `250 5% 50%` | 边框（通常 `/20` 透明度） |

### 4.2 颜色使用规则

#### 文本

| 场景                 | 颜色                                  |
| -------------------- | ------------------------------------- |
| 标题、标签、主文本   | `text-foreground`                     |
| 描述、提示、辅助文本 | `text-foreground-variant`             |
| 错误信息             | `text-destructive`                    |
| 强调数值             | `text-secondary`                      |
| 成功信息             | `text-green-600` / `text-emerald-500` |

#### 边框

| 场景       | 颜色            | 透明度      |
| ---------- | --------------- | ----------- |
| 卡片边框   | `border-border` | `/20` (20%) |
| 分隔线     | `border-border` | `/20` (20%) |
| 输入框边框 | 无（仅背景色）  | —           |

---

## 5. 组件样式令牌（Component Tokens）

### 5.1 STYLES 常量

定义于 `src/components/modals/settings/constants.ts`：

| Token               | 值                                                                    | 用途         |
| ------------------- | --------------------------------------------------------------------- | ------------ |
| `labelPrimary`      | `text-xs text-foreground`                                             | 标签文本     |
| `sectionTitle`      | `text-xs font-semibold text-foreground`                               | 区块标题     |
| `section`           | `rounded-2xl border border-border/20 p-4`                             | Section 容器 |
| `aiCard`            | `rounded-xl bg-surface p-4`                                           | 外层卡片     |
| `aiCardInner`       | `rounded-lg bg-background p-4`                                        | 内层卡片     |
| `aiSubtitle`        | `text-xs text-foreground-variant`                                     | 辅助文本     |
| `aiInput`           | `w-full rounded-sm bg-surface-variant px-3 py-2 text-xs ...`          | 输入框       |
| `aiSelect`          | `!rounded-sm !bg-surface-variant !min-w-[192px] !px-3 !py-2 ...`      | 选择器       |
| `aiTextarea`        | `w-full rounded-sm bg-surface-variant px-3 py-2 text-xs ... min-h-32` | 文本域       |
| `actionButton`      | `text-xs rounded-sm uppercase ...`                                    | 操作按钮     |
| `aiInlineButton`    | `inline-flex ... rounded-sm bg-surface px-3 py-2 gap-1 text-xs ...`   | 行内按钮     |
| `aiDangerButton`    | `inline-flex ... rounded-sm bg-destructive/20 px-3 py-2 ...`          | 危险按钮     |
| `smallActionButton` | `inline-flex ... rounded-full uppercase px-2 py-1 text-xs ...`        | 小型按钮     |
| `segmentButton`     | `rounded-sm px-3 py-2 text-xs uppercase ...`                          | 分段按钮     |
| `pillBase`          | `inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs ...`   | 标签         |

### 5.2 控件尺寸

| 控件                | 内边距                   | 高度             |
| ------------------- | ------------------------ | ---------------- |
| 输入框 `aiInput`    | `px-3 py-2` (12px/8px)   | ~32px            |
| 选择器 `aiSelect`   | `!px-3 !py-2` (12px/8px) | ~32px            |
| 文本域 `aiTextarea` | `px-3 py-2` (12px/8px)   | min-h-32 (128px) |
| 行内按钮            | `px-3 py-2` (12px/8px)   | ~32px            |
| 小型按钮            | `px-2 py-1` (8px/4px)    | ~24px            |
| Pill                | `px-2 py-1` (8px/4px)    | ~24px            |

---

## 6. 间距速查表

### 6.1 常见组合速查

```
┌─ ModalSection (space-y-4 = 16px between blocks) ─────────────────────┐
│                                                                      │
│  ┌─ aiCard (p-4=16px, space-y-4=16px) ────────────────────────────┐  │
│  │  SectionTitle (mb-4=16px)                                       │  │
│  │  ┌─ aiCardInner (p-4=16px, space-y-2=8px) ─────────────────┐   │  │
│  │  │  SettingRow (gap-2=8px, 240px | 1fr)                     │   │  │
│  │  │  SettingRow                                                │   │  │
│  │  └───────────────────────────────────────────────────────────┘   │  │
│  │                                                                  │  │
│  │  ┌─ aiCardInner (p-4=16px) ─────────────────────────────────┐   │  │
│  │  │  标题 (text-xs)                                            │   │  │
│  │  │    ↕ mt-1 (4px)                                            │   │  │
│  │  │  描述 (text-xs text-foreground-variant)                    │   │  │
│  │  │    ↕ mt-2 (8px)                                            │   │  │
│  │  │  内容                                                       │   │  │
│  │  └───────────────────────────────────────────────────────────┘   │  │
│  └──────────────────────────────────────────────────────────────────┘  │
│                                                                      │
│  ┌─ Switch (p-4=16px, rounded-xl) ──────────────────────────────┐     │
│  │  标题 (text-xs)         ↕ mt-1 (4px)    [Toggle]              │     │
│  │  描述 (text-xs text-foreground-variant)                        │     │
│  └────────────────────────────────────────────────────────────────┘     │
│                                                                      │
└──────────────────────────────────────────────────────────────────────┘
```

### 6.2 间距决策树

```
需要间距？
├── 区块之间 → space-y-4 (16px)
├── 卡片内部
│   ├── aiCard 多个子元素 → space-y-4 (16px)
│   └── aiCardInner 多个子元素 → space-y-2 (8px)
├── 标题→描述→内容
│   ├── 标题→描述 → mt-1 (4px)
│   └── 描述→内容 → mt-2 (8px)
├── SectionTitle→内容 → mb-4 (16px) [内置]
├── 表单字段标签→输入框 → space-y-2 (8px)
├── 网格/Flex 列表项 → gap-2 (8px)
├── 按钮组 → gap-2 (8px)
└── 图标+文字行内 → gap-1 (4px)
```

---

## 7. 动效（Motion）

| 属性                | 值                     | 适用场景                       |
| ------------------- | ---------------------- | ------------------------------ |
| `transition-colors` | `duration-200` (200ms) | 按钮悬停、分段切换、卡片悬停   |
| `transition`        | `200ms ease`           | 通用过渡（`.transition-safe`） |

---

## 8. 边框（Border）

| 场景         | 样式                                    | 透明度 |
| ------------ | --------------------------------------- | ------ |
| 卡片边框     | `border border-border/20`               | 20%    |
| 分隔线       | `border-b border-border/20`             | 20%    |
| 虚线边框     | `border border-dashed border-border/40` | 40%    |
| 二级强调边框 | `border border-secondary/40`            | 40%    |
| 输入框       | 无边框（仅背景色区分）                  | —      |

---

## 附录：Tailwind 间距尺度参考

| Tailwind | rem  | px  |
| -------- | ---- | --- |
| 0        | 0    | 0   |
| 1        | 0.25 | 4   |
| 2        | 0.5  | 8   |
| 3        | 0.75 | 12  |
| 4        | 1    | 16  |
| 5        | 1.25 | 20  |
| 6        | 1.5  | 24  |
| 8        | 2    | 32  |
| 10       | 2.5  | 40  |
| 12       | 3    | 48  |
| 16       | 4    | 64  |
