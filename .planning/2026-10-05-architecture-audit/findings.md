# Findings

- 基线 HEAD：5348fe7b120996319ada2c3b475392f825c1e76d；初始 git status 干净。
- React 多 WebView + Tauri Rust 桌面单体；SQLite 内容库，语音配置/历史独立持久化。
- CONTEXT.md 已明确 Insert Session、Insert Target、Preference Edit 等所有权，需从实现验证，不重复历史已修复问题。
- 当前不存在 .github 目录；后续检查实际交付入口。

- 已确认待复核：history.json 与 HMAC 分两次发布，sidecar 写失败被吞；校验失败返回空集合，后续 append 可覆盖原历史。
- 导出当前逐库重新借连接，未持有共同读取快照；最终覆盖先删除旧 ZIP 再 rename。
- ASR Whisper 正式路径读取无界 body，HTTP 失败把正文拼入错误；asr_provider 的 finalize 错误会记录日志。LLM 路径已有有界读取与正文省略能力可参考。
- database async 命令仍同步借 r2d2/运行 rusqlite；导入导出在 async 内同步解析/压缩。部分其他入口已采用 spawn_blocking。
- 媒体删除查询引用与文件删除间没有共同写入锁，需评估数据库连接池引入的并发窗口。

- Rapid 拼接规则：UI localStorage/Zustand 为一份，两个 useEffect 各自异步写 SQLite 为另一份；Direct Insert 独立读取两键且读失败默认化。与偏好集中提交的范围不同，存在保存失败/部分更新导致路径不一致。
- pi-media：无 Range 且大于 64MiB 时返回 1MiB 正文但 Content-Length 为完整文件长度；Range bytes=0- 时直接按全文件长度分配 Vec。路径来自 URL，未用 UriSchemeContext 或数据库引用授权。
- 已核对依赖 Tauri 2.x 源码：asset protocol 有范围检查、Range 限长及动态 allow_file；不能把支持外部文件等同于必须自建无范围文件协议。
- GitHub/官方参考：Espanso 剪贴板与按键输入分流；Tauri asset scope/range；Tokio spawn_blocking；tempfile 原子 persist（不含 fsync）；SQLite WAL 读事务快照。无需引入通用工作流框架或新的数据库。
- 当前代码未包含 .github workflow；TODO 的 CI 完成记录与本地可执行交付配置不能混为一谈。历史 native-voice-acceptance 是旧 SHA、受控本机服务，不能替代本次桌面验收。
