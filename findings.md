# Findings — Critical Path architecture

## Implemented deepenings

1. **assemble_insertable** — Quick/Direct 共享 sanitize+parts 装配 seam（`InsertAssembleSource`）；Contents 路径 sanitize 也由 assemble 拥有
2. **InsertTarget** — has_focus / ensure_focus / require_focus_for_write（带 per-part 轮询）/ matches_foreground；insert_flow 经该 module
3. **recording_arm::arm_active_asr** + **AsrSession::ensure_ready** — 共享 ASR 启动臂与握手；错误串保留配置/麦克风阶段
4. **Template Request** — 文档确认 publish/resolve 为产品 seam（未动 FE）
5. **claim_dictation_insert_session** — streaming/one-shot 认领点统一；听写 ensure_ready 统一走 startup race 处理

## Review follow-ups (2026-10-13)

- macOS Direct Insert write gate 与 backspace 恢复后 focus 确认改为与 insert_flow 相同的 per-part 轮询预算
- `connect` 并入 `ensure_ready`（产品只暴露 ensure_ready）
- 规划文档保留下方 T1–T9 历史证据，不再覆盖

## Explicitly not done (YAGNI)

- FE 删除 createInsertPlan 双实现（契约测试已覆盖）
- 听写 mute/recorder 与 QA 全臂合并
- FE Direct Insert template bridge 状态机折叠
- QA Turn 生命周期合并
- Active LLM ↔ AI Actions 协议共享（ADR-0001 / Speculative）
- 听写交付并入 Insert Plan / clipboard transaction

## ADR

- ADR-0001 保持；交付与录音加深未拉入 Active LLM

---

# 归档：T1–T9 调查记录（2026-10-05）

- 起始工作区干净，当前版本 0.2.29。
- 历史先写正文再写 HMAC，HMAC 失败只记录警告；损坏读作空列表，下一次 append 会覆盖恢复材料。旧 key 异常还会重建并删除校验材料。
- ZIP 发布先删除目标再 rename，最终发布失败会丢失旧备份；临时名固定。
- 已有 tempfile 测试依赖可用于生产原子替换。官方 persist 契约保证覆盖原子可见性，但不自动同步文件和目录：<https://docs.rs/tempfile/latest/tempfile/struct.NamedTempFile.html#method.persist>。
- 原生 runner 已存在，要求独占桌面；既有文档明确 Rapid E2E 不证明语音、TSF、真实提供商或签名。
- 参考记忆中的偏好确认回执及测试隔离经验，所有实现以当前源码为准。

## T4–T8 的实际归属

- Rapid 已有偏好 patch、顺序提交、revision 回执和失效重读；规则收敛为一个 `rapidRules` patch，删除 useDesktopSettings 与 localStorage 的 Rapid 字段
- 媒体回收原来的引用检查和 unlink 之间可发布新引用；文件数据库、双连接和 barrier 先复现。生产锁顺序为媒体生命周期 → 连接池 → SQL，无同步锁跨 await；原始外部路径不回收。失败候选在数据库保存并在清理/启动时重试
- 多次 SQLite 查询不是自动同一 WAL 快照；导出一份读事务 metadata，归还连接后在媒体保护内收集字节，再解除保护压缩
- `run_storage_task` 限定 4 个已启动任务，permit 跟随 blocking closure；取消等待方不释放正在工作的 permit
- 本机单 worker 实测：文件数据库写锁等待的异步探针由同步执行 362.80 ms 降到有界 blocking 6.88 ms；12 个竞争任务最高 4 个，探针最大 6.80 ms。是受控测试，不代表生产全局性能
- Cargo.lock 的 Tauri 2.11.2 asset handler 有 scope、Range 限长，但无 Range read_to_end；保留最小授权有界 responder，超 64 MiB 无 Range 为 413。WKWebView/WebView2 是否都正常发出播放 Range 尚未验证

## T9 证据边界

用户明确要求“先完成代码和自动检查，原生验收保留待执行”。未驱动桌面、未访问正式凭据、未请求真实 ASR/LLM，也未发布签名包。runner 新增 build attestation 与逐场景报告；缺失/陈旧产物拒绝 skip-build。Windows TSF、真实提供商、跨进程凭据、签名包仍需独立记录。
