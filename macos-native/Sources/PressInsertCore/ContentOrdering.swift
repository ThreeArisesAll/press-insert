import Foundation

public enum ContentOrdering {
    public static func compareStarGroup(_ a: ContentRecord, _ b: ContentRecord) -> Int {
        if a.isStarred && !b.isStarred { return -1 }
        if !a.isStarred && b.isStarred { return 1 }
        return 0
    }

    public static func comparePosition(_ a: ContentRecord, _ b: ContentRecord) -> Int {
        if a.position != b.position { return a.position < b.position ? -1 : 1 }
        if a.id != b.id { return a.id < b.id ? -1 : 1 }
        return 0
    }

    public static func display(_ contents: [ContentRecord], mode: SortMode, direction: SortDirection) -> [ContentRecord] {
        if mode == .manual {
            return contents.sorted { compareStarGroup($0, $1) != 0 ? compareStarGroup($0, $1) < 0 : comparePosition($0, $1) < 0 }
        }
        let dir = direction == .desc ? -1 : 1
        return contents.sorted { lhs, rhs in
            let star = compareStarGroup(lhs, rhs)
            if star != 0 { return star < 0 }
            let ranked: Int
            switch mode {
            case .manual:
                ranked = comparePosition(lhs, rhs)
            case .contentType:
                ranked = compareType(lhs, rhs)
            case .rapidID:
                ranked = lhs.rapidID == rhs.rapidID ? 0 : (lhs.rapidID < rhs.rapidID ? -1 : 1)
            case .note:
                ranked = compareNote(lhs, rhs)
            case .rapidAlias:
                ranked = compareAlias(lhs, rhs)
            }
            if ranked == 0 { return comparePosition(lhs, rhs) < 0 }
            return ranked * dir < 0
        }
    }

    public static func repositionAfterStarToggle(_ contents: [ContentRecord], updated: ContentRecord) -> [ContentRecord] {
        let others = contents.filter { $0.id != updated.id && $0.libraryID == updated.libraryID }
            .sorted { comparePosition($0, $1) < 0 }
        let starred = others.filter(\.isStarred)
        let unstarred = others.filter { !$0.isStarred }
        let libraryOrder = updated.isStarred
            ? [updated] + starred + unstarred
            : starred + [updated] + unstarred
        let rewritten = libraryOrder.enumerated().map { index, item -> ContentRecord in
            var copy = item
            copy.position = Int64(index)
            return copy
        }
        let rest = contents.filter { $0.libraryID != updated.libraryID && $0.id != updated.id }
        return rest + rewritten
    }

    public static func repositionAfterDuplicate(_ libraryContents: [ContentRecord], copyBySourceID: [Int64: Int64]) -> [ContentRecord] {
        let copyIDs = Set(copyBySourceID.values)
        let nonCopies = libraryContents.filter { !copyIDs.contains($0.id) }
            .sorted { compareStarGroup($0, $1) != 0 ? compareStarGroup($0, $1) < 0 : comparePosition($0, $1) < 0 }
        var positions: [Int64: Int64] = [:]
        var cursor: Int64 = 0
        for item in nonCopies {
            positions[item.id] = cursor
            cursor += 1
            if let copyID = copyBySourceID[item.id] {
                positions[copyID] = cursor
                cursor += 1
            }
        }
        return libraryContents.map { item in
            var copy = item
            if let next = positions[item.id] { copy.position = next }
            return copy
        }
    }

    private static func compareType(_ a: ContentRecord, _ b: ContentRecord) -> Int {
        let priorityA = typePriority(a)
        let priorityB = typePriority(b)
        if priorityA != priorityB { return priorityA < priorityB ? -1 : 1 }
        let extA = FileKinds.fileExtension(a.filePath ?? "")
        let extB = FileKinds.fileExtension(b.filePath ?? "")
        if extA != extB { return extA < extB ? -1 : 1 }
        if a.rapidID != b.rapidID { return a.rapidID < b.rapidID ? -1 : 1 }
        return 0
    }

    private static func typePriority(_ content: ContentRecord) -> Int {
        switch content.kind {
        case .text: return 0
        case .url: return 1
        case .file:
            switch FileKinds.previewCategory(path: content.filePath ?? "") {
            case .image: return 2
            case .video: return 3
            case .audio: return 4
            case .generic: return 5
            }
        }
    }

    private static func compareNote(_ a: ContentRecord, _ b: ContentRecord) -> Int {
        switch (a.noteText, b.noteText) {
        case let (lhs?, rhs?):
            let order = lhs.localizedStandardCompare(rhs)
            if order != .orderedSame { return order == .orderedAscending ? -1 : 1 }
            return a.rapidID == b.rapidID ? 0 : (a.rapidID < b.rapidID ? -1 : 1)
        case (_?, nil): return -1
        case (nil, _?): return 1
        case (nil, nil):
            return a.rapidID == b.rapidID ? 0 : (a.rapidID < b.rapidID ? -1 : 1)
        }
    }

    private static func compareAlias(_ a: ContentRecord, _ b: ContentRecord) -> Int {
        switch (a.rapidAlias, b.rapidAlias) {
        case let (lhs?, rhs?):
            let order = lhs.localizedStandardCompare(rhs)
            if order != .orderedSame { return order == .orderedAscending ? -1 : 1 }
            return a.rapidID == b.rapidID ? 0 : (a.rapidID < b.rapidID ? -1 : 1)
        case (_?, nil): return -1
        case (nil, _?): return 1
        case (nil, nil):
            return a.rapidID == b.rapidID ? 0 : (a.rapidID < b.rapidID ? -1 : 1)
        }
    }
}

public enum SelectionModel {
    public static func computeRange(orderedIDs: [Int64], anchor: Int64, target: Int64) -> [Int64] {
        guard let anchorIndex = orderedIDs.firstIndex(of: anchor), let targetIndex = orderedIDs.firstIndex(of: target) else {
            return [target]
        }
        let start = min(anchorIndex, targetIndex)
        let end = max(anchorIndex, targetIndex)
        return Array(orderedIDs[start...end])
    }

    public static func navigationIndex(current: Int, direction: NavigationDirection, total: Int, pageJump: Int = Limits.pageJumpSize) -> Int? {
        if total == 0 { return nil }
        switch direction {
        case .first: return 0
        case .last: return total - 1
        case .prev: return current == -1 ? total - 1 : (current - 1 + total) % total
        case .next: return current == -1 ? 0 : (current + 1) % total
        case .prevPage: return current == -1 ? 0 : max(0, current - pageJump)
        case .nextPage: return current == -1 ? min(total - 1, pageJump - 1) : min(total - 1, current + pageJump)
        }
    }

    public struct Plan: Equatable {
        public var targetIndex: Int
        public var range: Bool
    }

    public static func planKeyboard(
        direction: NavigationDirection,
        shift: Bool,
        selectedID: Int64?,
        focusID: Int64?,
        orderedIDs: [Int64]
    ) -> Plan? {
        let total = orderedIDs.count
        if total == 0 { return nil }
        func index(of id: Int64?) -> Int {
            guard let id, let found = orderedIDs.firstIndex(of: id) else { return -1 }
            return found
        }
        let currentIndex = index(of: selectedID)
        let rawFocus = index(of: focusID)
        let focusIndex = focusID == nil ? currentIndex : (rawFocus == -1 ? currentIndex : rawFocus)
        let canUseFocus = shift && selectedID != nil && focusIndex != -1
        let base = canUseFocus ? focusIndex : currentIndex
        guard let target = navigationIndex(current: base, direction: direction, total: total) else { return nil }
        return Plan(targetIndex: target, range: canUseFocus)
    }
}

public enum NavigationDirection: Sendable {
    case first, last, prev, next, prevPage, nextPage
}

public struct SearchFilters: Equatable {
    public var query = ""
    public var scopeIsGlobal = false
    public var kinds: [ContentKind] = []
    public var tags: [String] = []
    public var libraryID: Int64?
    public var matchRapidID = true
    public var matchRapidAlias = true
    public var matchNote = true

    public init() {}

    public var isActive: Bool {
        !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !kinds.isEmpty || !tags.isEmpty
    }
}

public enum ContentSearch {
    public static func filter(_ contents: [ContentRecord], filters: SearchFilters, libraryNames: [Int64: String]) -> [ContentRecord] {
        let query = filters.query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let selectedTags = filters.tags.map(Tags.normalize).filter { !$0.isEmpty }
        let scoped: [ContentRecord]
        if !filters.scopeIsGlobal, let libraryID = filters.libraryID {
            scoped = contents.filter { $0.libraryID == libraryID }
        } else {
            scoped = contents
        }
        let matched = scoped.filter { content in
            if !filters.kinds.isEmpty && !filters.kinds.contains(content.kind) { return false }
            let contentTags = content.tags.map(Tags.normalize).filter { !$0.isEmpty }
            if !selectedTags.isEmpty && !selectedTags.contains(where: { contentTags.contains($0) }) { return false }
            if query.isEmpty { return true }
            var sources = [content.textValue ?? "", content.urlValue ?? ""]
            if filters.matchNote { sources.append(content.noteText ?? "") }
            sources.append(contentTags.joined(separator: " "))
            if filters.scopeIsGlobal { sources.append(libraryNames[content.libraryID] ?? "") }
            if filters.matchRapidID { sources.append(String(content.rapidID)) }
            if filters.matchRapidAlias, let alias = content.rapidAlias { sources.append(alias) }
            if content.kind == .file { sources.append(content.filePath ?? "") }
            return sources.contains { PinyinMatcher.matches($0, query: query) }
        }
        if filters.scopeIsGlobal {
            return matched.sorted { lhs, rhs in
                let star = ContentOrdering.compareStarGroup(lhs, rhs)
                if star != 0 { return star < 0 }
                if lhs.updatedAt != rhs.updatedAt { return lhs.updatedAt > rhs.updatedAt }
                return ContentOrdering.comparePosition(lhs, rhs) < 0
            }
        }
        return ContentOrdering.display(matched, mode: .manual, direction: .asc)
    }
}
