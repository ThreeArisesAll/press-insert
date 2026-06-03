# 重构库列表左右透明遮罩定位逻辑

## 摘要

将 LibraryList 组件中的透明遮罩从 CSS `mask-image` 渐变方案改为两个独立的绝对定位叠加 `<div>` 元素，左侧遮罩固定在滚动区域左边缘，右侧遮罩紧贴按钮组放置。

## 当前状态分析

### 现有实现（[LibraryList.tsx](file:///Users/threeaa/Dev/press-insert/src/components/LibraryList.tsx)）

- 遮罩通过 `mask-image` / `-webkit-mask-image` CSS 属性直接应用在滚动容器 `<div ref={listStripRef}>` 上
- 使用 `linear-gradient(to right, transparent, black ${left}, black calc(100% - ${right}), transparent)` 实现左右两侧各 40px 的渐变遮蔽
- `computeEdgeFadeVisibility()` 纯函数根据 `scrollLeft` / `scrollWidth` / `clientWidth` 判断左右遮罩显隐
- `listEdgeMaskStyle` 通过 `useMemo` 计算是否能见，动态设置渐变中的遮蔽宽度为 40px 或 0px

### 现有 DOM 结构

```
div.flex.items-center.gap-4                    // 外层 flex 容器
  div.relative.flex-1.min-w-0                  // 包裹滚动区域的 relative 容器
    div[ref=listStripRef]                       // 滚动容器（mask-image 在此应用）
      .overflow-x-auto.overflow-y-hidden
      .scrollbar-hide.h-10.flex.items-center
      style={listEdgeMaskStyle}
      div.flex.items-center.min-w-max          // 内部内容
        LibraryItem × N
  div.flex.items-center.flex-shrink-0           // 右侧按钮组
    AllLibrariesDropdown                        // «Library list» 按钮
    Edit / ArrowLeft / ArrowRight / Eraser / Trash / Plus 按钮
```

### 参考模式

[ScrollEdgeIndicators.tsx](file:///Users/threeaa/Dev/press-insert/src/components/ScrollEdgeIndicators.tsx) 已使用绝对定位叠加 `<div>` 实现竖向渐变遮罩，通过 `linear-gradient` 背景色渐变 + `pointer-events-none` 实现，可作为实现参考。

## 变更方案

### 1. 移除 `mask-image` 方案，改为叠加 `<div>` 元素

**文件**: [src/components/LibraryList.tsx](file:///Users/threeaa/Dev/press-insert/src/components/LibraryList.tsx)

- 删除 `listEdgeMaskStyle` 的 `useMemo`（第 113-120 行）
- 从滚动容器的 `style` prop 中移除 `listEdgeMaskStyle`（第 207 行）

### 2. 在 `relative` 包裹容器内添加两个绝对定位遮罩 `<div>`

在滚动容器 `<div ref={listStripRef}>` 之前（或之后，顺序无关，因为它们是 `absolute` 的），添加：

#### 左侧遮罩

```tsx
{
  !hideLeftEdgeFade && (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute left-0 top-0 bottom-0 w-10 z-10"
      style={{ background: "linear-gradient(to right, hsl(var(--background)), transparent)" }}
    />
  );
}
```

- `absolute left-0 top-0 bottom-0`：固定在滚动区域左边缘
- `w-10`：40px 宽度，与原有遮罩宽度一致
- `pointer-events-none`：不阻止对下方内容的点击/拖拽
- `z-10`：确保在滚动内容之上
- 条件渲染：当内容已在最左（`hideLeftEdgeFade === true`）时隐藏

#### 右侧遮罩

```tsx
{
  !hideRightEdgeFade && (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute right-0 top-0 bottom-0 w-10 z-10"
      style={{ background: "linear-gradient(to left, hsl(var(--background)), transparent)" }}
    />
  );
}
```

- `absolute right-0 top-0 bottom-0`：固定在滚动区域右边缘，紧贴右侧按钮组
- `w-10`：40px 宽度
- 渐变方向为 `to left`（从右侧背景色渐变到透明）
- 条件渲染：当内容已在最右（`hideRightEdgeFade === true`）时隐藏

### 3. 更新测试

**文件**: [src/tests/LibraryList.edgeFade.test.tsx](file:///Users/threeaa/Dev/press-insert/src/tests/LibraryList.edgeFade.test.tsx)

- `computeEdgeFadeVisibility` 纯函数测试保持不变（无变更）
- 渲染测试 `"shows 40px fade on both sides on initial render"`（第 89-115 行）需要更新：
  - 不再检查 `style.maskImage` 中的 `"40px"` 和 `"calc(100% - 40px)"`
  - 改为检查两个遮罩 `<div>` 是否渲染在 DOM 中
  - 使用 `container.querySelectorAll('[aria-hidden="true"]')` 或添加 `data-testid` 检查遮罩元素存在
  - 验证遮罩 `<div>` 的 `className` 中包含 `left-0` 和 `right-0` 定位

### 4. 其他保持不变的部分

- `computeEdgeFadeVisibility()` 纯函数：无需修改
- `syncEdgeFades` 回调：无需修改，仍通过 `setHideLeftEdgeFade` / `setHideRightEdgeFade` 控制
- 三个 `useEffect`（libraries 变化、selectedLibraryId 变化、事件监听注册）：无需修改
- `handleListWheel` 滚轮横向滚动：无需修改
- 右侧按钮组 DOM 结构：无需修改

## 假设与决策

1. **背景色**：使用 `hsl(var(--background))` CSS 变量，与 `ScrollEdgeIndicators` 使用的默认背景色一致
2. **遮罩宽度**：保持 40px（`w-10`），与原有实现一致
3. **z-index**：使用 `z-10`，确保遮罩在滚动内容之上但不干扰更高层的 UI（如下拉菜单的 `z-30`）
4. **条件渲染**：遮罩 `<div>` 在不需要时直接不渲染（而非用 `opacity-0`），与原有逻辑一致

## 验证步骤

1. 运行测试：`npm run test`，确保 `LibraryList.edgeFade` 测试通过
2. 运行 lint 检查：确保无 ESLint 错误
3. 手动验证：
   - 库列表内容超出容器宽度时，左右遮罩正常显示
   - 滚动到最左侧时，左遮罩消失
   - 滚动到最右侧时，右遮罩消失
   - 内容未溢出时，两侧遮罩均不显示
   - 遮罩不影响库标签的点击和拖拽
