import Foundation
import NsembleKit
import Observation
import ServiceManagement

/// The app's side of the background agent: registers it with launchd, hands it
/// the session, and reads the offline copy back over XPC.
///
/// Off until someone turns it on, since it runs in the background and keeps a
/// team's work on this disk.
@Observable @MainActor
final class OfflineCopy {
    static let shared = OfflineCopy()
    static let key = "nsemble.offlineCopy"

    enum Failure: LocalizedError {
        case needsApproval, unreachable(String), refused(String)
        var errorDescription: String? {
            switch self {
            case .needsApproval: return "Allow nsemble in System Settings → General → Login Items & Extensions, then try again."
            case .unreachable(let why): return "The background agent didn't answer. \(why)"
            case .refused(let why): return why
            }
        }
    }

    private(set) var isOn = UserDefaults.standard.bool(forKey: OfflineCopy.key)
    private(set) var status = SyncStatus()
    @ObservationIgnored private var connection: NSXPCConnection?

    private var service: SMAppService { .agent(plistName: SyncAgent.plistName) }

    func turnOn(session: SyncSession) async throws {
        guard ManagedSettings.shared.policy.allowOfflineCopy else { throw Failure.refused("Your organization has turned off offline copies.") }
        if service.status != .enabled { try service.register() }
        if service.status == .requiresApproval { throw Failure.needsApproval }
        try await begin(session)
        isOn = true
        UserDefaults.standard.set(true, forKey: Self.key)
    }

    /// Erases the copy, then removes the agent. In that order, because only the
    /// agent can reach the file; if it can't be reached, this says so and stays on.
    func turnOff() async throws {
        if service.status == .enabled {
            try await end()
            try await service.unregister()
        }
        connection?.invalidate()
        connection = nil
        status = SyncStatus()
        isOn = false
        UserDefaults.standard.set(false, forKey: Self.key)
    }

    /// The agent keeps the session in memory, so it needs it again after a restart.
    func resume(session: SyncSession) async {
        guard isOn else { return }
        do { try await turnOn(session: session) } catch { status.error = error.localizedDescription }
    }

    /// Erases the copy. Returns what went wrong, since a copy left behind after
    /// signing out is something the person has to know about.
    func signedOut() async -> String? {
        guard isOn else { return nil }
        status = SyncStatus()
        do { try await end(); return nil } catch { return error.localizedDescription }
    }

    func syncNow() async {
        do {
            let data = try await ask { $0.syncNow(reply: $1) }
            status = try JSONDecoder().decode(SyncStatus.self, from: data)
        } catch { status.error = error.localizedDescription }
    }

    func workspaces() async throws -> [OfflineWorkspace] {
        try JSONDecoder().decode([OfflineWorkspace].self, from: try await ask { $0.workspaces(reply: $1) })
    }

    func events(in id: String) async throws -> [WamEvent] {
        try JSONDecoder().decode([WamEvent].self, from: try await ask { $0.events(workspaceID: id, reply: $1) })
    }

    // MARK: XPC

    private func begin(_ session: SyncSession) async throws {
        let data = try JSONEncoder().encode(session)
        try await tell { $0.startSession(data, reply: $1) }
    }

    private func end() async throws { try await tell { $0.endSession(reply: $1) } }

    private func tell(_ call: (SyncAgentProtocol, @escaping @Sendable (String?) -> Void) -> Void) async throws {
        let problem: String? = try await withProxy { proxy, finish in call(proxy) { finish(.success($0)) } }
        if let problem { throw Failure.refused(problem) }
    }

    private func ask(_ call: (SyncAgentProtocol, @escaping @Sendable (Data?) -> Void) -> Void) async throws -> Data {
        let data: Data? = try await withProxy { proxy, finish in call(proxy) { finish(.success($0)) } }
        guard let data else { throw Failure.unreachable("It couldn't read the offline copy.") }
        return data
    }

    /// One call, one answer. XPC runs either the reply or the error handler, but
    /// a connection that dies mid-reply is a bad time to find an exception to
    /// that, and resuming a continuation twice is a crash. The lock decides.
    private func withProxy<T: Sendable>(_ body: (SyncAgentProtocol, @escaping @Sendable (Result<T, Error>) -> Void) -> Void) async throws -> T {
        let connection = connect()
        return try await withCheckedThrowingContinuation { continuation in
            let pending = Locked<CheckedContinuation<T, Error>?>(continuation)
            let finish: @Sendable (Result<T, Error>) -> Void = { result in
                pending.withLock { c in defer { c = nil }; return c }?.resume(with: result)
            }
            let proxy = connection.remoteObjectProxyWithErrorHandler { finish(.failure(Failure.unreachable($0.localizedDescription))) }
            guard let agent = proxy as? SyncAgentProtocol else { return finish(.failure(Failure.unreachable(""))) }
            body(agent, finish)
        }
    }

    private func connect() -> NSXPCConnection {
        if let connection { return connection }
        let new = NSXPCConnection(machServiceName: SyncAgent.machService)
        new.remoteObjectInterface = SyncAgent.interface
        // Checked in both directions: this is about to be sent a session token.
        new.setCodeSigningRequirement(SyncAgent.requirement(peer: SyncAgent.agentIdentifier))
        new.invalidationHandler = { [weak self, weak new] in
            Task { @MainActor in if let self, self.connection === new { self.connection = nil } }
        }
        new.resume()
        connection = new
        return new
    }
}
