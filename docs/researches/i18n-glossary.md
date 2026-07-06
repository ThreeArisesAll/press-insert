# PressInsert 中英术语对照表

> 维护日期：2026-05-30
> 用途：确保 i18n 翻译中专用术语全局一致，开发新功能时参考

---

## 品牌与产品

| 英文                     | 中文               | 说明                     |
| ------------------------ | ------------------ | ------------------------ |
| PressInsert              | PressInsert        | 产品名称，任何时候不翻译 |
| PressInsert Pro          | PressInsert 专业版 | 付费版本名称             |
| Pro                      | 专业版             | 简称，作为产品层级名称   |
| Free plan / Free version | 免费版             | 免费版本                 |

## 核心概念

| 英文                      | 中文            | 说明                                                        |
| ------------------------- | --------------- | ----------------------------------------------------------- |
| Rapid ID                  | Rapid ID        | 全局唯一内容标识符，任何时候不翻译                          |
| Rapid ID Expression       | Rapid ID 表达式 | 内容插入功能的核心语法：单个或多个 Rapid ID 用 `+`/`,` 连接 |
| Trigger Token             | 触发 token      | 直接插入的触发前缀 `*-` / `--`（代码 `TRIGGER_PREFIX`）     |
| Library                   | 库              | 内容集合                                                    |
| Custom Library            | 自定义库        | 用户创建的库                                                |
| Clipboard History Library | 剪贴板历史库    | 内置库，不可删除                                            |
| Content                   | 内容            | 库中的条目                                                  |
| Content item              | 内容项          | 单个内容                                                    |
| Built-in library          | 内置库          | 系统预置库                                                  |

## 功能名称

| 英文                | 中文             | 说明                                                                    |
| ------------------- | ---------------- | ----------------------------------------------------------------------- |
| Content Insert      | 内容插入功能     | 总称，包含快速插入和直接插入两种触发机制                                |
| Quick Insert        | 快速插入         | 在 PressInsert 主窗口 GUI 中输入 Rapid ID 表达式触发的插入机制          |
| Direct Insert       | 直接插入         | 在 insert_target_window 中输入触发 token 后接 Rapid ID 表达式触发的机制 |
| Rapid ID Expression | Rapid ID 表达式  | 内容插入功能的核心语法：单个或多个 Rapid ID 用 `+`/`,` 连接             |
| Full Text Editor    | 全文编辑器       | 长文本编辑弹窗                                                          |
| Template Variables  | 模板变量         | 内容模板中的变量替换功能                                                |
| AI Actions          | AI 动作          | AI 相关操作面板                                                         |
| Auto-Space          | 自动添加空格     | Rapid ID 表达式多文本项之间自动加空格的设置                             |
| Content Preview     | 内容预览         | 在 Tooltip 中预览内容/备注                                              |
| Force Refresh       | 强制刷新应用界面 | 强制刷新应用界面                                                        |

> **术语体系说明**：原术语"组合插入"已统一规范为"Rapid ID 表达式"。Rapid ID 表达式是贯穿快速插入和直接插入两种触发机制的核心语法，包含单个 Rapid ID 和多个 Rapid ID（用 `+`/`,` 连接）两种形式。原术语"插入功能"已正式命名为"内容插入功能"。"触发 token"等同于代码中的 `TRIGGER_PREFIX`（`*-` / `--`）。

## 设置项

| 英文                 | 中文            | 说明                                                     |
| -------------------- | --------------- | -------------------------------------------------------- |
| Settings             | 设置            | 设置页面                                                 |
| Behavior             | 通用设置        | 行为分组                                                 |
| Data Management      | 数据管理        | 数据管理分组                                             |
| Window Mode          | 窗口模式        | Normal / Minimize to Tray / Always on Top                |
| Normal (window)      | 常规窗口        | 窗口模式选项                                             |
| Minimize to Tray     | 最小化到托盘    | 窗口模式选项                                             |
| Always on Top        | 窗口置顶        | 窗口模式选项                                             |
| Launch at Startup    | 开机自启        | 设置项                                                   |
| Paste Shortcut       | 粘贴快捷键适配  | 设置项                                                   |
| Sound Effects        | 音效            | 设置项                                                   |
| Language             | 语言            | 设置项                                                   |
| Theme                | 主题            | 外观设置                                                 |
| Light                | 浅色            | 主题选项                                                 |
| Dark                 | 深色            | 主题选项                                                 |
| System               | 跟随系统        | 主题选项                                                 |
| Tooltips             | 内容预览        | 设置项名称（指 tooltip 预览功能，不是 Tooltip 组件本身） |
| Import / Export Data | 导入 / 导出数据 | 数据管理功能                                             |

## AI 设置

| 英文                   | 中文           | 说明                  |
| ---------------------- | -------------- | --------------------- |
| AI Engine              | AI 动作        | 设置页 AI 分组        |
| Provider / AI Provider | 提供商         | AI 服务提供商         |
| Provider Binding       | 提供商绑定     | AI 功能到提供商的映射 |
| Provider Type          | 提供商类型     | OpenAI-compatible 等  |
| API Key                | API 密钥       |                       |
| Endpoint               | 端点           | API 地址              |
| Model                  | 模型           | AI 模型名称           |
| Max Tokens             | 最大 Token 数  |                       |
| Temperature            | 温度           | 模型参数              |
| Timeout                | 超时           | 单位：秒              |
| System Prompt          | 系统提示词     |                       |
| Custom Function        | 自定义功能     | 用户自定义 AI 功能    |
| User Prompt Template   | 用户提示词模板 | 自定义功能的模板      |
| Translation            | 翻译           | 内置 AI 功能          |
| Improve Writing        | 写作改进       | 内置 AI 功能          |
| Optimize Prompt        | 提示词优化     | 内置 AI 功能          |
| TikTok Script          | TikTok 脚本    | 内置 AI 功能          |
| X Post                 | X 推文         | 内置 AI 功能          |

## UI 标签与导航

| 英文           | 中文          | 说明                         |
| -------------- | ------------- | ---------------------------- |
| User Guide     | 用户指南      | 引导/帮助弹窗                |
| Help & License | 帮助与许可    |                              |
| Library List   | 库列表        | 侧边栏标题                   |
| Search         | 搜索          | 搜索功能                     |
| Content Type   | 内容类型      | 搜索过滤选项                 |
| Text           | 文本          | 顶层内容类型                 |
| URL            | 链接          | 顶层内容类型                 |
| File           | 文件          | 顶层内容类型（含媒体子分类） |
| Image          | 图片          | File 预览子分类（按扩展名）  |
| Video          | 视频          | File 预览子分类（按扩展名）  |
| Audio          | 音频          | File 预览子分类（按扩展名）  |
| Tags           | 标签          | 内容标签                     |
| Scope          | 范围          | 搜索范围                     |
| Global         | 全局          | 搜索范围选项                 |
| Current        | 当前          | 搜索范围选项（当前库）       |
| Sort By        | 排序方式      |                              |
| Manual         | 手动          | 排序方式                     |
| By Type        | 按类型        | 排序方式                     |
| By Rapid ID    | 按 Rapid ID   | 排序方式                     |
| By Note / Text | 按备注 / 文本 | 排序方式                     |
| Ascending      | 升序          |                              |
| Descending     | 降序          |                              |

## 按钮与操作（按钮文本统一 Title Case）

| 英文               | 中文     | 风格说明           |
| ------------------ | -------- | ------------------ |
| Cancel             | 取消     | Title Case         |
| Close              | 关闭     | Title Case         |
| Delete             | 删除     | Title Case         |
| Remove             | 移除     | Title Case         |
| Save               | 保存     | Title Case         |
| Edit               | 编辑     | Title Case         |
| Create             | 创建     | Title Case         |
| Confirm            | 确认     | Title Case         |
| Rename             | 重命名   | Title Case         |
| Move               | 移动     | Title Case         |
| Insert             | 插入     | Title Case         |
| Import             | 导入     | Title Case         |
| Export             | 导出     | Title Case         |
| Back               | 返回     | Title Case         |
| Retry              | 重试     | Title Case         |
| Clear              | 清空     | Title Case         |
| Reset              | 重置     | Title Case         |
| Star               | 星标     | Title Case         |
| Unstar             | 取消星标 | Title Case         |
| Upgrade            | 升级     | Title Case         |
| Skip / Maybe Later | 稍后再说 | 升级弹窗的跳过按钮 |

## 许可证与升级

| 英文                           | 中文             | 说明               |
| ------------------------------ | ---------------- | ------------------ |
| License Management             | 许可证管理       | 页面标题           |
| License Status                 | 许可证状态       | section 标题       |
| Active                         | 已激活           | 许可证状态         |
| Inactive                       | 未激活           | 许可证状态         |
| Offline Grace Period           | 离线宽限期       | 许可证离线使用期限 |
| License Key                    | 许可证密钥       | 激活码             |
| Single-device lifetime license | 单设备终身许可证 | 许可证说明         |
| Activate Pro                   | 激活专业版       | 按钮               |
| View License                   | 查看许可证       | 按钮               |
| Priority Support               | 优先支持         | 升级功能描述       |
| Early Access                   | 抢先体验新功能   | 升级功能描述       |
| Continuous Updates             | 持续更新         | 升级功能描述       |

## 错误与状态提示

| 英文                      | 中文               | 说明     |
| ------------------------- | ------------------ | -------- |
| Loading...                | 加载中...          |          |
| Processing...             | 处理中...          |          |
| Applying...               | 应用中...          |          |
| Invalid Rapid ID          | 无效的 Rapid ID    | 提示文本 |
| Rapid ID not found        | 未找到 Rapid ID    | 提示文本 |
| Content not found         | 未找到对应内容     | 提示文本 |
| No matching libraries     | 没有匹配的库       |          |
| No matching content found | 没有找到匹配的内容 |          |
| No tags available         | 暂时没有可用的标签 |          |

## 对话框/弹窗

| 英文           | 中文     | 说明           |
| -------------- | -------- | -------------- |
| Image Preview  | 图片预览 | 预览弹窗       |
| Video Preview  | 视频预览 | 预览弹窗       |
| Audio Preview  | 音频预览 | 预览弹窗       |
| Create Content | 创建内容 | 创建弹窗标题   |
| Edit Content   | 编辑内容 | 编辑弹窗标题   |
| Delete Content | 删除内容 | 删除确认弹窗   |
| Move Content   | 移动内容 | 移动弹窗       |
| Create Library | 创建库   | 创建库弹窗     |
| Rename Library | 重命名库 | 重命名库弹窗   |
| Delete Library | 删除库   | 删除库确认弹窗 |

## 模板变量

| 英文                               | 中文                | 说明                           |
| ---------------------------------- | ------------------- | ------------------------------ |
| Template Variable                  | 模板变量            | 内容模板中的 `{{name}}` 占位符 |
| Value for `{{variable}}`           | `{{variable}}` 的值 | 输入提示                       |
| Leave blank to insert empty string | 留空则插入空字符串  | 说明文字                       |

---

## 使用规范

1. **产品名称不翻译**：`PressInsert`、`Rapid ID` 在任何语言环境下保持英文
2. **按钮统一 Title Case**：所有按钮标签首字母大写（Cancel/Save/Delete 等），UI 状态标签除外（`inputIndicator`/`comboIndicator` 中的全大写样式是故意设计的）
3. **Pro 作为产品层级名**：大写的 `Pro`，简称时不加冠词（"Activate Pro"），全称加 `PressInsert Pro`
4. **Free plan / Free version 可互换**：`free plan` 侧重方案限制，`free version` 侧重版本描述，两种均可
5. **导入导出选项**：`Incremental` 译为"增量更新"（更新已有 + 新增），`Overwrite` 译为"覆盖导入"
6. **新增功能时**：务必同时添加 `en.ts` 和 `zh.ts` 对应 key，然后 `npm run i18n:check` 验证
7. **术语分层**：技术文档（本表、README、代码注释、i18n userGuide）统一使用新术语体系（内容插入功能 / 快速插入 / 直接插入 / Rapid ID 表达式 / 触发 token）；营销文案（官网 `www/`）可保留"三条路径"叙事但需以新术语框架重述为"快速插入、直接插入 + 贯穿两者的 Rapid ID 表达式"
8. **代码标识符不强制重命名**：`combo_perform_insert`、`comboInsertKeys` 等内部标识符保留原名，术语规范化仅作用于用户可见层
