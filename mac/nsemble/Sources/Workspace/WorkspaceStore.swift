import Foundation
import NsembleKit
import Observation

/// Live state for one workspace: detail, shared doc, the event log, proposals,
/// and presence, kept current over the /ws/events channel.
@Observable @MainActor
final class WorkspaceStore {
    let id: String
    let api: APIClient

    var detail: WorkspaceDetail?
    /// The shared doc and whatever is being typed into it. It lives here, not in
    /// the editor view, so switching tabs doesn't throw typing away.
    var draft = DocDraft()
    var events: [WamEvent] = []
    private(set) var proposals: [Proposal] = []
    var participants: [Participant] = []
    var connected = false
    var lastError: String?

    private var socket: EventSocket?
    private var heartbeat: Timer?
    /// Re-evaluated on a timer so "active now" badges age out without a server event.
    var now = Date()

    private let userID: String?
    private var proposalsLoaded = false
    private var stopped = false

    @ObservationIgnored var onPendingChange: () -> Void = {}
    @ObservationIgnored var onNewProposal: (Proposal, WorkspaceStore) -> Void = { _, _ in }
    @ObservationIgnored var onEnded: (String) -> Void = { _ in }

    init(id: String, api: APIClient, userID: String?) {
        self.id = id
        self.api = api
        self.userID = userID
    }

    var role: String? { detail?.members.first { $0.id == userID }?.role }
    /// Viewers read. The server enforces this; the UI just doesn't offer what would fail.
    var canEdit: Bool { role.map { $0 != "viewer" } ?? false }
    var isOwner: Bool { role == "owner" }

    var pending: [Proposal] { proposals.filter(\.isPending) }
    var decided: [Proposal] { proposals.filter { !$0.isPending } }
    var conflicts: [Conflict] { detectConflicts(proposals) }

    func isOnline(kind: String, id: String) -> Bool {
        participants.contains { $0.kind == kind && $0.id == id }
    }

    // MARK: lifecycle

    func start() async {
        await refreshAll()
        // Signed out, or removed from the workspace, while that was loading.
        guard !stopped else { return }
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
        stopped = true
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
            draft.receive(env.doc)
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
        do {
            let fresh = try await api.proposals(id)
            let known = Set(proposals.map(\.id))
            let waitingBefore = Set(pending.map(\.id))
            proposals = fresh
            let waiting = Set(pending.map(\.id))
            Notifier.shared.withdraw(Array(waitingBefore.subtracting(waiting)))
            // The first load is what was already there, not news.
            if proposalsLoaded {
                for p in pending where !known.contains(p.id) { onNewProposal(p, self) }
            }
            proposalsLoaded = true
            onPendingChange()
        } catch { lastError = error.localizedDescription }
    }

    private func merge(_ incoming: [WamEvent]) {
        var bySeq = Dictionary(events.map { ($0.seq, $0) }, uniquingKeysWith: { a, _ in a })
        for e in incoming { bySeq[e.seq] = e }
        events = bySeq.values.sorted { $0.seq < $1.seq }
    }

    // MARK: realtime

    private func openSocket() {
        guard socket == nil,
              let request = api.wsRequest(path: "/ws/events", items: [
                  URLQueryItem(name: "workspace", value: id),
              ])
        else { return }
        let s = EventSocket(request: request) { [weak self] frame in self?.handle(frame) }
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
        case .ended(let reason):
            stop()
            onEnded(reason)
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

    /// Saves the draft, unless the document moved on since it was started. A
    /// save replaces the whole document, so it looks first; what's left is the
    /// moment between the look and the write, which only `/ws/doc` could close.
    func saveDoc() async {
        do {
            draft.receive(try await api.workspace(id).doc)
            guard draft.isDirty, !draft.hasConflict else { return }
            let sent = draft.text
            draft.saved(sent, server: try await api.writeDoc(id, kind: "doc.replace", content: sent))
            lastError = nil
        } catch {
            lastError = error.localizedDescription
        }
    }

    func createAgent(name: String, scopes: [String]) async throws -> APIClient.AgentCreated {
        // Checked here, not only in the sheet, so no other caller can skip it.
        if scopes.contains("write"), !ManagedSettings.shared.policy.allowWriteScope {
            throw APIError.http(403, "Your organization doesn't let agents skip the approval gate.")
        }
        let created = try await api.createAgent(id, name: name, scopes: scopes)
        await refreshDetail()
        return created
    }

    /// The agent a stored token belongs to. The server only ever shows a token's prefix.
    func agent(withToken token: String) -> AgentInfo? {
        detail?.agents.first { agent in
            guard let prefix = agent.tokenPrefix, prefix.count >= 6 else { return false }
            return agent.ownerId == userID && token.hasPrefix(prefix)
        }
    }

    func revokeAgent(_ agent: AgentInfo) async {
        do { try await api.revokeAgent(id, agentId: agent.id); await refreshDetail() }
        catch { lastError = error.localizedDescription }
    }
}
