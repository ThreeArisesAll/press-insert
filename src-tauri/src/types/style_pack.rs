use serde::{Deserialize, Serialize};

use super::builtin_prompts::{
    default_formal_style_system_prompt, default_light_style_system_prompt,
    default_raw_style_system_prompt, default_structured_style_system_prompt,
};
use super::polish::PolishMode;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum StylePackKind {
    Builtin,
    Custom,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct StylePackExample {
    pub title: Option<String>,
    pub input: String,
    pub output: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
pub struct StylePack {
    pub id: String,
    pub name: String,
    pub description: String,
    pub author: Option<String>,
    pub version: String,
    pub kind: StylePackKind,
    pub base_mode: PolishMode,
    pub prompt: String,
    pub examples: Vec<StylePackExample>,
    pub tags: Vec<String>,
    pub icon_path: Option<String>,
    pub created_at: Option<String>,
    pub updated_at: Option<String>,
    pub enabled: bool,
    pub active: bool,
    pub recommended_model: Option<String>,
    pub compatible_app_version: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct StylePackRuntimeDiagnostics {
    pub pack_id: String,
    pub pack_name: String,
    pub pack_prompt: String,
    pub pack_prompt_chars: usize,
    pub context_premise: String,
    pub context_premise_chars: usize,
    pub hotword_block: String,
    pub hotword_block_chars: usize,
    pub history_instruction: String,
    pub history_instruction_chars: usize,
    pub single_turn_prompt: String,
    pub single_turn_prompt_chars: usize,
    pub multi_turn_prompt: String,
    pub multi_turn_prompt_chars: usize,
    pub working_languages: Vec<String>,
    pub hotwords: Vec<String>,
    pub context_window_minutes: u32,
    pub includes_context_premise: bool,
    pub includes_hotword_block: bool,
    pub includes_history_instruction: bool,
    pub preview_omits_front_app: bool,
}

impl Default for StylePack {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            description: String::new(),
            author: None,
            version: "1.0.0".into(),
            kind: StylePackKind::Custom,
            base_mode: PolishMode::Light,
            prompt: String::new(),
            examples: Vec::new(),
            tags: Vec::new(),
            icon_path: None,
            created_at: None,
            updated_at: None,
            enabled: true,
            active: false,
            recommended_model: None,
            compatible_app_version: None,
        }
    }
}

pub const BUILTIN_STYLE_PACK_RAW_ID: &str = "builtin.raw";
pub const BUILTIN_STYLE_PACK_LIGHT_ID: &str = "builtin.light";
pub const BUILTIN_STYLE_PACK_STRUCTURED_ID: &str = "builtin.structured";
pub const BUILTIN_STYLE_PACK_FORMAL_ID: &str = "builtin.formal";

pub fn builtin_style_pack_id(mode: PolishMode) -> &'static str {
    match mode {
        PolishMode::Raw => BUILTIN_STYLE_PACK_RAW_ID,
        PolishMode::Light => BUILTIN_STYLE_PACK_LIGHT_ID,
        PolishMode::Structured => BUILTIN_STYLE_PACK_STRUCTURED_ID,
        PolishMode::Formal => BUILTIN_STYLE_PACK_FORMAL_ID,
    }
}

pub fn default_active_style_pack_id() -> String {
    BUILTIN_STYLE_PACK_LIGHT_ID.to_string()
}

pub fn builtin_style_pack_for_mode(mode: PolishMode) -> StylePack {
    match mode {
        PolishMode::Raw => StylePack {
            id: BUILTIN_STYLE_PACK_RAW_ID.into(),
            name: "Raw".into(),
            description: "Preserve the original word order, tone, and information density; only do necessary sentence breaking and punctuation.".into(),
            author: Some("PressInsert".into()),
            version: "1.0.0".into(),
            kind: StylePackKind::Builtin,
            base_mode: PolishMode::Raw,
            prompt: default_raw_style_system_prompt(),
            examples: vec![StylePackExample {
                title: Some("Minimal Cleanup".into()),
                input: "今天下午那个会先别取消我晚点再确认一下然后把下周二也先空出来".into(),
                output: "今天下午那个会先别取消，我晚点再确认一下。然后把下周二也先空出来。".into(),
            }],
            tags: vec!["Raw".into(), "Minimal Rewrite".into()],
            icon_path: None,
            created_at: None,
            updated_at: None,
            enabled: true,
            active: false,
            recommended_model: None,
            compatible_app_version: Some(env!("CARGO_PKG_VERSION").into()),
        },
        PolishMode::Light => StylePack {
            id: BUILTIN_STYLE_PACK_LIGHT_ID.into(),
            name: "Light Polish".into(),
            description: "Clean up spoken transcriptions into natural, fluent text. Remove filler words and repetition while preserving the original meaning and tone. Do not expand facts.".into(),
            author: Some("PressInsert + community".into()),
            version: "2.0.0".into(),
            kind: StylePackKind::Builtin,
            base_mode: PolishMode::Light,
            prompt: default_light_style_system_prompt(),
            examples: vec![
                StylePackExample {
                    title: Some("Engineering Direct + Technical Term Restoration".into()),
                    input: "嗯我们目前看了一下没什么大问题就是缓存策略可能要改一下哦对了脱肯也得重新申请一下".into(),
                    output: "目前没什么大问题，缓存策略需要调整。另外，Token 也需要重新申请。".into(),
                },
                StylePackExample {
                    title: Some("Natural Polish (No Expansion)".into()),
                    input: "那个我觉得这个方案吧大概可以但是可能在性能上还要再看看".into(),
                    output: "我觉得这个方案大概可以，但性能上还要再看看。".into(),
                },
                StylePackExample {
                    title: Some("Model & Version Correction".into()),
                    input: "今天克劳德 4.7 跟双子座 3.5 都更新了一下嗯感觉克劳迪这个版本写代码强了不少卡布奇诺那个 checkpoint 也据说打过了 GPT 5.5".into(),
                    output: "今天 Claude 4.7 和 Gemini 3.5 都更新了，感觉 Claude 这个版本写代码强了不少。Cappuccino 那个 Checkpoint 据说也打过了 GPT 5.5。".into(),
                },
            ],
            tags: vec!["Light Polish".into(), "Strong Correction".into()],
            icon_path: None,
            created_at: None,
            updated_at: None,
            enabled: true,
            active: false,
            recommended_model: None,
            compatible_app_version: Some(env!("CARGO_PKG_VERSION").into()),
        },
        PolishMode::Structured => StylePack {
            id: BUILTIN_STYLE_PACK_STRUCTURED_ID.into(),
            name: "Clear Structure".into(),
            description: "Organize dictated text into clearly structured output, grouping by topic when needed. Preserve all information without expanding facts.".into(),
            author: Some("PressInsert + community".into()),
            version: "2.0.0".into(),
            kind: StylePackKind::Builtin,
            base_mode: PolishMode::Structured,
            prompt: default_structured_style_system_prompt(),
            examples: vec![
                StylePackExample {
                    title: Some("Long GitHub Request · 4 Topics".into()),
                    input: "呃那个啥帮我给GitHub提个请求啊就是首先我要上传代码还有修复一下之前那个页面闪退的bug然后还有新增一个暗色模式的功能好像还有接口请求超时的问题也得改一改对了顺便把README文档更新一下里面的安装步骤写错了还有依赖包版本要降级一下不然跑不起来另外还有侧边栏排版错乱、手机端适配有问题也一起处理下然后还有日志打印太多冗余信息要精简掉还有那个头像上传格式限制没做好还要加个校验哦对了还有合并一下分支冲突的代码别忘了还有把没用的注释全部删掉清理一下项目垃圾文件还有新增两个接口路由优化一下加载速度缓存策略也改一改 检查一下有哪些 issues。".into(),
                    output: "帮忙给 GitHub 提个请求，主要包含以下内容：\n\n1. 代码与功能优化\n   (a) 上传最新代码，修复页面闪退的 bug。\n   (b) 新增暗色模式功能。\n   (c) 解决接口请求超时的问题。\n   (d) 优化路由以及加载的缓存策略。\n   (e) 清理冗余日志打印，精简信息。\n2. 文档与配置调整\n   (a) 更新 README 文档，修正安装步骤错误。\n   (b) 降级依赖包版本，确保程序正常运行。\n3. 界面与交互修复\n   (a) 修复侧边栏排版混乱及手机端适配问题。\n   (b) 完善头像上传功能，增加格式限制与校验。\n4. 项目清理与合并\n   (a) 合并分支冲突。\n   (b) 删除无用注释，清理项目垃圾文件。\n   (c) 处理新增的两个接口。\n\n最后再检查一下还有哪些 issue 需要处理。".into(),
                },
                StylePackExample {
                    title: Some("Numbered Daily Report · Still Restructured".into()),
                    input: "今天我做了三件事。第一，跟客户开了个对齐会，确认了下周的交付节点。第二，跟设计组同步了新版的视觉稿，提了一些反馈。第三，写了一版周报初稿发给老板。明天计划继续推进客户那边的需求文档，另外还要跟运营组开个会讨论下个月的活动。".into(),
                    output: "今天的工作小结如下：\n\n1. 客户对接\n   (a) 召开对齐会，确认下周交付节点。\n   (b) 明天继续推进客户的需求文档。\n2. 设计与文档\n   (a) 与设计组同步新版视觉稿并反馈意见。\n   (b) 撰写周报初稿并发送给老板。\n3. 跨组协作\n   (a) 明天与运营组就下月活动进行讨论。".into(),
                },
                StylePackExample {
                    title: Some("AI Daily · Multi-Topic Expansion".into()),
                    input: "大家晚上好欢迎收看今天的AI日报多位社区人士确认谷歌已经把即将发布的双子座 3.2 改名成 3.5 据悉只是名字变了有用户展示了代号卡布奇诺的 Gemini 3.5 Pro Checkpoint 输出结果测试者称新 checkpoint 表现极佳达到 SOTA 水平打过了 GPT 5.5 上海人工智能实验室发布 35B 科学多模态模型 InternS2 Preview 官方称核心表现媲美万亿参数规模模型并首发材料晶体结构生成能力阿里正式发布 Coder 1.0 把这个平台从 AI IDE 升级为 Agent 自主开发工作台用户仅需定义需求 Agent 团队就可以自主完成执行与交付社区用户发现把配置中 features 分类下的 remote control 改成 true Windows Codex 应用就可以解锁远程控制功能今天的资讯播送完了明天见".into(),
                    output: "大家晚上好，欢迎收看今天的 AI 日报。\n\n1. 谷歌模型更名与表现\n   (a) 多位社区人士确认，谷歌已将即将发布的 Gemini 3.2 版本更名为 Gemini 3.5。据悉，这仅为名称变更。\n   (b) 有用户展示了代号为 Cappuccino 的 Gemini 3.5 Pro Checkpoint 输出结果。\n   (c) 测试者称新的 Checkpoint 表现极佳，据称已达到 SOTA 水平，并击败了 GPT 5.5。\n2. 上海人工智能实验室发布新模型\n   (a) 实验室发布 35B 科学多模态模型 InternS2 Preview。\n   (b) 官方称其核心表现媲美万亿参数规模模型，并首发材料晶体结构生成能力。\n3. 阿里 Coder 1.0 升级\n   (a) 阿里正式发布 Coder 1.0，宣布将该平台从 AI IDE 升级为 Agent 自主开发工作台。\n   (b) 用户仅需定义需求，Agent 团队即可自主完成执行与交付。\n4. Windows Codex 远程控制\n   (a) 据社区用户发现，通过在配置中 features 分类下将 remote control 的参数值更改为 true，Windows Codex 应用可解锁远程控制功能。\n\n今天的资讯播送完了，明天见！".into(),
                },
            ],
            tags: vec!["AI Coding".into(), "Technical Structuring".into()],
            icon_path: None,
            created_at: None,
            updated_at: None,
            enabled: true,
            active: false,
            recommended_model: None,
            compatible_app_version: Some(env!("CARGO_PKG_VERSION").into()),
        },
        PolishMode::Formal => StylePack {
            id: BUILTIN_STYLE_PACK_FORMAL_ID.into(),
            name: "Formal Expression".into(),
            description: "Produce formal expressions suitable for workplace communication and emails. Do not expand facts.".into(),
            author: Some("PressInsert + community".into()),
            version: "2.0.0".into(),
            kind: StylePackKind::Builtin,
            base_mode: PolishMode::Formal,
            prompt: default_formal_style_system_prompt(),
            examples: vec![
                StylePackExample {
                    title: Some("Engineering Formal + Field Normalization".into()),
                    input: "嗯那个老板我跟你说下今天的发布我们可能要推迟因为测试还没跑完然后那个西克瑞特 key 还没拿到".into(),
                    output: "今天的发布需要推迟，原因有二：测试尚未完成；Secret Key 尚未获取。".into(),
                },
                StylePackExample {
                    title: Some("Remove Filler".into()),
                    input: "嗯这次发版前我们看了一下其实问题不大但还是建议把缓存改一改".into(),
                    output: "本次发版整体问题不大，建议调整缓存策略。".into(),
                },
                StylePackExample {
                    title: Some("Email Scenario · Greeting & Signature Detection".into()),
                    input: "嗯老张你好啊那个昨天发你的合同你看了没我们这边领导比较急想催一下你那边大概什么时候能反馈先这样吧".into(),
                    output: "老张，你好：\n\n昨天发您的合同是否已查阅？我方领导较为着急，希望您能告知预计的反馈时间。\n\n祝好".into(),
                },
            ],
            tags: vec!["Formal Expression".into(), "Strong Correction".into()],
            icon_path: None,
            created_at: None,
            updated_at: None,
            enabled: true,
            active: false,
            recommended_model: None,
            compatible_app_version: Some(env!("CARGO_PKG_VERSION").into()),
        },
    }
}

pub fn builtin_style_packs() -> Vec<StylePack> {
    vec![
        builtin_style_pack_for_mode(PolishMode::Raw),
        builtin_style_pack_for_mode(PolishMode::Light),
        builtin_style_pack_for_mode(PolishMode::Structured),
        builtin_style_pack_for_mode(PolishMode::Formal),
    ]
}
