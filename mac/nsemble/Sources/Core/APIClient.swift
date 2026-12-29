import Foundation

enum APIError: LocalizedError {
    case badURL(String)
    case http(Int, String)
    case transport(String)
    case decoding(String)

    /// The server looked at the session and refused it, as opposed to being unreachable.
    var isUnauthorized: Bool {
        if case .http(401, _) = self { return true }
        return false
    }

    var errorDescription: String? {
        switch self {
        case .badURL(let s): return "Bad URL: \(s)"
        case .http(_, let m): return m
        case .transport(let m): return m
        case .decoding(let m): return "Unexpected response: \(m)"
        }
    }
}

/// Mirrors web/src/lib/api.ts, plus the agent-scoped surface the MCP bridge
/// uses, so the Mac app can run an agent of its own.
final class APIClient: Sendable {
    let baseURL: URL
    let token: String?

    private static let session: URLSession = {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.httpCookieAcceptPolicy = .never
        cfg.timeoutIntervalForRequest = 30
        return URLSession(configuration: cfg)
    }()

    init(baseURL: URL, token: String?) {
        self.baseURL = baseURL
        self.token = token
    }

    // MARK: transport

    private struct ServerMessage: Decodable { let error: String? }

    func send(_ path: String, method: String = "GET", body: [String: Any]? = nil, bearer: String?) async throws -> Data {
        guard let url = URL(string: path, relativeTo: baseURL) else { throw APIError.badURL(path) }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.setValue("application/json", forHTTPHeaderField: "content-type")
        req.setValue("nsemble-mac/0.2", forHTTPHeaderField: "user-agent")
        if let bearer { req.setValue("Bearer \(bearer)", forHTTPHeaderField: "authorization") }
        if let body { req.httpBody = try JSONSerialization.data(withJSONObject: body) }

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await Self.session.data(for: req)
        } catch {
            throw APIError.transport(error.localizedDescription)
        }
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(code) else {
            let message = (try? JSONDecoder().decode(ServerMessage.self, from: data))?.error
            throw APIError.http(code, message ?? "Request failed (\(code))")
        }
        return data
    }

    private func decode<T: Decodable>(_ data: Data) throws -> T {
        do { return try JSONDecoder().decode(T.self, from: data) }
        catch { throw APIError.decoding(String(describing: error)) }
    }

    private func get<T: Decodable>(_ path: String) async throws -> T {
        try decode(try await send(path, bearer: token))
    }

    private func post<T: Decodable>(_ path: String, _ body: [String: Any]? = nil, method: String = "POST") async throws -> T {
        try decode(try await send(path, method: method, body: body, bearer: token))
    }

    /// A request for ws(s)://host/path?items. The credential goes in a header:
    /// URLs end up in proxy and access logs.
    func wsRequest(path: String, items: [URLQueryItem]) -> URLRequest? {
        guard var c = URLComponents(url: baseURL, resolvingAgainstBaseURL: false) else { return nil }
        c.scheme = c.scheme == "https" ? "wss" : "ws"
        c.path = path
        c.queryItems = items
        guard let url = c.url, let token else { return nil }
        var request = URLRequest(url: url)
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        return request
    }

    // MARK: envelopes

    struct Ok: Decodable { let ok: Bool? }
    struct JoinedWorkspace: Decodable { let workspaceId: String }
    struct InviteEnvelope: Decodable { let token: String }
    struct UserEnvelope: Decodable { let user: User }
    struct AuthEnvelope: Decodable { let user: User; let token: String }
    struct WorkspacesEnvelope: Decodable { let workspaces: [WorkspaceSummary] }
    struct WorkspaceEnvelope: Decodable { let workspace: WorkspaceDetail; let doc: String }
    struct CreatedWorkspace: Decodable { struct W: Decodable { let id: String }; let workspace: W }
    struct EventsEnvelope: Decodable { let events: [WamEvent] }
    struct EventEnvelope: Decodable { let event: WamEvent }
    struct ProposalsEnvelope: Decodable { let proposals: [Proposal] }
    struct AgentCreated: Decodable { let agent: AgentInfo; let token: String }
    struct DocEnvelope: Decodable { let text: String }
    struct Health: Decodable { let ok: Bool; let service: String?; let version: String? }

    // MARK: auth

    func health() async throws -> Health { try decode(try await send("/api/health", bearer: nil)) }
    func me() async throws -> User { try await (get("/api/auth/me") as UserEnvelope).user }
    func login(email: String, password: String) async throws -> AuthEnvelope {
        try await post("/api/auth/login", ["email": email, "password": password])
    }
    func register(email: String, password: String, name: String) async throws -> AuthEnvelope {
        try await post("/api/auth/register", ["email": email, "password": password, "name": name])
    }
    func logout() async throws { _ = try await post("/api/auth/logout") as Ok }

    // MARK: workspaces

    func workspaces() async throws -> [WorkspaceSummary] {
        try await (get("/api/workspaces") as WorkspacesEnvelope).workspaces
    }
    func createWorkspace(name: String, goal: String) async throws -> String {
        try await (post("/api/workspaces", ["name": name, "goal": goal]) as CreatedWorkspace).workspace.id
    }
    /// Accepts an invite and returns the workspace it was for.
    func acceptInvite(token: String) async throws -> String {
        try await (post("/api/workspaces/join", ["token": token]) as JoinedWorkspace).workspaceId
    }
    /// Owner only. The token comes back once; the server keeps its hash.
    func createInvite(_ id: String, role: String) async throws -> String {
        try await (post("/api/workspaces/\(id)/invites", ["role": role]) as InviteEnvelope).token
    }
    func workspace(_ id: String) async throws -> WorkspaceEnvelope { try await get("/api/workspaces/\(id)") }
    func setGoal(_ id: String, _ goal: String) async throws {
        _ = try await post("/api/workspaces/\(id)", ["goal": goal], method: "PATCH") as Ok
    }
    func setPlan(_ id: String, _ plan: String) async throws {
        _ = try await post("/api/workspaces/\(id)", ["plan": plan], method: "PATCH") as Ok
    }

    // MARK: log

    func events(_ id: String, since: Int = -1) async throws -> [WamEvent] {
        try await (get("/api/workspaces/\(id)/events?since=\(since)") as EventsEnvelope).events
    }
    func postMessage(_ id: String, text: String, toAgentId: String?) async throws -> WamEvent {
        var body: [String: Any] = ["text": text]
        if let toAgentId { body["toAgentId"] = toAgentId }
        return try await (post("/api/workspaces/\(id)/messages", body) as EventEnvelope).event
    }

    // MARK: proposals

    func proposals(_ id: String) async throws -> [Proposal] {
        try await (get("/api/workspaces/\(id)/proposals") as ProposalsEnvelope).proposals
    }
    func approve(_ id: String, proposalId: String) async throws {
        _ = try await post("/api/workspaces/\(id)/proposals/\(proposalId)/approve") as Ok
    }
    func reject(_ id: String, proposalId: String) async throws {
        _ = try await post("/api/workspaces/\(id)/proposals/\(proposalId)/reject") as Ok
    }

    // MARK: agents

    func createAgent(_ id: String, name: String, scopes: [String]) async throws -> AgentCreated {
        try await post("/api/workspaces/\(id)/agents", ["name": name, "scopes": scopes])
    }
    func revokeAgent(_ id: String, agentId: String) async throws {
        _ = try await post("/api/workspaces/\(id)/agents/\(agentId)", nil, method: "DELETE") as Ok
    }

    // MARK: doc (human edits from a non-Yjs client)

    func writeDoc(_ id: String, kind: String, content: String, key: String = "notes") async throws -> String {
        try await (post("/api/workspaces/\(id)/doc", ["kind": kind, "docKey": key, "content": content]) as DocEnvelope).text
    }

    // MARK: agent-scoped surface (what the MCP bridge calls)

    func agentCall(_ path: String, method: String = "GET", body: [String: Any]? = nil, agentToken: String) async throws -> Data {
        try await send("/api/agent\(path)", method: method, body: body, bearer: agentToken)
    }
}
