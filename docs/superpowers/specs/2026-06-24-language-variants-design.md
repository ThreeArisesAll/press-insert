# 语言变体功能设计文档

**日期**: 2026-06-24
**状态**: 待审核

## 背景与目标

当前 Output Language 设置存在语义混乱：

1. 既是"语言偏好"（说中文出英文），又承担了"中文字形偏好"（简/繁）
2. 单选项设计不支持多语言用户：选了"英语"后，说中文也会被强制输出成英语
3. 缺少对地域变体的支持（美式/英式英语、大陆/港台中文、西班牙/墨西哥西语等）

本改造参考 Typeless 的语言变体功能，实现职责分离：

- **润色/问答模式**：保持原语言，只规范地域变体（拼写、用词、字形）
- **跨语言翻译**：统一由翻译模式（Shift 键触发）处理

## 数据模型

### 变体定义

支持变体的语言及对应选项：

| 语言      | 变体 Key | 显示名称                 | 默认值 |
| --------- | -------- | ------------------------ | ------ |
| English   | `en-US`  | English (United States)  | ✅     |
| English   | `en-GB`  | English (United Kingdom) |        |
| English   | `en-AU`  | English (Australia)      |        |
| English   | `en-CA`  | English (Canada)         |        |
| 简体中文  | `zh-CN`  | 简体中文（中国大陆）     | ✅     |
| 繁体中文  | `zh-HK`  | 繁体中文（香港）         |        |
| 繁体中文  | `zh-TW`  | 繁体中文（台湾）         |        |
| Español   | `es-ES`  | Español (España)         | ✅     |
| Español   | `es-MX`  | Español (México)         |        |
| Español   | `es-US`  | Español (Estados Unidos) |        |
| Français  | `fr-FR`  | Français (France)        | ✅     |
| Français  | `fr-CA`  | Français (Canada)        |        |
| Português | `pt-PT`  | Português (Portugal)     | ✅     |
| Português | `pt-BR`  | Português (Brasil)       |        |

不支持变体的语言（日本語、한국어、Deutsch、Italiano、Tiếng Việt、Русский、العربية、हिन्दी、ไทย）不需要变体配置。

### UserPreferences 变更

**移除字段**：

- `chineseScriptPreference: ChineseScriptPreference`（被变体设置吸收）
- `outputLanguagePreference: OutputLanguagePreference`
- `outputLanguageFollowSystem: boolean`（替换为新字段）

**新增字段**：

```typescript
languageVariants: Record<string, string>;
// Key: SUPPORTED_LANGUAGES 中的语言名（如 "English"、"简体中文"、"繁体中文"）
// Value: 变体 key（如 "en-US"、"zh-CN"、"zh-TW"）
// 始终包含所有支持变体的语言的配置（共6个key）

languageVariantsFollowSystem: boolean;
// 是否跟随应用 UI 语言自动推导变体（默认 true）
```

**默认值**：

```json
{
  "languageVariants": {
    "English": "en-US",
    "简体中文": "zh-CN",
    "繁体中文": "zh-TW",
    "Español": "es-ES",
    "Français": "fr-FR",
    "Português": "pt-PT"
  }
}
```

### 跟随系统逻辑

"跟随系统"行为改为：根据当前应用 UI 语言自动推导默认变体：

- UI 为 `zh-CN` → `简体中文: "zh-CN"`，`繁体中文: "zh-TW"`，其他保持默认
- UI 为 `zh-TW` → `简体中文: "zh-CN"`, `繁体中文: "zh-TW"`
- UI 为 `en` → `English: "en-US"`
- UI 为 `ja`/`ko` → 所有变体保持默认值

`languageVariantsFollowSystem: boolean` 字段持久化存储（默认 `true`）。当用户手动修改任意一个变体时，自动置为 `false`。开启时，前端从 UI 语言推导默认值，不依赖存储的 variants 中对应语言的具体值（但仍存储完整 variants 以保证关闭时恢复）。

### 配置迁移

旧配置 → 新配置映射：

| 旧 `outputLanguagePreference` | 新 `languageVariants`                          |
| ----------------------------- | ---------------------------------------------- |
| `zhCn`                        | `{ "简体中文": "zh-CN", "繁体中文": "zh-CN" }` |
| `zhTw`                        | `{ "简体中文": "zh-CN", "繁体中文": "zh-TW" }` |
| `en`                          | `{ "English": "en-US" }`                       |
| `ja` / `ko`                   | 保持默认                                       |
| `auto`                        | 根据旧 `chineseScriptPreference` + UI 语言推导 |

迁移逻辑在 Rust 反序列化时处理（参考现有 `streamingInsertDefaultMigrated` 模式）。

## Prompt 组装变更

### context_premise 调整

修改 [context_premise()](file:///Users/threeaa/Dev/press-insert/src-tauri/src/polish/prompt_assembly.rs#L28-L98)：

1. **移除** `output_language_preference` 参数和对应的 "最终输出语言偏好" 段
2. **移除** `chinese_script_preference` 参数
3. **新增** `language_variants: &HashMap<String, String>` 参数
4. **新增** 变体制导段，示例：
   - `en-US`: "English spelling and vocabulary: use American English conventions (e.g., color, organize, elevator)."
   - `en-GB`: "English spelling and vocabulary: use British English conventions (e.g., colour, organise, lift)."
   - `zh-CN`: "中文输出偏好：简体中文（中国大陆规范字形）。若最终输出包含中文，请统一使用简体字形。"
   - `zh-TW`: "中文输出偏好：繁体中文（台湾规范用字）。若最终输出包含中文，请统一使用繁體字。"
   - `zh-HK`: "中文输出偏好：繁体中文（香港规范用字）。若最终输出包含中文，请统一使用繁體字（香港慣用語）。"
   - `es-ES` / `es-MX` / `es-US`: 类似西班牙语地域变体说明
   - `fr-FR` / `fr-CA`: 法语地域变体说明
   - `pt-PT` / `pt-BR`: 葡萄牙语地域变体说明

5. **保留** "用户的惯用语言" 段（workingLanguages）不变
6. **保留** "当前前台应用" 段不变
7. 翻译路径 `compose_translate_prompts`：不传变体信息（翻译目标语言已明确输出语言），内部传空 HashMap 给 `context_premise`

### compose_polish_prompts / compose_qa_system_prompt

- 签名更新：移除旧的 `output_language_preference` / `chinese_script_preference` 参数，新增 `language_variants: &HashMap<String, String>` 参数
- 组装时，从 language_variants 中提取当前 workingLanguages 相关的变体制导语句注入 prompt

## 前端 UI 变更

### 组件替换

[OutputLanguage.tsx](file:///Users/threeaa/Dev/press-insert/src/components/modals/settings/components/OutputLanguage.tsx) 重写为 Typeless 风格：

```
┌───────────────────────────────────────────────────────┐
│ 语言变体                                              │
│ 选择您在听写中使用的每种语言的首选变体（例如，...     │
├───────────────────────────────────────────────────────┤
│ English                 English (United States)  ▼   │
│ 简体中文                简体中文（中国大陆）      ▼   │
│ 繁体中文                繁體中文（台灣）          ▼   │
│ Español                 Español (España)         ▼   │
│ Français                Français (France)        ▼   │
│ Português               Português (Portugal)     ▼   │
└───────────────────────────────────────────────────────┘
```

（每行是否显示取决于 workingLanguages 中是否勾选了该语言）

**交互规则**：

1. 只显示在 `workingLanguages` 中选中且支持变体的语言（简体中文、繁体中文在 workingLanguages 中是独立选项，各自独立显示一行）
2. 每行左侧是语言名（如 English、简体中文、Español），右侧是下拉选择器
3. 如果 `workingLanguages` 中没有选中任何支持变体的语言，显示提示："在「工作语言」中选择 English、简体中文、繁體中文、Español、Français 或 Português 以配置变体"
4. "跟随系统" 作为开关/按钮存在（放在卡片顶部或底部），开启时所有变体弱化为系统推导值且下拉框 disabled；用户手动改任何一个变体后自动关闭跟随系统
5. UI 语言跟随系统自动切换显示文本（参考现有 i18n 机制），变体下拉选项的显示名称使用对应语言的 native name

### i18n 新增 key

```typescript
// en.ts
"settings.languageVariants": {
  "title": "Language Variants",
  "desc": "Choose your preferred variant for each language you use in dictation (e.g., American or British English) for the best experience.",
  "followSystem": "Follow system",
  "noVariantLanguages": "Select English, Chinese, Spanish, French, or Portuguese in Working Languages to configure variants.",
  "otherLanguages": "What about other languages?",
  "otherLanguagesDesc": "Languages without regional variants (Japanese, Korean, German, etc.) don't need configuration—output follows standard conventions."
}
```

各语言（zh-CN/zh-TW/ja/ko）同步翻译。

## 后端 Rust 变更清单

1. **[types/polish.rs](file:///Users/threeaa/Dev/press-insert/src-tauri/src/types/polish.rs)**：
   - 移除 `ChineseScriptPreference` 枚举
   - 移除 `OutputLanguagePreference` 枚举
   - 新增 `SUPPORTED_LANGUAGE_VARIANTS` 常量映射

2. **[types/user_preferences.rs](file:///Users/threeaa/Dev/press-insert/src-tauri/src/types/user_preferences.rs)**：
   - 替换字段，新增迁移逻辑
   - 更新 Default 实现

3. **[types/mod.rs](file:///Users/threeaa/Dev/press-insert/src-tauri/src/types/mod.rs)**：
   - 更新 pub use 导出

4. **[polish/prompt_assembly.rs](file:///Users/threeaa/Dev/press-insert/src-tauri/src/polish/prompt_assembly.rs)**：
   - 重写 `context_premise()` 函数签名和逻辑
   - 更新所有调用方

5. **[polish/mod.rs](file:///Users/threeaa/Dev/press-insert/src-tauri/src/polish/mod.rs)**、**[polish/providers.rs](file:///Users/threeaa/Dev/press-insert/src-tauri/src/polish/providers.rs)**、**[coordinator/](file:///Users/threeaa/Dev/press-insert/src-tauri/src/coordinator/) 下各文件**：
   - 更新参数传递

6. **测试**：更新所有引用旧枚举的测试用例

## 前端变更清单

1. **[lib/types.ts](file:///Users/threeaa/Dev/press-insert/src/lib/types.ts)**：更新 UserPreferences 类型
2. **[lib/ipc.ts](file:///Users/threeaa/Dev/press-insert/src/lib/ipc.ts)**：更新默认值
3. **[i18n/I18nProvider.tsx](file:///Users/threeaa/Dev/press-insert/src/i18n/I18nProvider.tsx)**：移除 `outputPrefsForLocale()`、`resolvedLocaleFromI18n()` 等旧逻辑，新增 `defaultVariantsForLocale()`
4. **[components/modals/settings/components/OutputLanguage.tsx](file:///Users/threeaa/Dev/press-insert/src/components/modals/settings/components/OutputLanguage.tsx)**：重命名为 `LanguageVariants.tsx` 并重写 UI
5. **设置入口文件**（引用 OutputLanguage 的地方）：更新组件引用
6. **[state/HotkeySettingsContext.tsx](file:///Users/threeaa/Dev/press-insert/src/state/HotkeySettingsContext.tsx)**：更新 followSystem 逻辑
7. **i18n 文件**：新增 key（en/zh-CN/zh-TW/ja/ko）
8. **测试文件**：更新测试用例

## 影响范围确认

- ✅ 润色模式 prompt：更新
- ✅ QA 问答模式 prompt：更新
- ✅ 翻译模式 prompt：无变化（不传变体，目标语言已明确）
- ✅ Style Pack 预览（[assemble_polish_system_prompt](file:///Users/threeaa/Dev/press-insert/src-tauri/src/polish/prompt_assembly.rs#L140-L184)）：更新
- ⚠️ 前端 Settings 预览：需确保 context_premise 段正确显示变体信息

## 不做的事（YAGNI）

1. 不支持用户自定义变体（只有预设的 14 个选项）
2. 不给日语、韩语、德语等没有显著地域差异的语言加变体
3. 不做自动语言检测后的变体推断（完全由用户配置的 workingLanguages + variants 决定）
4. 翻译模式不使用 variants 配置（翻译目标语言本身就是明确的语言/变体）
