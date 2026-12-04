import CryptoKit
import Foundation

public enum Fingerprint {
    public static func sha256Hex(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    public static func sha256Hex(_ text: String) -> String {
        sha256Hex(Data(text.utf8))
    }

    public static func source(kind: ContentKind, typePart: String, note: String?, tags: [String]) -> String {
        let notePart = (note ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let tagsPart = tags.joined(separator: ",")
        return "\(kind.rawValue)|\(typePart)|\(notePart)|\(tagsPart)"
    }

    public static func hex(kind: ContentKind, typePart: String, note: String?, tags: [String]) -> String {
        sha256Hex(source(kind: kind, typePart: typePart, note: note, tags: tags))
    }

    public static func fileHash(at path: String) -> String? {
        guard let data = try? Data(contentsOf: URL(fileURLWithPath: path)) else { return nil }
        return sha256Hex(data)
    }
}

public enum BackupPolicy {
    public static func shouldCreateBackup(newestBackup: Date?, now: Date) -> Bool {
        guard let newestBackup else { return true }
        return now.timeIntervalSince(newestBackup) >= Limits.backupInterval
    }
}
