# Findings

- 基于当前代码及 dirty 工作树复核；不使用 git log 推断范围
- useDataLoader、useLibraryRefresh、创建/复制后 getContents 都独立提交内容快照；ordinary edit/delete 无共享查询失效
- useContentDataStore 已有 Transfer 的期间删除/清库事实与 merge；复用其字段保留逻辑，保护原有行为
- useAiEngineConfig debounce 启动前就清 dirty，保存失败仅日志；native ai_config 已有串行保存与补偿
- StylePackStore 多个 mutator 先修改 live Vec 后落盘，remove_custom 还先清资产；须先修单 store 再补有限跨文件失败恢复
- 独立复核确认跨库复制 Promise.all 期间早返回库数组覆盖确认编辑/删除/创建/移动，已改为当前缓存并加入真实调用回归
- 原生容量限制可在编辑后淘汰行；仅保留发生变化的缺失行会产生虚假缓存，已追加因果确认读取与失败保留缓存回归
- 风格包前端也曾因通知更新 updatedAt/active/enabled 重置草稿；已集中 accepted/draft/query/save ACK，并加入明确保存与错误展示
- 原生 E2E Bundle 早于源码，须重新构建。Mac runner 占用系统桌面资源且不恢复用户剪贴板；需独占条件。Windows 或真实 Provider 本机无验收证据
- 字段值比较遗漏 A→B→A；共享读模型现记录查询与 Transfer 期间真实字段变化，确认缺失时只重置存在性基线，保留字段意图
- Transfer watermark 只能证明目标库缺失；不能误删后来已在第三个库确认存在的行
- 风格运行时快照和导出共用偏好提交 gate，避免消费暂存 pack 和导出时删除资产；托盘直接读 canonical default_mode
- 风格保存期间不能丢弃到旧 accepted 值；编辑器使用现有 Radix dialog 独立 dismiss layer，保存期暂停关闭/丢弃
- Transfer 再次出现的确认绑定 query start 的 transfer 身份及缺失快照，成功接受后发布；仅后于 native batch watermark 的缺失支持该存在性证明，显式删除仍优先
