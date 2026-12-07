import Foundation

public enum AppLayoutMode: String, Equatable, Codable, Sendable, CaseIterable {
    case single = "single"
    case split = "split"

    public static let settingKey = "ui_layout_mode"
    public static let narrowSplitLockThreshold: Double = 760.0

    public var settingValue: String {
        rawValue
    }

    public static func parseSetting(_ raw: String?) -> AppLayoutMode {
        guard let raw else { return .single }
        let normalized = raw
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "\"'"))
            .lowercased()
        switch normalized {
        case "split", "twopane", "two-pane", "two_pane":
            return .split
        default:
            return .single
        }
    }

    public func isSplitEffective(forWidth width: Double) -> Bool {
        self == .split && width > Self.narrowSplitLockThreshold
    }

    public func effectiveColumnCount(forWidth width: Double) -> Int {
        isSplitEffective(forWidth: width) ? 2 : 1
    }
}
