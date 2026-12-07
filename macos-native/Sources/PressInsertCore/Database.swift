import Foundation

public final class PressInsertDatabase {
    private let connection = SQLiteConnection()
    public let path: String
    public let dataDirectory: URL

    public init(dataDirectory: URL) throws {
        self.dataDirectory = dataDirectory
        try FileManager.default.createDirectory(at: dataDirectory, withIntermediateDirectories: true)
        path = dataDirectory.appendingPathComponent("pi.db").path
        try connection.open(path)
        try migrate()
    }

    public func close() { connection.close() }

    private func migrate() throws {
        try connection.execute(
            """
            CREATE TABLE IF NOT EXISTS libraries (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                library_type TEXT NOT NULL,
                position INTEGER NOT NULL,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            )
            """
        )
        try connection.execute(
            """
            CREATE TABLE IF NOT EXISTS contents (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                rapid_id INTEGER NOT NULL,
                library_id INTEGER NOT NULL,
                content_type TEXT NOT NULL,
                text_value TEXT,
                file_path TEXT,
                note_text TEXT,
                tags TEXT NOT NULL DEFAULT '[]',
                content_fingerprint TEXT,
                is_starred BOOLEAN NOT NULL DEFAULT 0,
                position INTEGER NOT NULL,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL,
                url_value TEXT,
                thumbnail_path TEXT,
                thumbnail_fingerprint TEXT,
                rapid_alias TEXT,
                FOREIGN KEY (library_id) REFERENCES libraries(id) ON DELETE CASCADE
            )
            """
        )
        do {
            try connection.execute("ALTER TABLE contents ADD COLUMN thumbnail_fingerprint TEXT")
        } catch {
            let message = String(describing: error).lowercased()
            if !message.contains("duplicate column") { throw error }
        }
        try connection.execute(
            """
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )
            """
        )
        try connection.execute(
            """
            CREATE TABLE IF NOT EXISTS license (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                license_key TEXT,
                machine_code TEXT,
                instance_id TEXT,
                activated_at INTEGER,
                last_validated_at INTEGER,
                expires_at INTEGER,
                consecutive_failures INTEGER NOT NULL DEFAULT 0,
                last_failure_at INTEGER,
                deactivated_at INTEGER,
                deactivation_pending_sync INTEGER NOT NULL DEFAULT 0,
                deactivation_sync_attempts INTEGER NOT NULL DEFAULT 0,
                last_deactivation_sync_error TEXT,
                is_active BOOLEAN NOT NULL DEFAULT 0
            )
            """
        )
        try connection.execute("INSERT OR IGNORE INTO license (id) VALUES (1)")
        try connection.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_contents_rapid_id ON contents(rapid_id)")
        try connection.execute("CREATE INDEX IF NOT EXISTS idx_contents_library_position ON contents(library_id, position)")
        try connection.execute("CREATE INDEX IF NOT EXISTS idx_contents_library_fingerprint ON contents(library_id, content_fingerprint)")
        try connection.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_contents_rapid_alias_lower ON contents(LOWER(rapid_alias)) WHERE rapid_alias IS NOT NULL"
        )
        try ensureClipboardLibrary()
    }

    public func ensureClipboardLibrary() throws {
        var existing = false
        try connection.query("SELECT id FROM libraries WHERE library_type = 'clipboard' LIMIT 1") { _ in existing = true }
        if existing { return }
        let now = unixNow()
        try connection.transaction {
            try connection.run("UPDATE libraries SET position = position + 1, updated_at = ?1", bind: { $0.bind(1, now) })
            try connection.run(
                "INSERT INTO libraries (name, library_type, position, created_at, updated_at) VALUES (?1, 'clipboard', 0, ?2, ?2)",
                bind: {
                    $0.bind(1, Limits.clipboardLibraryName)
                    $0.bind(2, now)
                }
            )
        }
    }

    public func libraries() throws -> [LibraryRecord] {
        var rows: [LibraryRecord] = []
        try connection.query("SELECT id, name, library_type, position, created_at, updated_at FROM libraries ORDER BY position ASC, id ASC") { statement in
            rows.append(
                LibraryRecord(
                    id: statement.int(0),
                    name: statement.text(1) ?? "",
                    kind: statement.text(2) == "clipboard" ? .clipboard : .custom,
                    position: statement.int(3),
                    createdAt: statement.int(4),
                    updatedAt: statement.int(5)
                )
            )
        }
        return rows
    }

    public func isPremium() throws -> Bool {
        var active = false
        try connection.query("SELECT is_active FROM license WHERE id = 1") { statement in
            active = statement.int(0) == 1
        }
        return active
    }

    public func setPremiumActive(_ active: Bool) throws {
        let now = unixNow()
        try connection.run(
            "UPDATE license SET is_active = ?1, activated_at = COALESCE(activated_at, ?2), last_validated_at = ?2 WHERE id = 1",
            bind: {
                $0.bind(1, active ? Int64(1) : 0)
                $0.bind(2, now)
            }
        )
    }

    public func createLibrary(name: String) throws -> LibraryRecord {
        let normalized = try normalizeLibraryName(name)
        let premium = try isPremium()
        let now = unixNow()
        var createdID: Int64 = 0
        try connection.transaction {
            if !premium {
                var count: Int64 = 0
                try connection.query("SELECT COUNT(*) FROM libraries WHERE library_type = 'custom'") { count = $0.int(0) }
                if count >= Int64(Limits.freeCustomLibraryLimit) {
                    throw DatabaseError.freeLibraryLimit
                }
            }
            var next: Int64 = 0
            try connection.query("SELECT COALESCE(MAX(position), -1) + 1 FROM libraries") { next = $0.int(0) }
            try connection.run(
                "INSERT INTO libraries (name, library_type, position, created_at, updated_at) VALUES (?1, 'custom', ?2, ?3, ?3)",
                bind: {
                    $0.bind(1, normalized)
                    $0.bind(2, next)
                    $0.bind(3, now)
                }
            )
            createdID = connection.lastInsertID()
        }
        return try library(id: createdID)
    }

    public func renameLibrary(id: Int64, name: String) throws {
        let normalized = try normalizeLibraryName(name)
        try connection.run(
            "UPDATE libraries SET name = ?1, updated_at = ?2 WHERE id = ?3",
            bind: {
                $0.bind(1, normalized)
                $0.bind(2, unixNow())
                $0.bind(3, id)
            }
        )
    }

    public func deleteLibrary(id: Int64) throws {
        let library = try library(id: id)
        if library.kind == .clipboard {
            throw DatabaseError.validation("Clipboard History cannot be deleted")
        }
        try connection.transaction {
            try connection.run("DELETE FROM contents WHERE library_id = ?1", bind: { $0.bind(1, id) })
            try connection.run("DELETE FROM libraries WHERE id = ?1", bind: { $0.bind(1, id) })
        }
    }

    public func clearLibrary(id: Int64) throws {
        let contents = try contents(in: id)
        try connection.run("DELETE FROM contents WHERE library_id = ?1", bind: { $0.bind(1, id) })
        for content in contents {
            try cleanupOwnedFiles(of: content)
        }
    }

    public func reorderCustomLibraries(_ orderedIDs: [Int64]) throws {
        try connection.transaction {
            for (index, id) in orderedIDs.enumerated() {
                try connection.run(
                    "UPDATE libraries SET position = ?1, updated_at = ?2 WHERE id = ?3 AND library_type = 'custom'",
                    bind: {
                        $0.bind(1, Int64(index))
                        $0.bind(2, unixNow())
                        $0.bind(3, id)
                    }
                )
            }
        }
    }

    public func contents(in libraryID: Int64) throws -> [ContentRecord] {
        try loadContents("SELECT \(contentColumns) FROM contents WHERE library_id = ?1 ORDER BY position ASC, id ASC") {
            $0.bind(1, libraryID)
        }
    }

    public func allContents() throws -> [ContentRecord] {
        try loadContents("SELECT \(contentColumns) FROM contents ORDER BY library_id ASC, position ASC, id ASC")
    }

    public func content(id: Int64) throws -> ContentRecord {
        let rows = try loadContents("SELECT \(contentColumns) FROM contents WHERE id = ?1") { $0.bind(1, id) }
        guard let first = rows.first else { throw DatabaseError.notFound }
        return first
    }

    public func createText(libraryID: Int64, text: String, note: String? = nil, tags: [String] = [], alias: String? = nil) throws -> ContentRecord {
        if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            throw DatabaseError.validation("text_value cannot be empty")
        }
        if text.count > Limits.maxTextLength {
            throw DatabaseError.validation("text_value too long")
        }
        return try insertContent(
            libraryID: libraryID,
            kind: .text,
            text: text,
            note: try normalizeNote(note),
            tags: Tags.normalizeAll(tags).tags,
            alias: alias
        )
    }

    public func createURL(libraryID: Int64, url: String, note: String? = nil, tags: [String] = [], alias: String? = nil, thumbnailPath: String? = nil) throws -> ContentRecord {
        let trimmed = url.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty || !(trimmed.hasPrefix("http://") || trimmed.hasPrefix("https://")) {
            throw DatabaseError.validation("url_value must start with http:// or https://")
        }
        if url.count > Limits.maxTextLength {
            throw DatabaseError.validation("url_value too long")
        }
        return try insertContent(
            libraryID: libraryID,
            kind: .url,
            url: url,
            note: try normalizeNote(note),
            tags: Tags.normalizeAll(tags).tags,
            alias: alias,
            thumbnailPath: thumbnailPath
        )
    }

    public func createFile(libraryID: Int64, path: String, note: String? = nil, tags: [String] = [], alias: String? = nil, fingerprint: String? = nil) throws -> ContentRecord {
        let canonical = try validateUserFile(path)
        return try insertContent(
            libraryID: libraryID,
            kind: .file,
            filePath: canonical,
            note: try normalizeNote(note),
            tags: Tags.normalizeAll(tags).tags,
            alias: alias,
            fingerprint: fingerprint
        )
    }

    public func replaceClipboardText(libraryID: Int64, text: String) throws -> ContentRecord {
        if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            throw DatabaseError.validation("text_value cannot be empty")
        }
        if let existing = try duplicateContent(libraryID: libraryID, column: "text_value", value: text, replacementPath: nil, fingerprint: nil) {
            return existing
        }
        return try createText(libraryID: libraryID, text: text)
    }

    public func replaceClipboardURL(libraryID: Int64, url: String) throws -> ContentRecord {
        if let existing = try duplicateContent(libraryID: libraryID, column: "url_value", value: url, replacementPath: nil, fingerprint: nil) {
            return existing
        }
        return try createURL(libraryID: libraryID, url: url)
    }

    public func replaceClipboardFile(libraryID: Int64, path: String, fingerprint: String?) throws -> ContentRecord {
        if let fingerprint {
            if let existing = try duplicateContent(
                libraryID: libraryID,
                column: "content_fingerprint",
                value: fingerprint,
                replacementPath: path,
                fingerprint: fingerprint
            ) {
                return existing
            }
        } else if let existing = try duplicateContent(libraryID: libraryID, column: "file_path", value: path, replacementPath: nil, fingerprint: nil) {
            return existing
        }
        return try createFile(libraryID: libraryID, path: path, fingerprint: fingerprint)
    }

    public func updateContent(
        id: Int64,
        text: String? = nil,
        url: String? = nil,
        filePath: String? = nil,
        note: String? = nil,
        tags: [String]? = nil,
        alias: String?? = nil,
        clearNote: Bool = false
    ) throws -> ContentRecord {
        let current = try content(id: id)
        var nextText = current.textValue
        var nextURL = current.urlValue
        var nextFile = current.filePath
        var nextNote = clearNote ? nil : current.noteText
        if let note { nextNote = try normalizeNote(note) }
        var nextTags = current.tags
        if let tags { nextTags = Tags.normalizeAll(tags).tags }
        var nextAlias = current.rapidAlias
        if let alias { nextAlias = try validatedAlias(alias, excluding: id) }
        if let text {
            if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || text.count > Limits.maxTextLength {
                throw DatabaseError.validation("text_value is invalid")
            }
            nextText = text
        }
        if let url {
            let trimmed = url.trimmingCharacters(in: .whitespacesAndNewlines)
            if !(trimmed.hasPrefix("http://") || trimmed.hasPrefix("https://")) {
                throw DatabaseError.validation("url_value must start with http:// or https://")
            }
            nextURL = url
        }
        if let filePath {
            nextFile = try validateUserFile(filePath)
        }
        let tagsJSON = try jsonString(nextTags)
        try connection.run(
            """
            UPDATE contents
            SET text_value = ?1, url_value = ?2, file_path = ?3, note_text = ?4, tags = ?5, rapid_alias = ?6, updated_at = ?7
            WHERE id = ?8
            """,
            bind: {
                $0.bind(1, nextText)
                $0.bind(2, nextURL)
                $0.bind(3, nextFile)
                $0.bind(4, nextNote)
                $0.bind(5, tagsJSON)
                $0.bind(6, nextAlias)
                $0.bind(7, unixNow())
                $0.bind(8, id)
            }
        )
        return try content(id: id)
    }

    public func updateRapidAlias(id: Int64, alias: String?) throws -> ContentRecord {
        let normalized = alias?.trimmingCharacters(in: .whitespacesAndNewlines)
        let target: String? = (normalized?.isEmpty == false) ? normalized : nil
        return try updateContent(id: id, alias: .some(target))
    }

    public func updateRapidID(id: Int64, rapidID: Int64) throws -> ContentRecord {
        if rapidID <= 0 || rapidID > Limits.maxRapidID {
            throw DatabaseError.validation("Rapid ID is out of range")
        }
        var conflict = false
        try connection.query("SELECT id FROM contents WHERE rapid_id = ?1 AND id != ?2", bind: {
            $0.bind(1, rapidID)
            $0.bind(2, id)
        }) { _ in conflict = true }
        if conflict { throw DatabaseError.validation("Rapid ID is already in use") }
        try connection.run("UPDATE contents SET rapid_id = ?1, updated_at = ?2 WHERE id = ?3", bind: {
            $0.bind(1, rapidID)
            $0.bind(2, unixNow())
            $0.bind(3, id)
        })
        return try content(id: id)
    }

    public func deleteContents(ids: [Int64]) throws {
        for id in ids {
            if let existing = try? content(id: id) {
                try connection.run("DELETE FROM contents WHERE id = ?1", bind: { $0.bind(1, id) })
                try cleanupOwnedFiles(of: existing)
            }
        }
    }

    public func setStarred(id: Int64, starred: Bool) throws -> [ContentRecord] {
        let current = try content(id: id)
        var updated = current
        updated.isStarred = starred
        updated.updatedAt = unixNow()
        let library = try contents(in: current.libraryID)
        let rewritten = ContentOrdering.repositionAfterStarToggle(library, updated: updated)
        try connection.transaction {
            for item in rewritten where item.libraryID == current.libraryID {
                try connection.run(
                    "UPDATE contents SET is_starred = ?1, position = ?2, updated_at = ?3 WHERE id = ?4",
                    bind: {
                        $0.bind(1, item.id == id ? (starred ? Int64(1) : 0) : (item.isStarred ? Int64(1) : 0))
                        $0.bind(2, item.position)
                        $0.bind(3, item.id == id ? updated.updatedAt : item.updatedAt)
                        $0.bind(4, item.id)
                    }
                )
            }
        }
        return try contents(in: current.libraryID)
    }

    public func applyStarToggles(idsInVisibleOrder: [Int64]) throws {
        var working = try allContents()
        let visible = idsInVisibleOrder
        for id in visible.reversed() {
            guard let current = working.first(where: { $0.id == id }) else { continue }
            var updated = current
            updated.isStarred.toggle()
            working = ContentOrdering.repositionAfterStarToggle(working, updated: updated)
        }
        try connection.transaction {
            let now = unixNow()
            for item in working where visible.contains(item.id) || true {
                try connection.run(
                    "UPDATE contents SET is_starred = ?1, position = ?2, updated_at = ?3 WHERE id = ?4",
                    bind: {
                        $0.bind(1, item.isStarred ? Int64(1) : 0)
                        $0.bind(2, item.position)
                        $0.bind(3, visible.contains(item.id) ? now : item.updatedAt)
                        $0.bind(4, item.id)
                    }
                )
            }
        }
    }

    public func updatePositions(_ positions: [(id: Int64, position: Int64)]) throws {
        try connection.transaction {
            let now = unixNow()
            for item in positions {
                try connection.run("UPDATE contents SET position = ?1, updated_at = ?2 WHERE id = ?3", bind: {
                    $0.bind(1, item.position)
                    $0.bind(2, now)
                    $0.bind(3, item.id)
                })
            }
        }
    }

    public func duplicate(ids: [Int64]) throws -> [ContentRecord] {
        var copyBySource: [Int64: Int64] = [:]
        var libraryIDs = Set<Int64>()
        for id in ids {
            let source = try content(id: id)
            libraryIDs.insert(source.libraryID)
            let created: ContentRecord
            switch source.kind {
            case .text:
                created = try createText(libraryID: source.libraryID, text: source.textValue ?? "", note: source.noteText, tags: source.tags)
            case .url:
                created = try createURL(libraryID: source.libraryID, url: source.urlValue ?? "", note: source.noteText, tags: source.tags, thumbnailPath: source.thumbnailPath)
            case .file:
                created = try createFile(libraryID: source.libraryID, path: source.filePath ?? "", note: source.noteText, tags: source.tags, fingerprint: source.contentFingerprint)
            }
            if source.isStarred {
                try connection.run("UPDATE contents SET is_starred = 1 WHERE id = ?1", bind: { $0.bind(1, created.id) })
            }
            copyBySource[source.id] = created.id
        }
        for libraryID in libraryIDs {
            let rows = try contents(in: libraryID)
            let rewritten = ContentOrdering.repositionAfterDuplicate(rows, copyBySourceID: copyBySource)
            try updatePositions(rewritten.map { ($0.id, $0.position) })
        }
        return try copyBySource.values.map { try content(id: $0) }
    }

    public func transfer(idsInOrder: [Int64], toLibraryID: Int64) throws {
        let movable = try idsInOrder.compactMap { id -> ContentRecord? in
            let row = try content(id: id)
            return row.libraryID == toLibraryID ? nil : row
        }
        for content in movable.reversed() {
            try transferOne(content, to: toLibraryID)
        }
        try enforceLimit(libraryID: toLibraryID)
    }

    public func swapPositions(sourceID: Int64, targetID: Int64) throws {
        let source = try content(id: sourceID)
        let target = try content(id: targetID)
        if source.isStarred != target.isStarred {
            throw DatabaseError.validation("Cannot swap between starred and non-starred content")
        }
        try updatePositions([(source.id, target.position), (target.id, source.position)])
    }

    public func moveGroup(sourceIDs: [Int64], below targetID: Int64) throws {
        let target = try content(id: targetID)
        let sources = try sourceIDs.map { try content(id: $0) }.sorted { $0.position < $1.position }
        if sources.contains(where: { $0.isStarred != target.isStarred }) {
            throw DatabaseError.validation("Cannot swap between starred and non-starred content")
        }
        if sources.contains(where: { $0.id == target.id }) { return }
        let all = try contents(in: target.libraryID)
        let sourceSet = Set(sources.map(\.id))
        let remaining = all.filter { !sourceSet.contains($0.id) }.sorted { $0.position < $1.position }
        var rebuilt: [(Int64, Int64)] = []
        var cursor: Int64 = 0
        for item in remaining {
            rebuilt.append((item.id, cursor))
            cursor += 1
            if item.id == target.id {
                for source in sources where source.libraryID == target.libraryID {
                    rebuilt.append((source.id, cursor))
                    cursor += 1
                }
            }
        }
        try updatePositions(rebuilt.map { ($0.0, $0.1) })
    }

    /// Reorders dragged items relative to `targetID` within the same library (supporting cross-star-group
    /// moves by adopting the target's star state), or transfers them into `target`'s library when dragged
    /// across libraries.
    public func moveByDrag(sourceIDs: [Int64], toTargetID targetID: Int64) throws {
        var seen = Set<Int64>()
        let uniqueSourceIDs = sourceIDs.filter { seen.insert($0).inserted }
        guard !uniqueSourceIDs.isEmpty, !uniqueSourceIDs.contains(targetID) else { return }

        let target = try content(id: targetID)
        let fetchedSources = try uniqueSourceIDs.map { try content(id: $0) }

        if fetchedSources.contains(where: { $0.libraryID != target.libraryID }) {
            try transfer(idsInOrder: uniqueSourceIDs, toLibraryID: target.libraryID)
            return
        }

        let all = try contents(in: target.libraryID).sorted {
            let star = ContentOrdering.compareStarGroup($0, $1)
            return star != 0 ? star < 0 : ContentOrdering.comparePosition($0, $1) < 0
        }
        let sourceSet = Set(uniqueSourceIDs)
        let orderedSources = all.filter { sourceSet.contains($0.id) }
        guard !orderedSources.isEmpty else { return }
        guard let targetIndex = all.firstIndex(where: { $0.id == targetID }) else { return }

        let sameStarGroup = orderedSources.allSatisfy { $0.isStarred == target.isStarred }
        let allBeforeTarget = orderedSources.allSatisfy { source in
            guard let idx = all.firstIndex(where: { $0.id == source.id }) else { return false }
            return idx < targetIndex
        }
        let insertAfterTarget = sameStarGroup && allBeforeTarget

        let remaining = all.filter { !sourceSet.contains($0.id) }
        var starred = remaining.filter(\.isStarred)
        var unstarred = remaining.filter { !$0.isStarred }

        let moved = orderedSources.map { item -> ContentRecord in
            var copy = item
            copy.isStarred = target.isStarred
            return copy
        }

        if target.isStarred {
            if let idx = starred.firstIndex(where: { $0.id == targetID }) {
                starred.insert(contentsOf: moved, at: insertAfterTarget ? idx + 1 : idx)
            } else {
                starred.append(contentsOf: moved)
            }
        } else {
            if let idx = unstarred.firstIndex(where: { $0.id == targetID }) {
                unstarred.insert(contentsOf: moved, at: insertAfterTarget ? idx + 1 : idx)
            } else {
                unstarred.append(contentsOf: moved)
            }
        }

        let combined = starred + unstarred
        try connection.transaction {
            let now = unixNow()
            for (index, item) in combined.enumerated() {
                try connection.run(
                    "UPDATE contents SET is_starred = ?1, position = ?2, updated_at = ?3 WHERE id = ?4",
                    bind: {
                        $0.bind(1, item.isStarred ? Int64(1) : 0)
                        $0.bind(2, Int64(index))
                        $0.bind(3, sourceSet.contains(item.id) ? now : item.updatedAt)
                        $0.bind(4, item.id)
                    }
                )
            }
        }
    }

    public func contents(for tokens: [RapidToken]) throws -> [ContentRecord]? {
        var resolved: [ContentRecord] = []
        for token in tokens {
            switch token {
            case .id(let id):
                let rows = try loadContents("SELECT \(contentColumns) FROM contents WHERE rapid_id = ?1") { $0.bind(1, id) }
                guard let row = rows.first else { return nil }
                resolved.append(row)
            case .alias(let alias):
                let rows = try loadContents("SELECT \(contentColumns) FROM contents WHERE rapid_alias IS NOT NULL AND LOWER(rapid_alias) = ?1") {
                    $0.bind(1, alias.lowercased())
                }
                guard let row = rows.first else { return nil }
                resolved.append(row)
            }
        }
        return resolved
    }

    public func enforceLimit(libraryID: Int64) throws {
        var count: Int64 = 0
        try connection.query("SELECT COUNT(*) FROM contents WHERE library_id = ?1", bind: { $0.bind(1, libraryID) }) { count = $0.int(0) }
        let overflow = count - Int64(Limits.maxLibraryContentItems)
        if overflow <= 0 { return }
        var victims: [ContentRecord] = []
        try connection.query(
            "SELECT \(contentColumns) FROM contents WHERE library_id = ?1 ORDER BY created_at ASC LIMIT ?2",
            bind: {
                $0.bind(1, libraryID)
                $0.bind(2, overflow)
            }
        ) { statement in
            victims.append(readContent(statement))
        }
        for victim in victims {
            try connection.run("DELETE FROM contents WHERE id = ?1", bind: { $0.bind(1, victim.id) })
            try cleanupOwnedFiles(of: victim)
        }
    }

    public func updateFilePath(id: Int64, path: String) throws {
        try connection.run("UPDATE contents SET file_path = ?1, updated_at = ?2 WHERE id = ?3", bind: {
            $0.bind(1, path)
            $0.bind(2, unixNow())
            $0.bind(3, id)
        })
    }

    public func updateThumbnail(id: Int64, path: String) throws {
        try connection.run("UPDATE contents SET thumbnail_path = ?1, updated_at = ?2 WHERE id = ?3", bind: {
            $0.bind(1, path)
            $0.bind(2, unixNow())
            $0.bind(3, id)
        })
    }

    public func setting(_ key: String) throws -> String? {
        var value: String?
        try connection.query("SELECT value FROM settings WHERE key = ?1", bind: { $0.bind(1, key) }) { value = $0.text(0) }
        return value
    }

    public func setSetting(_ key: String, _ value: String) throws {
        try connection.run("INSERT OR REPLACE INTO settings (key, value) VALUES (?1, ?2)", bind: {
            $0.bind(1, key)
            $0.bind(2, value)
        })
    }

    public func layoutMode() throws -> AppLayoutMode {
        AppLayoutMode.parseSetting(try setting(AppLayoutMode.settingKey))
    }

    public func setLayoutMode(_ mode: AppLayoutMode) throws {
        try setSetting(AppLayoutMode.settingKey, mode.settingValue)
    }

    public func separatorPair() throws -> (separator: String, sentenceEnd: String) {
        let separator = try setting("pi_multi_token_separator") ?? " "
        let end = try setting("pi_multi_token_sentence_end") ?? ""
        return (separator, end)
    }

    public func maybeBackup(now: Date = Date()) throws {
        let backupDirectory = dataDirectory.appendingPathComponent("backups", isDirectory: true)
        try FileManager.default.createDirectory(at: backupDirectory, withIntermediateDirectories: true)
        let files = (try? FileManager.default.contentsOfDirectory(at: backupDirectory, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
        let dbBackups = files.filter { $0.lastPathComponent.hasPrefix("pi_") && $0.pathExtension == "db" }
        let newest = dbBackups.compactMap { url -> Date? in
            (try? url.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
        }.max()
        guard BackupPolicy.shouldCreateBackup(newestBackup: newest, now: now) else { return }
        try connection.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone.current
        formatter.dateFormat = "yyyyMMdd_HHmmss"
        let destination = backupDirectory.appendingPathComponent("pi_\(formatter.string(from: now)).db")
        if FileManager.default.fileExists(atPath: destination.path) { return }
        try FileManager.default.copyItem(at: URL(fileURLWithPath: path), to: destination)
        let sorted = dbBackups.sorted { lhs, rhs in
            let left = (try? lhs.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            let right = (try? rhs.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            return left < right
        }
        let overflow = sorted.count + 1 - Limits.maxBackups
        if overflow > 0 {
            for url in sorted.prefix(overflow) {
                try? FileManager.default.removeItem(at: url)
            }
        }
    }

    public func clipboardLibraryID() throws -> Int64 {
        try ensureClipboardLibrary()
        var id: Int64 = 0
        try connection.query("SELECT id FROM libraries WHERE library_type = 'clipboard' ORDER BY position ASC, id ASC LIMIT 1") { id = $0.int(0) }
        return id
    }

    private func transferOne(_ original: ContentRecord, to libraryID: Int64) throws {
        let now = unixNow()
        let tagsJSON = try jsonString(original.tags)
        try connection.transaction {
            let insertion = try insertionPosition(libraryID: libraryID, starred: original.isStarred)
            try shiftPositions(libraryID: libraryID, from: insertion)
            try connection.run("DELETE FROM contents WHERE id = ?1", bind: { $0.bind(1, original.id) })
            try connection.run(
                "UPDATE contents SET position = position - 1 WHERE library_id = ?1 AND position > ?2",
                bind: {
                    $0.bind(1, original.libraryID)
                    $0.bind(2, original.position)
                }
            )
            try connection.run(
                """
                INSERT INTO contents (
                    rapid_id, library_id, content_type, text_value, file_path, note_text, tags, is_starred,
                    position, created_at, updated_at, url_value, thumbnail_path, thumbnail_fingerprint, rapid_alias
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
                """,
                bind: {
                    $0.bind(1, original.rapidID)
                    $0.bind(2, libraryID)
                    $0.bind(3, original.kind.rawValue)
                    $0.bind(4, original.textValue)
                    $0.bind(5, original.filePath)
                    $0.bind(6, original.noteText)
                    $0.bind(7, tagsJSON)
                    $0.bind(8, original.isStarred ? Int64(1) : 0)
                    $0.bind(9, insertion)
                    $0.bind(10, now)
                    $0.bind(11, now)
                    $0.bind(12, original.urlValue)
                    $0.bind(13, original.thumbnailPath)
                    $0.bind(14, original.thumbnailFingerprint)
                    $0.bind(15, original.rapidAlias)
                }
            )
        }
    }

    private func duplicateContent(
        libraryID: Int64,
        column: String,
        value: String,
        replacementPath: String?,
        fingerprint: String?
    ) throws -> ContentRecord? {
        let allowed = ["text_value", "url_value", "file_path", "content_fingerprint"]
        guard allowed.contains(column) else { throw DatabaseError.validation("invalid column") }
        var matches: [(id: Int64, position: Int64, starred: Bool)] = []
        try connection.query(
            "SELECT id, position, is_starred FROM contents WHERE library_id = ?1 AND \(column) = ?2 ORDER BY position ASC, id ASC",
            bind: {
                $0.bind(1, libraryID)
                $0.bind(2, value)
            }
        ) { statement in
            matches.append((statement.int(0), statement.int(1), statement.int(2) == 1))
        }
        guard let primary = matches.first else { return nil }
        let extras = matches.dropFirst()
        let now = unixNow()
        try connection.transaction {
            for extra in extras {
                try connection.run("DELETE FROM contents WHERE id = ?1", bind: { $0.bind(1, extra.id) })
            }
            let target = try topSlot(libraryID: libraryID, starred: primary.starred)
            if primary.position > target {
                try connection.run(
                    "UPDATE contents SET position = position + 1 WHERE library_id = ?1 AND position >= ?2 AND position < ?3 AND id != ?4",
                    bind: {
                        $0.bind(1, libraryID)
                        $0.bind(2, target)
                        $0.bind(3, primary.position)
                        $0.bind(4, primary.id)
                    }
                )
                        if fingerprint != nil {
                    try connection.run(
                        "UPDATE contents SET position = ?1, file_path = ?2, content_fingerprint = ?3, updated_at = ?4 WHERE id = ?5",
                        bind: {
                            $0.bind(1, target)
                            $0.bind(2, replacementPath ?? value)
                            $0.bind(3, fingerprint)
                            $0.bind(4, now)
                            $0.bind(5, primary.id)
                        }
                    )
                } else {
                    try connection.run("UPDATE contents SET position = ?1, updated_at = ?2 WHERE id = ?3", bind: {
                        $0.bind(1, target)
                        $0.bind(2, now)
                        $0.bind(3, primary.id)
                    })
                }
            } else if fingerprint != nil {
                try connection.run(
                    "UPDATE contents SET file_path = ?1, content_fingerprint = ?2, updated_at = ?3 WHERE id = ?4",
                    bind: {
                        $0.bind(1, replacementPath ?? value)
                        $0.bind(2, fingerprint)
                        $0.bind(3, now)
                        $0.bind(4, primary.id)
                    }
                )
            } else {
                try connection.run("UPDATE contents SET updated_at = ?1 WHERE id = ?2", bind: {
                    $0.bind(1, now)
                    $0.bind(2, primary.id)
                })
            }
        }
        return try content(id: primary.id)
    }

    private func insertContent(
        libraryID: Int64,
        kind: ContentKind,
        text: String? = nil,
        filePath: String? = nil,
        url: String? = nil,
        note: String?,
        tags: [String],
        alias: String?,
        thumbnailPath: String? = nil,
        fingerprint: String? = nil
    ) throws -> ContentRecord {
        let aliasValue = try validatedAlias(alias, excluding: nil)
        let tagsJSON = try jsonString(tags)
        let now = unixNow()
        var newID: Int64 = 0
        try connection.transaction {
            let position = try insertionPosition(libraryID: libraryID, starred: false)
            try shiftPositions(libraryID: libraryID, from: position)
            let rapidID = try allocateRapidID()
            try connection.run(
                """
                INSERT INTO contents (
                    rapid_id, library_id, content_type, text_value, file_path, note_text, tags, content_fingerprint,
                    is_starred, position, created_at, updated_at, url_value, thumbnail_path, rapid_alias
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, ?9, ?10, ?10, ?11, ?12, ?13)
                """,
                bind: {
                    $0.bind(1, rapidID)
                    $0.bind(2, libraryID)
                    $0.bind(3, kind.rawValue)
                    $0.bind(4, text)
                    $0.bind(5, filePath)
                    $0.bind(6, note)
                    $0.bind(7, tagsJSON)
                    $0.bind(8, fingerprint)
                    $0.bind(9, position)
                    $0.bind(10, now)
                    $0.bind(11, url)
                    $0.bind(12, thumbnailPath)
                    $0.bind(13, aliasValue)
                }
            )
            newID = connection.lastInsertID()
        }
        try enforceLimit(libraryID: libraryID)
        if let stillThere = try? content(id: newID) {
            return stillThere
        }
        throw DatabaseError.notFound
    }

    private func allocateRapidID() throws -> Int64 {
        var maxID: Int64 = 0
        try connection.query("SELECT COALESCE(MAX(rapid_id), 0) FROM contents") { maxID = $0.int(0) }
        if maxID < Limits.maxRapidID { return maxID + 1 }
        var used = Set<Int64>()
        try connection.query("SELECT rapid_id FROM contents") { used.insert($0.int(0)) }
        var candidate: Int64 = 1
        while candidate <= Limits.maxRapidID {
            if !used.contains(candidate) { return candidate }
            candidate += 1
        }
        throw DatabaseError.rapidIDExhausted
    }

    private func insertionPosition(libraryID: Int64, starred: Bool) throws -> Int64 {
        if starred {
            var position: Int64 = 0
            try connection.query(
                """
                SELECT COALESCE(
                    MIN(CASE WHEN is_starred = 1 THEN position END),
                    MIN(CASE WHEN is_starred = 0 THEN position END),
                    COALESCE(MAX(position), -1) + 1
                ) FROM contents WHERE library_id = ?1
                """,
                bind: { $0.bind(1, libraryID) }
            ) { position = $0.int(0) }
            return position
        }
        var position: Int64 = 0
        try connection.query(
            """
            SELECT COALESCE(
                MIN(CASE WHEN is_starred = 0 THEN position END),
                COALESCE(MAX(position), -1) + 1
            ) FROM contents WHERE library_id = ?1
            """,
            bind: { $0.bind(1, libraryID) }
        ) { position = $0.int(0) }
        return position
    }

    private func topSlot(libraryID: Int64, starred: Bool) throws -> Int64 {
        try insertionPosition(libraryID: libraryID, starred: starred)
    }

    private func shiftPositions(libraryID: Int64, from position: Int64) throws {
        try connection.run(
            "UPDATE contents SET position = position + 1 WHERE library_id = ?1 AND position >= ?2",
            bind: {
                $0.bind(1, libraryID)
                $0.bind(2, position)
            }
        )
    }

    private func validatedAlias(_ raw: String?, excluding id: Int64?) throws -> String? {
        guard let raw else { return nil }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return nil }
        guard let alias = RapidExpression.validateAlias(trimmed) else {
            throw DatabaseError.validation("Rapid Alias must contain a letter and only use letters, numbers, _ and -")
        }
        var conflict = false
        if let id {
            try connection.query("SELECT id FROM contents WHERE rapid_alias IS NOT NULL AND LOWER(rapid_alias) = ?1 AND id != ?2", bind: {
                $0.bind(1, alias.lowercased())
                $0.bind(2, id)
            }) { _ in conflict = true }
        } else {
            try connection.query("SELECT id FROM contents WHERE rapid_alias IS NOT NULL AND LOWER(rapid_alias) = ?1", bind: {
                $0.bind(1, alias.lowercased())
            }) { _ in conflict = true }
        }
        if conflict { throw DatabaseError.validation("Rapid Alias is already in use") }
        return alias
    }

    private func normalizeLibraryName(_ name: String) throws -> String {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { throw DatabaseError.validation("Library name cannot be empty") }
        if trimmed.count > Limits.maxLibraryName { throw DatabaseError.validation("Library name is too long") }
        return trimmed
    }

    private func normalizeNote(_ note: String?) throws -> String? {
        guard let note else { return nil }
        if note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return nil }
        if note.count > Limits.maxNoteLength { throw DatabaseError.validation("note_text too long") }
        return note
    }

    private func validateUserFile(_ path: String) throws -> String {
        if path.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            throw DatabaseError.validation("file_path cannot be empty")
        }
        let url = URL(fileURLWithPath: path)
        let canonical = url.resolvingSymlinksInPath()
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: canonical.path, isDirectory: &isDirectory), !isDirectory.boolValue else {
            throw DatabaseError.validation("File does not exist")
        }
        let size = (try? FileManager.default.attributesOfItem(atPath: canonical.path)[.size] as? UInt64) ?? 0
        if size > Limits.maxFileBytes { throw DatabaseError.validation("File is larger than 1 GiB") }
        return canonical.path
    }

    private func library(id: Int64) throws -> LibraryRecord {
        guard let library = try libraries().first(where: { $0.id == id }) else { throw DatabaseError.notFound }
        return library
    }

    private func cleanupOwnedFiles(of content: ContentRecord) throws {
        for path in [content.filePath, content.thumbnailPath].compactMap({ $0 }) {
            try deleteIfUnreferenced(path)
        }
    }

    private func deleteIfUnreferenced(_ path: String) throws {
        let directory = dataDirectory.standardizedFileURL.path
        let standard = URL(fileURLWithPath: path).standardizedFileURL.path
        guard standard.hasPrefix(directory + "/") else { return }
        var references = 0
        try connection.query(
            "SELECT COUNT(*) FROM contents WHERE file_path = ?1 OR thumbnail_path = ?1",
            bind: { $0.bind(1, path) }
        ) { references = Int($0.int(0)) }
        if references == 0 {
            try? FileManager.default.removeItem(atPath: path)
        }
    }

    private let contentColumns = """
    id, rapid_id, library_id, content_type, text_value, file_path, note_text, tags, content_fingerprint,
    is_starred, position, created_at, updated_at, url_value, thumbnail_path, thumbnail_fingerprint, rapid_alias
    """

    private func loadContents(_ sql: String, bind: (SQLiteStatement) -> Void = { _ in }) throws -> [ContentRecord] {
        var rows: [ContentRecord] = []
        try connection.query(sql, bind: bind) { rows.append(readContent($0)) }
        return rows
    }

    private func readContent(_ statement: SQLiteStatement) -> ContentRecord {
        let kind = ContentKind(rawValue: statement.text(3) ?? "") ?? .text
        return ContentRecord(
            id: statement.int(0),
            rapidID: statement.int(1),
            libraryID: statement.int(2),
            kind: kind,
            textValue: statement.text(4),
            filePath: statement.text(5),
            noteText: statement.text(6),
            tags: parseTags(statement.text(7)),
            isStarred: statement.int(9) == 1,
            position: statement.int(10),
            createdAt: statement.int(11),
            updatedAt: statement.int(12),
            urlValue: statement.text(13),
            thumbnailPath: statement.text(14),
            rapidAlias: statement.text(16),
            contentFingerprint: statement.text(8),
            thumbnailFingerprint: statement.text(15)
        )
    }

    private func parseTags(_ json: String?) -> [String] {
        guard let json, let data = json.data(using: .utf8),
              let array = try? JSONSerialization.jsonObject(with: data) as? [String] else { return [] }
        return Tags.normalizeAll(array).tags
    }

    private func jsonString(_ tags: [String]) throws -> String {
        let data = try JSONSerialization.data(withJSONObject: tags)
        return String(data: data, encoding: .utf8) ?? "[]"
    }
}
