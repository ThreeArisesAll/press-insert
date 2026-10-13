# Findings — Critical Path architecture

## Implemented deepenings

1. **assemble_insertable** — Quick/Direct 共享 sanitize+parts 装配 seam（`InsertAssembleSource`）
2. **InsertTarget** — has_focus / ensure_focus / require_focus_for_write；insert_flow 经该 module
3. **recording_arm::arm_active_asr** + **AsrSession::ensure_ready** — 共享 ASR 启动臂与握手不透明
4. **Template Request** — 文档确认 publish/resolve 为产品 seam（未动 FE）
5. **claim_dictation_insert_session** — streaming/one-shot 认领点统一

## Explicitly not done (YAGNI)

- FE 删除 createInsertPlan 双实现（契约测试已覆盖）
- 听写 mute/recorder 与 QA 全臂合并
- FE Direct Insert template bridge 状态机折叠
- QA Turn 生命周期合并
- Active LLM ↔ AI Actions 协议共享（ADR-0001 / Speculative）
- 听写交付并入 Insert Plan / clipboard transaction

## ADR

- ADR-0001 保持；交付与录音加深未拉入 Active LLM
