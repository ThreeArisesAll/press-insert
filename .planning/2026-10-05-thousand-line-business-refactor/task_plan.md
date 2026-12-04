# Task Plan: 千行业务文件结构化重构

## Goal
系统扫描代码库，选择一个不少于 1000 行的业务逻辑文件，在保持外部接口和可观察行为不变的前提下按单一职责拆分为深模块，补齐测试、性能验证、对比报告，并形成独立提交。

## Next Step
运行重构后的事务回归测试与同口径性能样本。

## Current Phase
Phase 4: 集成、覆盖率与性能验证

## Phases

### Phase 1: 系统扫描与基线
- [x] 明确用户目标、约束与交付标准
- [x] 统计千行以上生产源码并识别业务逻辑候选
- [x] 检查候选调用方、测试、职责与变更历史
- [x] 记录重构前测试与性能基线
- **Status:** complete

### Phase 2: 模块设计
- [x] 选择目标文件并建立职责清单
- [x] 设计保持现有外部接口的模块 seam 与依赖方向
- [x] 明确测试矩阵和性能比较方法
- **Status:** complete

### Phase 3: 实施与单元测试
- [x] 按单一职责提取实现
- [x] 保持原入口接口、返回值、错误与边界行为
- [x] 添加模块文档、关键注释并迁移回归单元测试
- [x] 对所有变更文件执行仓库 Prettier
- **Status:** complete

### Phase 4: 集成、覆盖率与性能验证
- [x] 执行目标测试与完整前端/Rust 检查
- [x] 检查覆盖率能力并评估项目标准或 80% 建议线
- [x] 执行重构后性能基准并与基线比较
- [x] 修复验证发现的问题
- **Status:** complete

### Phase 5: 报告、审查与提交
- [x] 编写重构前后对比分析报告
- [x] 审查最终 diff、文件组织和公开接口一致性
- [ ] 创建仅包含本次重构的独立 Git 提交
- [ ] 确认工作树状态并交付验证结论
- **Status:** in_progress

## Key Questions
1. 哪个千行以上文件同时具备明确业务职责、可验证行为和低风险拆分 seam？
2. 现有测试覆盖哪些可观察行为，哪些需要补齐？
3. 项目是否配置硬性覆盖率阈值；若没有，如何报告建议 80% 的实际达成情况？
4. 可重复且低噪声的性能基线是什么？

## Decisions Made
| Decision | Rationale |
| --- | --- |
| 使用独立 `.planning/2026-10-05-thousand-line-business-refactor/` 计划 | 避免覆盖仓库中其他任务的历史计划 |
| 保持目标文件现有外部接口作为重构 seam | 最大限度降低调用方耦合与行为变化风险 |
| 不新增功能或兼容分支 | 严格遵循用户要求的功能一致性约束 |
| 选择 `shortcut/insert_flow.rs` | 其生产实现约 1105 行，是唯一业务实现本体明确超过 1000 行的候选，且有 10 个事务回归测试 |
| 拆分为门面、`window_lifecycle`、`focus`、`transaction`、测试夹具 | 职责内聚且依赖单向；现有调用方继续经过 `shortcut::insert_flow` interface |

## Errors Encountered
| Error | Attempt | Resolution |
| --- | --- | --- |
| `rg: command not found` | 1 | 改用 `git ls-files`、glob、grep 工具与 `wc -l`，不再重复同一命令 |

## Notes
- 只提交本任务的源码、测试与报告；规划文件若被项目忽略则不强制纳入提交。
- 不修改版本号，不引入新功能。
- 每次编辑后对本次变更文件运行仓库本地 Prettier；Rust 文件由 rustfmt 验证。
