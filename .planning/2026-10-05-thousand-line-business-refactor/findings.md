# Findings & Decisions

## Requirements
- 系统扫描整个项目，选择一个不少于 1000 行的业务逻辑文件实施重构。
- 按单一职责提取可复用逻辑，建立清晰文件组织、明确接口和低耦合依赖。
- 不改变业务逻辑、公开调用方式、返回格式、异常处理和边界判断。
- 为关键函数、结构体、复杂逻辑及模块添加说明，改善命名并消除重复。
- 添加全面单元测试，执行集成、覆盖率与性能验证；建议覆盖率不低于 80%。
- 形成独立 Git 提交和重构前后对比分析报告，通过自动化测试及代码审查。

## Research Findings
- 仓库根目录为 `/Users/threeaa/Dev/press-insert`，当前分支 `codex/asr-provider`。
- 初始工作树干净，`git diff --stat` 与暂存区均无改动。
- 技术栈为 React/TypeScript 前端和 Tauri/Rust 后端；完整检查入口为 `npm run check`。
- 项目已提供 `test:run`、`test:coverage`、`test:performance`、Rust Cargo 测试与平台接口对比脚本。
- 生产前端 Tauri 调用必须经过 `src/api/`；共享行为需保留 macOS/Windows 支持。
- 最近提交信息采用 Conventional Commits 风格，例如 `refactor(hotkey): ...`。
- 满足总行数不少于 1000 的生产源码候选包括：`shortcut/insert_flow.rs`（1671）、`persistence/style_packs.rs`（1602）、`polish/mod.rs`（1401）、`database/content_repository/recover.rs`（1292）、`asr/whisper.rs`（1165）、`asr/bailian.rs`（1149）、`ai_config.rs`（1111）、`persistence/credentials.rs`（1027）。
- 多数候选由内嵌测试显著抬高总行数：style packs 生产实现约 889 行、recover 约 418 行、Whisper 约 576 行、Bailian 约 651 行、AI config 约 424 行、credentials 约 836 行；`polish/mod.rs` 的测试从文件前部开始。`shortcut/insert_flow.rs` 的生产实现约 1100 行，是唯一明确满足“业务逻辑本体 ≥1000 行”的候选。
- `shortcut/insert_flow.rs` 原有 10 个 Tokio 异步回归测试，具备行为一致性验证基础；重构后新增“剪贴板就绪超时为 advisory”与“成功粘贴后恢复失败的错误映射”两条回归测试。
- 仓库没有 Rust 覆盖率阈值配置；环境也未安装 `cargo-llvm-cov`，因此不能生成可信的 Rust 行覆盖率百分比。前端 `test:coverage` 与本次 Rust 模块不对应。
- 性能基线测试体 0.06s、整命令墙钟 3.84s；重构后热缓存三样本测试体 0.05/0.00/0.00s，墙钟 1.22/0.50/0.47s，未观察到回退。单次 9.38s 冷/噪声样本被保留披露，不作为实现性能结论。

## Technical Decisions
| Decision | Rationale |
| --- | --- |
| 使用深模块原则评价拆分 | 让复杂实现隐藏在小而稳定的接口之后，提升调用方 leverage 与维护 locality |
| 优先选择已有可观察测试面的候选 | 可用回归测试证明行为一致，而非依赖人工判断 |
| 目标入口保留为兼容 facade，只向内部职责模块委派 | 保持所有现有 import 与调用方式不变 |
| `focus.rs` 管理焦点确认、重试和稳定性；`window_lifecycle.rs` 管理窗口与主窗口 Insert Session；`transaction.rs` 管理剪贴板事务和逐分片执行 | 三种变化原因不同，拆分后每种逻辑具有明确 locality，同时不扩张外部 interface |
| 测试夹具拆到 `insert_flow/transaction/execution_transaction_tests.rs` | 生产模块保持紧凑，测试仍穿过事务内部 seam；测试过滤路径随 Rust 模块层级变化，但生产调用 interface 不变 |
| 统一计时 helper 留在 facade，焦点与窗口模块共同使用 | 避免两个职责模块互相依赖，并保持原日志字段与格式 |

## Issues Encountered
| Issue | Resolution |
| --- | --- |
| 环境未安装 `rg` | 使用 Git 文件清单、专用 glob/grep 工具和 `wc -l` 替代 |

## Resources
- `AGENTS.md`
- `CONTEXT.md`
- `package.json`
- `.agents/skills/codebase-design/SKILL.md`
- `.agents/skills/planning-with-files/SKILL.md`
