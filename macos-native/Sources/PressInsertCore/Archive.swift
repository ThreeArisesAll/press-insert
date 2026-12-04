import Foundation

public struct ZipEntry: Equatable {
    public var name: String
    public var uncompressedSize: UInt64
    public var method: UInt16
}

public enum ZipInspect {
    public static func entries(in data: Data) throws -> [ZipEntry] {
        guard let eocd = findEOCD(data) else { throw DatabaseError.validation("Not a ZIP archive") }
        let count = Int(readUInt16(data, eocd + 10))
        let directorySize = Int(readUInt32(data, eocd + 12))
        let directoryOffset = Int(readUInt32(data, eocd + 16))
        if directoryOffset < 0 || directoryOffset + directorySize > data.count {
            throw DatabaseError.validation("ZIP directory is out of range")
        }
        var cursor = directoryOffset
        var entries: [ZipEntry] = []
        var seen = Set<String>()
        for _ in 0..<count {
            if cursor + 46 > data.count || readUInt32(data, cursor) != 0x02014b50 {
                throw DatabaseError.validation("ZIP directory entry is invalid")
            }
            let method = readUInt16(data, cursor + 10)
            let uncompressed = UInt64(readUInt32(data, cursor + 24))
            let nameLength = Int(readUInt16(data, cursor + 28))
            let extraLength = Int(readUInt16(data, cursor + 30))
            let commentLength = Int(readUInt16(data, cursor + 32))
            let nameStart = cursor + 46
            let nameEnd = nameStart + nameLength
            if nameEnd > data.count { throw DatabaseError.validation("ZIP name is truncated") }
            let name = String(data: data.subdata(in: nameStart..<nameEnd), encoding: .utf8) ?? ""
            let normalized = name.replacingOccurrences(of: "\\", with: "/")
            if normalized.isEmpty || normalized.hasPrefix("/") || normalized.split(separator: "/").contains("..") {
                throw DatabaseError.validation("ZIP entry path is not allowed")
            }
            if !seen.insert(normalized).inserted {
                throw DatabaseError.validation("ZIP entry is duplicated")
            }
            entries.append(ZipEntry(name: normalized, uncompressedSize: uncompressed, method: method))
            cursor = nameEnd + extraLength + commentLength
        }
        return entries
    }

    public static func totalUncompressed(_ entries: [ZipEntry]) -> UInt64 {
        entries.reduce(0) { $0 + $1.uncompressedSize }
    }

    private static func findEOCD(_ data: Data) -> Int? {
        let minimum = 22
        if data.count < minimum { return nil }
        let start = max(0, data.count - 65_557)
        var index = data.count - minimum
        while index >= start {
            if readUInt32(data, index) == 0x06054b50 { return index }
            index -= 1
        }
        return nil
    }

    private static func readUInt16(_ data: Data, _ offset: Int) -> UInt16 {
        data.withUnsafeBytes { raw in
            raw.loadUnaligned(fromByteOffset: offset, as: UInt16.self).littleEndian
        }
    }

    private static func readUInt32(_ data: Data, _ offset: Int) -> UInt32 {
        data.withUnsafeBytes { raw in
            raw.loadUnaligned(fromByteOffset: offset, as: UInt32.self).littleEndian
        }
    }
}

public enum ImportMode: String {
    case incremental
    case overwrite
}

public struct ArchiveLibrary: Equatable {
    public var name: String
    public var position: Int64
    public var createdAt: Int64
    public var updatedAt: Int64
    public var contents: [ArchiveContent]
}

public struct ArchiveContent: Equatable {
    public var rapidID: Int64
    public var kind: ContentKind
    public var textValue: String?
    public var noteText: String?
    public var tags: [String]
    public var isStarred: Bool
    public var position: Int64
    public var createdAt: Int64
    public var updatedAt: Int64
    public var urlValue: String?
    public var rapidAlias: String?
    public var fileEntry: String?
    public var fileSHA: String?
    public var thumbnailEntry: String?
}

public struct ImportSummary: Equatable {
    public var librariesProcessed = 0
    public var contentsAdded = 0
    public var contentsSkipped = 0
}

public enum PressInsertArchive {
    public static func exportCustomLibraries(
        database: PressInsertDatabase,
        to destination: URL,
        appVersion: String,
        missingMedia: String = "strict"
    ) throws -> (libraries: Int, contents: Int) {
        if try database.isPremium() == false { throw DatabaseError.premiumRequired }
        let libraries = try database.libraries().filter { $0.kind == .custom }.sorted { $0.position < $1.position }
        let staging = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: staging, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: staging) }
        let media = staging.appendingPathComponent("media", isDirectory: true)
        try FileManager.default.createDirectory(at: media, withIntermediateDirectories: true)
        var payloadLibraries: [[String: Any]] = []
        var contentCount = 0
        for library in libraries {
            var contentsPayload: [[String: Any]] = []
            for content in try database.contents(in: library.id).sorted(by: { $0.position < $1.position }) {
                contentCount += 1
                var item: [String: Any] = [
                    "rapid_id": content.rapidID,
                    "content_type": content.kind.rawValue,
                    "is_starred": content.isStarred,
                    "position": content.position,
                    "created_at": content.createdAt,
                    "updated_at": content.updatedAt,
                ]
                if let text = content.textValue { item["text_value"] = text }
                if let note = content.noteText { item["note_text"] = note }
                if !content.tags.isEmpty { item["tags"] = content.tags }
                if let url = content.urlValue { item["url_value"] = url }
                if let alias = content.rapidAlias { item["rapid_alias"] = alias }
                if content.kind == .file, let path = content.filePath {
                    if let mediaObject = try copyMedia(path: path, to: media, missingMedia: missingMedia) {
                        item["file"] = mediaObject
                    }
                }
                if let thumb = content.thumbnailPath {
                    if let mediaObject = try copyMedia(path: thumb, to: media, missingMedia: missingMedia) {
                        item["thumbnail"] = mediaObject
                    }
                }
                contentsPayload.append(item)
            }
            payloadLibraries.append([
                "name": library.name,
                "library_type": "custom",
                "position": library.position,
                "created_at": library.createdAt,
                "updated_at": library.updatedAt,
                "contents": contentsPayload,
            ])
        }
        let payload: [String: Any] = [
            "format": "press-insert",
            "version": 2,
            "exported_at": unixNow(),
            "app": ["name": "PressInsert", "version": appVersion],
            "libraries": payloadLibraries,
        ]
        let json = try JSONSerialization.data(withJSONObject: payload, options: [.prettyPrinted, .sortedKeys])
        try json.write(to: staging.appendingPathComponent("press-insert.json"))
        if FileManager.default.fileExists(atPath: destination.path) {
            try FileManager.default.removeItem(at: destination)
        }
        try zip(staging: staging, to: destination)
        return (libraries.count, contentCount)
    }

    public static func importArchive(
        database: PressInsertDatabase,
        from source: URL,
        mode: ImportMode,
        missingMedia: String = "strict"
    ) throws -> ImportSummary {
        if try database.isPremium() == false { throw DatabaseError.premiumRequired }
        if source.pathExtension.lowercased() != "zip" {
            throw DatabaseError.validation("Only .zip files are supported")
        }
        let data = try Data(contentsOf: source)
        let magic = data.prefix(4)
        let allowed: [Data] = [
            Data([0x50, 0x4b, 0x03, 0x04]),
            Data([0x50, 0x4b, 0x05, 0x06]),
            Data([0x50, 0x4b, 0x07, 0x08]),
        ]
        guard allowed.contains(where: { magic.starts(with: $0) }) else {
            throw DatabaseError.validation("Only .zip files are supported")
        }
        let entries = try ZipInspect.entries(in: data)
        let cap = uncompressedCap()
        if ZipInspect.totalUncompressed(entries) > cap {
            throw DatabaseError.validation("Archive is too large")
        }
        let jsonEntries = entries.filter { $0.name.lowercased().hasSuffix(".json") }
        guard jsonEntries.count == 1, jsonEntries[0].name == "press-insert.json" else {
            throw DatabaseError.validation("Archive must contain press-insert.json")
        }
        if jsonEntries[0].uncompressedSize > Limits.manifestMaxBytes {
            throw DatabaseError.validation("Manifest is too large")
        }
        let extracted = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: extracted, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: extracted) }
        try unzip(source, to: extracted)
        let manifestURL = extracted.appendingPathComponent("press-insert.json")
        let manifestData = try Data(contentsOf: manifestURL)
        guard let object = try JSONSerialization.jsonObject(with: manifestData) as? [String: Any] else {
            throw DatabaseError.validation("Manifest is not an object")
        }
        guard object["format"] as? String == "press-insert", (object["version"] as? Int) == 2 || (object["version"] as? NSNumber)?.intValue == 2 else {
            throw DatabaseError.validation("Unsupported PressInsert archive version")
        }
        guard let libraries = object["libraries"] as? [[String: Any]] else {
            throw DatabaseError.validation("Manifest is missing libraries")
        }
        if libraries.count > Limits.maxImportLibraries { throw DatabaseError.validation("Too many libraries") }
        let normalized = try libraries.map { try normalizeLibrary($0, extracted: extracted, missingMedia: missingMedia) }
        let contentTotal = normalized.reduce(0) { $0 + $1.contents.count }
        if contentTotal > Limits.maxImportContents { throw DatabaseError.validation("Too many contents") }
        if mode == .overwrite {
            for library in try database.libraries() where library.kind == .custom {
                try database.deleteLibrary(id: library.id)
            }
        }
        var summary = ImportSummary()
        for library in normalized.sorted(by: { $0.position < $1.position }) {
            summary.librariesProcessed += 1
            let destination = try destinationLibrary(database: database, library: library, mode: mode)
            var seen = Set<String>()
            let existing = try database.contents(in: destination.id)
            var existingFingerprints = Set(try existing.map { try fingerprint(of: $0) })
            let ordered = library.contents.sorted { $0.position < $1.position }
            for content in ordered {
                let typePart = try typePart(content, extracted: extracted)
                let fingerprint = Fingerprint.hex(kind: content.kind, typePart: typePart, note: content.noteText, tags: content.tags)
                if mode == .incremental {
                    if seen.contains(fingerprint) || existingFingerprints.contains(fingerprint) {
                        summary.contentsSkipped += 1
                        continue
                    }
                }
                seen.insert(fingerprint)
                existingFingerprints.insert(fingerprint)
                switch content.kind {
                case .text:
                    _ = try database.createText(
                        libraryID: destination.id,
                        text: content.textValue ?? "",
                        note: content.noteText,
                        tags: content.tags,
                        alias: content.rapidAlias
                    )
                case .url:
                    _ = try database.createURL(
                        libraryID: destination.id,
                        url: content.urlValue ?? "",
                        note: nil,
                        tags: content.tags,
                        alias: content.rapidAlias
                    )
                case .file:
                    let stored = try materialize(entry: content.fileEntry, extracted: extracted, database: database)
                    _ = try database.createFile(
                        libraryID: destination.id,
                        path: stored,
                        note: content.noteText,
                        tags: content.tags,
                        alias: content.rapidAlias,
                        fingerprint: Fingerprint.fileHash(at: stored)
                    )
                }
                summary.contentsAdded += 1
            }
        }
        return summary
    }

    private static func destinationLibrary(database: PressInsertDatabase, library: ArchiveLibrary, mode: ImportMode) throws -> LibraryRecord {
        if mode == .incremental {
            if let existing = try database.libraries().first(where: { $0.kind == .custom && $0.name == library.name }) {
                return existing
            }
        }
        return try database.createLibrary(name: library.name)
    }

    private static func normalizeLibrary(_ raw: [String: Any], extracted: URL, missingMedia: String) throws -> ArchiveLibrary {
        guard let name = raw["name"] as? String, raw["library_type"] as? String == "custom" else {
            throw DatabaseError.validation("Only custom libraries can be imported")
        }
        if name.trimmingCharacters(in: .whitespacesAndNewlines).count > Limits.maxLibraryName {
            throw DatabaseError.validation("Library name is too long")
        }
        let contents = raw["contents"] as? [[String: Any]] ?? []
        return ArchiveLibrary(
            name: name.trimmingCharacters(in: .whitespacesAndNewlines),
            position: int64(raw["position"]),
            createdAt: int64(raw["created_at"]),
            updatedAt: int64(raw["updated_at"]),
            contents: try contents.map { try normalizeContent($0, extracted: extracted, missingMedia: missingMedia) }
        )
    }

    private static func normalizeContent(_ raw: [String: Any], extracted: URL, missingMedia: String) throws -> ArchiveContent {
        guard let kindRaw = raw["content_type"] as? String, let kind = ContentKind(rawValue: kindRaw) else {
            throw DatabaseError.validation("Unknown content type")
        }
        let tags = Tags.normalizeAll(raw["tags"] as? [String] ?? []).tags
        let file = raw["file"] as? [String: Any]
        let thumb = raw["thumbnail"] as? [String: Any]
        let fileEntry = file?["file"] as? String
        if kind == .file, fileEntry == nil, missingMedia == "strict" {
            throw DatabaseError.validation("File content is missing its media entry")
        }
        if let fileEntry { try assertEntryExists(fileEntry, extracted: extracted, missingMedia: missingMedia) }
        if let thumbEntry = thumb?["file"] as? String {
            try assertEntryExists(thumbEntry, extracted: extracted, missingMedia: missingMedia)
        }
        if let declared = file?["sha256"] as? String, !declared.isEmpty, let fileEntry {
            let bytes = try Data(contentsOf: extracted.appendingPathComponent(fileEntry))
            if Fingerprint.sha256Hex(bytes) != declared.lowercased() {
                throw DatabaseError.validation("Media checksum does not match")
            }
        }
        return ArchiveContent(
            rapidID: int64(raw["rapid_id"]),
            kind: kind,
            textValue: raw["text_value"] as? String,
            noteText: raw["note_text"] as? String,
            tags: tags,
            isStarred: (raw["is_starred"] as? Bool) ?? ((raw["is_starred"] as? NSNumber)?.boolValue ?? false),
            position: int64(raw["position"]),
            createdAt: int64(raw["created_at"]),
            updatedAt: int64(raw["updated_at"]),
            urlValue: raw["url_value"] as? String,
            rapidAlias: raw["rapid_alias"] as? String,
            fileEntry: fileEntry,
            fileSHA: file?["sha256"] as? String,
            thumbnailEntry: thumb?["file"] as? String
        )
    }

    private static func typePart(_ content: ArchiveContent, extracted: URL) throws -> String {
        switch content.kind {
        case .text: return (content.textValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        case .url: return (content.urlValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        case .file:
            guard let entry = content.fileEntry else { return "missing-file" }
            let url = extracted.appendingPathComponent(entry)
            if !FileManager.default.fileExists(atPath: url.path) { return "missing-file" }
            return Fingerprint.sha256Hex(try Data(contentsOf: url))
        }
    }

    private static func fingerprint(of content: ContentRecord) throws -> String {
        let typePart: String
        switch content.kind {
        case .text: typePart = (content.textValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        case .url: typePart = (content.urlValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        case .file:
            if let path = content.filePath, let hash = Fingerprint.fileHash(at: path) {
                typePart = hash
            } else {
                typePart = "missing-file"
            }
        }
        return Fingerprint.hex(kind: content.kind, typePart: typePart, note: content.noteText, tags: content.tags)
    }

    private static func materialize(entry: String?, extracted: URL, database: PressInsertDatabase) throws -> String {
        guard let entry else { throw DatabaseError.validation("File content is missing its media entry") }
        let source = extracted.appendingPathComponent(entry)
        let data = try Data(contentsOf: source)
        let digest = Fingerprint.sha256Hex(data)
        let ext = URL(fileURLWithPath: entry).pathExtension.isEmpty ? "bin" : URL(fileURLWithPath: entry).pathExtension
        let folder = database.dataDirectory.appendingPathComponent("imported_media_files", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let name = "imported_\(unixNow())_\(digest.prefix(16)).\(ext)"
        let destination = folder.appendingPathComponent(name)
        try data.write(to: destination)
        return destination.path
    }

    private static func assertEntryExists(_ entry: String, extracted: URL, missingMedia: String) throws {
        let normalized = entry.replacingOccurrences(of: "\\", with: "/")
        if normalized.hasPrefix("/") || normalized.split(separator: "/").contains("..") {
            throw DatabaseError.validation("ZIP entry path is not allowed")
        }
        if !FileManager.default.fileExists(atPath: extracted.appendingPathComponent(normalized).path) && missingMedia == "strict" {
            throw DatabaseError.validation("Archive is missing \(normalized)")
        }
    }

    private static func copyMedia(path: String, to media: URL, missingMedia: String) throws -> [String: Any]? {
        guard FileManager.default.fileExists(atPath: path) else {
            if missingMedia == "strict" { throw DatabaseError.validation("Missing media file") }
            return nil
        }
        let data = try Data(contentsOf: URL(fileURLWithPath: path))
        let digest = Fingerprint.sha256Hex(data)
        let ext = URL(fileURLWithPath: path).pathExtension.isEmpty ? "bin" : URL(fileURLWithPath: path).pathExtension.lowercased()
        let name = "\(digest).\(ext)"
        let destination = media.appendingPathComponent(name)
        if !FileManager.default.fileExists(atPath: destination.path) {
            try data.write(to: destination)
        }
        return ["file": "media/\(name)"]
    }

    private static func zip(staging: URL, to destination: URL) throws {
        try run("/usr/bin/zip", ["-X", "-r", "-q", destination.path, "."], directory: staging)
    }

    private static func unzip(_ source: URL, to destination: URL) throws {
        try run("/usr/bin/ditto", ["-x", "-k", source.path, destination.path], directory: nil)
    }

    private static func run(_ launch: String, _ arguments: [String], directory: URL?) throws {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: launch)
        process.arguments = arguments
        if let directory { process.currentDirectoryURL = directory }
        let pipe = Pipe()
        process.standardError = pipe
        try process.run()
        process.waitUntilExit()
        if process.terminationStatus != 0 {
            throw DatabaseError.validation("Archive tool failed")
        }
    }

    private static func int64(_ value: Any?) -> Int64 {
        if let number = value as? NSNumber { return number.int64Value }
        if let int = value as? Int { return Int64(int) }
        if let int = value as? Int64 { return int }
        return 0
    }

    private static func uncompressedCap() -> UInt64 {
        let physical = ProcessInfo.processInfo.physicalMemory
        let quarter = physical / 4
        return quarter == 0 ? Limits.defaultZipUncompressedCap : min(quarter, Limits.defaultZipUncompressedCap)
    }
}

public struct LostFileMatch: Equatable {
    public var contentID: Int64
    public var path: String
    public var thumbnail: Bool
}

public enum FindLostFiles {
    public static func relink(database: PressInsertDatabase, directories: [URL]? = nil) throws -> [LostFileMatch] {
        let contents = try database.allContents()
        var fileCandidates: [Candidate] = []
        var thumbCandidates: [Candidate] = []
        for content in contents {
            if content.kind == .file, let fingerprint = content.contentFingerprint, let path = content.filePath, !FileManager.default.fileExists(atPath: path) {
                fileCandidates.append(Candidate(id: content.id, fingerprint: fingerprint, extension: FileKinds.fileExtension(path), note: content.noteText ?? "", tags: content.tags, thumbnail: false))
            }
            if let fingerprint = content.thumbnailFingerprint, let path = content.thumbnailPath, !FileManager.default.fileExists(atPath: path) {
                thumbCandidates.append(Candidate(id: content.id, fingerprint: fingerprint, extension: FileKinds.fileExtension(path), note: "", tags: [], thumbnail: true))
            }
        }
        let roots = (directories?.prefix(5).map { $0 } ?? defaultDirectories(dataDirectory: database.dataDirectory))
            .filter { url in
                var isDirectory: ObjCBool = false
                return FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory) && isDirectory.boolValue
            }
        var matches: [LostFileMatch] = []
        for root in roots {
            if fileCandidates.isEmpty && thumbCandidates.isEmpty { break }
            if let enumerator = FileManager.default.enumerator(at: root, includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey]) {
                for case let url as URL in enumerator {
                    let values = try? url.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
                    if values?.isSymbolicLink == true { enumerator.skipDescendants(); continue }
                    if values?.isDirectory == true { continue }
                    let ext = url.pathExtension.lowercased()
                    try match(&fileCandidates, url: url, ext: ext, matches: &matches, database: database)
                    try match(&thumbCandidates, url: url, ext: ext, matches: &matches, database: database)
                }
            }
        }
        return matches
    }

    private struct Candidate {
        var id: Int64
        var fingerprint: String
        var `extension`: String
        var note: String
        var tags: [String]
        var thumbnail: Bool
    }

    private static func match(_ candidates: inout [Candidate], url: URL, ext: String, matches: inout [LostFileMatch], database: PressInsertDatabase) throws {
        guard let index = candidates.firstIndex(where: { $0.extension == ext }) else { return }
        guard let data = try? Data(contentsOf: url) else { return }
        let raw = Fingerprint.sha256Hex(data)
        let candidate = candidates[index]
        let composite = Fingerprint.sha256Hex("file|\(raw)|\(candidate.note)|\(candidate.tags.joined(separator: ","))")
        guard raw == candidate.fingerprint || (!candidate.thumbnail && composite == candidate.fingerprint) else { return }
        if candidate.thumbnail {
            try database.updateThumbnail(id: candidate.id, path: url.path)
        } else {
            try database.updateFilePath(id: candidate.id, path: url.path)
        }
        matches.append(LostFileMatch(contentID: candidate.id, path: url.path, thumbnail: candidate.thumbnail))
        candidates.remove(at: index)
    }

    private static func defaultDirectories(dataDirectory: URL) -> [URL] {
        let home = FileManager.default.homeDirectoryForCurrentUser
        return [
            home.appendingPathComponent("Downloads"),
            home.appendingPathComponent("Desktop"),
            home.appendingPathComponent("Documents"),
            home.appendingPathComponent("Pictures"),
            dataDirectory.appendingPathComponent("page_thumbnails"),
            dataDirectory.appendingPathComponent("clipboard_media_files"),
            dataDirectory.appendingPathComponent("imported_media_files"),
        ]
    }
}
