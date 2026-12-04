# Remaining architecture work

## Scope

- 完成内容查询接受归属、AI Actions 保存确认，以及偏好主线遗留的风格写失败处理
- 保留已实施偏好提交、既有 Transfer merge、Insert Session 与 Provider 契约
- 不提交、推送、改版本或写用户凭据

## Phases

1. 当前查询/配置/风格失败路径和原生验收条件（complete）
2. 统一内容查询提交，覆盖交错读取/编辑/删除/移动（complete）
3. AI Actions 保留未确认草稿、顺序保存、错误与重试（complete）
4. 风格 candidate persist/commit 与领域限定补偿（complete）
5. 完整本地检查、独立复核、原生验收构建准备（complete；桌面运行条件尚未满足）

## Decisions

- 内容读模型使用共享请求身份和查询期间的变更事实；调用方不再直接提交 IPC 快照
- AI 配置继续用现有 native 保存锁与补偿，前端仅管理真实保存生命周期
- 不引入通用状态/事务框架，不将 Windows 或真实 Provider 验收等同于本机测试
- 对有期间变更但原生返回缺失的行，先确认读再接受容量淘汰，避免把 payload edit 当作存在性证据
- 确认读取只重置存在性基线；待提交 placement 与字段返回原值的事实保持到当前 query/Transfer 结束
- Transfer 的较新存在性确认由查询开始时的缺失观测及操作身份约束，原生 batch watermark 证明先后关系，显式删除优先
- 跨库复制的重排从等待结束时当前 read model 读取，避免保留早返回的数组
- 桌面 E2E 独占会话条件已异步询问；未获得条件前不操作键盘、输入法、焦点和剪贴板
- Tauri 打包与 Cargo integration tests 必须串行，打包会重命名共同 target/debug 二进制
