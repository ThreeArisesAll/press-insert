import Foundation

public enum TemplateEngine {
    public static func extractVariables(from text: String) -> [String] {
        var names: [String] = []
        var seen = Set<String>()
        var cursor = text.startIndex
        while let token = nextToken(in: text, from: cursor) {
            if isValidName(token.name), seen.insert(token.name).inserted {
                names.append(token.name)
            }
            cursor = token.end
        }
        return names
    }

    public static func render(_ text: String, values: [String: String]) throws -> String {
        var rendered = ""
        var missing: [String] = []
        var seen = Set<String>()
        var cursor = text.startIndex
        while let token = nextToken(in: text, from: cursor) {
            rendered += text[cursor..<token.start]
            if !isValidName(token.name) {
                rendered += text[token.start..<token.end]
            } else if let value = values[token.name] {
                rendered += value
            } else if seen.insert(token.name).inserted {
                missing.append(token.name)
            }
            cursor = token.end
        }
        rendered += text[cursor...]
        if !missing.isEmpty {
            throw TemplateError.missingVariables(missing)
        }
        return rendered
    }

    public static func sanitize(_ value: String, terminal: Bool) -> String {
        if terminal {
            return value
                .replacingOccurrences(of: "\n", with: " ")
                .replacingOccurrences(of: "\r", with: "")
                .replacingOccurrences(of: "\t", with: " ")
        }
        return value.replacingOccurrences(of: "\r", with: "")
    }

    public static func smartDefault(for name: String, now: Date = Date(), calendar: Calendar = .current) -> String? {
        switch name.lowercased() {
        case "date":
            return Self.format(now, "yyyy-MM-dd", calendar: calendar)
        case "time":
            return Self.format(now, "HH:mm", calendar: calendar)
        case "datetime", "timestamp":
            return Self.format(now, "yyyy-MM-dd HH:mm", calendar: calendar)
        case "year":
            return String(calendar.component(.year, from: now))
        case "month":
            return String(format: "%02d", calendar.component(.month, from: now))
        case "day":
            return String(format: "%02d", calendar.component(.day, from: now))
        default:
            return nil
        }
    }

    private static func format(_ date: Date, _ pattern: String, calendar: Calendar) -> String {
        let formatter = DateFormatter()
        formatter.calendar = calendar
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = calendar.timeZone
        formatter.dateFormat = pattern
        return formatter.string(from: date)
    }

    private struct Token {
        var start: String.Index
        var end: String.Index
        var name: String
    }

    private static func nextToken(in text: String, from cursor: String.Index) -> Token? {
        guard let open = text.range(of: "{{", range: cursor..<text.endIndex) else { return nil }
        let nameStart = open.upperBound
        guard let close = text.range(of: "}}", range: nameStart..<text.endIndex) else { return nil }
        let raw = text[nameStart..<close.lowerBound]
        return Token(start: open.lowerBound, end: close.upperBound, name: raw.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    private static func isValidName(_ name: String) -> Bool {
        guard let first = name.first, first.isASCII && first.isLetter else { return false }
        if name.utf8.count > Limits.maxVariableNameLength { return false }
        return name.dropFirst().allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "_") }
    }
}

public struct PendingTemplateJob: Equatable {
    public var id: String
    public var tokens: [RapidToken]
    public var createdAt: Date
    public var targetPID: Int32?
    public var targetBundleID: String?
    public var terminal: Bool

    public init(id: String = UUID().uuidString, tokens: [RapidToken], createdAt: Date = Date(), targetPID: Int32? = nil, targetBundleID: String? = nil, terminal: Bool = false) {
        self.id = id
        self.tokens = tokens
        self.createdAt = createdAt
        self.targetPID = targetPID
        self.targetBundleID = targetBundleID
        self.terminal = terminal
    }
}

public struct PendingTemplateStore {
    public private(set) var job: PendingTemplateJob?
    public init() {}

    public mutating func insert(_ newJob: PendingTemplateJob, now: Date = Date()) {
        evict(now: now)
        job = now.timeIntervalSince(newJob.createdAt) > Limits.pendingTemplateTTL ? nil : newJob
    }

    public mutating func peek(now: Date = Date()) -> PendingTemplateJob? {
        evict(now: now)
        return job
    }

    public mutating func remove(id: String, now: Date = Date()) -> PendingTemplateJob? {
        evict(now: now)
        guard let current = job, current.id == id else { return nil }
        job = nil
        return current
    }

    private mutating func evict(now: Date) {
        if let current = job, now.timeIntervalSince(current.createdAt) > Limits.pendingTemplateTTL {
            job = nil
        }
    }
}

public final class InsertSessionGuard {
    private var owner: String?
    public init() {}

    public func tryBegin(_ owner: String) -> Bool {
        if self.owner != nil { return false }
        self.owner = owner
        return true
    }

    public func end(_ owner: String) {
        if self.owner == owner { self.owner = nil }
    }

    public var isBusy: Bool { owner != nil }
}
