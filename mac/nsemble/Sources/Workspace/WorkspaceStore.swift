import Foundation
import Observation

/// Live state for one workspace: detail, shared doc, the event log, proposals,
/// and presence, kept current over the /ws/events channel.
@Observable @MainActor
final class WorkspaceStore {
    let id: String
    let api: APIClient

    var detail: WorkspaceDetail?
    var doc: String = ""
    /// Bumped whenever `doc` changes from the server, so editors can tell a
    /// remote change from their own typing.
    var docVersion = 0
    var events: [WamEvent] = []
    var proposals: [Proposal] = []
    var participants: [Participant] = []
    var connected = false
    var lastError: String?

    private var socket: EventSocket?
    private var heartbeat: Timer?
    /// Re-evaluated on a timer so "active now" badges age out without a server event.
    var now = Date()

    init(id: String, api: APIClient) {
        self.id = id
        self.api = api
    }

    var pending: [Proposal] { proposals.filter(\.isPending) }
    var decided: [Proposal] { proposals.filter { !$0.isPending } }
    var conflicts: [Conflict] { detectConflicts(proposals) }

    func isOnline(kind: String, id: String) -> Bool {
        participants.contains { $0.kind == kind && $0.id == id }
    }

    // MARK: lifecycle

    func start() async {
        await refreshAll()
        openSocket()
        heartbeat?.invalidate()
        heartbeat = Timer.scheduledTimer(withTimeInterval: 20, repeats: true) { [weak self] _ in
            Task { @MainActor in
                guard let self else { return }
                self.now = Date()
                await self.refreshDetail()
            }
        }
    }

    func stop() {
        heartbeat?.invalidate()
        heartbeat = nil
        socket?.close()
        socket = nil
        connected = false
    }

    // MARK: agent activity

    enum Activity { case live, recent, idle, never }

    /// MCP agents never hold a socket; they call the API. So "live" means a call
    /// in the last two minutes (or an open socket), "recent" within ten.
    func activity(of agent: AgentInfo) -> Activity {
        if isOnline(kind: "agent", id: agent.id) { return .live }
        guard let seen = agent.lastSeenAt, let date = ISO.date(seen) else { return .never }
        let age = now.timeIntervalSince(date)
        if age < 120 { return .live }
        if age < 600 { return .recent }
        return .idle
    }

    func events(by agentID: String) -> [WamEvent] {
        events.filter { $0.actor.kind == "agent" && $0.actor.id == agentID }
    }

    func lastAction(of agent: AgentInfo) -> WamEvent? {
        events.last { $0.actor.kind == "agent" && $0.actor.id == agent.id }
    }

    // MARK: loading

    func refreshAll() async {
        await refreshDetail()
        await refreshEvents()
        await refreshProposals()
    }

    func refreshDetail() async {
        do {
            let env = try await api.workspace(id)
            detail = env.workspace
            if env.doc != doc {
                doc = env.doc
                docVersion += 1
            }
            lastError = nil
        } catch { lastError = error.localizedDescription }
    }

    func refreshDoc() async {
        await refreshDetail()
    }

    func refreshEvents() async {
        do { merge(try await api.events(id)) } catch { lastError = error.localizedDescription }
    }

    func refreshProposals() async {
        do { proposals = try await api.proposals(id) } catch { lastError = error.localizedDescription }
    }

    private func merge(_ incoming: [WamEvent]) {
        var bySeq = Dictionary(events.map { ($0.seq, $0) }, uniquingKeysWith: { a, _ in a })
        for e in incoming { bySeq[e.seq] = e }
        events = bySeq.values.sorted { $0.seq < $1.seq }
    }

    // MARK: realtime

    private func openSocket() {
        guard socket == nil, let token = api.token,
              let url = api.wsURL(path: "/ws/events", items: [
                  URLQueryItem(name: "workspace", value: id),
                  URLQueryItem(name: "token", value: token),
              ])
        else { return }
        let s = EventSocket(url: url) { [weak self] frame in self?.handle(frame) }
        socket = s
        s.connect()
    }

    private func handle(_ frame: EventSocket.Frame) {
        switch frame {
        case .connected:
            let wasConnected = connected
            connected = true
            // Catch up on anything missed while the socket was down.
            if !wasConnected { Task { await refreshAll() } }
        case .disconnected:
            connected = false
        case .replay(let list):
            merge(list)
        case .event(let e):
            merge([e])
            react(to: e)
        case .proposals:
            Task { await refreshProposals() }
        case .agents:
            now = Date()
            Task { await refreshDetail() }
        case .presence(let list):
            participants = list
        }
    }

    private func react(to e: WamEvent) {
        switch e.type {
        case "doc.updated":
            Task { await refreshDoc() }
        case "agent.attached", "agent.connected", "member.joined", "goal.set", "plan.set", "session.created":
            Task { await refreshDetail() }
        case "proposal.created", "proposal.approved", "proposal.rejected":
            Task { await refreshProposals() }
        default:
            break
        }
    }

    // MARK: actions

    func approve(_ p: Proposal) async {
        do { try await api.approve(id, proposalId: p.id); await refreshProposals() }
        catch { lastError = error.localizedDescription }
    }

    func reject(_ p: Proposal) async {
        do { try await api.reject(id, proposalId: p.id); await refreshProposals() }
        catch { lastError = error.localizedDescription }
    }

    func post(_ text: String, to agentId: String?) async {
        do { _ = try await api.postMessage(id, text: text, toAgentId: agentId) }
        catch { lastError = error.localizedDescription }
    }

    func setGoal(_ goal: String) async {
        do { try await api.setGoal(id, goal); await refreshDetail() }
        catch { lastError = error.localizedDescription }
    }

    func setPlan(_ plan: String) async {
        do { try await api.setPlan(id, plan); await refreshDetail() }
        catch { lastError = error.localizedDescription }
    }

    @discardableResult
    func saveDoc(_ text: String) async -> Bool {
        do {
            doc = try await api.writeDoc(id, kind: "doc.replace", content: text)
            docVersion += 1
            lastError = nil
            return true
        } catch {
            lastError = error.localizedDescription
            return false
        }
    }

    func createAgent(name: String, scopes: [String]) async throws -> APIClient.AgentCreated {
        let created = try await api.createAgent(id, name: name, scopes: scopes)
        await refreshDetail()
        return created
    }

    func revokeAgent(_ agent: AgentInfo) async {
        do { try await api.revokeAgent(id, agentId: agent.id); await refreshDetail() }
        catch { lastError = error.localizedDescription }
    }
}
