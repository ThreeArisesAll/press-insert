import Foundation

public struct LibraryRecord: Equatable, Identifiable, Sendable {
    public var id: Int64
    public var name: String
    public var kind: LibraryKind
    public var position: Int64
    public var createdAt: Int64
    public var updatedAt: Int64

    public init(id: Int64, name: String, kind: LibraryKind, position: Int64, createdAt: Int64, updatedAt: Int64) {
        self.id = id
        self.name = name
        self.kind = kind
        self.position = position
        self.createdAt = createdAt
        self.updatedAt = updatedAt
    }
}

public struct ContentRecord: Equatable, Identifiable, Sendable {
    public var id: Int64
    public var rapidID: Int64
    public var libraryID: Int64
    public var kind: ContentKind
    public var textValue: String?
    public var filePath: String?
    public var noteText: String?
    public var tags: [String]
    public var isStarred: Bool
    public var position: Int64
    public var createdAt: Int64
    public var updatedAt: Int64
    public var urlValue: String?
    public var thumbnailPath: String?
    public var rapidAlias: String?
    public var contentFingerprint: String?
    public var thumbnailFingerprint: String?

    public init(
        id: Int64,
        rapidID: Int64,
        libraryID: Int64,
        kind: ContentKind,
        textValue: String? = nil,
        filePath: String? = nil,
        noteText: String? = nil,
        tags: [String] = [],
        isStarred: Bool = false,
        position: Int64,
        createdAt: Int64,
        updatedAt: Int64,
        urlValue: String? = nil,
        thumbnailPath: String? = nil,
        rapidAlias: String? = nil,
        contentFingerprint: String? = nil,
        thumbnailFingerprint: String? = nil
    ) {
        self.id = id
        self.rapidID = rapidID
        self.libraryID = libraryID
        self.kind = kind
        self.textValue = textValue
        self.filePath = filePath
        self.noteText = noteText
        self.tags = tags
        self.isStarred = isStarred
        self.position = position
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.urlValue = urlValue
        self.thumbnailPath = thumbnailPath
        self.rapidAlias = rapidAlias
        self.contentFingerprint = contentFingerprint
        self.thumbnailFingerprint = thumbnailFingerprint
    }

    public var previewText: String {
        switch kind {
        case .text: return textValue ?? ""
        case .url: return urlValue ?? ""
        case .file: return filePath ?? ""
        }
    }
}

public struct LicenseRecord: Equatable, Sendable {
    public var isActive: Bool
    public var licenseKey: String?
    public var machineCode: String?
    public var activatedAt: Int64?
    public var lastValidatedAt: Int64?
    public var consecutiveFailures: Int32
}

public enum RapidToken: Equatable, Sendable {
    case id(Int64)
    case alias(String)
}

public enum InsertPart: Equatable, Sendable {
    case text(String)
    case filePath(String)

    public var isFile: Bool {
        if case .filePath = self { return true }
        return false
    }
}

public enum InsertStep: Equatable, Sendable {
    case paste(part: InsertPart, partIndex: Int)
    case skip(partIndex: Int)
}

public enum TemplateError: Error, Equatable {
    case missingVariables([String])
}

public struct PersistedWindowGeometry: Equatable, Codable, Sendable {
    public var x: Int32
    public var y: Int32
    public var width: UInt32
    public var height: UInt32

    public init(x: Int32, y: Int32, width: UInt32, height: UInt32) {
        self.x = x
        self.y = y
        self.width = width
        self.height = height
    }
}

public struct MonitorBounds: Equatable, Sendable {
    public var x: Int32
    public var y: Int32
    public var width: UInt32
    public var height: UInt32

    public init(x: Int32, y: Int32, width: UInt32, height: UInt32) {
        self.x = x
        self.y = y
        self.width = width
        self.height = height
    }
}

public enum DataPaths {
    public static func supportDirectory(e2e: Bool, override: String? = ProcessInfo.processInfo.environment["PRESSINSERT_DATA_DIR"]) -> URL {
        if let override, !override.isEmpty {
            return URL(fileURLWithPath: override, isDirectory: true)
        }
        let base = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support", isDirectory: true)
        let name = e2e ? Limits.nativeE2EBundleIdentifier : Limits.productionBundleIdentifier
        return base.appendingPathComponent(name, isDirectory: true)
    }

    public static func logDirectory(e2e: Bool, dataDirectory: URL) -> URL {
        if e2e {
            return dataDirectory.appendingPathComponent("logs", isDirectory: true)
        }
        return FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Logs/PressInsert", isDirectory: true)
    }
}

public enum GeometryMath {
    public static func fits(_ geometry: PersistedWindowGeometry, monitors: [MonitorBounds]) -> Bool {
        monitors.contains { monitor in
            contains(geometry, in: monitor)
        }
    }

    public static func contains(_ geometry: PersistedWindowGeometry, in monitor: MonitorBounds) -> Bool {
        if geometry.width == 0 || geometry.height == 0 || monitor.width == 0 || monitor.height == 0 {
            return false
        }
        let right = Int64(geometry.x) + Int64(geometry.width)
        let bottom = Int64(geometry.y) + Int64(geometry.height)
        let monitorRight = Int64(monitor.x) + Int64(monitor.width)
        let monitorBottom = Int64(monitor.y) + Int64(monitor.height)
        return Int64(geometry.x) >= Int64(monitor.x)
            && Int64(geometry.y) >= Int64(monitor.y)
            && right <= monitorRight
            && bottom <= monitorBottom
    }
}

public func unixNow() -> Int64 {
    Int64(Date().timeIntervalSince1970)
}

public func displayLibraries(_ libraries: [LibraryRecord]) -> [LibraryRecord] {
    let clipboard = libraries.filter { $0.kind == .clipboard }.sorted { $0.position < $1.position || ($0.position == $1.position && $0.id < $1.id) }
    let custom = libraries.filter { $0.kind != .clipboard }.sorted { $0.position < $1.position || ($0.position == $1.position && $0.id < $1.id) }
    return clipboard + custom
}
