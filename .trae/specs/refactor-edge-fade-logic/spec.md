# 库列表边缘遮罩逻辑重构 Spec

## Why

当前 `LibraryList` 组件的边缘遮罩采用"默认隐藏，判断何时显示"的逻辑（`useState(false)`），在 DOM 尚未挂载或 `syncEdgeFades` 未执行时，遮罩不会出现，导致内容溢出时用户看不到渐变提示。将逻辑反转为"默认显示，判断何时隐藏"可确保遮罩始终在需要时可见，仅在确定无需显示时才隐藏。

## What Changes

- 将 `showLeftEdgeFade` / `showRightEdgeFade` 初始值从 `false` 改为 `true`
- 重构 `syncEdgeFades` 中的判断逻辑：从"判断何时显示"改为"判断何时隐藏"
- 重构 `listEdgeMaskStyle` 的计算逻辑，使其与新的状态语义一致
- 提取遮罩判断逻辑为独立可测试的纯函数
- 添加单元测试覆盖各种边界场景

## Impact

- Affected code: `src/components/LibraryList.tsx`
- 新增测试文件: `src/tests/LibraryList.edgeFade.test.tsx`

## ADDED Requirements

### Requirement: 边缘遮罩默认显示

系统 SHALL 在组件初始化时默认显示左右两侧遮罩，而非默认隐藏。

#### Scenario: 组件首次渲染时遮罩可见

- **WHEN** LibraryList 组件首次挂载且库列表内容可能溢出
- **THEN** 左右两侧遮罩默认可见，直到 `syncEdgeFades` 执行后根据实际滚动位置决定是否隐藏

### Requirement: 遮罩隐藏条件判断

系统 SHALL 在以下条件下隐藏对应侧遮罩：

#### Scenario: 列表在左侧起始位置

- **WHEN** `scrollLeft === 0` 或列表无水平溢出
- **THEN** 隐藏左侧遮罩

#### Scenario: 列表在右侧末尾位置

- **WHEN** `scrollLeft + clientWidth >= scrollWidth - 1` 或列表无水平溢出
- **THEN** 隐藏右侧遮罩

#### Scenario: 列表无水平溢出

- **WHEN** `scrollWidth <= clientWidth`
- **THEN** 同时隐藏左右两侧遮罩

#### Scenario: 列表滚动过程中

- **WHEN** 用户滚动列表
- **THEN** 遮罩状态实时更新，过渡平滑无闪烁

### Requirement: 遮罩判断逻辑可测试

系统 SHALL 将遮罩显示/隐藏的判断逻辑提取为独立纯函数，使其可在无 DOM 环境下进行单元测试。

#### Scenario: 纯函数测试

- **WHEN** 传入 `{ scrollLeft, scrollWidth, clientWidth }` 参数
- **THEN** 返回 `{ hideLeft: boolean, hideRight: boolean }` 结果

### Requirement: 边界条件处理

系统 SHALL 正确处理以下边界场景：

#### Scenario: 空列表

- **WHEN** 库列表为空
- **THEN** 两侧遮罩均隐藏

#### Scenario: 单个库项且无溢出

- **WHEN** 列表内容不足以产生水平滚动
- **THEN** 两侧遮罩均隐藏

#### Scenario: 精确溢出 1px

- **WHEN** `scrollWidth - clientWidth === 1`
- **THEN** 左侧遮罩隐藏（scrollLeft === 0），右侧遮罩显示

#### Scenario: DOM ref 未挂载

- **WHEN** `listStripRef.current` 为 null
- **THEN** 两侧遮罩默认显示（保持初始状态）

### Requirement: 单元测试覆盖

系统 SHALL 包含单元测试验证以下场景：

- 默认状态为两侧遮罩显示
- 左侧起始位置隐藏左侧遮罩
- 右侧末尾位置隐藏右侧遮罩
- 无溢出时两侧遮罩均隐藏
- 滚动到中间位置时两侧遮罩均显示
- 纯函数的各种边界输入
