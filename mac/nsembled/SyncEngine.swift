import Foundation
import NsembleKit

/// Copies the workspaces a person can see into the offline store.
///
/// It polls rather than holding `/ws/events` open, because the server counts an
/// open events socket as that person being present: a background agent with one
/// would show them online to their team all night.
struct SyncEngine: Sendable {
    enum Failure: LocalizedError {
        case unauthorized, http(Int), badResponse
        var errorDescription: String? {
            switch self {
            case .unauthorized: return "The session ended."
            case .http(let code): return "The server answered \(code)."
            case .badResponse: return "The server sent something unexpected."
            }
        }
    }

    let session: SyncSession
    let store: OfflineStore
    let urlSession: URLSession

    /// The server's page size for /events.
    private static let page = 500

    func run() async throws {
        guard let list = try await get("/api/workspaces")["workspaces"] as? [[String: Any]] else { throw Failure.badResponse }
        let ids = list.compactMap { $0["id"] as? String }
        try store.keepOnly(Set(ids))
        // A few at a time: quick for most people, gentle on the server for the rest.
        try await withThrowingTaskGroup(of: Void.self) { group in
            var waiting = ids.makeIterator()
            for _ in 0..<4 { if let id = waiting.next() { group.addTask { try await sync(id) } } }
            while try await group.next() != nil { if let id = waiting.next() { group.addTask { try await sync(id) } } }
        }
    }

    private func sync(_ id: String) async throws {
        let detail = try await get("/api/workspaces/\(id)")
        guard let w = detail["workspace"] as? [String: Any], let name = w["name"] as? String else { throw Failure.badResponse }
        var since = try store.lastSeq(in: id)
        while true {
            try Task.checkCancellation()
            guard let events = try await get("/api/workspaces/\(id)/events?since=\(since)")["events"] as? [[String: Any]] else { throw Failure.badResponse }
            let rows = try events.compactMap { e -> (seq: Int, json: Data)? in
                guard let seq = e["seq"] as? Int else { return nil }
                return (seq, try JSONSerialization.data(withJSONObject: e))
            }
            try store.append(rows, to: id)
            guard let last = rows.map(\.seq).max(), last > since, events.count >= Self.page else { break }
            since = last
        }
        try store.save(OfflineWorkspace(id: id, name: name, goal: w["goal"] as? String ?? "", plan: w["plan"] as? String ?? "",
                                        doc: detail["doc"] as? String ?? "", syncedAt: Date()))
    }

    private func get(_ path: String) async throws -> [String: Any] {
        guard let base = URL(string: session.server), let url = URL(string: path, relativeTo: base) else { throw Failure.badResponse }
        var request = URLRequest(url: url)
        request.setValue("Bearer \(session.token)", forHTTPHeaderField: "authorization")
        request.setValue("nsemble-mac-agent/0.3", forHTTPHeaderField: "user-agent")
        let (data, response) = try await urlSession.data(for: request)
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        if code == 401 { throw Failure.unauthorized }
        guard (200..<300).contains(code) else { throw Failure.http(code) }
        guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw Failure.badResponse }
        return object
    }
}
