# 当前任务清单

目标：清除当前已验证的构建维护缺陷，同时保持项目真实的 macOS/Windows 平台边界和全部原生检查。

完成规则：仅在对应验收标准全部满足后，将条目改为 `- [x] ~~任务~~`。不得删除条目或提前标记；全部完成时，本文件不得保留任何未勾选任务。

- [x] ~~**P0 — 修正 Rust CI 缓存的工作区边界**~~
  - 目标：让所有 Rust job 的缓存元数据命令在真实 Cargo 工作区 `src-tauri` 中执行
  - 上下文：成功运行 [31449446699](https://github.com/ThreeArisesAll/press-insert/actions/runs/31449446699) 的 Rust setup/post 步骤仍报告仓库根目录缺少 `Cargo.toml`；当前 Cargo workspace 实际位于 `src-tauri`
  - 边界：仅调整 `.github/workflows/ci.yml` 中既有 Rust toolchain/cache 配置；不得新增根 `Cargo.toml`、伪 Linux 桌面实现、放宽检查或关闭缓存
  - 验收：所有 `actions-rust-lang/setup-rust-toolchain` 调用（Rust quality、Rust tests、native、release）都显式使用 `src-tauri -> target`；YAML 可解析且 `git diff --check` 成功；获准推送后的终态 CI 日志不再出现缓存阶段的 `could not find Cargo.toml` 或 `cargo metadata` 失败

- [x] ~~**P1 — 消除 npm audit 的 high/critical 漏洞**~~
  - 目标：以最小依赖更新消除当前 `postcss` 与其传递依赖 `nanoid` 的高危审计结果
  - 上下文：当前锁定 `postcss@8.5.15`、`nanoid@3.3.12`，`npm audit --json` 报告 2 个 high、0 个 critical；两项均有兼容修复版本
  - 边界：只更新必要的 `package.json`/`package-lock.json`；不得运行或接受宽泛的依赖升级、主版本升级、功能代码改动或无关格式化
  - 验收：`npm ci` 成功；`npm audit --json` 的 high 与 critical 均为 0；依赖树至少解析到 `postcss > 8.5.22`、`nanoid >= 3.3.17`（若实时公告要求更高则采用最低安全版本）；现有 Quality 检查全部成功

- [x] ~~**P2 — 完成整体验证并取得远端终态证据**~~
  - 目标：证明 P0/P1 未破坏真实桌面平台边界，并让远端五项必需检查全部终态成功
  - 上下文：基线提交 `60f8516daca43ece4db7d99966505d23d413ce72` 已恢复 Quality、Rust format / Clippy、Rust tests、macOS native、Windows native；本轮不得回退该结果
  - 边界：先展示精确 diff 与本地验证结果，再请求用户明确授权暂存、提交和推送；未经授权不得执行这些操作；不得改版本号、创建 PR、扩展平台支持或处理上游 runner/action 的非阻塞警告
  - 验收：前端 Quality、Rust fmt、严格 Clippy、Rust tests、`npm run platform:compare` 均成功且无新增平台漂移；获授权后只提交本清单及直接相关文件并推送；新的 GitHub Actions 运行中 Quality、Rust format / Clippy、Rust tests、macOS native、Windows native 全部终态成功，且 Rust 缓存日志不再含 P0 所述错误
