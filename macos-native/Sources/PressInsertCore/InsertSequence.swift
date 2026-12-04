import Foundation

public enum InsertSequence {
    public static func join(_ parts: [String], separator: String, sentenceEnd: String) -> String {
        parts.joined(separator: separator) + sentenceEnd
    }

    public static func plan(_ parts: [InsertPart], separator: String, sentenceEnd: String, fileExists: (String) -> Bool = { path in
        var isDirectory: ObjCBool = false
        return FileManager.default.fileExists(atPath: path, isDirectory: &isDirectory) && !isDirectory.boolValue
    }) -> [InsertStep] {
        var steps: [InsertStep] = []
        var pending: [String] = []
        var pendingStart: Int?
        var textRemaining = parts.reduce(into: 0) { count, part in
            if case .text(let text) = part, !text.isEmpty { count += 1 }
        }

        func flush(appendEnd: Bool) {
            guard !pending.isEmpty else { return }
            let end = appendEnd ? sentenceEnd : ""
            let merged = join(pending, separator: separator, sentenceEnd: end)
            steps.append(.paste(part: .text(merged), partIndex: pendingStart ?? 0))
            pending.removeAll()
            pendingStart = nil
        }

        for (offset, part) in parts.enumerated() {
            let partIndex = offset + 1
            if case .text(let text) = part {
                if pendingStart == nil { pendingStart = partIndex }
                if !text.isEmpty { textRemaining = max(0, textRemaining - 1) }
                pending.append(text)
                continue
            }
            if case .filePath(let path) = part, shouldSkipFile(path, exists: fileExists) {
                flush(appendEnd: textRemaining == 0)
                steps.append(.skip(partIndex: partIndex))
                continue
            }
            flush(appendEnd: textRemaining == 0)
            steps.append(.paste(part: part, partIndex: partIndex))
        }
        flush(appendEnd: true)
        return steps
    }

    public static func shouldSkipFile(_ path: String, exists: (String) -> Bool) -> Bool {
        let trimmed = path.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return true }
        return !exists(path)
    }

    public static func parts(for contents: [ContentRecord], terminal: Bool, values: [String: String] = [:]) throws -> [InsertPart] {
        var parts: [InsertPart] = []
        for content in contents {
            switch content.kind {
            case .text:
                let raw = content.textValue ?? ""
                let rendered = try renderIfNeeded(raw, values: values, terminal: terminal)
                if !rendered.isEmpty { parts.append(.text(rendered)) }
            case .url:
                let raw = content.urlValue ?? ""
                let rendered = try renderIfNeeded(raw, values: values, terminal: terminal)
                if !rendered.isEmpty { parts.append(.text(rendered)) }
            case .file:
                parts.append(.filePath(content.filePath ?? ""))
            }
        }
        return parts
    }

    private static func renderIfNeeded(_ raw: String, values: [String: String], terminal: Bool) throws -> String {
        let names = TemplateEngine.extractVariables(from: raw)
        if names.isEmpty { return raw.replacingOccurrences(of: "\r", with: "") }
        var sanitized: [String: String] = [:]
        for (key, value) in values {
            sanitized[key] = TemplateEngine.sanitize(value, terminal: terminal)
        }
        return try TemplateEngine.render(raw, values: sanitized)
    }
}

public enum Tags {
    public static func normalize(_ raw: String) -> String {
        var value = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        while value.hasPrefix("#") { value.removeFirst() }
        return value
    }

    public static func normalizeAll(_ rawTags: [String]) -> (tags: [String], droppedInvalid: Bool) {
        var seen = Set<String>()
        var tags: [String] = []
        var dropped = false
        for raw in rawTags {
            let tag = normalize(raw)
            if tag.isEmpty || seen.contains(tag) { continue }
            if tag.count > Limits.maxTagLength {
                dropped = true
                continue
            }
            if tags.count >= Limits.maxTagsPerContent {
                dropped = true
                break
            }
            seen.insert(tag)
            tags.append(tag)
        }
        return (tags, dropped)
    }

    public static func parseInput(_ input: String) -> (tags: [String], droppedInvalid: Bool) {
        let pieces = input.split { character in
            character == "," || character == "\n" || character == ";" || character == "，"
        }.map { String($0).trimmingCharacters(in: .whitespacesAndNewlines) }
        return normalizeAll(pieces.filter { !$0.isEmpty })
    }
}

public enum FileKinds {
    public static func fileExtension(_ path: String) -> String {
        let url = URL(fileURLWithPath: path)
        let ext = url.pathExtension.lowercased()
        return ext
    }

    public static func previewCategory(path: String, mime: String? = nil) -> PreviewCategory {
        if let mime {
            if mime.hasPrefix("image/") { return .image }
            if mime.hasPrefix("video/") { return .video }
            if mime.hasPrefix("audio/") { return .audio }
        }
        let ext = fileExtension(path)
        if Limits.imageExtensions.contains(ext) { return .image }
        if Limits.videoExtensions.contains(ext) { return .video }
        if Limits.audioExtensions.contains(ext) { return .audio }
        return .generic
    }

    public static func extensionForMIME(_ mime: String?) -> String {
        switch mime?.lowercased() {
        case "image/png": return "png"
        case "image/gif": return "gif"
        case "image/jpeg", "image/jpg": return "jpg"
        case "image/webp": return "webp"
        case "image/bmp": return "bmp"
        case "video/mp4": return "mp4"
        case "video/quicktime": return "mov"
        case "video/x-msvideo": return "avi"
        case "video/x-matroska": return "mkv"
        case "video/webm": return "webm"
        case "video/x-m4v": return "m4v"
        case "video/x-ms-wmv": return "wmv"
        case "video/x-flv": return "flv"
        case "video/mpeg": return "mpeg"
        case "video/mp2t": return "ts"
        case "audio/mpeg": return "mp3"
        case "audio/wav", "audio/x-wav": return "wav"
        case "audio/mp4", "audio/x-m4a": return "m4a"
        case "audio/flac": return "flac"
        case "audio/ogg": return "ogg"
        case "audio/aac": return "aac"
        case "audio/opus": return "opus"
        case "audio/x-ms-wma": return "wma"
        case "application/pdf": return "pdf"
        default: return "bin"
        }
    }
}
