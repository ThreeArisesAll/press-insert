# polish.rs 模块化重构实施计划

> **目标**：将 `src-tauri/src/polish.rs`（约 3,739 行、147KB）按单一职责原则拆分为多个内聚子模块，在保持原有公共 API 与业务逻辑不变的前提下，降低耦合、提升可维护性，并通过完整测试验证。

---

## 当前问题

- `polish.rs` 同时承载：错误类型/配置、HTTP 客户端、SSE 流解码、模型思考控制、Prompt 组装、输出清洗、Codex OAuth、OpenAI 兼容 Provider 等职责。
- 文件过大，导致并行开发困难、代码重复难以发现、单测与代码距离过远。

## 目标架构

将 `polish.rs` 改造为 `src/polish/` 目录模块，内部按职责拆分：

```text
src/polish/
├── mod.rs              # 模块入口，统一 re-export 公共 API
├── types.rs            # LLMError、Config、常量、PolishSystemPromptAssembly
├── http.rs             # HTTP 客户端构建、重试、URL 工具、代理绕过
├── sse.rs              # UTF-8 SSE 流解码器
├── thinking.rs         # 各渠道 thinking/reasoning 参数控制
├── prompt_text.rs      # 内置 Prompt 文本（对应原 pub mod prompts）
├── prompt_assembly.rs  # Prompt 组合、历史消息构造、上下文前提
├── output.rs           # 响应解析、thinking 块清洗、markdown 围栏、前缀过滤
├── codex.rs            # Codex OAuth 凭证、JWT、Responses API 专属工具
└── providers.rs        # ActiveLLMProvider / OpenAICompatibleLLMProvider / CodexOAuthLLMProvider
```

### API 兼容性保证

`src/polish/mod.rs` 通过 `pub use` 与 `pub mod prompts` 保持现有调用路径不变：

```rust
pub use types::{OpenAICompatibleConfig, CodexOAuthConfig, CodexOAuthCredentials, LLMError,
                PolishSystemPromptAssembly, CODEX_DEFAULT_BASE_URL, CODEX_DEFAULT_MODEL,
                CODEX_OAUTH_PROVIDER_ID};
pub use http::http_client_builder;
pub use providers::{ActiveLLMProvider, OpenAICompatibleLLMProvider, CodexOAuthLLMProvider};

pub(crate) use prompt_assembly::{compose_polish_prompts, compose_qa_system_prompt,
                                 compose_translate_prompts, assemble_polish_system_prompt};
pub(crate) use output::{clean_polish_output, safe_str_slice};
pub(crate) use codex::{unix_now_secs, default_codex_auth_path};

pub mod prompts { pub use super::prompt_text::*; }
```

调用方 `commands/mod.rs`、`coordinator.rs`、`llm_gemini.rs`、`coordinator/qa_session.rs` 无需改动。

---

## 任务清单

### Task 1: 创建目录与子模块文件（骨架 + re-export）

**文件：**

- 创建 `src/polish/mod.rs`：模块声明与公共 API re-export。
- 创建 `src/polish/types.rs`、`http.rs`、`sse.rs`、`thinking.rs`、`prompt_text.rs`、`prompt_assembly.rs`、`output.rs`、`codex.rs`、`providers.rs`：空文件占位。

**步骤：**

1. 新建目录 `src/polish/`。
2. 在 `mod.rs` 中写入 `mod` 声明与 `pub use` 映射。
3. 其余文件暂时只写 `//!` 模块文档与必要的 `use` 占位。

**验证：**

```bash
cargo check --manifest-path src-tauri/Cargo.toml
```

预期：因空模块通过，仅可能提示未使用导入。

**提交：**

```bash
git add src-tauri/src/polish.rs src-tauri/src/polish/
git commit -m "refactor(polish): create modular directory structure with re-exports"
```

---

### Task 2: 迁移 `types.rs` —— 错误类型与配置

**文件：**

- 修改 `src/polish/types.rs`
- 修改 `src/polish/mod.rs`

**内容迁移（从原 `polish.rs`）：**

- `DEFAULT_TEMPERATURE`、`DEFAULT_REQUEST_TIMEOUT_SECS`、`BODY_PREVIEW_LIMIT`、`CODEX_MIN_TOKEN_TTL_SECS`
- `CODEX_OAUTH_PROVIDER_ID`、`CODEX_DEFAULT_BASE_URL`、`CODEX_DEFAULT_MODEL`
- `OpenAICompatibleConfig` 及其 `impl`
- `LLMError`
- `PolishSystemPromptAssembly`
- `CodexOAuthConfig` 及其 `impl`
- `CodexOAuthCredentials` 及其 `impl`

**验证：**

```bash
cargo check --manifest-path src-tauri/Cargo.toml
```

**提交：**

```bash
git add src-tauri/src/polish/types.rs src-tauri/src/polish/mod.rs
git commit -m "refactor(polish): extract configs and error types to types.rs"
```

---

### Task 3: 迁移 `http.rs` —— HTTP 工具

**文件：**

- 修改 `src/polish/http.rs`
- 修改 `src/polish/mod.rs`

**内容迁移：**

- `chat_completions_url`
- `http_client_builder`
- `send_with_transient_retry`
- `should_bypass_proxy_for_base_url`
- `safe_str_slice`

**验证：**

```bash
cargo check --manifest-path src-tauri/Cargo.toml
```

**提交：**

```bash
git add src-tauri/src/polish/http.rs src-tauri/src/polish/mod.rs
git commit -m "refactor(polish): extract HTTP utilities to http.rs"
```

---

### Task 4: 迁移 `sse.rs` —— SSE UTF-8 解码

**文件：**

- 修改 `src/polish/sse.rs`
- 修改 `src/polish/mod.rs`

**内容迁移：**

- `append_utf8_sse_chunk`
- `finish_utf8_sse_chunks`
- `drain_complete_utf8`

**验证：**

```bash
cargo test --manifest-path src-tauri/Cargo.toml polish::sse
```

（测试先随代码一起迁移，见 Task 9）

**提交：**

```bash
git add src-tauri/src/polish/sse.rs src-tauri/src/polish/mod.rs
git commit -m "refactor(polish): extract SSE utf-8 decoder to sse.rs"
```

---

### Task 5: 迁移 `thinking.rs` —— Thinking 控制策略

**文件：**

- 修改 `src/polish/thinking.rs`
- 修改 `src/polish/mod.rs`

**内容迁移：**

- `ThinkingControl` enum
- `apply_openai_compatible_thinking_control`
- `openai_compatible_thinking_control`
- `openai_compatible_thinking_control_for_base_url`
- `openai_chat_reasoning_effort`

**验证：**

```bash
cargo check --manifest-path src-tauri/Cargo.toml
```

**提交：**

```bash
git add src-tauri/src/polish/thinking.rs src-tauri/src/polish/mod.rs
git commit -m "refactor(polish): extract thinking control strategies to thinking.rs"
```

---

### Task 6: 迁移 `prompt_text.rs` —— 内置 Prompt 文本

**文件：**

- 修改 `src/polish/prompt_text.rs`
- 修改 `src/polish/mod.rs`

**内容迁移：**

- 原 `pub mod prompts { ... }` 内所有函数与常量：
  - `sanitize_for_xml_envelope`、`match_tag_at`
  - `user_prompt`、`polish_injection_defense`、`polish_context_instruction`
  - `qa_system_prompt`、`translate_system_prompt`、`translate_system_prompt_base`
  - `is_english_target`、`EN_TRANSLATE_SYSTEM_PROMPT`
  - `system_prompt`

**API 兼容：**
`mod.rs` 中声明 `pub mod prompts { pub use super::prompt_text::*; }`，保持 `crate::polish::prompts::user_prompt` 等路径。

**验证：**

```bash
cargo check --manifest-path src-tauri/Cargo.toml
```

**提交：**

```bash
git add src-tauri/src/polish/prompt_text.rs src-tauri/src/polish/mod.rs
git commit -m "refactor(polish): extract built-in prompt texts to prompt_text.rs"
```

---

### Task 7: 迁移 `prompt_assembly.rs` —— Prompt 组装

**文件：**

- 修改 `src/polish/prompt_assembly.rs`
- 修改 `src/polish/mod.rs`

**内容迁移：**

- `context_premise`
- `compose_polish_prompts`
- `assemble_polish_system_prompt`
- `compose_translate_prompts`
- `compose_qa_system_prompt`
- `build_hotword_block`
- `compose_system_prompt`
- `compose_hotword_block_preview`

**验证：**

```bash
cargo check --manifest-path src-tauri/Cargo.toml
```

**提交：**

```bash
git add src-tauri/src/polish/prompt_assembly.rs src-tauri/src/polish/mod.rs
git commit -m "refactor(polish): extract prompt assembly to prompt_assembly.rs"
```

---

### Task 8: 迁移 `output.rs` —— 响应清洗

**文件：**

- 修改 `src/polish/output.rs`
- 修改 `src/polish/mod.rs`

**内容迁移：**

- `extract_assistant_content`
- `clean_polish_output`
- `strip_thinking_blocks` 及 `find_think_open`/`find_think_close`/`parse_think_*`
- `strip_markdown_fence`
- `strip_leading_boilerplate`
- 常量 `LEADING_BOILERPLATE_PREFIXES`、`BOILERPLATE_END_CHARS`

**验证：**

```bash
cargo check --manifest-path src-tauri/Cargo.toml
```

**提交：**

```bash
git add src-tauri/src/polish/output.rs src-tauri/src/polish/mod.rs
git commit -m "refactor(polish): extract response cleanup to output.rs"
```

---

### Task 9: 迁移 `codex.rs` —— Codex 专属逻辑

**文件：**

- 修改 `src/polish/codex.rs`
- 修改 `src/polish/mod.rs`

**内容迁移：**

- `codex_responses_url`
- `default_codex_auth_path`
- `default_codex_home_dir`
- `non_empty_env_path`
- `normalize_codex_model`
- `codex_input_from_chat_messages`
- `handle_codex_sse_event`
- `extract_codex_text_delta`
- `extract_codex_response_text`
- `decode_jwt_payload`
- `decode_base64_url`
- `unix_now_secs`

**验证：**

```bash
cargo check --manifest-path src-tauri/Cargo.toml
```

**提交：**

```bash
git add src-tauri/src/polish/codex.rs src-tauri/src/polish/mod.rs
git commit -m "refactor(polish): extract Codex OAuth utilities to codex.rs"
```

---

### Task 10: 迁移 `providers.rs` —— Provider 实现

**文件：**

- 修改 `src/polish/providers.rs`
- 修改 `src/polish/mod.rs`
- 删除 `src-tauri/src/polish.rs`（在确认全部迁移完成后）

**内容迁移：**

- `ActiveLLMProvider` enum及 `impl`
- `OpenAICompatibleLLMProvider` struct 及 `impl`
- `CodexOAuthLLMProvider` struct 及 `impl`

**注意：**
Provider 方法依赖 `chat_body` 等内部方法，需要正确 `use` 各子模块的 `pub(crate)` 函数。

**验证：**

```bash
cargo check --manifest-path src-tauri/Cargo.toml
```

**提交：**

```bash
git add src-tauri/src/polish/providers.rs src-tauri/src/polish/mod.rs
git rm src-tauri/src/polish.rs
git commit -m "refactor(polish): extract LLM providers to providers.rs and remove monolith"
```

---

### Task 11: 迁移与补充测试

**策略：**
将原 `polish.rs` 末尾的 `#[cfg(test)] mod tests` 按职责拆分到对应子模块：

| 测试主题                        | 目标文件             |
| ------------------------------- | -------------------- |
| SSE 解码                        | `sse.rs`             |
| 流式传输（OpenAI / QA / Codex） | `providers.rs`       |
| 历史消息构造                    | `prompt_assembly.rs` |
| Prompt 文本/安全防御            | `prompt_text.rs`     |
| Prompt 组合                     | `prompt_assembly.rs` |
| 输出清洗                        | `output.rs`          |
| Thinking 控制                   | `thinking.rs`        |
| Codex 认证路径                  | `codex.rs`           |

**新增测试：**

- 为 `http::chat_completions_url`、`http::should_bypass_proxy_for_base_url` 增加单元测试。
- 为 `codex::normalize_codex_model`、`codex::decode_base64_url` 增加边界测试。

**验证：**

```bash
cargo test --manifest-path src-tauri/Cargo.toml polish
```

预期：所有原测试通过，新增测试通过。

**提交：**

```bash
git add src-tauri/src/polish/
git commit -m "test(polish): distribute tests across modules and add boundary cases"
```

---

### Task 12: 运行完整测试与质量检查

**验证命令：**

```bash
# Rust 单元/集成测试
cargo test --manifest-path src-tauri/Cargo.toml

# 前端测试（确保重构未影响前端）
npm run test

# 平台差异检查
npm run platform:compare
```

**质量标准：**

- `cargo test` 全部通过。
- 无新增编译警告（除非原已存在）。
- 公共 API 路径与调用方无需改动。

**提交：**

```bash
git add -A
git commit -m "chore(polish): verify modular refactor with full test suite"
```

---

## 风险与回滚

- **API 兼容性风险**：通过 `mod.rs` 的 `pub use` 与 `pub mod prompts` 完全保持原路径；迁移后立即运行 `cargo check` 可发现缺失导出。
- **行为变更风险**：本次重构仅做物理文件移动与内部 `use` 调整，不修改任何业务逻辑、判断条件或默认值。
- **回滚**：每个 Task 均有独立提交，任一阶段失败可 `git checkout HEAD~n` 回退。

## 成功标准

1. `src-tauri/src/polish.rs` 被删除，功能完整迁移到 `src/polish/*.rs`。
2. 所有 `cargo test` 通过。
3. `commands/mod.rs`、`coordinator.rs`、`llm_gemini.rs` 等调用方零改动。
4. 新增边界测试，整体覆盖率不低于重构前。
