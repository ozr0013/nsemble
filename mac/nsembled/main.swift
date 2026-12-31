import Foundation
import NsembleKit
import os

/// nsembled: a launch agent that keeps the offline copy fresh, whether or not
/// the app is open. launchd starts it when the app first connects.
///
/// It holds the session token in memory only. After a restart it has nothing to
/// do until the app is opened again, which beats a second copy of the token on disk.
final class Agent: NSObject, NSXPCListenerDelegate, SyncAgentProtocol, @unchecked Sendable {
    private struct State {
        var session: SyncSession?
        var status = SyncStatus()
        var task: Task<Void, Never>?
    }

    private let log = Logger(subsystem: SyncAgent.agentIdentifier, category: "sync")
    private let state = Locked(State())
    private let store: OfflineStore
    private let urlSession: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.httpCookieAcceptPolicy = .never
        c.timeoutIntervalForRequest = 30
        return URLSession(configuration: c)
    }()
    private var scheduler: SyncScheduler!

    init(store: OfflineStore) {
        self.store = store
        super.init()
        scheduler = SyncScheduler(label: "ai.nsemble.sync", every: .seconds(60), leeway: .seconds(15)) { [weak self] done in
            guard let self else { return done() }
            self.sync(done)
        }
    }

    // MARK: syncing

    private func sync(_ done: @escaping @Sendable () -> Void) {
        guard let session = state.withLock({ $0.session }) else { return done() }
        let engine = SyncEngine(session: session, store: store, urlSession: urlSession)
        let task = Task { [self] in
            defer { done() }
            do {
                try await engine.run()
                finish(session) { $0.status = SyncStatus(lastSync: Date()) }
            } catch SyncEngine.Failure.unauthorized {
                // Signed out elsewhere, or the account is gone: the copy goes too.
                log.notice("session refused; erasing the offline copy")
                finish(session) { $0.session = nil; $0.status = SyncStatus(error: "The session ended.") }
                try? store.wipe()
            } catch {
                log.error("sync failed: \(error.localizedDescription, privacy: .public)")
                finish(session) { $0.status.error = error.localizedDescription }
            }
        }
        state.withLock { $0.task = task }
    }

    /// Records a result, unless the person signed out while it was running.
    private func finish(_ session: SyncSession, _ change: (inout State) -> Void) {
        state.withLock { if $0.session == session { change(&$0) } }
    }

    // MARK: SyncAgentProtocol. XPC calls these on its own queues, in any order.

    func startSession(_ data: Data, reply: @escaping @Sendable (String?) -> Void) {
        guard let new = try? JSONDecoder().decode(SyncSession.self, from: data) else { return reply("That isn't a session.") }
        // A new process doesn't know whose copy is on disk, so that is written beside it.
        let owner = "\(new.server)|\(new.userID)"
        do {
            if UserDefaults.standard.string(forKey: "owner") != owner {
                state.withLock { $0.session = nil; $0.status = SyncStatus() }
                try stopAndWipe()
                UserDefaults.standard.set(owner, forKey: "owner")
            }
        } catch { return reply(error.localizedDescription) }
        // Only now: a sync for the new person mustn't start before the old copy is gone.
        state.withLock { $0.session = new }
        scheduler.request()
        reply(nil)
    }

    func endSession(reply: @escaping @Sendable (String?) -> Void) {
        state.withLock { $0.session = nil; $0.status = SyncStatus() }
        do {
            try stopAndWipe()
            UserDefaults.standard.removeObject(forKey: "owner")
            reply(nil)
        } catch { reply(error.localizedDescription) }
    }

    private func stopAndWipe() throws {
        if let task = state.withLock({ $0.task }) {
            task.cancel()
            // Wait for it: a sync still writing would bring back what is about to be erased.
            let stopped = DispatchSemaphore(value: 0)
            Task { await task.value; stopped.signal() }
            stopped.wait()
        }
        try store.wipe()
    }

    func syncNow(reply: @escaping @Sendable (Data?) -> Void) {
        scheduler.request { [self] in reply(try? JSONEncoder().encode(state.withLock { $0.status })) }
    }

    func workspaces(reply: @escaping @Sendable (Data?) -> Void) {
        reply(try? JSONEncoder().encode(store.workspaces()))
    }

    func events(workspaceID: String, reply: @escaping @Sendable (Data?) -> Void) {
        guard let events = try? store.events(in: workspaceID, limit: 300) else { return reply(nil) }
        reply(Data("[".utf8) + Data(events.joined(separator: Data(",".utf8))) + Data("]".utf8))
    }

    // MARK: NSXPCListenerDelegate

    func listener(_ listener: NSXPCListener, shouldAcceptNewConnection connection: NSXPCConnection) -> Bool {
        connection.exportedInterface = SyncAgent.interface
        connection.exportedObject = self
        connection.resume()
        return true
    }
}

do {
    let folder = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
        .appending(path: "nsembled", directoryHint: .isDirectory)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    let agent = Agent(store: try OfflineStore(url: folder.appending(path: "offline.sqlite")))
    let listener = NSXPCListener(machServiceName: SyncAgent.machService)
    listener.setConnectionCodeSigningRequirement(SyncAgent.requirement(peer: SyncAgent.appIdentifier))
    listener.delegate = agent
    listener.resume()
    withExtendedLifetime((agent, listener)) { dispatchMain() }
} catch {
    Logger(subsystem: SyncAgent.agentIdentifier, category: "sync").fault("couldn't start: \(error.localizedDescription, privacy: .public)")
    exit(1)
}
