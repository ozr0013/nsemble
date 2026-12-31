import AppKit
import Foundation
import NsembleKit
import Observation

/// The panels on the right of a workspace, in ⌘1 to ⌘3 order.
enum WorkspaceTab: String, CaseIterable {
    case proposals = "Proposals"
    case doc = "Document"
    case console = "Console"
}

/// Session, server, and the set of live workspace stores. One per process, so
/// the window, the menu bar, notifications and Shortcuts all see the same state.
@Observable @MainActor
final class AppState {
    static let shared = AppState()

    static let serverKey = "nsemble.serverURL"
    static let sessionServerKey = "nsemble.sessionServer"
    static let tokenKey = "session.token"
    static let userKey = "nsemble.sessionUser"

    /// Where the next sign-in goes. Editing it never moves the current session.
    var serverURLString: String {
        didSet { UserDefaults.standard.set(serverURLString, forKey: Self.serverKey) }
    }
    var user: User?
    var workspaces: [WorkspaceSummary] = []
    var selectedWorkspaceID: String? {
        didSet { if let id = selectedWorkspaceID { _ = store(for: id) } }
    }
    var tab: WorkspaceTab = .proposals
    var showsPanel = true
    var authError: String?
    /// Set when there is a saved session but the server can't be reached.
    var offlineMessage: String?
    /// An invite from a link, waiting for the person to say yes.
    var pendingInvite: String?
    /// A one-off message, for example that a workspace was deleted.
    var notice: String?
    var busy = false

    private(set) var token: String?
    /// The server that issued `token`, and the only one it is ever sent to.
    private var sessionServer: String?
    private var stores: [String: WorkspaceStore] = [:]
    private var linkedWorkspaceID: String?

    private init() {
        let saved = UserDefaults.standard.string(forKey: Self.serverKey)
        let server = saved ?? Self.defaultServer
        serverURLString = server
        token = Keychain.get(Self.tokenKey)
        sessionServer = UserDefaults.standard.string(forKey: Self.sessionServerKey) ?? (token == nil ? nil : server)
        ManagedSettings.shared.onChange = { [weak self] in self?.apply($0) }
        ManagedSettings.shared.start()
        apply(ManagedSettings.shared.policy)
    }

    // MARK: managed by an organization

    /// Where a sign-in goes: the organization's server if it named one.
    var signInServer: String { Self.normalized(ManagedSettings.shared.policy.serverURL ?? serverURLString) }

    private func apply(_ policy: ManagedPolicy) {
        if let required = policy.serverURL, token != nil, let current = sessionServer, Self.normalized(current) != Self.normalized(required) {
            signOutLocally()
            authError = "Your organization now manages which server nsemble uses. Sign in again."
        }
        if !policy.allowOfflineCopy, OfflineCopy.shared.isOn {
            Task {
                do { try await OfflineCopy.shared.turnOff() }
                catch { notice = "Your organization turned off offline copies, but this one couldn't be erased. \(error.localizedDescription)" }
            }
        }
    }

    /// What the background agent needs to sync as this person.
    var syncSession: SyncSession? {
        guard let token, let id = user?.id ?? UserDefaults.standard.string(forKey: Self.userKey) else { return nil }
        return SyncSession(server: activeServer, token: token, userID: id)
    }

    private func signedIn(as person: User) {
        user = person
        // Remembered so the agent can be restarted while the server is unreachable.
        UserDefaults.standard.set(person.id, forKey: Self.userKey)
        if let session = syncSession { Task { await OfflineCopy.shared.resume(session: session) } }
    }

    /// Release builds carry the hosted server's address in Info.plist.
    private static var defaultServer: String {
        let built = Bundle.main.object(forInfoDictionaryKey: "NSEMBLEDefaultServer") as? String ?? ""
        return built.isEmpty ? "http://localhost:4000" : built
    }

    static func normalized(_ server: String) -> String {
        server.trimmingCharacters(in: .whitespacesAndNewlines).trimmingTrailingSlash
    }

    /// The server in use: the session's when signed in, otherwise what was typed.
    var activeServer: String { Self.normalized(token == nil ? signInServer : (sessionServer ?? signInServer)) }
    var serverURL: URL? { URL(string: activeServer) }

    /// A client bound to the current server and session token. Cheap to make.
    var api: APIClient {
        APIClient(baseURL: serverURL ?? URL(string: "http://localhost:4000")!, token: token)
    }

    var selectedStore: WorkspaceStore? {
        guard let id = selectedWorkspaceID else { return nil }
        return stores[id]
    }

    /// Everything waiting in the workspaces opened since launch.
    var pendingCount: Int { stores.values.reduce(0) { $0 + $1.pending.count } }

    // MARK: session

    /// Restores the saved session. Only the server refusing it signs out: being
    /// offline, or a server that is restarting, keeps the session for a retry.
    func bootstrap() async {
        // A notification or a shortcut can ask while the window's own call is
        // still running; it needs that call's outcome, not an early return.
        while busy { try? await Task.sleep(for: .milliseconds(50)) }
        guard token != nil, user == nil else { return }
        busy = true
        defer { busy = false }
        do {
            signedIn(as: try await api.me())
            offlineMessage = nil
            await loadWorkspaces()
        } catch let error as APIError where error.isUnauthorized {
            signOutLocally()
            authError = "Your session ended. Sign in again."
        } catch {
            offlineMessage = "Can't reach \(activeServer). \(error.localizedDescription)"
            if let session = syncSession { Task { await OfflineCopy.shared.resume(session: session) } }
        }
    }

    func login(email: String, password: String) async {
        await authenticate { try await $0.login(email: email, password: password) }
    }

    func register(email: String, password: String, name: String) async {
        await authenticate { try await $0.register(email: email, password: password, name: name) }
    }

    private func authenticate(_ call: @escaping (APIClient) async throws -> APIClient.AuthEnvelope) async {
        let server = signInServer
        guard let url = URL(string: server), url.host() != nil else {
            authError = "Enter a server address, for example https://nsemble.example.com"
            return
        }
        busy = true
        defer { busy = false }
        do {
            let result = try await call(APIClient(baseURL: url, token: nil))
            sessionServer = server
            UserDefaults.standard.set(server, forKey: Self.sessionServerKey)
            token = result.token
            Keychain.set(result.token, for: Self.tokenKey)
            signedIn(as: result.user)
            authError = nil
            offlineMessage = nil
            await loadWorkspaces()
            // Not awaited: it returns only once the person answers the prompt.
            Task { await Notifier.shared.requestPermission() }
        } catch {
            authError = error.localizedDescription
        }
    }

    func signOut() async {
        try? await api.logout()
        signOutLocally()
    }

    func signOutLocally() {
        for store in stores.values { store.stop() }
        stores = [:]
        token = nil
        sessionServer = nil
        UserDefaults.standard.removeObject(forKey: Self.sessionServerKey)
        UserDefaults.standard.removeObject(forKey: Self.userKey)
        Task {
            if let problem = await OfflineCopy.shared.signedOut() {
                notice = "You're signed out, but the offline copy on this Mac couldn't be erased. \(problem)"
            }
        }
        Keychain.delete(Self.tokenKey)
        user = nil
        workspaces = []
        selectedWorkspaceID = nil
        offlineMessage = nil
        SpotlightIndex.clear()
        Notifier.shared.clear()
        updateBadge()
    }

    // MARK: workspaces

    func loadWorkspaces() async {
        do {
            workspaces = try await api.workspaces()
            SpotlightIndex.update(workspaces)
            if let linked = linkedWorkspaceID, workspaces.contains(where: { $0.id == linked }) {
                selectedWorkspaceID = linked
                linkedWorkspaceID = nil
            } else if selectedWorkspaceID == nil || !workspaces.contains(where: { $0.id == selectedWorkspaceID }) {
                selectedWorkspaceID = workspaces.first?.id
            }
            authError = nil
        } catch let error as APIError where error.isUnauthorized {
            signOutLocally()
            authError = "Your session ended. Sign in again."
        } catch {
            notice = error.localizedDescription
        }
    }

    func store(for id: String) -> WorkspaceStore {
        if let existing = stores[id] { return existing }
        let store = WorkspaceStore(id: id, api: api, userID: user?.id)
        store.onPendingChange = { [weak self] in self?.updateBadge() }
        store.onNewProposal = { proposal, workspace in Notifier.shared.announce(proposal, workspace: workspace) }
        store.onEnded = { [weak self] reason in self?.workspaceEnded(id, reason: reason) }
        stores[id] = store
        Task { await store.start() }
        return store
    }

    private func workspaceEnded(_ id: String, reason: String) {
        let name = workspaces.first { $0.id == id }?.name
        stores[id]?.stop()
        stores[id] = nil
        if selectedWorkspaceID == id { selectedWorkspaceID = nil }
        notice = name.map { "\($0): \(reason)" } ?? reason
        updateBadge()
        Task { await loadWorkspaces() }
    }

    func createWorkspace(name: String, goal: String) async throws {
        let id = try await api.createWorkspace(name: name, goal: goal)
        await loadWorkspaces()
        selectedWorkspaceID = id
    }

    /// Joins from a pasted invite link, or from a bare token.
    func joinWorkspace(invite: String) async throws {
        guard let token = DeepLink.inviteToken(in: invite) else {
            throw APIError.badURL("that doesn't look like an invite link")
        }
        let id = try await api.acceptInvite(token: token)
        await loadWorkspaces()
        selectedWorkspaceID = id
    }

    // MARK: coming in from outside the window

    func open(_ url: URL) {
        guard let link = DeepLink(url: url) else { return }
        switch link {
        case .invite(let token): pendingInvite = token
        case .workspace(let id): show(workspace: id)
        }
    }

    /// Selects a workspace now, or once the list that contains it has loaded.
    func show(workspace id: String, tab: WorkspaceTab? = nil) {
        if let tab { open(tab: tab) }
        if workspaces.contains(where: { $0.id == id }) { selectedWorkspaceID = id } else { linkedWorkspaceID = id }
        NSApp.activate()
    }

    func open(tab: WorkspaceTab) {
        self.tab = tab
        showsPanel = true
    }

    private func updateBadge() {
        let count = pendingCount
        NSApp?.dockTile.badgeLabel = count > 0 ? "\(count)" : nil
    }
}

extension String {
    var trimmingTrailingSlash: String {
        var s = self
        while s.hasSuffix("/") { s.removeLast() }
        return s
    }
}
