import Foundation
import PressInsertCore

enum L10n {
    static let locales = ["en", "zh-CN", "zh-TW", "ja", "ko"]

    static func text(_ key: String, locale: String) -> String {
        table[locale]?[key] ?? table["en"]?[key] ?? key
    }

    private static let table: [String: [String: String]] = [
        "en": [
            "createLibrary": "New Library",
            "createContent": "New Content",
            "search": "Search",
            "settings": "Settings",
            "insert": "Insert",
            "star": "Star",
            "unstar": "Unstar",
            "swap": "Swap position",
            "edit": "Edit",
            "duplicate": "Duplicate",
            "delete": "Delete",
            "ai": "AI Actions",
            "guide": "User Guide",
            "pro": "Activate Pro",
            "show": "Show PressInsert",
            "quit": "Quit",
            "general": "General",
            "rapid": "Rapid Insert",
            "aiEngine": "AI Engine",
            "save": "Save",
            "cancel": "Cancel",
            "name": "Name",
            "text": "Text",
            "url": "URL",
            "file": "File",
            "alias": "Rapid Alias",
            "note": "Note",
            "tags": "Tags",
            "scopeCurrent": "Current library",
            "scopeGlobal": "All libraries",
            "manual": "Manual",
            "failedInsert": "Failed to insert content.",
            "inserted": "Content inserted successfully",
            "notFoundID": "RAPID ID [%@] NOT FOUND",
            "notFoundAlias": "RAPID ALIAS [%@] NOT FOUND",
            "typing": "TYPING…",
            "accessibility": "Accessibility is required to insert into other apps and to use the global shortcut.",
            "grant": "Grant Accessibility",
            "later": "Not now",
            "purchase": "Purchase Pro",
            "restore": "Restore Purchases",
            "launch": "Launch at Login",
            "minimized": "Start minimized",
            "sound": "Sound effects",
            "theme": "Theme",
            "language": "Interface language",
            "window": "Window mode",
            "normal": "Normal",
            "top": "Always on top",
            "separator": "Join multiple text items",
            "findLost": "Find Lost Files",
            "import": "Import",
            "export": "Export",
            "apply": "Apply",
            "copy": "Copy",
            "open": "Open File",
            "freeLibraries": "Free plan can create at most 2 custom libraries",
            "proRequired": "Import and export require PressInsert Pro",
            "clipboardProtected": "Clipboard History is a built-in library and cannot be deleted.",
            "swapBlocked": "Cannot swap between starred and non-starred content",
            "swapManual": "Same-library swap is available in Manual sort only",
            "imageTooLarge": "Clipboard image was too large and was not saved",
            "bug": "Report a bug",
            "tooltips": "Content preview tooltips",
            "quickBar": "Quick Settings Bar",
        ],
        "zh-CN": [
            "createLibrary": "新建库",
            "createContent": "新建内容",
            "search": "搜索",
            "settings": "设置",
            "insert": "插入",
            "star": "星标",
            "unstar": "取消星标",
            "swap": "交换位置",
            "edit": "编辑",
            "duplicate": "复制",
            "delete": "删除",
            "ai": "AI 操作",
            "guide": "用户指南",
            "pro": "激活 Pro",
            "show": "显示 PressInsert",
            "quit": "退出",
            "general": "通用",
            "rapid": "迅捷插入",
            "aiEngine": "AI 引擎",
            "save": "保存",
            "cancel": "取消",
            "normal": "常规",
            "top": "始终置顶",
            "findLost": "找回丢失文件",
            "import": "导入",
            "export": "导出",
        ],
        "zh-TW": [
            "createLibrary": "新增庫",
            "createContent": "新增內容",
            "search": "搜尋",
            "settings": "設定",
            "insert": "插入",
            "guide": "使用者指南",
            "general": "一般",
            "rapid": "迅捷插入",
            "aiEngine": "AI 引擎",
            "normal": "一般",
            "top": "永遠置頂",
        ],
        "ja": [
            "createLibrary": "ライブラリを作成",
            "createContent": "内容を作成",
            "search": "検索",
            "settings": "設定",
            "insert": "挿入",
            "guide": "ユーザーガイド",
            "general": "一般",
            "rapid": "ラピッド挿入",
            "aiEngine": "AI エンジン",
            "normal": "通常",
            "top": "常に前面",
        ],
        "ko": [
            "createLibrary": "라이브러리 만들기",
            "createContent": "내용 만들기",
            "search": "검색",
            "settings": "설정",
            "insert": "삽입",
            "guide": "사용자 가이드",
            "general": "일반",
            "rapid": "빠른 삽입",
            "aiEngine": "AI 엔진",
            "normal": "보통",
            "top": "항상 위",
        ],
    ]
}

enum ThemeChoice: String, CaseIterable, Codable {
    case system, light, dark
}

struct UIPreferences: Codable {
    var theme: ThemeChoice = .system
    var locale: String = Locale.preferredLanguages.first.map { language in
        if language.hasPrefix("zh-Hant") || language.hasPrefix("zh-TW") { return "zh-TW" }
        if language.hasPrefix("zh") { return "zh-CN" }
        if language.hasPrefix("ja") { return "ja" }
        if language.hasPrefix("ko") { return "ko" }
        return "en"
    } ?? "en"
    var soundEnabled = true
    var tooltips = false
    var separatorGroup = true
    var quickSettings = true
    var hideUserGuide = false
    var startMinimized = false
    var launchAtLogin = false
    var selectedLibraryID: Int64?
    var sortMode: String = SortMode.manual.rawValue
    var sortDirection: String = SortDirection.asc.rawValue
}
