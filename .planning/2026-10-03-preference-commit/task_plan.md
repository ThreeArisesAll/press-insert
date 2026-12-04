# 偏好提交归属实施

## Scope

- 实施已推荐的第一主线；内容刷新与 AI Actions 留作独立后续
- 保留当前业务、平台约束、Provider 凭据补偿、热键校验与风格包规则
- 不提交、不推送、不变更版本；无桌面会话占用

## Phases

1. 当前 writers/consumers 与锁顺序核对（complete）
2. Typed scoped edits + 原生统一提交 + 所有原生 writers 接入（complete）
3. 前端明确 patch 与 accepted state 确认、删旧命令、canonical LLM read（complete）
4. 跨 writer/失败/通知回归、完整本地检查、独立只读复核（complete）

## Result

第一主线完成。运行期偏好均通过同一 commit；全量和专用热键 setters 已移除。
README / CONTEXT 已更新；工作区保留变更，无提交、推送或版本变更。
既有风格包与偏好分文件存储不是跨文件事务；未扩大为通用事务设计。
桌面、Windows 原生行为、真实 Provider 和签名发布不在本轮已验证范围。

## Decisions

- 不保留全量 set_settings 与专用热键 setter；现有校验留在共同提交中
- 原生 mutation 锁独立于内存 state 锁，避免 runtime 查询自身时递归锁
- 涉及提交的 command 与托盘事件用 worker，避免主线程等待 mutation 锁与主线程热键注册回调互锁
- 前端事件作失效通知，串行 getSettings；原生 accepted 回执与查询用运行期 revision 防止逆序；pending edits 仅作乐观 overlay
- 托盘编辑由单 worker 顺序执行；无偏好变化的 style edits 不扩大 preferences/vault 写入失败面
- nullable limits 区分 absent 与 null；语言 family 定点编辑

## Validation

跨入口保留无关字段、保存失败可见、热键注册失败恢复、Provider 补偿、最新事件/确认、rapid edits 顺序；API 分层、平台契约、typecheck、frontend/Rust tests、build、format、diff check
