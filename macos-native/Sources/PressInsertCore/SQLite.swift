import Foundation
import SQLite3

final class SQLiteConnection {
    private var handle: OpaquePointer?
    private let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

    func open(_ path: String) throws {
        var db: OpaquePointer?
        let flags = SQLITE_OPEN_CREATE | SQLITE_OPEN_READWRITE | SQLITE_OPEN_FULLMUTEX
        let code = sqlite3_open_v2(path, &db, flags, nil)
        guard code == SQLITE_OK, let db else {
            throw DatabaseError.sqlite(String(cString: sqlite3_errmsg(db)))
        }
        handle = db
        try execute("PRAGMA foreign_keys = ON")
        try execute("PRAGMA journal_mode = WAL")
        try execute("PRAGMA synchronous = NORMAL")
        try execute("PRAGMA busy_timeout = \(Limits.sqliteBusyTimeoutMilliseconds)")
    }

    func close() {
        if let handle {
            sqlite3_close(handle)
        }
        handle = nil
    }

    func execute(_ sql: String) throws {
        try check(sqlite3_exec(db, sql, nil, nil, nil))
    }

    func run(_ sql: String, bind: (SQLiteStatement) -> Void = { _ in }) throws {
        let statement = try prepare(sql)
        bind(statement)
        let code = sqlite3_step(statement.handle)
        if code != SQLITE_DONE && code != SQLITE_ROW {
            throw DatabaseError.sqlite(message)
        }
        sqlite3_finalize(statement.handle)
    }

    func query(_ sql: String, bind: (SQLiteStatement) -> Void = { _ in }, map: (SQLiteStatement) -> Void) throws {
        let statement = try prepare(sql)
        bind(statement)
        while true {
            let code = sqlite3_step(statement.handle)
            if code == SQLITE_ROW {
                map(statement)
                continue
            }
            if code == SQLITE_DONE { break }
            sqlite3_finalize(statement.handle)
            throw DatabaseError.sqlite(message)
        }
        sqlite3_finalize(statement.handle)
    }

    func lastInsertID() -> Int64 {
        sqlite3_last_insert_rowid(db)
    }

    func transaction(_ body: () throws -> Void) throws {
        try execute("BEGIN IMMEDIATE TRANSACTION")
        do {
            try body()
            try execute("COMMIT")
        } catch {
            try? execute("ROLLBACK")
            throw error
        }
    }

    private func prepare(_ sql: String) throws -> SQLiteStatement {
        var statement: OpaquePointer?
        let code = sqlite3_prepare_v2(db, sql, -1, &statement, nil)
        guard code == SQLITE_OK, let statement else {
            throw DatabaseError.sqlite(message)
        }
        return SQLiteStatement(handle: statement, transient: transient)
    }

    private var db: OpaquePointer {
        handle!
    }

    private var message: String {
        String(cString: sqlite3_errmsg(db))
    }

    private func check(_ code: Int32) throws {
        if code != SQLITE_OK && code != SQLITE_DONE {
            throw DatabaseError.sqlite(message)
        }
    }
}

struct SQLiteStatement {
    let handle: OpaquePointer
    let transient: sqlite3_destructor_type

    func bind(_ index: Int32, _ value: Int64) {
        sqlite3_bind_int64(handle, index, value)
    }

    func bind(_ index: Int32, _ value: Int32) {
        sqlite3_bind_int(handle, index, value)
    }

    func bind(_ index: Int32, _ value: String) {
        sqlite3_bind_text(handle, index, value, -1, transient)
    }

    func bindNull(_ index: Int32) {
        sqlite3_bind_null(handle, index)
    }

    func bind(_ index: Int32, _ value: String?) {
        if let value { bind(index, value) } else { bindNull(index) }
    }

    func int(_ index: Int32) -> Int64 {
        sqlite3_column_int64(handle, index)
    }

    func int32(_ index: Int32) -> Int32 {
        sqlite3_column_int(handle, index)
    }

    func text(_ index: Int32) -> String? {
        guard sqlite3_column_type(handle, index) != SQLITE_NULL else { return nil }
        guard let pointer = sqlite3_column_text(handle, index) else { return nil }
        return String(cString: pointer)
    }
}

public enum DatabaseError: Error, Equatable, CustomStringConvertible {
    case sqlite(String)
    case validation(String)
    case notFound
    case freeLibraryLimit
    case premiumRequired
    case rapidIDExhausted

    public var description: String {
        switch self {
        case .sqlite(let message): return message
        case .validation(let message): return message
        case .notFound: return "Not found"
        case .freeLibraryLimit: return "Free plan can create at most 2 custom libraries"
        case .premiumRequired: return "Import and export require PressInsert Pro"
        case .rapidIDExhausted: return "No free Rapid ID remains"
        }
    }
}
