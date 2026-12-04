# PressInsert 下一条架构 Critical Path

## Goal

不依赖近期提交，从当前运行入口、调用链和状态归属识别并实现一条新的、证据充分的架构 Critical Path，使主干逻辑具备更清晰的 seam、更深的 module 与更低的跨调用者耦合，同时遵循 KISS/YAGNI 并保留已验证行为。

## Next Step

完成本地提交并交付架构边界、验证结果与 Windows/桌面未验证范围。

## Current Phase

Phase 5

## Phases

### Phase 1: 当前基线与运行时全貌

- [x] 核对工作树、有效文档、入口、依赖和测试基线
- [x] 追踪前端到 Rust 的主干调用链及状态所有者
- [x] 记录已经深化的 seam，避免重复设计
- **Status:** complete

### Phase 2: 候选比较与成熟方案核对

- [x] 用 deletion test、依赖类别、变更传播与错误归属比较候选
- [x] 搜索 GitHub/官方文档中的成熟实现并评估能否复用
- [x] 选择一个最小但端到端完整的主线，明确 interface 与验证面
- **Status:** complete

### Phase 3: 实现与回归测试

- [x] 在现有所有者上深化 module，删除被取代路径
- [x] 通过 interface 编写可观察行为回归，避免测试内部实现
- [x] 更新必要文档并对每次文件编辑立即运行限定范围 Prettier
- **Status:** complete

### Phase 4: 分层验证与复核

- [x] 运行定向前端/Rust/脚本检查
- [x] 按影响运行平台契约和完整本地检查
- [x] 复核 diff、格式、未验证平台与桌面场景
- **Status:** complete

### Phase 5: 交付

- [x] 总结新的 seam、删除的旧路径、验证结果与剩余边界
- **Status:** complete

## Decisions Made

| Decision | Rationale |
| --- | --- |
| 不重做已完成的内容一致性、插入/录音、偏好/风格主线 | 当前 clean checkout 已包含这些深化结果；本轮目标是识别下一条 Critical Path |
| 使用 codebase-design 作为不可用技能的替代 | 当前会话未暴露 improve-codebase-architecture，但仓库可用的 codebase-design 提供 seam/depth/interface 约束 |
| 不建立通用架构框架 | 用户要求 KISS/YAGNI；优先深化已有所有者并删除浅层路径 |
| 选择热键 resolved binding 为本轮 Critical Path | 它是当前变更传播最大且 deletion test 明确成立的未完成主线 |
| 保留 low-level 与 global-hotkey 两个内部 adapter | side-specific modifier 与普通 combo 的平台能力不同，且两个 adapter 都有真实生产用途 |
| 删除持久化 `HotkeyBinding`/`custom_combo_hotkey` 和零调用 `validate_combo_hotkey` | 这些是派生/兼容路径；一个 `ShortcutBinding` 加独立 dictation mode 已能完整表达当前需求 |
| 不引入 registry 或通用 action framework | 当前只有 dictation、QA、translation 三个固定 action；resolved enum + 现有 coordinator 足够 |

## Errors Encountered

| Error | Resolution |
| --- | --- |
| 用户点名的 improve-codebase-architecture 未列入当前可用技能 | 已明确告知并改用 codebase-design + planning-with-files |
| 首次整文件 apply_patch 同时删除并新增同一路径被拒绝 | 拆为删除与新增两个原子 patch |
