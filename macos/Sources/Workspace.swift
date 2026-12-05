import Foundation
import SQLite3

struct WorkspaceError: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

final class Workspace {
    private let db: OpaquePointer

    static func location() throws -> URL {
        if let override = ProcessInfo.processInfo.environment["PROMPT_MANAGER_DB"] {
            guard override.hasPrefix("/") else {
                throw WorkspaceError("PROMPT_MANAGER_DB must be an absolute file path.")
            }
            return URL(fileURLWithPath: override)
        }
        let support = try FileManager.default.url(for: .applicationSupportDirectory,
            in: .userDomainMask, appropriateFor: nil, create: false)
        return support.appendingPathComponent("Prompt Manager/workspace.sqlite3")
    }

    init(at url: URL) throws {
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(),
                                               withIntermediateDirectories: true)
        var connection: OpaquePointer?
        let result = sqlite3_open(url.path, &connection)
        guard result == SQLITE_OK, let handle = connection else {
            let message = connection.map { String(cString: sqlite3_errmsg($0)) } ?? "Open failed"
            sqlite3_close(connection)
            throw WorkspaceError(message)
        }
        db = handle
        // deinit closes this fully initialized connection even if setup throws.
        try check(sqlite3_busy_timeout(db, 5000))
        try check(sqlite3_exec(db, """
            CREATE TABLE IF NOT EXISTS workspace (
                id INTEGER PRIMARY KEY CHECK(id=1),
                revision INTEGER NOT NULL,
                data TEXT NOT NULL
            )
            """, nil, nil, nil))
    }

    deinit { sqlite3_close(db) }

    private func check(_ code: Int32, expecting: Int32 = SQLITE_OK) throws {
        if code != expecting { throw WorkspaceError(String(cString: sqlite3_errmsg(db))) }
    }

    private func statement(_ sql: String) throws -> OpaquePointer {
        var stmt: OpaquePointer?
        try check(sqlite3_prepare_v2(db, sql, -1, &stmt, nil))
        guard let prepared = stmt else { throw WorkspaceError("Empty SQL statement") }
        return prepared
    }

    func read() throws -> String {
        let stmt = try statement("SELECT revision, data FROM workspace WHERE id=1")
        defer { sqlite3_finalize(stmt) }
        let result = sqlite3_step(stmt)
        if result == SQLITE_DONE { return #"{"revision":0,"data":null}"# }
        try check(result, expecting: SQLITE_ROW)
        guard let bytes = sqlite3_column_text(stmt, 1) else { throw WorkspaceError("Missing workspace data") }
        let data = String(cString: bytes)
        return #"{"revision":\#(sqlite3_column_int64(stmt, 0)),"data":\#(data)}"#
    }

    func revision() throws -> Int64 {
        let stmt = try statement("SELECT revision FROM workspace WHERE id=1")
        defer { sqlite3_finalize(stmt) }
        let result = sqlite3_step(stmt)
        if result == SQLITE_DONE { return 0 }
        try check(result, expecting: SQLITE_ROW)
        return sqlite3_column_int64(stmt, 0)
    }

    func write(expected: Int64, json: String) throws -> Int64 {
        guard expected >= 0, expected < 9_007_199_254_740_991,
              try JSONSerialization.jsonObject(with: Data(json.utf8)) is [String: Any] else {
            throw WorkspaceError("Expected a workspace JSON object and a valid revision.")
        }
        // Each path is one implicit SQLite write transaction. A competing
        // connection can never slip between the comparison and replacement.
        let sql = expected == 0
            ? "INSERT INTO workspace(id,revision,data) VALUES(1,1,?1) ON CONFLICT(id) DO NOTHING"
            : "UPDATE workspace SET revision=revision+1, data=?1 WHERE id=1 AND revision=?2"
        let stmt = try statement(sql)
        defer { sqlite3_finalize(stmt) }
        let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
        try check(sqlite3_bind_text(stmt, 1, json, -1, transient))
        if expected != 0 { try check(sqlite3_bind_int64(stmt, 2, expected)) }
        try check(sqlite3_step(stmt), expecting: SQLITE_DONE)
        return sqlite3_changes(db) == 1 ? expected + 1 : -1
    }
}
