# 语言变体功能设计文档

## 背景与目标

当前 Output Language 设置存在语义混乱：

1. 既是"语言偏好"（说中文出英文），又承担了"中文字形偏好"（简/繁）
2. 单选项设计不支持多语言用户：选了"英语"后，说中文也会被强制输出成英语
3. 缺少对地域变体的支持（美式/英式英语、大陆/港台中文、西班牙/墨西哥西语等）

本改造参考 Typeless 的语言变体功能，实现职责分离：

- **润色/问答模式**：保持原语言，只规范地域变体（拼写、用词、字形）
- **跨语言翻译**：统一由翻译模式（Shift 键触发）处理

## 核心设计决策

| 决策           | 选择                                                                                                                             | 理由                                         |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| 变体匹配方式   | 始终注入所有选中 workingLanguage 的变体指导                                                                                      | 无需语言检测能力，不依赖 ASR 返回语言信号    |
| OpenCC 后处理  | 保留，从变体 key 推导配置                                                                                                        | 保持确定性字形保证，不降级为纯 prompt 软提示 |
| 向后兼容       | 零兼容，旧字段直接删除                                                                                                           | 简化实现，不做迁移                           |
| 变体定义数据源 | Rust 后端集中维护（变体定义与指导文本均在 `src-tauri/src/types/polish.rs`，key 一致性由同文件维护保证），通过 Tauri command 暴露 | 避免前后端重复维护                           |

---

## 数据模型

### workingLanguages 现状（不改动）

`workingLanguages` 保持现有结构不变，"简体中文"和"繁体中文"仍为两个独立选项：

```typescript
// src/lib/types.ts — 不改动
export const SUPPORTED_LANGUAGES: readonly string[] = [
  "English",
  "한국어",
  "日本語",
  "简体中文",
  "繁体中文",
  "Deutsch",
  "Español",
  "Français",
  "Italiano",
  "Português",
  "Tiếng Việt",
  "Русский",
  "العربية",
  "हिन्दी",
  "ไทย",
] as const;
```

```rust
// src-tauri/src/types/user_preferences.rs — 不改动
fn default_working_languages() -> Vec<String> {
    vec!["English".into(), "简体中文".into()]
}
```

### 变体定义

`languageVariants` 的 **key 与 workingLanguages 中的 native name 完全一致**，确保匹配时直接用 workingLanguage 值查找，无需映射表。

| 语言（workingLanguages 值） | 变体 Key     | 显示名称                 | 默认值 |
| --------------------------- | ------------ | ------------------------ | ------ |
| English                     | `en-US`      | English (United States)  | ✅     |
| English                     | `en-GB`      | English (United Kingdom) |        |
| English                     | `en-AU`      | English (Australia)      |        |
| English                     | `en-CA`      | English (Canada)         |        |
| 简体中文                    | `zh-Hans-CN` | 简体中文（中国大陆）     | ✅     |
| 繁体中文                    | `zh-Hant-TW` | 繁體中文（台灣）         | ✅     |
| 繁体中文                    | `zh-Hant-HK` | 繁體中文（香港）         |        |
| Español                     | `es-ES`      | Español (España)         | ✅     |
| Español                     | `es-MX`      | Español (México)         |        |
| Español                     | `es-US`      | Español (Estados Unidos) |        |
| Français                    | `fr-FR`      | Français (France)        | ✅     |
| Français                    | `fr-CA`      | Français (Canada)        |        |
| Português                   | `pt-PT`      | Português (Portugal)     | ✅     |
| Português                   | `pt-BR`      | Português (Brasil)       |        |

**注意**：

- "简体中文"只有一个变体选项（`zh-Hans-CN`），在 UI 中不显示变体选择行（见前端 UI 变更）
- "繁体中文"有两个变体选项，在 UI 中显示下拉选择
- 不支持变体的语言（日本語、한국어、Deutsch 等）不出现在 `languageVariants` 中

### UserPreferences 变更

**移除字段**：

- `chineseScriptPreference: ChineseScriptPreference`
- `outputLanguagePreference: OutputLanguagePreference`
- `outputLanguageFollowSystem: boolean`

**新增字段**：

```typescript
languageVariants: Record<string, string>;
// key = workingLanguages 中的 native name（如 "English"、"简体中文"、"繁体中文"）
// value = 变体 key（如 "en-US"、"zh-Hans-CN"、"zh-Hant-TW"）
```

**不新增** `languageVariantsFollowDictation` 或任何"跟随"开关字段。始终对所有选中的支持变体的 workingLanguage 注入变体指导。

**默认值**：

```json
{
  "languageVariants": {
    "English": "en-US",
    "简体中文": "zh-Hans-CN",
    "繁体中文": "zh-Hant-TW",
    "Español": "es-ES",
    "Français": "fr-FR",
    "Português": "pt-PT"
  }
}
```

**serde 行为**：`language_variants` 字段使用 `#[serde(default = "default_language_variants")]`（而非裸 `#[serde(default)]`，后者会给空 HashMap）。`default_language_variants()` 返回上述完整 6 语言默认值。`UserPreferences` 和 `UserPreferencesWire` 两个 Default impl 均需填入完整默认值。

### 不做向后兼容

旧字段直接删除，存储中的旧配置值被忽略。新安装或升级后首次启动均使用默认值。无迁移逻辑、无迁移标记字段。

**行为回归告知**：旧默认值 `outputLanguagePreference: "auto"` 在 UI 语言为英文时解析为 `En`，效果是"说中文也会出英文"。删除该字段后，原本默认为 `En` 的用户会变为"说中文出中文"——这是实质性行为回归。这是有意的职责分离：跨语言翻译改由翻译模式（Shift 键触发）承担，润色/问答模式只规范同语种地域变体，不再承担跨语言输出职责。受影响的用户如需"说中文出英文"，请使用翻译模式。**发布时必须在 release notes 中显式提示此行为回归**，让受影响的默认 En 用户知晓变化及翻译模式替代方案。

---

## Prompt 组装变更

### 变体制导注入规则

**始终注入**：遍历 `working_languages`，对每个语言在 `language_variants` 中查找。命中则注入该语言的变体指导子句。不需要"听写结果语言"信号，不需要"跟随"开关。

**预防性约束语义**：变体指导是预防性约束，无论输入是否已符合目标变体（例如用户选 `en-US` 但输入本身就是美式英文），子句始终注入，不做事前检测。即"输入已是目标变体"等同于"无操作但仍有 prompt 提示"，由 LLM 自行判断是否需要调整。

### context_premise 新签名

```rust
pub(crate) fn context_premise(
    working_languages: &[String],
    language_variants: &HashMap<String, String>,
    front_app: Option<&str>,
) -> Option<String>
```

移除 `chinese_script_preference` 和 `output_language_preference` 参数，新增 `language_variants` 参数。

### 新 prompt 格式

现有格式（单行拼接）：

```
# 上下文
用户的惯用语言：English、简体中文。处理任何文本时请把这一前提带进考虑（识别专名、判定语气、决定写法）。
当前前台应用：Google Chrome。请按这个应用的常见沟通风格调整语气——...
```

新格式（workingLanguages 行后追加变体子句，缩进 2 空格）：

```
# 上下文
用户的惯用语言：English、繁体中文。处理任何文本时请把这一前提带进考虑（识别专名、判定语气、决定写法）。
  - English：use American English spelling and vocabulary (e.g., color, organize, elevator).
  - 繁体中文：使用繁體中文（台灣規範用字）。若最終輸出包含中文，請統一使用繁體字。
当前前台应用：Google Chrome。请按这个应用的常见沟通风格调整语气——...
```

**格式约定**：

1. workingLanguages 行保持现有格式不变（`用户的惯用语言：{langs}。处理任何文本时...`）
2. 变体指导作为 workingLanguages 行下方的**缩进子句**（`- {语言名}：{指导文本}`），不是独立平行段落
3. 只有在 `language_variants` 中命中且有指导文本的语言才追加子句
4. 无变体配置的语言（如日本語）不追加子句
5. front_app 段位置和格式不变
6. ⚠️ **段落顺序变更**：变体子句注入位置在 workingLanguages 行与 front_app 行之间。这与旧版 `context_premise` 把 `script_line`/`output_language_line` 追加在末尾的方式不同——新设计中 front_app 行不再位于变体相关行之前，而是在变体子句之后。实施时注意调整拼接顺序，不要沿用旧的"front_app 在前、script/output 在后"的次序。

**无变体时的回退格式**（与现有格式完全一致）：

```
# 上下文
用户的惯用语言：English。处理任何文本时请把这一前提带进考虑（识别专名、判定语气、决定写法）。
当前前台应用：Google Chrome。请按这个应用的常见沟通风格调整语气——...
```

### 变体指导文本

指导文本是 prompt 专用数据，不包含在 `SupportedVariants` 返回给前端的结构中。存放在 Rust 后端：

```rust
// src-tauri/src/types/polish.rs
pub(crate) fn variant_guidance(variant_key: &str) -> Option<&'static str> {
    match variant_key {
        "en-US" => Some("English：use American English spelling and vocabulary (e.g., color, organize, elevator)."),
        "en-GB" => Some("English：use British English spelling and vocabulary (e.g., colour, organise, lift)."),
        "en-AU" => Some("English：use Australian English spelling and vocabulary (e.g., colour, organise, program)."),
        "en-CA" => Some("English：use Canadian English spelling and vocabulary (combines British spelling with American vocabulary)."),
        "zh-Hans-CN" => Some("简体中文：使用简体中文（中国大陆规范字形）。若最终输出包含中文，请统一使用简体字形。"),
        "zh-Hant-TW" => Some("繁体中文：使用繁體中文（台灣規範用字）。若最終輸出包含中文，請統一使用繁體字。"),
        "zh-Hant-HK" => Some("繁体中文：使用繁體中文（香港規範用字）。若最終輸出包含中文，請統一使用繁體字（香港慣用語）。"),
        "es-ES" => Some("Español：use Spanish (Spain) conventions (e.g., vosotros, ordenador)."),
        "es-MX" => Some("Español：use Spanish (Mexico) conventions (e.g., ustedes, computadora)."),
        "es-US" => Some("Español：use Spanish (US) conventions (e.g., ustedes, computadora, anglicisms)."),
        "fr-FR" => Some("Français：use French (France) conventions (e.g., week-end, courriel)."),
        "fr-CA" => Some("Français：use French (Canada) conventions (e.g., fin de semaine, courriel)."),
        "pt-PT" => Some("Português：use Portuguese (Portugal) conventions (e.g., ecrã, utilizador)."),
        "pt-BR" => Some("Português：use Portuguese (Brazil) conventions (e.g., tela, usuário)."),
        _ => None,
    }
}
```

### context_premise 实现逻辑

```
1. 遍历 working_languages，过滤空值 → langs
2. 对每个 lang，在 language_variants 中查找 → variant_key
3. 对每个 variant_key，调用 variant_guidance() → guidance_text
4. 收集所有命中的 (lang, guidance_text) 对 → variant_lines
5. 如果 langs.is_empty() && app.is_none() && variant_lines.is_empty() → 返回 None
6. 拼接：
   "# 上下文"
   + workingLanguages 行（如有 langs）
   + 变体子句行（如有 variant_lines，每行 "  - {guidance_text}"）
   + front_app 行（如有 app）
```

### 简繁同选处理

**问题**：`context_premise` 对每个命中 workingLanguage 注入变体子句。如果用户在 `workingLanguages` 中同时选了"简体中文"和"繁体中文"，prompt 里会同时出现"请统一使用简体字形"和"請統一使用繁體字"两条直接矛盾的指令，导致 LLM 行为不确定。

**策略**：当 `working_languages` 同时包含"简体中文"和"繁体中文"时，**不注入任何 Chinese 变体子句**（既不注入 `zh-Hans-*` 也不注入 `zh-Hant-*` 的指导文本），让 LLM 保持输入字形不变。其他非中文语言的变体子句照常注入。

**理由**：用户同时勾选两种字形，语义上等于声明"两种都用"，强制任一方向（强制简体或强制繁体）都违背用户意图。在无法可靠检测单次输入实际字形的前提下，保持原样最安全，避免引入字形抖动。

**与 OpenCC 的协同**：在此场景下 OpenCC 后处理也必须 **no-op**（不转换），与 prompt 侧保持一致（详见"OpenCC 后处理变更 → Chinese 变体 key 查找逻辑"）。

**实现要点**：`context_premise` 在收集 Chinese 变体子句前，先判断 `working_languages` 是否同时包含"简体中文"与"繁体中文"：若是，则跳过这两个语言对应的 `variant_guidance` 调用与子句拼接。

### 翻译模式 compose_translate_prompts

翻译路径保留 workingLanguages 和 front_app 段，但不注入变体指导：

- **保留**："用户的惯用语言"（来自 workingLanguages）
- **保留**："当前前台应用"（来自 front_app）
- **移除**：变体制导子句（传入空 HashMap 给 `context_premise`）

### compose_polish_prompts / compose_qa_system_prompt

签名更新：移除 `chinese_script_preference` / `output_language_preference` 参数，新增 `language_variants: &HashMap<String, String>` 参数。

---

## OpenCC 后处理变更

### 现状

`apply_chinese_script_preference()`（`coordinator/llm_pipeline.rs:64-83`）接收 `ChineseScriptPreference` 枚举，用 OpenCC 做确定性字形转换：

- `Simplified` → `T2s`（繁转简）
- `Traditional` → `S2t`（简转繁）
- `Auto` → 不转换

调用点：

- `dictation_end.rs:419` — 一次性路径，**依赖** OpenCC 做最终字形保证
- `dictation_streaming.rs:370` — 一次性降级路径，**依赖** OpenCC
- `dictation_streaming.rs:34` 注释明确：流式路径**已跳过** OpenCC

### 新签名

```rust
pub(crate) fn apply_chinese_script_preference(text: &str, variant_key: Option<&str>) -> String
```

从变体 key 推导 OpenCC 配置：

| 变体 key 前缀 | OpenCC 配置     | 说明            |
| ------------- | --------------- | --------------- |
| `zh-Hans`     | `T2s`（繁转简） | 简体偏好        |
| `zh-Hant`     | `S2t`（简转繁） | 繁体偏好        |
| 其他 / None   | 不转换          | 非 Chinese 变体 |

### 调用点更新

| 文件                                 | 行号                    | 变更                                                                                              |
| ------------------------------------ | ----------------------- | ------------------------------------------------------------------------------------------------- |
| `coordinator/dictation_end.rs`       | 308, 372, 389, 403, 419 | 从 `prefs.chinese_script_preference` 改为从 `prefs.language_variants` 中查找 Chinese 相关变体 key |
| `coordinator/dictation_streaming.rs` | 370                     | 同上（一次性降级路径）                                                                            |
| `coordinator/dictation_streaming.rs` | 34                      | 注释更新（流式路径仍跳过）                                                                        |

**Chinese 变体 key 查找逻辑**：从 `language_variants` 中查找 key 为"简体中文"或"繁体中文"的值。如果 workingLanguages 中只选了"简体中文"，则查 `language_variants["简体中文"]`；如果只选了"繁体中文"，则查 `language_variants["繁体中文"]`；**如果两个都选了，不做 OpenCC 转换（no-op）**——与"简繁同选处理"策略一致（保持输入字形，避免与 prompt 侧矛盾）。

> 旧的"两个都选了取繁体中文"假设（理由"简体转繁体更常见"）无数据支撑，且与"简繁同选保持原样"原则冲突，已删除。

**OpenCC 能力边界（TW/HK 用词）**：OpenCC 的 `S2t`/`T2s` 仅做字形（简繁）转换，**无法区分台湾用词（如"软体"）与香港用词（如"軟件"）**。因此 `zh-Hant-TW` 和 `zh-Hant-HK` 在 OpenCC 层面是等价的（都走 `S2t`）。TW/HK 的用词差异由 prompt 指导文本（`variant_guidance`）软约束，**不保证确定性**。同理，`zh-Hans-CN` 也只有字形保证，大陆用词习惯由 prompt 软约束。

---

## 前端 UI 变更

### 变体定义数据源

变体定义通过 Tauri command 暴露，前端从后端获取：

```rust
// src-tauri/src/commands/mod.rs（或 commands/settings.rs）
#[tauri::command]
pub(crate) fn get_supported_language_variants() -> SupportedVariants {
    SupportedVariants::from_static()
}
```

在 `main.rs` 的 `generate_handler!` 中注册：

```rust
pressinsert_commands::get_supported_language_variants,
```

前端通过 `invoke("get_supported_language_variants")` 获取。

### SupportedVariants 类型定义

```rust
// src-tauri/src/types/polish.rs
#[derive(Debug, Clone, Serialize)]
pub struct VariantOption {
    pub key: String,           // e.g., "en-US"
    pub display_name: String,  // e.g., "English (United States)"
    pub is_default: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct VariantLanguage {
    pub name: String,              // workingLanguages 中的 native name，如 "English"
    pub variants: Vec<VariantOption>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SupportedVariants {
    pub languages: Vec<VariantLanguage>,
}
```

**注意**：变体指导文本（prompt 专用）不包含在 `SupportedVariants` 中，前端只需要 `display_name` 用于下拉选项展示。指导文本通过 `variant_guidance()` 函数在后端 prompt 组装时使用。

### 组件替换

`OutputLanguage.tsx` 重命名为 `LanguageVariants.tsx` 并重写：

```
┌───────────────────────────────────────────────────────┐
│ 语言变体                                              │
│ 选择您在听写中使用的每种语言的首选变体（例如，...     │
├───────────────────────────────────────────────────────┤
│ English                 English (United States)  ▼   │
│ 繁体中文                繁體中文（台灣）          ▼   │
│ Español                 Español (España)         ▼   │
│ Français                Français (France)        ▼   │
│ Português               Português (Portugal)     ▼   │
└───────────────────────────────────────────────────────┘
```

**关键变更**：不再有"跟随听写"开关。没有 followDictation 状态管理。

**显示规则**：

1. 通过 `invoke("get_supported_language_variants")` 获取变体定义
2. 只显示在 `workingLanguages` 中选中**且**有多个变体选项的语言
   - "简体中文"只有 1 个变体选项 → **不显示**（但 prompt 中仍注入 zh-Hans-CN 指导）
   - "繁体中文"有 2 个变体选项 → 显示
   - English 有 4 个变体选项 → 显示
   - Español 有 3 个变体选项 → 显示
   - Français 有 2 个变体选项 → 显示
   - Português 有 2 个变体选项 → 显示
3. 如果没有可显示的语言行 → **直接隐藏整个 Language Variants 卡片**
4. 每行左侧是语言名（workingLanguages 中的 native name），右侧是下拉选择器
5. 变体下拉选项的显示名称使用对应语言的 native name（从 `SupportedVariants` 获取）
6. 用户修改变体时直接调用 `setSettings` 持久化，无 followDictation 联动逻辑

### i18n 新增 key

```typescript
// en.ts
"settings.languageVariants": {
  "title": "Language Variants",
  "desc": "Choose your preferred variant for each language you use in dictation (e.g., American or British English) for the best experience."
}
```

各语言（zh-CN/zh-TW/ja/ko）同步翻译。相比 Round 2 移除了 `followDictation`、`noVariantLanguages`、`otherLanguages`、`otherLanguagesDesc` key。

---

## 后端 Rust 变更清单

> 以下清单基于 grep 全量搜索 `chinese_script_preference|output_language_preference|output_language_follow_system|ChineseScriptPreference|OutputLanguagePreference` 的结果，确保无遗漏。
>
> ⚠️ **行号约定**：清单中出现的"第 X 行""第 X-Y 行"等精确行号均为**评审时代码快照**，代码一经改动即会失效。实施时**不要**依赖行号定位，而应以 grep `chinese_script_preference|output_language_preference|output_language_follow_system` 在各文件内的实际命中点为准逐一处改。

### 类型层

1. **`src-tauri/src/types/polish.rs`**：
   - 移除 `ChineseScriptPreference` 枚举
   - 移除 `OutputLanguagePreference` 枚举
   - 新增 `SUPPORTED_LANGUAGE_VARIANTS` 常量（变体定义集中维护）
   - 新增 `VariantOption`、`VariantLanguage`、`SupportedVariants` 结构体
   - 新增 `variant_guidance()` 函数（变体 key → 指导文本）
   - ⚠️ **key 一致性约束**：`SUPPORTED_LANGUAGE_VARIANTS` 中所有变体的 key 集合必须与 `variant_guidance()` 的 match 分支 key 集合完全一致（两份独立硬编码数据，靠人工对齐）。建议在单元测试中加一条断言：遍历 `SUPPORTED_LANGUAGE_VARIANTS` 所有变体 key 调用 `variant_guidance()`，应全部返回 `Some`（详见"测试策略 → Rust 单元测试"）。

2. **`src-tauri/src/types/user_preferences.rs`**：
   - 移除 `chineseScriptPreference`、`outputLanguagePreference`、`outputLanguageFollowSystem` 字段
   - 新增 `language_variants: HashMap<String, String>` 字段（`#[serde(default = "default_language_variants")]`）
   - 新增 `default_language_variants()` 函数（返回完整 6 语言默认值）
   - 更新 `UserPreferences::Default` impl
   - 更新 `UserPreferencesWire::Default` impl
   - 更新 `UserPreferencesWire::from(prefs)` 转换逻辑
   - 更新 `UserPreferences::from(wire)` 转换逻辑

3. **`src-tauri/src/types/mod.rs`**：
   - 更新 `pub use` 导出（移除旧枚举，新增新类型）

### Prompt 组装层

4. **`src-tauri/src/polish/prompt_assembly.rs`**：
   - 重写 `context_premise()` 签名和逻辑（移除旧参数，新增 `language_variants`，注入变体子句）
   - 更新 `compose_polish_prompts()` 签名（移除 `chinese_script_preference` / `output_language_preference`，新增 `language_variants`）
   - 更新 `compose_qa_system_prompt()` 签名（同上）
   - 更新 `compose_translate_prompts()` 签名（移除 `chinese_script_preference`，传空 HashMap 给 `context_premise`）
   - 更新 `assemble_polish_system_prompt()` 签名（同 compose_polish_prompts）

5. **`src-tauri/src/polish/mod.rs`**：
   - 更新参数传递（如有 re-export 或调用）

6. **`src-tauri/src/polish/providers.rs`**：
   - 更新参数传递（provider 调用 compose\_\* 函数的地方）

### Coordinator 层

7. **`src-tauri/src/coordinator.rs`**（注意：这是 coordinator 模块的**父文件**，不是 `coordinator/` 子目录）：
   - 第 41-42 行：更新 import（移除 `ChineseScriptPreference`、`OutputLanguagePreference`）
   - 第 587-588 行：移除 `prefs.chinese_script_preference` / `prefs.output_language_preference` 读取，改为读取 `prefs.language_variants`
   - 第 616-617、636-637、645-646 行：更新传参（传 `language_variants` 而非旧枚举）

8. **`src-tauri/src/coordinator/llm_pipeline.rs`**：
   - 第 64-83 行：`apply_chinese_script_preference` 改签名为 `(text: &str, variant_key: Option<&str>) -> String`，从变体 key 前缀推导 OpenCC 配置
   - ⚠️ **该文件内所有接收旧枚举参数的函数签名都要更新**：除 `apply_chinese_script_preference` 外，本文件中大量 polish / translate / qa 相关函数自身原本接收 `chinese_script_preference: ChineseScriptPreference` / `output_language_preference: OutputLanguagePreference` 参数，现在需统一改为接收 `language_variants: &HashMap<String, String>`（或按函数职责传 `Option<&str>` 变体 key）。实施时请在本文件内 grep `chinese_script_preference|output_language_preference`，对全量命中点（30+ 处）逐一处改函数签名及其内部使用，不要只改 `apply_chinese_script_preference` 一处。

9. **`src-tauri/src/coordinator/dictation_end.rs`**：
   - 第 308 行：从 `prefs.language_variants` 查找 Chinese 变体 key
   - 第 372、389、403 行：更新传参
   - 第 419 行：调用 `apply_chinese_script_preference` 时传 `Option<&str>` 而非 `ChineseScriptPreference`

10. **`src-tauri/src/coordinator/dictation_streaming.rs`**：
    - 第 34 行：注释更新
    - 第 370 行：同 dictation_end.rs:419 的变更
    - ⚠️ **该文件内所有接收旧枚举参数的函数签名都要更新**：除第 34、370 两处外，本文件中 `polish_or_passthrough_streaming`（第 45-46 行）和 `finalize_polished_text`（第 357 行）两个函数自身原本接收 `chinese_script_preference: ChineseScriptPreference` / `output_language_preference: OutputLanguagePreference` 参数，现在需统一改为接收 `language_variants: &HashMap<String, String>`（或按函数职责传 `Option<&str>` 变体 key）。实施时请在本文件内 grep `chinese_script_preference|output_language_preference`，对全量命中点（11 处）逐一处改函数签名及其内部使用（含第 65-66、96-97、125-126、219-220 行的内部传参点），不要只改第 34、370 两处。

11. **`src-tauri/src/coordinator/qa_session.rs`**：
    - 第 366-367 行：移除 `prefs.chinese_script_preference` / `prefs.output_language_preference` 读取，改为读取 `prefs.language_variants`
    - 第 399-400 行：传给 `answer_chat_dispatch` 的参数由旧枚举改为传 `language_variants`（`&HashMap<String, String>`）

12. **`src-tauri/src/coordinator/dictation.rs`**：
    - 第 138、278、294、312 行（含测试模块附近）：更新对 `chinese_script_preference` / `output_language_preference` 旧字段的引用点
    - 测试模块中的引用同步更新，避免编译失败

### LLM Provider 层

13. **`src-tauri/src/llm_gemini.rs`**（第三条 LLM 路径，与 OpenAI-compatible / Codex 并列）：
    - 第 24 行：更新 import（移除 `ChineseScriptPreference`、`OutputLanguagePreference`）
    - 第 91-92、102-103 行：`polish` 方法签名更新（移除旧参数，新增 `language_variants: &HashMap<String, String>`）
    - 第 135-136、152-153 行：`polish_streaming` 方法签名更新
    - 第 179-180、187 行：`translate_to` 方法签名更新
    - 第 213-214、225-226 行：`answer_chat_streaming` 方法签名更新

### Commands 层

14. **`src-tauri/src/commands/providers.rs`**：
    - 第 111-112 行：移除 `ChineseScriptPreference::Auto, OutputLanguagePreference::Auto`，改为传 `&HashMap::new()` 或从 prefs 获取
    - 第 149-150 行：同上

15. **`src-tauri/src/commands/mod.rs`**：
    - 第 24-26 行：更新 import（移除旧枚举）
    - 新增 `get_supported_language_variants` command 导出

16. **`src-tauri/src/main.rs`**：
    - 在 `generate_handler!`（第 390+ 行）中注册 `pressinsert_commands::get_supported_language_variants`

### 验收标准

全量 grep 验证无残留引用：

```bash
grep -rn "chinese_script_preference\|output_language_preference\|output_language_follow_system\|ChineseScriptPreference\|OutputLanguagePreference" src-tauri/src/
```

预期结果：零命中（测试文件除外，测试文件需同步更新）。

---

## 前端变更清单

1. **`src/lib/types.ts`**（第 235-239 行）：
   - 移除 `chineseScriptPreference`、`outputLanguagePreference`、`outputLanguageFollowSystem` 字段
   - 新增 `languageVariants: Record<string, string>` 字段

2. **`src/lib/ipc.ts`**：
   - 更新 `get_preferences_defaults()` 默认值
   - ⚠️ **避免双份硬编码**：前端默认值**必须**从 `get_supported_language_variants` 返回结果中取每个语言 `is_default=true` 的变体推导得出，**不硬编码**，使默认值单一来源（后端 `default_language_variants()`）。前端推导结果与后端 `default_language_variants()` 的一致性仍需通过跨端一致性测试验证（见"测试策略 → 前端单元测试"）。

3. **`src/i18n/I18nProvider.tsx`** + **`src/i18n/index.ts`**：
   - `I18nProvider.tsx`：移除 `outputPrefsForLocale()`、`resolvedLocaleFromI18n()` 等旧逻辑
   - `src/i18n/index.ts` 第 12-13 行：清理对 `outputPrefsForLocale` 和 `resolvedLocaleFromI18n` 的 re-export（这两个函数在旧逻辑移除后已无引用，re-export 必须一并删除，否则会引用不存在的导出导致编译失败）

4. **`src/components/modals/settings/components/OutputLanguage.tsx`** → **`LanguageVariants.tsx`**：
   - 重写为 Typeless 风格变体选择器
   - 通过 `invoke("get_supported_language_variants")` 获取变体定义
   - 只显示多选项语言的行
   - 无可显示行时隐藏整个卡片
   - 无 followDictation 开关

5. **设置入口文件**（引用 OutputLanguage 的地方）：
   - 更新组件引用（OutputLanguage → LanguageVariants）

6. **`src/state/HotkeySettingsContext.tsx`**：
   - 移除 followSystem 相关逻辑

7. **i18n 文件**（en/zh-CN/zh-TW/ja/ko）：
   - 新增 `settings.languageVariants` key
   - 移除旧 `settings.outputLanguage` 相关 key（如无其他地方引用）

8. **`src/tests/stylePrefs.test.ts`**（第 41-43 行）：
   - 移除 fixture 中的 `chineseScriptPreference`、`outputLanguagePreference`、`outputLanguageFollowSystem` 字段
   - 新增 `languageVariants` 默认值

---

## 影响范围确认

- ✅ 润色模式 prompt：更新（注入变体子句）
- ✅ QA 问答模式 prompt：更新（注入变体子句）
- ✅ 翻译模式 prompt：保留 workingLanguages + front_app，移除变体注入（传空 HashMap）
- ✅ Style Pack 预览（`assemble_polish_system_prompt`）：更新签名
- ⚠️ 前端 Settings 预览：`context_premise` 段格式从单行变为多行子句结构，需确保预览正确显示新格式

---

## 测试策略

### Rust 单元测试

| 测试项                                           | 文件                          | 说明                                                                                                                                                                                                           |
| ------------------------------------------------ | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 变体定义完整性                                   | `types/polish.rs`             | 验证 `SUPPORTED_LANGUAGE_VARIANTS` 包含 6 种语言、14 个变体，默认值标记正确                                                                                                                                    |
| `variant_guidance` 全覆盖                        | `types/polish.rs`             | 验证所有 14 个变体 key 都有对应指导文本，非变体 key 返回 None；**并遍历 `SUPPORTED_LANGUAGE_VARIANTS` 常量所有变体 key 调用 `variant_guidance()` 应全部返回 `Some`**（保证常量与函数 key 集合一致，对应 P1-3） |
| `context_premise` 变体注入                       | `polish/prompt_assembly.rs`   | 输入 ["English", "繁体中文"] + variants → 验证 prompt 包含 "American English" 和 "台灣規範用字"                                                                                                                |
| `context_premise` 无变体语言                     | `polish/prompt_assembly.rs`   | 输入 ["日本語"] + variants → 验证不注入变体子句，格式与旧版一致                                                                                                                                                |
| `context_premise` 空变体映射                     | `polish/prompt_assembly.rs`   | 翻译模式传入空 HashMap → 验证只输出 workingLanguages，不注入变体子句                                                                                                                                           |
| `context_premise` 简繁同选                       | `polish/prompt_assembly.rs`   | 输入 ["简体中文", "繁体中文"] + variants → 验证**不注入任何 Chinese 变体子句**（对应 P0-4），其他非中文语言子句照常注入                                                                                        |
| `context_premise` 格式快照                       | `polish/prompt_assembly.rs`   | 验证变体子句为缩进格式（`- {text}`），不是独立段落；无变体时回退为旧格式                                                                                                                                       |
| UserPreferences Default                          | `types/user_preferences.rs`   | 验证 `language_variants` 包含完整 6 语言默认值                                                                                                                                                                 |
| UserPreferences serde                            | `types/user_preferences.rs`   | 验证缺失 `language_variants` 字段时 serde default 填入完整默认值（非空 HashMap）                                                                                                                               |
| UserPreferencesWire 双向转换                     | `types/user_preferences.rs`   | 验证 `UserPreferences ↔ UserPreferencesWire` 转换保留 `language_variants`                                                                                                                                      |
| `apply_chinese_script_preference` 新签名         | `coordinator/llm_pipeline.rs` | 输入 "繁體中文" + `Some("zh-Hans-CN")` → 验证输出简体；输入 "简体中文" + `Some("zh-Hant-TW")` → 验证输出繁体；输入 `None` → 不转换                                                                             |
| `apply_chinese_script_preference` 简繁同选 no-op | `coordinator/llm_pipeline.rs` | 当 workingLanguages 同时含"简体中文"与"繁体中文"时，OpenCC 调用应 **no-op**（不转换，保持输入字形），对应 P1-2 / P0-4                                                                                          |
| Tauri command 返回数据                           | `commands/mod.rs`             | 验证 `get_supported_language_variants` 返回的 JSON 结构正确                                                                                                                                                    |

### 前端单元测试

| 测试项                         | 文件         | 说明                                                                                                                                              |
| ------------------------------ | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| LanguageVariants 显示/隐藏逻辑 | `src/tests/` | workingLanguages 为空 → 卡片隐藏；workingLanguages 只含"简体中文"（单选项）→ 卡片隐藏；workingLanguages 含 English → 卡片显示                     |
| LanguageVariants 选项过滤      | `src/tests/` | 验证只显示多选项语言的行，"简体中文"不显示                                                                                                        |
| UserPreferences 类型           | `src/tests/` | 验证新类型定义与后端序列化/反序列化一致                                                                                                           |
| IPC 默认值                     | `src/tests/` | 验证 `get_preferences_defaults()` 返回新结构                                                                                                      |
| 默认值跨端一致性               | `src/tests/` | 验证前端推导逻辑（从 `get_supported_language_variants` 的 `is_default=true` 推导）的输出与 Rust `default_language_variants()` 完全一致，对应 P1-4 |

### 回归测试

- 更新所有引用 `outputLanguagePreference` / `chineseScriptPreference` / `outputLanguageFollowSystem` 的现有测试用例
- `src/tests/stylePrefs.test.ts` fixture 更新
- 确保翻译模式不受影响（目标语言选择逻辑不变）
- 流式路径（`dictation_streaming.rs`）仍跳过 OpenCC，验证注释更新后行为不变
- Gemini 路径（`llm_gemini.rs`）签名更新后，变体指导通过 `systemInstruction` 正确注入
- 简繁同选场景回归：验证 prompt 不注入矛盾 Chinese 子句、OpenCC no-op（对应 P0-4 / P1-2 / P2-5）

### 流式路径专项

- 流式润色路径（`polish_or_passthrough_streaming`）架构不同（已跳过 OpenCC），需独立验证变体子句在 prompt 中正确注入
- 验证流式路径的 `context_premise` 调用传入了正确的 `language_variants`

### Gemini 路径专项

- Gemini provider 调用 `compose_*` 的方式与 OpenAI/Codex 不同（用 `systemInstruction` 而非 system role）
- 验证变体指导在 Gemini 路径也正确注入到 system prompt 中

---

## 不做的事（YAGNI）

1. 不支持用户自定义变体（只有预设的 14 个选项）
2. 不给日语、韩语、德语等没有显著地域差异的语言加变体
3. 不做听写语言自动检测——始终对所有选中的支持变体的 workingLanguage 注入变体指导
4. 翻译模式不使用 variants 配置（翻译目标语言本身就是明确的语言/变体）
5. 不保留任何向后兼容性（旧字段直接删除，无迁移逻辑）
6. 不新增 `languageVariantsFollowDictation` 或任何"跟随"开关——变体指导始终注入
7. 不改动 `workingLanguages` 的数据结构（"简体中文"/"繁体中文"仍为独立选项）

---

## 修订记录

### Round 4（对照实际代码逐条核对）

**P0（阻断性）**

- **P0-1**：Coordinator 层变更清单补 `coordinator/qa_session.rs`（第 366-367 行读 `language_variants`、第 399-400 行传 `language_variants` 给 `answer_chat_dispatch`）。
- **P0-2**：Coordinator 层变更清单补 `coordinator/dictation.rs`（第 138/278/294/312 行引用点及测试模块同步更新）。
- **P0-3**：扩充 `coordinator/llm_pipeline.rs` 清单条目，明确该文件内所有接收旧枚举参数的 polish/translate/qa 函数签名都要更新（提示 grep 全量命中点逐一处改），不止 `apply_chinese_script_preference` 一处。
- **P0-4**：Prompt 组装变更新增"简繁同选处理"小节——同时选简繁时不注入任何 Chinese 变体子句，OpenCC 同步 no-op，并说明理由。

**P1（重要）**

- **P1-1**："不做向后兼容"章节补"行为回归告知"：默认 `En` 用户将遇到"说中文不再出英文"，说明这是有意的职责分离，跨语言输出改由翻译模式承担。
- **P1-1 补充**：用户已拍板"在 release notes 里显式提示"此行为回归，已在正文"行为回归告知"段落补充发布交付物要求。
- **P1-2**：删除 OpenCC"简繁同选取繁体"旧逻辑，改为"简繁同选时不做 OpenCC 转换（no-op）"，与 P0-4 保持一致。
- **P1-3**：将"Rust 单一数据源"绝对化表述改为"Rust 后端集中维护（key 一致性由同文件维护保证）"；polish.rs 清单补 key 一致性约束与单元测试断言建议，测试策略表相应明确遍历常量校验。
- **P1-4**：前端 ipc.ts 清单补"默认值应从 `get_supported_language_variants` 的 `is_default` 推导，避免双份硬编码"及跨端一致性测试建议；前端单元测试表补"默认值跨端一致性"用例。

**P2（改进性）**

- **P2-1**：OpenCC 后处理变更补 TW/HK 用词能力边界说明（仅保证字形，用词差异由 prompt 软约束，不保证确定性）。
- **P2-2**：变体制导注入规则补"预防性约束语义"——无论输入是否已符合变体，子句始终注入，不做事前检测。
- **P2-3**：后端 Rust 变更清单开头补"行号约定"——行号为评审快照，实施以 grep 实际命中点为准。
- **P2-4**：前端变更清单第 3 条补 `src/i18n/index.ts` 第 12-13 行 `outputPrefsForLocale` / `resolvedLocaleFromI18n` re-export 清理。
- **P2-5**：测试策略补两条用例——简繁同选 prompt 不注入 Chinese 子句、OpenCC 简繁同选 no-op；回归测试补简繁同选场景回归项。

### Round 4 决策落地

用户对 Round 4 交付后的三个待决项拍板结果：

- **简繁同选策略**：认同方案 A（维持现状）——文档当前"简繁同选处理"小节已是方案 A，无需改动。
- **跨端默认值同步**：选前端推导——前端默认值必须从 `get_supported_language_variants` 返回结果中取每个语言 `is_default=true` 的变体推导得出，不硬编码，单一来源为后端 `default_language_variants()`。
- **行为回归提示**：在 release notes 里显式提示默认 En 用户的行为回归及翻译模式替代方案。

### 最终审核（Round 5）

对照实际代码全量 grep 核对后的最终审核修订：

- **P0**：扩充 `coordinator/dictation_streaming.rs` 第 10 条清单——补 `polish_or_passthrough_streaming` / `finalize_polished_text` 两个函数签名 + 全文件 11 处命中点，口径与 P0-3（llm_pipeline.rs）一致。
- **P1**：在"新 prompt 格式"格式约定补"段落顺序变更"说明——变体子句插在 workingLanguages 与 front_app 之间，区别于旧版 script/output 追加末尾。
