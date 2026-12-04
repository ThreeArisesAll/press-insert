# PressInsert 架构 Critical Path 调查

## Goal

依据当前代码、业务链路与有效约束，自主识别最值得推进的 Clear Boundaries & Orthogonality 优化主线；交付事实、优先级、必要依赖及临时目录中的可视化 HTML 报告。

## Scope

- 调查和建议，不改产品代码，不提交、推送或发布
- 不依据 git log 或近期改动限定范围
- 保留清晰有效的设计，KISS/YAGNI，不提前确定 interface 签名
- 中文；使用 CONTEXT.md 领域术语及 codebase-design 的 module/interface/seam/locality/leverage 词汇

## Current Phase

Phase 4

## Phases

### Phase 1: 恢复约束与工作区基线

**Status:** complete

- 工作树干净；已找到并读 improve-codebase-architecture、codebase-design、planning-with-files
- 已读 AGENTS.md、CONTEXT.md、package.json、Cargo.toml 和 LLM ADR
- .planning/ 被忽略；HTML 报告放 OS temp

### Phase 2: 全貌和业务关键链路

**Status:** complete

- 从启动、IPC、热键、内容库、设置、Provider、听写、QA、Insert Session、原生输出追踪实际依赖和状态归属
- 一名只读子代理交叉检查前端/数据/配置/AI Actions

### Phase 3: 比较候选与确定先后关系

**Status:** complete

- 每个候选用行号和实际调用关系支撑，执行 deletion test
- 查证现有回归覆盖与未验证的原生情形
- 优先当前正确性与变更传播成本，不凭文件大小判断

### Phase 4: 报告与交付

**Status:** complete

- 在临时目录生成中文 HTML：全貌、候选 before/after、优先级、Critical Path、必要依赖、验证边界
- 运行本地 Prettier，检查证据和报告结构，打开报告，确认工作树未变

## Decisions

- 用户当前全貌要求优先于技能按近期提交选范围的默认规则
- 用户要求自主判断，因此交付明确主线，不执行技能候选选择问答

## Errors Encountered

| Error | Resolution |
| --- | --- |
| 初始查找包含不存在的 .codex 和 src/stores | 已确认技能在 .agents，状态目录在 src/store |
| 批量读返回截断；.prettierignore 不存在 | 分段读取；使用现有 .prettierrc，不建立额外配置 |
| ContentDataStore 推测目录不存在 | 用 rg --files 确认实际文件为 src/store/useContentDataStore.ts |
| 内置浏览器拒绝 file: URL | 遵守浏览器策略，未绕过；用 Codex 文件工具提交报告打开请求，状态 queued；渲染明确未验证 |

## Next Step

交付推荐主线、必要先后关系、验证边界和报告绝对路径。
