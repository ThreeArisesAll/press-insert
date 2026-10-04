# Insert Flow 模块化重构对比报告

## 摘要

本次重构选择 `src-tauri/src/shortcut/insert_flow.rs`：重构前共 1671 行，其中测试模块从第 1106 行开始，生产实现本体约 1105 行，是扫描到的候选中唯一明确满足“业务实现本体不少于 1000 行”的文件。

重构将原文件改为 41 行兼容 facade，并把实现按变化原因拆分为焦点控制、窗口生命周期和剪贴板事务三个内部模块。现有调用方继续使用 `crate::shortcut::insert_flow::*`，没有修改调用参数、返回类型、错误类别、执行顺序、平台条件编译或边界判断。

## 候选扫描

仓库中总行数超过 1000 的主要业务源码候选如下：

| 候选                                     | 总行数 | 结论                                           |
| ---------------------------------------- | -----: | ---------------------------------------------- |
| `shortcut/insert_flow.rs`                |   1671 | 生产实现约 1105 行，选中                       |
| `persistence/style_packs.rs`             |   1602 | 生产实现约 889 行，其余主要为测试              |
| `polish/mod.rs`                          |   1401 | 测试从文件前部开始，不适合作为千行生产实现样本 |
| `database/content_repository/recover.rs` |   1292 | 生产实现约 418 行                              |
| `asr/whisper.rs`                         |   1165 | 生产实现约 576 行                              |
| `asr/bailian.rs`                         |   1149 | 生产实现约 651 行                              |
| `ai_config.rs`                           |   1111 | 生产实现约 424 行                              |
| `persistence/credentials.rs`             |   1027 | 生产实现约 836 行                              |

## 前后结构

### 重构前

单个文件同时负责：

- 对外错误与事务 interface；
- 主窗口隐藏、最小化、恢复和 Insert Session 生命周期；
- 目标应用焦点恢复、重试、确认、稳定性轮询与平台 fallback；
- 剪贴板捕获、写入、所有权验证、恢复和错误合并；
- 插入计划迭代、文件可用性判断、逐分片粘贴和延迟；
- 10 条内嵌异步事务测试。

### 重构后

| 模块                                                     | 行数 | 单一职责                                           |
| -------------------------------------------------------- | ---: | -------------------------------------------------- |
| `insert_flow.rs`                                         |   41 | 保持原 interface 的 facade；统一内部阶段计时格式   |
| `insert_flow/focus.rs`                                   |  287 | 焦点准备、恢复、确认、fallback 和文件焦点稳定性    |
| `insert_flow/window_lifecycle.rs`                        |  358 | 主窗口状态转换、失败恢复和 Insert Session 生命周期 |
| `insert_flow/transaction.rs`                             |  483 | 剪贴板事务顺序、插入计划执行、错误与 cleanup 合并  |
| `insert_flow/transaction/execution_transaction_tests.rs` |  618 | 事务 adapter、夹具和 12 条行为回归测试             |

生产模块合计 1169 行。行数小幅增加来自模块文档、明确导入和 seam 注释；最大生产文件由 1671 行降至 483 行。测试与生产实现分离后，变更定位更集中。

## Interface 与依赖

外部 seam 保持在 `crate::shortcut::insert_flow`。原有以下入口继续以相同名称和可见性提供：

- `InsertSequenceError`；
- `InsertTransactionError`；
- `InsertExecutionLifecycle`；
- `InsertTransactionRequest`；
- `execute_insert_transaction`；
- `execute_main_window_insert_transaction`；
- `activate_main_window_input_flow`；
- `apply_pre_insert_window_transition`；
- `log_stage_timing`。

依赖方向为 facade 指向三个内部模块；事务模块只通过语义化焦点函数请求“粘贴前确认目标焦点”，不掌握平台轮询细节；窗口模块拥有窗口和 Insert Session 生命周期；焦点与窗口模块共享 facade 中的计时 helper，彼此不互相依赖。

事务内部 seam 保留两个真实 adapter：native 实现用于运行时，测试实现用于无桌面副作用的事务验证。这样可通过小 interface 覆盖完整事务排序，同时不扩大生产调用面。

## 行为保持与测试

原有 10 条测试全部迁移并保持通过，覆盖：

- 冻结目标决定模板文本和粘贴快捷键；
- 剪贴板捕获或 revision 获取失败时不触碰窗口；
- 成功事务 finalize 后恢复剪贴板；
- 不可用文件的部分跳过和全部跳过；
- 粘贴失败与恢复失败同时发生时保留主要错误类别；
- 剪贴板写入失败后的 finalize/延迟规则；
- lifecycle prepare 失败时恢复但不 finalize；
- 焦点漂移时中止粘贴并恢复剪贴板；
- 焦点漂移与 cleanup 失败保持可区分。

新增 2 条回归测试：

- 剪贴板 readiness 超时仍是 advisory，不改变既有继续粘贴行为；
- 粘贴成功但剪贴板恢复失败时，返回带 cleanup 标记的 `ClipboardCopy` 错误。

目标测试最终结果：12 passed、0 failed。

## 集成验证

`npm run check` 完整通过，覆盖：

- 版本同步与多语言 key 检查；
- 前端 Tauri 调用层约束；
- macOS/Windows 平台 interface 对比（4/4 contract valid）；
- TypeScript 类型检查；
- 脚本测试；
- 前端 Vitest 测试与 Vite 构建；
- Rust `tauri-test` 全量测试：核心单元测试 1110 passed、1 ignored，所有列出的集成测试组通过；
- Rust 文档测试：1 passed、4 ignored。

本地验证平台为 macOS。平台 interface 对比证明声明的 macOS/Windows 顶层接口仍配对，但不能替代 Windows 原生运行时验收。

## 覆盖率评估

仓库没有为 Rust 配置硬性行覆盖率阈值。当前环境也没有安装 `cargo-llvm-cov`，因此无法生成可审计的 Rust 行覆盖率百分比，不能声称达到建议的 80%。前端 `test:coverage` 不测本次 Rust 模块，不能作为替代数据。

可用的分支证据是 12 条事务回归测试和全量 Cargo 测试；它们覆盖成功、准备失败、写入失败、readiness 超时、文件跳过、粘贴失败、焦点漂移、恢复失败及组合错误。若项目后续要求量化 80%，应在 CI 中固定 `cargo-llvm-cov` 版本并为 `shortcut::insert_flow` 设置明确阈值。

## 性能比较

测试命令统一为单线程目标事务测试：

`cargo test --locked --manifest-path src-tauri/Cargo.toml --features tauri-test shortcut::insert_flow::<测试模块路径> -- --test-threads=1`

| 阶段           | 用例 | 测试体时间 | 整命令墙钟 |
| -------------- | ---: | ---------: | ---------: |
| 重构前基线     |   10 |      0.06s |      3.84s |
| 重构后样本 1   |   10 |      0.01s |      9.38s |
| 重构后热样本 2 |   10 |      0.05s |      1.22s |
| 重构后热样本 3 |   10 |      0.00s |      0.50s |
| 重构后热样本 4 |   10 |      0.00s |      0.47s |

重构后热缓存墙钟中位数为 0.50s；测试体时间不高于基线。9.38s 单样本显示 Cargo 启动/系统调度噪声明显，而事务测试本体仅 0.01s。基线只有一个样本，因此结论限定为“未观察到性能回退”，不把墙钟差异解释为业务实现加速。

## 结论

重构保持了原 facade 和调用方式，把复杂度收进三个职责清晰的深模块。调用方 interface 没有扩大，事务排序与错误语义由 12 条直接回归测试保护，全仓自动化检查通过，性能样本未显示回退。唯一无法量化的验收项是 Rust 行覆盖率；原因、现有替代证据和后续 CI 建议已如实记录。
