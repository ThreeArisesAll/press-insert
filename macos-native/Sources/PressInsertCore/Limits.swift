import Foundation

public enum Limits {
    public static let freeCustomLibraryLimit = 2
    public static let maxLibraryContentItems = 1000
    public static let maxLibraryName = 100
    public static let maxTextLength = 256 * 1024
    public static let maxNoteLength = 5 * 1024
    public static let maxTagsPerContent = 8
    public static let maxTagLength = 64
    public static let maxRapidAliasLength = 64
    public static let maxRapidID: Int64 = 9_007_199_254_740_991
    public static let maxFileBytes: UInt64 = 1024 * 1024 * 1024
    public static let maxThumbnailBytes: UInt64 = 4 * 1024 * 1024
    public static let thumbnailMaxWidth = 640
    public static let thumbnailMaxHeight = 400
    public static let maxClipboardImagePixels = 32_000_000
    public static let maxClipboardImageRawBytes = 64 * 1024 * 1024
    public static let triggerBufferMaxBytes = 128
    public static let triggerIdleReset: TimeInterval = 8
    public static let pendingTemplateTTL: TimeInterval = 300
    public static let maxTemplateValues = 50
    public static let maxTemplateValueBytes = 100_000
    public static let maxVariableNameLength = 32
    public static let backupInterval: TimeInterval = 24 * 60 * 60
    public static let maxBackups = 5
    public static let maxLogRetentionDays = 30
    public static let sqliteBusyTimeoutMilliseconds = 5000
    public static let pageJumpSize = 10
    public static let maxImportLibraries = 1000
    public static let maxImportContents = 1_000_000
    public static let defaultZipUncompressedCap: UInt64 = 2 * 1024 * 1024 * 1024
    public static let manifestMaxBytes: UInt64 = 64 * 1024 * 1024

    public static let clipboardLibraryName = "Clipboard History"
    public static let productionBundleIdentifier = "com.press-insert.desktop"
    public static let nativeBundleIdentifier = "com.press-insert.macos-native"
    public static let nativeE2EBundleIdentifier = "com.press-insert.macos-native.e2e"
    public static let storeProductID = "com.pressinsert.pro"
    public static let aiKeychainService = "press-insert.ai-provider-api-key"
    public static let bugReportURL = "https://pressinsert.threeaa.com/bug-report"

    public static let triggerPrefixes = ["*-", "--", "=-"]
    public static let terminalBundleIDs: Set<String> = [
        "com.apple.Terminal",
        "com.googlecode.iterm2",
        "net.kovidgoyal.kitty",
        "org.alacritty",
        "dev.warp.Warp-Stable",
        "co.zeit.hyper",
        "io.wez.wezterm",
        "com.mitchellh.ghostty",
    ]
    public static let playableVideoExtensions: Set<String> = ["mp4", "mov", "m4v"]
    public static let imageExtensions: Set<String> = [
        "jpg", "jpeg", "png", "gif", "bmp", "webp", "svg", "tiff", "tif", "ico", "heic", "heif", "avif",
    ]
    public static let audioExtensions: Set<String> = [
        "mp3", "wav", "ogg", "flac", "aac", "m4a", "wma", "opus", "aiff", "alac",
    ]
    public static let videoExtensions: Set<String> = [
        "mp4", "mov", "m4v", "webm", "mkv", "avi", "wmv", "flv", "mpeg", "mpg", "ts", "3gp", "ogv",
    ]

    public static let textClipboardReadyTimeoutMs = 120
    public static let textClipboardPollMs = 20
    public static let fileClipboardReadyTimeoutMs = 420
    public static let fileClipboardPollMs = 40
    public static let textFocusTimeoutMs = 520
    public static let textFocusPollMs = 35
    public static let fileFocusTimeoutMs = 1250
    public static let fileFocusPollMs = 60
    public static let textInterPartDelayMs = 80
    public static let fileInterPartDelayMs = 140
    public static let textRestoreDelayMs = 60
    public static let fileRestoreDelayMs = 120

    public static let allPartsSkippedMessage = "All parts were skipped due to unavailable file payloads"
}

public enum ContentKind: String, Codable, Equatable, Sendable {
    case text
    case url
    case file
}

public enum LibraryKind: String, Codable, Equatable, Sendable {
    case clipboard
    case custom
}

public enum PreviewCategory: String, Equatable, Sendable {
    case image, video, audio, generic
}

public enum SortMode: String, Equatable, Sendable, CaseIterable {
    case manual
    case contentType = "content-type"
    case note
    case rapidID = "rapid-id"
    case rapidAlias = "rapid-alias"
}

public enum SortDirection: String, Equatable, Sendable {
    case asc, desc
}

public enum WindowBehavior: String, Equatable, Sendable {
    case normal
    case alwaysOnTop = "always-on-top"
    case minimize

    public static func parse(_ raw: String) -> WindowBehavior? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let unquoted = trimmed.trimmingCharacters(in: CharacterSet(charactersIn: "\""))
        switch unquoted {
        case "normal": return .normal
        case "always-on-top": return .alwaysOnTop
        case "minimize": return .minimize
        default: return nil
        }
    }

    /// macOS settings only offer Normal and Always on Top. A stored `minimize`
    /// value (the Windows-only mode) is presented as Normal and is not rewritten
    /// until the user picks a macOS mode.
    public var macOSPresentation: WindowBehavior {
        self == .alwaysOnTop ? .alwaysOnTop : .normal
    }
}
