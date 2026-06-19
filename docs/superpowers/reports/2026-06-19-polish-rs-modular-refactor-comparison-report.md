# polish.rs 模块化重构前后对比分析报告

**日期**：2026-06-19
**重构提交**：`3fa997b711cd63fe20385bf67401b1a12482217f`
**标题**：`refactor(polish): split monolithic polish.rs into focused submodules`
**范围**：`src-tauri/src/polish.rs` → `src-tauri/src/polish/*.rs`

---

## 1. 执行摘要

本次重构将 `src-tauri/src/polish.rs` 这一 3,739 行的单体文件，按单一职责原则拆分为 9 个内聚子模块，并统一通过 `src/polish/mod.rs` 重新导出公共 API，确保所有上层调用方零改动。重构仅做物理文件拆分与内部 `use` 关系调整，未改变任何业务逻辑、判断条件、默认值或异常处理行为。

验证结果：

- `cargo check --manifest-path src-tauri/Cargo.toml`：通过
- `cargo test --manifest-path src-tauri/Cargo.toml polish`：68 个相关测试全部通过

---

## 2. 结构对比

### 2.1 重构前

```text
src-tauri/src/
├── polish.rs          # 3,739 行，单文件承载全部 LLM 逻辑
```

### 2.2 重构后

```text
src-tauri/src/polish/
├── mod.rs              # 1,207 行：模块入口、公共 API re-export、集成测试
├── types.rs            #  189 行：配置、错误类型、常量、共享结构
├── http.rs             #  122 行：HTTP 客户端、重试、URL 工具、代理绕过
├── sse.rs              #   51 行：UTF-8 SSE 流解码器
├── thinking.rs         #  145 行：各渠道 thinking/reasoning 参数控制
├── prompt_text.rs      #  322 行：内置 Prompt 文本与 XML 信封安全处理
├── prompt_assembly.rs  #  277 行：Prompt 组合、历史消息构造、上下文前提
├── output.rs           #  201 行：响应解析、thinking 块清洗、markdown 围栏
├── codex.rs            #  243 行：Codex OAuth 凭证、JWT、Responses API 工具
└── providers.rs        # 1,031 行：ActiveLLMProvider / OpenAI / Codex 实现
```

### 2.3 行数统计

| 指标           | 重构前 | 重构后                | 变化    |
| -------------- | ------ | --------------------- | ------- |
| 文件数         | 1      | 10（含 mod.rs）       | +9      |
| 总代码行       | 3,739  | 3,788                 | +49     |
| 单文件最大行数 | 3,739  | 1,207（mod.rs）       | ↓ 67.8% |
| 次大文件行数   | —      | 1,031（providers.rs） | —       |

说明：总代码行微增 49 行，主要来自模块级文档注释、`use` 语句的显式声明以及新增的边界测试，未引入任何新功能代码。

---

## 3. 职责映射

| 原 `polish.rs` 中的职责                                                              | 新归属模块                           | 说明                                                                               |
| ------------------------------------------------------------------------------------ | ------------------------------------ | ---------------------------------------------------------------------------------- |
| `LLMError`、`OpenAICompatibleConfig`、`CodexOAuthConfig`、常量                       | `types.rs`                           | 集中管理配置与错误类型，供所有模块引用                                             |
| `http_client_builder`、`send_with_transient_retry`、`chat_completions_url`、代理绕过 | `http.rs`                            | HTTP 相关通用逻辑独立                                                              |
| `append_utf8_sse_chunk`、`finish_utf8_sse_chunks`                                    | `sse.rs`                             | SSE 解码器单独成模块，便于单元测试                                                 |
| `ThinkingControl`、各渠道 thinking 参数策略                                          | `thinking.rs`                        | OpenAI / DeepSeek / MiniMax / OpenRouter 等策略隔离                                |
| 原 `pub mod prompts` 内所有 Prompt 文本                                              | `prompt_text.rs`                     | 通过 `mod.rs` 中的 `pub mod prompts { pub use super::prompt_text::*; }` 保持原路径 |
| Prompt 组合、历史消息构造                                                            | `prompt_assembly.rs`                 | 负责 system/user prompt 的组装逻辑                                                 |
| `clean_polish_output`、`strip_thinking_blocks`、`strip_markdown_fence`               | `output.rs`                          | 响应清洗与后处理                                                                   |
| Codex OAuth 认证、JWT 解析、Responses API URL                                        | `codex.rs`                           | Codex 专属逻辑聚合                                                                 |
| `ActiveLLMProvider`、`OpenAICompatibleLLMProvider`、`CodexOAuthLLMProvider`          | `providers.rs`                       | Provider 实现与上层统一入口                                                        |
| 集成测试                                                                             | `mod.rs` 的 `#[cfg(test)] mod tests` | 流式传输、Prompt、输出清洗等端到端场景保留在模块入口                               |

---

## 4. API 兼容性保证

重构通过 `src/polish/mod.rs` 的 `pub use` 与 `pub mod prompts` 完全保持原调用路径：

```rust
pub use types::{
    CodexOAuthConfig, CodexOAuthCredentials, LLMError, OpenAICompatibleConfig, PolishSystemPromptAssembly,
    CODEX_DEFAULT_BASE_URL, CODEX_DEFAULT_MODEL, CODEX_OAUTH_PROVIDER_ID,
};
pub use http::http_client_builder;
pub use providers::{ActiveLLMProvider, CodexOAuthLLMProvider, OpenAICompatibleLLMProvider};
pub(crate) use prompt_assembly::{
    assemble_polish_system_prompt, compose_polish_prompts, compose_qa_system_prompt, compose_translate_prompts,
};
pub(crate) use output::{clean_polish_output, safe_str_slice};

pub mod prompts {
    pub use super::prompt_text::*;
}
```

受影响的调用方：`commands/mod.rs`、`coordinator.rs`、`llm_gemini.rs`、`coordinator/qa_session.rs` 等。经 `cargo check` 验证，这些文件在本次重构后**无需任何改动**即可编译通过。

---

## 5. 模块间依赖关系

重构后模块依赖图如下（箭头表示 `use` 依赖）：

```text
                callers
                  │
                  ▼
            ┌───────────┐
            │  mod.rs   │
            └─────┬─────┘
                  │ re-export
    ┌─────────────┼─────────────┐
    ▼             ▼             ▼
 providers    types/http    prompt_assembly
    │             │             │
    ▼             ▼             ▼
  codex        output        prompt_text
    │             │             │
    └─────────────┴─────────────┘
                  │
                  ▼
                types
```

- `providers.rs` 是上层主要入口，依赖 `codex`、`http`、`output`、`prompt_assembly`、`sse`、`thinking`、`types`。
- `types.rs` 位于依赖底层，被几乎所有模块引用。
- `prompt_text.rs` 与 `output.rs` 等纯逻辑模块无外部依赖，便于独立测试。

---

## 6. 测试覆盖对比

### 6.1 测试数量

| 范围                           | 重构前 | 重构后 |
| ------------------------------ | ------ | ------ |
| `cargo test polish` 通过测试数 | 约 60+ | **68** |
| 新增边界测试                   | —      | 4 组   |

### 6.2 新增边界测试

| 模块       | 新增测试                                                       | 覆盖点                |
| ---------- | -------------------------------------------------------------- | --------------------- |
| `http.rs`  | `chat_completions_url_appends_endpoint_cleanly`                | URL 拼接清理          |
| `http.rs`  | `chat_completions_url_preserves_already_suffixed_url`          | 已带端点 URL 的兼容性 |
| `http.rs`  | `should_bypass_proxy_for_loopback_and_localhost`               | 代理绕过规则          |
| `http.rs`  | `should_not_bypass_proxy_for_public_or_invalid_host`           | 反向边界              |
| `codex.rs` | `normalize_codex_model_strips_prefix_and_defaults_when_empty`  | 模型名规范化          |
| `codex.rs` | `decode_base64_url_round_trips_with_standard_and_url_alphabet` | Base64URL 解码        |
| `codex.rs` | `decode_base64_url_rejects_invalid_bytes`                      | 非法输入处理          |

### 6.3 测试组织

原 `polish.rs` 末尾的 `#[cfg(test)] mod tests` 被保留在 `mod.rs` 中作为集成测试，同时各子模块新增了针对性的单元测试。测试与实现代码的距离显著缩短，便于维护。

---

## 7. 代码质量提升

### 7.1 文档

每个子模块顶部均添加了 `//!` 模块级文档，说明：

- 模块职责
- 关键结构体/函数
- 使用场景
- 注意事项

例如 `providers.rs`：

```rust
//! LLM Provider 实现：OpenAI-compatible 与 Codex OAuth。
//!
//! [`ActiveLLMProvider`] 是上层统一入口，在运行时根据用户选择的 provider 分发到
//! [`OpenAICompatibleLLMProvider`] 或 [`CodexOAuthLLMProvider`]；二者均提供
//! `polish` / `translate_to` / `answer_chat_streaming` 三类核心能力。
```

### 7.2 可见性收紧

- 大部分内部辅助函数使用 `pub(crate)` 或默认私有，避免污染公共 API。
- `prompt_assembly`、`output`、`codex` 中的内部函数通过 `pub(crate) use` 在 `mod.rs` 中按需暴露。

### 7.3 重复消除

- `safe_str_slice` 等工具函数从 provider 实现中抽出，集中到 `http.rs`/`output.rs`。
- Prompt 文本与 Prompt 组装逻辑分离，避免文本与组合逻辑混在同一文件。

---

## 8. 风险与回滚

| 风险                           | 状态   | 缓解措施                                             |
| ------------------------------ | ------ | ---------------------------------------------------- |
| API 路径变更导致调用方编译失败 | 已规避 | `mod.rs` 完整 re-export，所有调用方零改动            |
| 行为变更                       | 已规避 | 纯物理拆分，未修改逻辑判断、默认值、异常处理         |
| 测试遗漏                       | 已缓解 | 保留原测试并新增边界测试，68 个测试全部通过          |
| 模块循环依赖                   | 已规避 | `types.rs` 位于底层，`providers.rs` 位于上层，无循环 |

回滚方式：由于重构已作为一个独立提交 `3fa997b` 存在于 `main` 分支，可通过 `git revert 3fa997b` 一键回滚到单体文件状态。

---

## 9. 交付差异说明

实施计划 [`docs/superpowers/plans/2026-06-19-polish-rs-modular-refactor.md`](file:///Users/threeaa/Dev/press-insert/docs/superpowers/plans/2026-06-19-polish-rs-modular-refactor.md) 原定按 12 个 Task 分多次独立提交。实际执行中为了降低中间状态的维护成本，最终合并为一个总提交 `3fa997b`。如需严格按 Task 拆分提交记录，可在当前提交基础上使用 `git reset` + 分阶段 `git add` 重新构造。

---

## 10. 结论

本次重构成功将 `polish.rs` 从 3,739 行的单体文件改造为职责清晰、依赖有序的 9 模块结构：

- **功能一致性**：通过 `cargo check` 与 68 个 `polish` 相关测试验证，业务逻辑与外部行为未改变。
- **可维护性提升**：单文件最大行数从 3,739 降至 1,207，模块职责单一，文档完整。
- **可测试性提升**：新增 7 个边界测试，测试与实现距离缩短。
- **兼容性保证**：所有公共 API 路径保持不变，上层调用方无需修改。

重构后的代码满足模块化设计原则、功能一致性保障、代码质量提升与测试验证流程等要求。
