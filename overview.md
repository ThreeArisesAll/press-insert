# BugFix: 创建库时中文名称长度校验不一致

**日期**: 2026-05-30
**状态**: ✅ 已修复并验证

---

## TL;DR

前端 JS/HTML 按字符数计数，Rust 后端按字节数计数。中文 UTF-8 每字 3 字节，导致用户输入 34 个中文字符（前端显示 34/100 合法）被后端以 102 字节拒绝。

## 根因

| 层级 | 计数方式 | 100 个中文结果 |
|------|---------|---------------|
| 前端 `maxLength` + `.length` | 字符数 (UTF-16 code units) | 100 ✓ |
| Rust `.len()` | **字节数** (UTF-8) | 300 ✗ |

`MAX_LIBRARY_NAME = 100` 在前端是 100 字符，在后端是 100 字节 → 约 33 个中文字符。

## 修复内容

三处将 `String::len()` 改为 `.chars().count()`：

| 文件 | 行号 | 函数 | 说明 |
|------|------|------|------|
| `database/library_repository.rs` | 60 | `create_library` | 修复字节变字符 |
| `database/library_repository.rs` | 193 | `update_library` | 修复 + 新增校验（此前缺失） |
| `data_exchange/import/validate.rs` | 26 | `validate_payload` | 修复字节变字符 |

## 测试验证

- **新增测试**: 100 中文字符通过、101 中文字符拒绝 — 均通过
- **Rust 全量**: 6/6 `create_library` 测试 + 全部集成测试通过
- **前端全量**: 1737/1738 通过（1 个预存失败与本修复无关）

## 影响范围

仅影响使用中文（或 emoji 等多字节字符）作为库名的场景。纯英文名称行为不变。

## 全模块一致性审查

审查了所有 `MAX_*` 常量及其对应的 `String::len()` 用法，结论：**仅 `MAX_LIBRARY_NAME` 存在问题，其余全部安全**。

| 常量 | 后端方式 | 状态 |
|------|---------|------|
| `MAX_LIBRARY_NAME` | `chars().count()` | ✅ 已修复 |
| `MAX_TEXT_LENGTH` | `chars().count()` × 8 | ✅ 已一致 |
| `MAX_TAG_LENGTH` | `chars().count()` × 3 | ✅ 已一致 |
| `MAX_VARIABLE_NAME_LEN` | `len()` + ASCII 校验 | ✅ 安全 |
| `MAX_IMAGE/VIDEO/AUDIO_BYTES` | `len()` 字节数 | ✅ 正确 |
| `MAX_IMPORT/CLIPBOARD_*` | `len()` 字节/Vec | ✅ 正确 |
| `MAX_TAGS_PER/TOTAL_*` | `len()` Vec 长度 | ✅ 正确 |
| `PI_TRIGGER_MAX_BUFFER` | `len()` 字节截断 | ⚠️ 仅 ASCII 无影响 |
