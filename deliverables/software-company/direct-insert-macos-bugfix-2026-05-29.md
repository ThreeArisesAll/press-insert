# 交付总结 — macOS 直接插入模式 Bug 修复（两轮）

## TL;DR

macOS 直接插入模式存在两个叠加 Bug：① `*-` 触发器因 Shift+数字键映射缺失无法激活；② 触发检测后 `validate_focus` 身份比较格式不一致导致插入流程提前中断。两个问题均已修复。

---

## Bug #1：`*-` 触发器无法激活

### 根因

| 层级 | 问题 |
|------|------|
| **rdev 补丁** | 为避免 macOS 15+ 崩溃，`patches/rdev-0.5.3/src/macos/common.rs:143` 将 `event.name` 强制设为 `None` |
| **字符映射** | `map_keypress_to_char` 依赖 `key_name` 获取字符，`None` 时回退到 `match key` 硬编码映射 |
| **缺失映射** | 硬编码映射仅处理 `Key::Num0-9 → '0'-'9'`，**未处理 Shift+数字键** |
| **触发失败** | 用户输入 `*-`（Shift+8）→ 映射为 `'8'` 而非 `'*'` → 缓冲区收到 `8-` → 触发器匹配失败 |

### 修复（`unix_impl.rs` 第 505-574 行）

1. **新增 `map_shifted_digit_key`**：Shift+数字键 → 美式键盘符号（`Shift+8 → '*'`）
2. **拆分 `Key::Minus` / `Key::KpMinus`**：`KpMinus` 始终 `'-'`，`Minus` Shift 时 `'_'`
3. **`Key::Equal` Shift 处理**：Shift 时 `'+'`，否则 `'='`

---

## Bug #2：触发检测后内容未插入

### 根因

`process_trigger_job` 中 `validate_focus` 闭包通过比较 `InsertTargetIdentity` 的 key 判断焦点是否改变，但**两个身份的 key 格式不一致**：

| 来源 | 生成方式 | Key 示例 |
|------|----------|----------|
| **期望**（快照） | `derive_direct_insert_target` | `focus:bundle:com.apple.TextEdit` |
| **当前**（实时） | `current_focus_target` → `derive_focus_target` | `focus:bundle:com.apple.TextEdit#window:Notes` |

实时查询的 key 多了 `#window:Title` 后缀 → 两者永远不匹配 → `validate_focus()` 始终返回 `Err` → `execute_trigger_job` 提前返回 → 退格和粘贴从未执行。

**症状**：Enter 被消费（触发器检测正确），但内容未插入、`=-28` 文本未清除。

### 修复（`unix_impl.rs`）

1. **`validate_focus` 闭包**：改为直接比较 `window_handle` 字符串（两者都由 `build_macos_application_handle` 生成，格式一致），绕过 `InsertTargetIdentity` 格式不一致问题
2. **移除**不再使用的 `current_focus_target` 函数
3. **清理**未使用的 `InsertTargetIdentity` 导入

---

## 统一测试结果

| 测试类别 | 结果 |
|---------|------|
| Rust 后端（310 tests） | ✅ 全部通过 |
| Insert 相关（45 tests） | ✅ 全部通过 |
| 前端 QuickInsert/DirectInsert（10 test files） | ✅ 全部通过 |
| Windows 平台兼容性 | ✅ 不受影响（修复仅在 unix_impl.rs） |

## 修改文件

| 文件 | Bug #1 | Bug #2 |
|------|--------|--------|
| `src-tauri/src/pi_trigger/unix_impl.rs` | ✅ | ✅ |

**唯一修改文件**，两个 Bug 的修复都在同一个文件中。

## 已知限制

- Shift+数字键映射基于**美式键盘布局**，非美式布局用户优先使用 `=-` 触发器
- 未来可用 `CGEventKeyboardGetUnicodeString`（CoreGraphics，线程安全）替代 TIS API 恢复布局感知

## 下一步建议

1. **重新构建应用**：`npm run tauri:dev` 或 `npm run tauri:build:mac`
2. **验证 `=-` 触发器**：在外部输入框输入 `=-28+Enter`，确认内容正确插入
3. **验证 `*-` 触发器**：输入 `*-<RapidID>+Enter`，确认同样正常工作
4. **验证文本清除**：确认插入后 `=-28` 文本被正确退格清除
5. **非美式键盘**：如使用非美式键盘布局，优先使用 `=-` 触发器
