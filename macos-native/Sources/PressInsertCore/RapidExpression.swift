import Foundation

public enum RapidExpression {
    public static func extract(from buffer: String) -> (tokens: [RapidToken], consumedCharacters: Int)? {
        var bestIndex: String.Index?
        var bestPrefixCount = 0
        for prefix in Limits.triggerPrefixes {
            var search = buffer.startIndex
            var found: String.Index?
            while let range = buffer.range(of: prefix, range: search..<buffer.endIndex) {
                found = range.lowerBound
                search = range.upperBound
            }
            if let found {
                if bestIndex == nil || found > bestIndex! {
                    bestIndex = found
                    bestPrefixCount = prefix.count
                }
            }
        }
        guard let tokenStart = bestIndex else { return nil }
        let token = buffer[tokenStart...]
        if token.count <= bestPrefixCount { return nil }
        let expression = token.dropFirst(bestPrefixCount)
        guard let tokens = parse(String(expression)) else { return nil }
        return (tokens, token.count)
    }

    public static func parse(_ expression: String) -> [RapidToken]? {
        var tokens: [RapidToken] = []
        for raw in expression.split(omittingEmptySubsequences: false, whereSeparator: { $0 == "+" || $0 == "," }) {
            let segment = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            if segment.isEmpty { return nil }
            if segment.allSatisfy(\.isASCIIDigit) {
                guard let value = Int64(segment), value > 0 else { return nil }
                tokens.append(.id(value))
                continue
            }
            let chars = Array(segment)
            guard chars.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }) else {
                return nil
            }
            guard chars.contains(where: { $0.isASCII && $0.isLetter }) else { return nil }
            tokens.append(.alias(segment.lowercased()))
        }
        return tokens.isEmpty ? nil : tokens
    }

    public static func validateAlias(_ raw: String?) -> String? {
        guard let raw else { return nil }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return nil }
        if trimmed.count > Limits.maxRapidAliasLength { return nil }
        let chars = Array(trimmed)
        guard chars.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }) else {
            return nil
        }
        guard chars.contains(where: { $0.isASCII && $0.isLetter }) else { return nil }
        return trimmed
    }

    public static func append(_ character: Character, to buffer: inout String) {
        buffer.append(character)
        while buffer.utf8.count > Limits.triggerBufferMaxBytes {
            buffer.removeFirst()
        }
    }
}

public struct TriggerBuffer {
    public private(set) var text = ""
    public var lastInput: Date?
    public var lastForegroundPID: Int32?

    public init() {}

    public mutating func prepare(now: Date, foregroundPID: Int32?, selfPID: Int32) {
        if foregroundPID == selfPID {
            text = ""
            lastInput = now
            lastForegroundPID = foregroundPID
            return
        }
        if lastForegroundPID != foregroundPID {
            text = ""
            lastForegroundPID = foregroundPID
        }
        if let lastInput, now.timeIntervalSince(lastInput) > Limits.triggerIdleReset {
            text = ""
        }
    }

    public mutating func append(_ character: Character, now: Date) {
        RapidExpression.append(character, to: &text)
        lastInput = now
    }

    public mutating func backspace(now: Date) {
        if !text.isEmpty { text.removeLast() }
        lastInput = now
    }

    public mutating func takeEnter(now: Date) -> (tokens: [RapidToken], consumedCharacters: Int)? {
        let match = RapidExpression.extract(from: text)
        text = ""
        lastInput = now
        return match
    }
}

private extension Character {
    var isASCIIDigit: Bool { isASCII && isNumber && wholeNumberValue != nil }
}
