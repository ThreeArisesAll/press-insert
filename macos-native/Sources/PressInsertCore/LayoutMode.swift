import Foundation

public enum AppLayoutMode: String, Equatable, Codable, Sendable, CaseIterable {
    case single = "single"
    case split = "split"

    public static let settingKey = "ui_layout_mode"
    public static let narrowSplitLockThreshold: Double = 760.0
    public static let sidebarWidth: Double = 214.0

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

    /// Returns true when Master-Detail Two-Pane Split (214pt left vertical library sidebar +
    /// full-width right single-column workspace) should be active for `width`.
    public func isSplitEffective(forWidth width: Double) -> Bool {
        self == .split && width > Self.narrowSplitLockThreshold
    }

    /// Returns `214.0` when the left vertical library sidebar is active, or `0.0` in single-column
    /// mode and narrow windows (`<= 760pt`).
    public func effectiveSidebarWidth(forWidth width: Double) -> Double {
        isSplitEffective(forWidth: width) ? Self.sidebarWidth : 0.0
    }
}
