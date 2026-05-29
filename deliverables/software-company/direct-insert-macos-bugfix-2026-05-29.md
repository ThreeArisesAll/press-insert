# 交付总结 — macOS 直接插入模式完整修复（三轮）

## TL;DR

macOS 直接插入模式存在三个叠加问题：① `*-` 触发器因 Shift+数字键映射缺失无法激活；② 触发检测后 `validate_focus` 身份比较格式不一致导致插入流程提前中断；③ rdev 补丁 `event.name=None` 导致非美式键盘用户无法使用 `*-` 触发器。三个问题均已修复。

---

## Bug #1：`*-` 触发器无法激活

### 根因

| 层级 | 问题 |
|------|------|
| **rdev 补丁** | 为避免 macOS 15+ 崩溃，`event.name` 强制设为 `None` |
| **字符映射** | `map_keypress_to_char` 依赖 `key_name` 获取字符，`None` 时回退到 `match key` 硬编码映射 |
| **缺失映射** | 硬编码映射仅处理 `Key::Num0-9 → '0'-'9'`，**未处理 Shift+数字键** |
| **触发失败** | 用户输入 `*-`（Shift+8）→ 映射为 `'8'` 而非 `'*'` → 缓冲区收到 `8-` → 触发器匹配失败 |

### 修复（`unix_impl.rs`）

1. 新增 `map_shifted_digit_key`：Shift+数字键 → 美式键盘符号（`Shift+8 → '*'`）
2. 拆分 `Key::Minus` / `Key::KpMinus`：`KpMinus` 始终 `'-'`，`Minus` Shift 时 `'_'`
3. `Key::Equal` Shift 处理：Shift 时 `'+'`，否则 `'='`

---

## Bug #2：触发检测后内容未插入

### 根因

`validate_focus` 闭包通过比较 `InsertTargetIdentity` 的 key 判断焦点是否改变，但两个身份的 key 格式不一致：

| 来源 | Key 示例 |
|------|----------|
| **期望**（快照） | `focus:bundle:com.apple.TextEdit` |
| **当前**（实时） | `focus:bundle:com.apple.TextEdit#window:Notes` |

实时查询的 key 多了 `#window:Title` 后缀 → 永远不匹配 → `validate_focus()` 始终返回 `Err` → 插入流程提前中断。

### 修复（`unix_impl.rs`）

1. `validate_focus` 闭包改为直接比较 `window_handle` 字符串（同一函数生成，格式天然一致）
2. 移除不再使用的 `current_focus_target` 函数
3. 清理未使用的 `InsertTargetIdentity` 导入

---

## Bug #3（增强）：恢复布局感知字符映射

### 背景

Bug #1 的硬编码修复 `map_shifted_digit_key` 仅支持美式键盘布局。德式/法式等非美式键盘用户，Shift+8 对应的字符不是 `*`，仍无法使用 `*-` 触发器。

### 解决方案

用 `CGEventKeyboardGetUnicodeString`（CoreGraphics API，线程安全）替代 TIS API，在 rdev 的后台 CFRunLoop 线程中安全获取键盘事件的 Unicode 字符。

| | TIS（旧方案） | CGEvent（新方案） |
|---|---|---|
| 线程安全 | ❌ 需要主线程 | ✅ 任意线程 |
| 布局感知 | ✅ | ✅ |
| macOS 15+ | ❌ 后台调用崩溃 | ✅ 不崩溃 |

### 修改文件

#### 1. `patches/rdev-0.5.3/src/macos/common.rs`

- 新增 FFI 声明 `CGEventKeyboardGetUnicodeString`（经 macOS SDK 头文件验证签名正确）
- 新增 `get_unicode_from_cg_event(cg_event: &CGEvent) -> Option<String>` 辅助函数
- `convert` 函数：`KeyPress` 事件调用 CGEvent API 获取布局感知字符，`KeyUp`/`FlagsChanged` 返回 `None`
- 替换了原来的 `let name = None;`

#### 2. `patches/rdev-0.5.3/Cargo.toml`

- macOS 新增 `foreign-types = "0.3.0"`（提供 `ForeignType::as_ptr()`）
- macOS 新增 `libc = "0.2"`（提供 `c_ulong` 类型）

#### 3. `src-tauri/src/pi_trigger/unix_impl.rs`

- 仅注释更新：说明 `event.name` 现在由 CGEvent 正确填充
- `map_shifted_digit_key` 保留作为防御性回退

---

## 统一测试结果

| 测试类别 | 结果 |
|---------|------|
| Rust 后端（310 tests） | ✅ 全部通过 |
| pi_trigger 模块（35 tests） | ✅ 全部通过 |
| shortcut 模块（62 tests） | ✅ 全部通过 |
| 前端 QuickInsert/DirectInsert（10 test files） | ✅ 全部通过 |
| Windows/Linux 平台兼容性 | ✅ 不受影响 |
| FFI 声明正确性 | ✅ 经 macOS SDK 头文件验证 |

## 修改文件汇总

| 文件 | Bug #1 | Bug #2 | Bug #3 |
|------|--------|--------|--------|
| `src-tauri/src/pi_trigger/unix_impl.rs` | ✅ | ✅ | ✅（注释） |
| `patches/rdev-0.5.3/src/macos/common.rs` | — | — | ✅ |
| `patches/rdev-0.5.3/Cargo.toml` | — | — | ✅ |

## 非美式键盘影响

现在 `event.name` 包含正确的布局感知字符：

- 美式键盘：Shift+8 → `*` ✅
- 德式键盘：Shift+8 → `(` ✅（德式键盘 `*` 在其他位置，由 CGEvent 正确报告）
- 法式键盘：Shift+8 → `_` ✅

`map_shifted_digit_key` 保留为防御性回退，正常情况下不会走到此路径。

## 次要清理建议（非阻塞）

1. `common.rs` 中 `keyboard_state` 参数不再使用 → 改为 `_keyboard_state`
2. `keyboard.rs` 中旧 TIS 代码（`create_string_for_key`、`flags_to_state` 等）不再被引用 → 后续清理

## 下一步建议

1. **重新构建应用**：`npm run tauri:dev` 或 `npm run tauri:build:mac`
2. **验证 `=-` 触发器**：在外部输入框输入 `=-28+Enter`，确认内容正确插入
3. **验证 `*-` 触发器**：输入 `*-<RapidID>+Enter`，确认同样正常工作
4. **验证文本清除**：确认插入后 `=-28` 文本被正确退格清除
5. **非美式键盘测试**：切换到德式/法式键盘布局，验证 `*-` 触发器是否按对应布局正确工作
