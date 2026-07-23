---
alwaysApply: true
scene: git_message
---

## Header 行

格式：`type(scope): description`

- **type**（必填）：小写，取值限定为 `feat` | `fix` | `docs` | `refactor` | `test` | `chore` | `style`
- **scope**（建议填写）：小写，用括号包裹，标识本次变更涉及的模块/功能区域（如 `template`、`clipboard`、`content`、`database`、`window`）。当变更跨多个模块且无法归一时，省略 scope（即 `type: description`）
- **description**：祈使句语气动词开头（如 preserve、add、remove、update），**小写首字母**，**不以句号结尾**，描述变更的效果/结果而非实现细节，力求一行内概括

## Body 正文

- Header 行后空一行，再写 body
- 使用 `-` 开头的 bullet 列表，逐条列出本次提交包含的具体变更
- 每条 bullet 以**祈使句动词开头**（如 Remove、Move、Simplify、Add、Replace、Update），与 header description 语气一致
- 每条 bullet 描述一个**具体、可追溯**的变更点，可附带简短的「原因/目的」说明（如 `to match backend render_text behavior`）
- bullet **大写首字母**，**不以句号结尾**
- 全文使用**英文**

## Footer

- **不写 footer**

## 示例

```
fix(template): preserve whitespace in variable values and improve dialog positioning

- Remove trim() from variable value processing to match backend render_text behavior
- Move dialog window show() call before repositioning check to ensure proper display
- Simplify dialog positioning logic by removing redundant show() calls
- Maintain focus handling only when repositioning occurs successfully
```
