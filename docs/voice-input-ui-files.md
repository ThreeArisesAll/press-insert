# 语音输入功能 — 前端 UI 文件清单

> 本文档记录语音输入功能涉及的所有前端 UI 文件，作为重构与维护的参考。

## 核心页面

| 文件                             | 说明                                                            |
| -------------------------------- | --------------------------------------------------------------- |
| `src/pages/LocalAsr.tsx`         | 语音识别主面板（ASR 模型选择、录音状态、转写结果）              |
| `src/pages/QaPanel.tsx`          | 问答面板（AI 问答交互、状态栏、音量指示）                       |
| `src/pages/ComputerUsePanel.tsx` | PressInsert Computer Use 面板（精简 UI、实时转写）              |
| `src/pages/ComputerUseGlow.tsx`  | PressInsert Computer Use 全屏彩虹边缘光带（独立窗口，仅 macOS） |
| `src/pages/Style.tsx`            | 提示词风格管理页（编辑器、列表、CRUD）                          |
| `src/pages/History.tsx`          | 历史记录页（筛选、列表、详情）                                  |
| `src/pages/Overview.tsx`         | 总览页（用量统计、周图表、Provider 卡片）                       |
| `src/pages/Vocab.tsx`            | 词汇表管理页（热词增删、分类）                                  |
| `src/pages/Translation.tsx`      | 翻译设置页（语言对选择、参数配置）                              |
| `src/pages/SelectionAsk.tsx`     | 划词提问页（文本选择、AI 问答）                                 |
| `src/pages/Atoms.tsx`            | 共享原子组件（PageHeader、Card、Pill、Btn、Collapsible）        |

## 组件

| 文件                              | 说明                                                |
| --------------------------------- | --------------------------------------------------- |
| `src/components/Capsule.tsx`      | 录音胶囊窗口（独立透明窗口，220×110，录音状态动画） |
| `src/components/Onboarding.tsx`   | 语音输入引导页（首次使用引导流程）                  |
| `src/components/WindowChrome.tsx` | 窗口标题栏（拖拽区域、窗口控制按钮）                |
| `src/components/SavedToast.tsx`   | 保存提示浮层（成功/失败状态）                       |

## 设置页组件

| 文件                                                                 | 说明                                     |
| -------------------------------------------------------------------- | ---------------------------------------- |
| `src/components/modals/settings/components/MicrophoneSelect.tsx`     | 麦克风选择器（设备列表、音量电平表）     |
| `src/components/modals/settings/components/LocalModelSection.tsx`    | 本地模型配置区（模型选择、参数设置）     |
| `src/components/modals/settings/components/ClaudeConsoleSection.tsx` | Claude 控制台配置区（API Key、模型参数） |

## 通用 UI 组件（语音功能使用）

| 文件                                          | 说明                                   |
| --------------------------------------------- | -------------------------------------- |
| `src/components/ui/SelectLite.tsx`            | 轻量下拉选择器（语言选择、模型选择等） |
| `src/components/ContentList/AudioPreview.tsx` | 音频预览播放器（录音回放）             |

## 样式体系参考

| 文件                                          | 说明                                                              |
| --------------------------------------------- | ----------------------------------------------------------------- |
| `tailwind.config.js`                          | Tailwind 语义 color token 定义（primary、surface、foreground 等） |
| `src/index.css`                               | 亮/暗主题 CSS 变量定义（HSL 格式）                                |
| `src/components/modals/settings/constants.ts` | STYLES 常量（panel、aiCard、aiInput、aiInlineButton 等）          |

## 窗口架构

语音输入功能使用 Tauri 多窗口架构，各窗口通过 URL 参数 `?window=` 路由：

| 窗口                          | URL 参数                    | 对应入口文件                     |
| ----------------------------- | --------------------------- | -------------------------------- |
| 主窗口                        | 默认                        | `src/main.jsx`                   |
| 胶囊窗口                      | `?window=capsule`           | `src/components/Capsule.tsx`     |
| PressInsert Computer Use      | `?window=computer-use`      | `src/pages/ComputerUsePanel.tsx` |
| PressInsert Computer Use 光带 | `?window=computer-use-glow` | `src/pages/ComputerUseGlow.tsx`  |
