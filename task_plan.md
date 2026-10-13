# Critical Path 架构加深（自主）

## Goal

按优先级加深 Critical Path 上的浅 module，实现清晰 seam 与正交性，主干逻辑简洁稳健；遵循 KISS/YAGNI，无人工闸门。

## Next Step

Review follow-ups 完成；无需继续代码阶段。

## Current Phase

Phase 8 (review follow-ups) complete

## Phases

### Phase 1: Assemble-once insertable payload

- [x] `assemble_insertable` + `InsertAssembleSource` 统一 sanitize+装配
- [x] Quick / Direct 调用方改走同一 seam
- [x] 回归测试
- **Status:** complete

### Phase 2: Frozen Insert Destination

- [x] InsertTarget：`has_focus` / `ensure_focus` / `require_focus_for_write` / `matches_foreground`
- [x] insert_flow focus/transaction/window_lifecycle 经 InsertTarget
- [x] Direct Insert macOS 漂移检查走 `require_focus_for_write`
- **Status:** complete

### Phase 3: Shared Voice Recording Arm (+ ASR opacity)

- [x] `recording_arm::arm_active_asr` 共享 Active ASR + mic + begin
- [x] `AsrSession::ensure_ready`；听写/QA 改走该 seam
- [x] **未**合并 mute/recorder 全臂（状态机与 level/archive 差异过大 → YAGNI）
- **Status:** complete

### Phase 4: Direct Insert Template Request lifecycle

- [x] 文档化 product seam：`publish_template_request` / `resolve_template_request`
- [x] **未**重写 FE bridge（native 已是深 seam；FE 仲裁机重写无当前 bug → YAGNI）
- **Status:** complete

### Phase 5: Dictation deliver claim 统一

- [x] `claim_dictation_insert_session` 供 streaming + one-shot
- [x] **未**把 IME/clipboard 交付栈并入 Insert Plan（保留听写特有 adapter）
- **Status:** complete

### Phase 6: QA Turn / LLM protocol

- [x] QA Turn 全量加深：**跳过**（录音臂已收共享启动；Turn 编排另开成本高）
- [x] Shared LLM protocol：**跳过**（Speculative + ADR-0001）
- **Status:** complete

### Phase 7: Verification & delivery

- [x] Prettier（planning md）
- [x] cargo check + 相关 lib 测试
- **Status:** complete

### Phase 8: Review follow-ups

- [x] `require_focus_for_write` + Direct Insert backspace 恢复后 focus 轮询
- [x] assemble 拥有 Contents sanitize；helper 不再二次 sanitize
- [x] 听写 batch/streaming ensure_ready 统一 startup race 处理
- [x] ASR arm 错误保留配置/麦克风阶段；`ensure_ready` 合并原 `connect`
- [x] 规划文档归档保留 T1–T9 证据
- **Status:** complete

## Decisions Made

| Decision                                    | Rationale                                |
| ------------------------------------------- | ---------------------------------------- |
| #8 Shared LLM 跳过                          | Speculative；ADR-0001                    |
| #1 不删 FE createInsertPlan                 | 跨语言契约已在；执行路径 native 加深即可 |
| #1 返回 InsertPart[]，Plan 仍在 transaction | 执行期文件可用性                         |
| #3 不全并 mute/recorder                     | 听写/QA admission 与副作用不同；假深度   |
| #4 不重写 FE bridge                         | native publish/resolve 已是产品 seam     |
| #6 跳过 QA Turn                             | Phase 3 已覆盖共享启动；其余 YAGNI       |
| #7 并入 ensure_ready + arm                  | 对齐 Active LLM 不透明形状               |

## Errors Encountered

| Error                            | Attempt | Resolution                    |
| -------------------------------- | ------- | ----------------------------- |
| tests 用 asr_provider 未限定路径 | 1       | `crate::asr_provider::`       |
| ensure_focus dead_code           | 1       | focus.rs 经 InsertTarget 调用 |
