# Progress

## 2026-10-13

- Critical Path architecture deepening Phase 1–5；Phase 6/8 YAGNI 跳过
- Review follow-ups：focus 轮询、assemble sanitize 所有权、听写 ensure_ready race、ASR arm 错误阶段、ensure_ready 合并 connect、规划文档归档保留
- Verified locally after follow-ups: `cargo check --lib`; assemble (2), build*direct_insert_parts (8), insert_target* (8) lib tests
- Unverified: Windows, desktop e2e, real providers, signed release

---

# 归档：T1–T9 进度与验证（2026-10-05）

## 2026-10-05

- T1 故障注入先复现旧实现损坏历史返回空列表；新封装阻止追加/删除/清空覆盖，保留旧文件、校验材料和失败暂存
- T2 覆盖成功 ZIP 回读、最终替换失败旧字节不变、暂存清理；macOS 打开的旧句柄仍读到旧文件；Windows 占用测试已写，未在本机执行
- T3 本机受控 HTTP 服务验证声明和 chunked 超限、脱敏错误、无 Key Whisper 和音频保留；日志捕获覆盖错误与幻觉文本，额外发现并删除 Volcengine 正常 JSON 正文日志
- T4 复用既有 patch/确认回执；Rapid 整组保存、失败重试、迟到回执与重启测试通过，单次插入在模板等待前冻结规则
- T5 双连接文件数据库 barrier 先固定悬空引用交错；生命周期保护后回归通过。清理失败持久重试、用户外部原文件保留与事务失败回滚已验证
- T6 元数据同一读事务，移动/删除/改名并发恰好一次；已捕获元数据的媒体在并发删除时保持可读，压缩前释放连接和生命周期保护
- T7 单 worker 数据库锁竞争探针：同步 362.80 ms，有界 blocking 6.88 ms；12 个竞争任务峰值 4 个，最大探针延迟 6.80 ms
- T8 复用 Tauri scope，限定获准路径，Range 每次 1 MiB、无 Range 64 MiB；4 GiB 稀疏视频、范围、授权、符号链接、HEAD 与长度测试通过。文件指纹流式读取
- T9 runner 核对 SHA/源码/产物，拒绝旧 skip-build，逐场景 report；脚本证据测试通过，桌面场景与真实发布验收清单写入 docs/testing/desktop-e2e.md

## 检查

- 前端：117 个文件、1272 项业务测试通过
- 脚本：13 项通过；runner 语法检查通过
- Rust：1109 项 lib 测试、33 项集成测试、1 项文档测试通过；原生凭据跨进程 1 项显式 ignored、4 个文档例子 ignored
- 修复过聚合检查发现的 Direct fixture 缺少原生偏好所有者；隔离初始化后 6 项 Direct 集成测试通过
- 最终 npm run check 全部通过；不带 tauri-test 的 macOS E2E Debug app 构建/打包通过（52.74 秒），显式 --no-sign，未启动应用。未控制桌面、未访问正式系统凭据、未请求真实提供商、未推送或发布

## 待执行原生验收

按用户要求全部后续执行：macOS/Windows 独占桌面、Rapid 与语音并发、流式取消、QA 取消后迟到、多格式剪贴板、输入法、WKWebView/WebView2 大视频播放与 seek、真实提供商、TSF、凭据跨进程及签名包。
