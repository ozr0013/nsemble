import Foundation
import Observation

/// Session, server, and the set of live workspace stores. One per app.
@Observable @MainActor
final class AppState {
    static let serverKey = "nsemble.serverURL"
    static let tokenKey = "session.token"

    var serverURLString: String {
        didSet { UserDefaults.standard.set(serverURLString, forKey: Self.serverKey) }
    }
    var user: User?
    var workspaces: [WorkspaceSummary] = []
    var selectedWorkspaceID: String? {
        didSet { if let id = selectedWorkspaceID { _ = store(for: id) } }
    }
    var authError: String?
    var busy = false

    private(set) var token: String?
    private var stores: [String: WorkspaceStore] = [:]

    init() {
        serverURLString = UserDefaults.standard.string(forKey: Self.serverKey) ?? "http://localhost:4000"
        token = Keychain.get(Self.tokenKey)
    }

    var serverURL: URL? {
        URL(string: serverURLString.trimmingCharacters(in: .whitespacesAndNewlines).trimmingTrailingSlash)
    }

    /// A client bound to the current server and session token. Cheap to make.
    var api: APIClient {
        APIClient(baseURL: serverURL ?? URL(string: "http://localhost:4000")!, token: token)
    }

    var selectedStore: WorkspaceStore? {
        guard let id = selectedWorkspaceID else { return nil }
        return stores[id]
    }

    var pendingCount: Int { selectedStore?.pending.count ?? 0 }

    // MARK: session

    func bootstrap() async {
        guard token != nil, user == nil else { return }
        busy = true
        defer { busy = false }
        do {
            user = try await api.me()
            await loadWorkspaces()
        } catch {
            signOutLocally()
        }
    }

    func login(email: String, password: String) async {
        await authenticate { try await self.api.login(email: email, password: password) }
    }

    func register(email: String, password: String, name: String) async {
        await authenticate { try await self.api.register(email: email, password: password, name: name) }
    }

    private func authenticate(_ call: @escaping () async throws -> APIClient.AuthEnvelope) async {
        busy = true
        defer { busy = false }
        do {
            let result = try await call()
            token = result.token
            Keychain.set(result.token, for: Self.tokenKey)
            user = result.user
            authError = nil
            await loadWorkspaces()
        } catch {
            authError = error.localizedDescription
        }
    }

    func signOut() async {
        try? await api.logout()
        signOutLocally()
    }

    private func signOutLocally() {
        for store in stores.values { store.stop() }
        stores = [:]
        token = nil
        Keychain.delete(Self.tokenKey)
        user = nil
        workspaces = []
        selectedWorkspaceID = nil
    }

    // MARK: workspaces

    func loadWorkspaces() async {
        do {
            workspaces = try await api.workspaces()
            if selectedWorkspaceID == nil || !workspaces.contains(where: { $0.id == selectedWorkspaceID }) {
                selectedWorkspaceID = workspaces.first?.id
            }
            authError = nil
        } catch {
            authError = error.localizedDescription
        }
    }

    func store(for id: String) -> WorkspaceStore {
        if let existing = stores[id] { return existing }
        let store = WorkspaceStore(id: id, api: api)
        stores[id] = store
        Task { await store.start() }
        return store
    }

    func createWorkspace(name: String, goal: String) async throws {
        let id = try await api.createWorkspace(name: name, goal: goal)
        await loadWorkspaces()
        selectedWorkspaceID = id
    }

    /// Joins from a pasted invite link, or from a bare token.
    func joinWorkspace(invite: String) async throws {
        let afterPath = invite.components(separatedBy: "/invite/").last ?? invite
        let token = afterPath.components(separatedBy: CharacterSet(charactersIn: "?#")).first ?? afterPath
        let id = try await api.acceptInvite(token: token)
        await loadWorkspaces()
        selectedWorkspaceID = id
    }
}

extension String {
    var trimmingTrailingSlash: String {
        var s = self
        while s.hasSuffix("/") { s.removeLast() }
        return s
    }
}
