import SwiftUI

struct WorkspaceView: View {
    @Bindable var store: WorkspaceStore
    @Environment(AppState.self) private var app
    @AppStorage("nsemble.panelWidth") private var panelWidth = 420.0
    @State private var catchUp: String?
    @State private var catchingUp = false

    var body: some View {
        @Bindable var app = app
        // Sized here rather than by HSplitView or .inspector: the first ignores
        // the sidebar's width and pushes this panel off a small window, and the
        // second fights the window's minimum size and never settles.
        GeometryReader { area in
            HStack(spacing: 0) {
                ContextColumn(store: store).frame(width: Self.contextWidth)
                Divider()
                TimelineColumn(store: store).frame(maxWidth: .infinity)
                if app.showsPanel {
                    let widest = max(Self.panelMin, min(640, area.size.width - Self.contextWidth - Self.timelineMin))
                    let width = min(max(panelWidth, Self.panelMin), widest)
                    PanelDivider(width: $panelWidth, current: width, range: Self.panelMin...widest)
                    panel(app: app).frame(width: width)
                }
            }
        }
        .frame(minWidth: Self.contextWidth + Self.timelineMin + Self.panelMin)
        .navigationTitle(store.detail?.name ?? "Workspace")
        .navigationSubtitle(store.detail?.goal ?? "")
        .toolbar {
            ToolbarItemGroup {
                HStack(spacing: 6) {
                    Circle().fill(store.connected ? Color.green : Color.orange).frame(width: 8, height: 8)
                    Text(store.connected ? "live" : "reconnecting").font(.caption).foregroundStyle(.secondary)
                }
                if !store.pending.isEmpty {
                    Button { app.open(tab: .proposals) } label: {
                        Label("\(store.pending.count) waiting", systemImage: "hourglass")
                    }
                    .tint(.orange)
                }
                if OnDeviceAssistant.unavailableReason == nil {
                    Button { summarize() } label: { Label("Catch me up", systemImage: "apple.intelligence") }
                        .help("Summarizes recent activity with the model on this Mac")
                        .disabled(catchingUp)
                        .popover(isPresented: Binding(get: { catchUp != nil }, set: { if !$0 { catchUp = nil } })) {
                            VStack(alignment: .leading, spacing: 8) {
                                Text(catchUp ?? "").textSelection(.enabled)
                                Text("Written on this Mac. It can be wrong; the timeline is the record.")
                                    .font(.caption2).foregroundStyle(.secondary)
                            }
                            .padding(14).frame(width: 320)
                        }
                }
                Button { Task { await store.refreshAll() } } label: {
                    Label("Refresh", systemImage: "arrow.clockwise")
                }
                Button { app.showsPanel.toggle() } label: {
                    Label(app.showsPanel ? "Hide panel" : "Show panel", systemImage: "sidebar.trailing")
                }
            }
        }
        .overlay(alignment: .bottom) {
            if let err = store.lastError {
                HStack {
                    Image(systemName: "exclamationmark.triangle")
                    Text(err).lineLimit(2)
                    Spacer()
                    Button("Dismiss") { store.lastError = nil }.buttonStyle(.plain)
                }
                .font(.callout)
                .padding(10)
                .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                .padding(12)
            }
        }
    }
}

extension WorkspaceView {
    // With the narrowest sidebar (180) these fit the window's 1000 minimum.
    fileprivate static let contextWidth = 220.0
    fileprivate static let timelineMin = 240.0
    fileprivate static let panelMin = 320.0

    private func panel(app: AppState) -> some View {
        VStack(spacing: 0) {
            Picker("Panel", selection: Bindable(app).tab) {
                ForEach(WorkspaceTab.allCases, id: \.self) { tab in
                    if tab == .proposals, !store.pending.isEmpty {
                        Text("\(tab.rawValue) (\(store.pending.count))").tag(tab)
                    } else {
                        Text(tab.rawValue).tag(tab)
                    }
                }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .padding(10)
            Divider()
            Group {
                switch app.tab {
                case .proposals: ProposalsView(store: store)
                case .doc: SharedDocView(store: store)
                case .console: AgentConsoleView(store: store)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        }
    }

    private func summarize() {
        catchingUp = true
        Task {
            do { catchUp = try await OnDeviceAssistant.catchUp(events: store.events, workspace: store.detail?.name ?? "this workspace") }
            catch { store.lastError = error.localizedDescription }
            catchingUp = false
        }
    }
}

/// The line between the timeline and the panel. Drag it to resize the panel.
private struct PanelDivider: View {
    @Binding var width: Double
    let current: Double
    let range: ClosedRange<Double>
    @State private var start: Double?

    var body: some View {
        Divider()
            .overlay { Color.clear.frame(width: 9).contentShape(Rectangle()) }
            .pointerStyle(.columnResize)
            .gesture(
                DragGesture(minimumDistance: 1, coordinateSpace: .global)
                    .onChanged { drag in
                        let from = start ?? current
                        start = from
                        width = min(max(from - drag.translation.width, range.lowerBound), range.upperBound)
                    }
                    .onEnded { _ in start = nil }
            )
            .accessibilityElement()
            .accessibilityLabel("Panel width")
            .accessibilityValue("\(Int(current)) points")
            .accessibilityAdjustableAction { direction in
                let step = direction == .increment ? 40.0 : -40.0
                width = min(max(current + step, range.lowerBound), range.upperBound)
            }
    }
}

// MARK: - Context column

struct ContextColumn: View {
    @Bindable var store: WorkspaceStore
    @State private var goalDraft = ""
    @State private var planDraft = ""

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                VStack(alignment: .leading, spacing: 6) {
                    SectionLabel(text: "Goal")
                    TextField("What is this session for?", text: $goalDraft, axis: .vertical)
                        .textFieldStyle(.plain)
                        .lineLimit(2...6)
                    if store.canEdit, goalDraft != (store.detail?.goal ?? "") {
                        Button("Save goal") { Task { await store.setGoal(goalDraft) } }.controlSize(.small)
                    }
                }

                VStack(alignment: .leading, spacing: 6) {
                    SectionLabel(text: "Plan")
                    TextEditor(text: $planDraft)
                        .font(.callout.monospaced())
                        .scrollContentBackground(.hidden)
                        .frame(minHeight: 90, maxHeight: 200)
                        .padding(6)
                        .background(.quaternary.opacity(0.4), in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                    HStack {
                        Text("Agents read this through wam_context.").font(.caption2).foregroundStyle(.tertiary)
                        Spacer()
                        if store.canEdit, planDraft != (store.detail?.plan ?? "") {
                            Button("Save plan") { Task { await store.setPlan(planDraft) } }.controlSize(.small)
                        }
                    }
                }

                VStack(alignment: .leading, spacing: 6) {
                    SectionLabel(text: "Next steps")
                    if store.pending.isEmpty {
                        Text("Nothing queued. This is a rollup of pending proposals, not a guess.")
                            .font(.caption).foregroundStyle(.tertiary)
                    } else {
                        ForEach(store.pending) { p in
                            HStack(alignment: .top, spacing: 6) {
                                Image(systemName: "hourglass").font(.caption).foregroundStyle(.orange).padding(.top, 2)
                                Text(p.title).font(.callout)
                            }
                        }
                    }
                }

                VStack(alignment: .leading, spacing: 6) {
                    SectionLabel(text: "People")
                    ForEach(store.detail?.members ?? []) { m in
                        HStack(spacing: 8) {
                            Circle()
                                .fill(store.isOnline(kind: "user", id: m.id) ? Color.green : Color.gray.opacity(0.35))
                                .frame(width: 7, height: 7)
                            Text(m.name).font(.callout)
                            Spacer()
                            Text(m.role).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }

                AgentsSection(store: store)

                if store.isOwner { InviteSection(store: store) }
            }
            .padding(14)
        }
        .onChange(of: store.detail?.goal ?? "", initial: true) { _, new in goalDraft = new }
        .onChange(of: store.detail?.plan ?? "", initial: true) { _, new in planDraft = new }
    }
}

/// Makes an invite link. The server returns a token once and keeps its hash, so
/// the link is only shown here, until the view goes away.
struct InviteSection: View {
    let store: WorkspaceStore
    @Environment(AppState.self) private var app
    @State private var link: String?
    @State private var role = "member"

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            SectionLabel(text: "Invite")
            if let link {
                CopyField(label: "", value: link, mono: true)
                if let url = URL(string: link) { ShareLink(item: url).controlSize(.small) }
                Text("Anyone with this link can join for the next 7 days.").font(.caption2).foregroundStyle(.tertiary)
            } else {
                HStack {
                    Picker("Role", selection: $role) {
                        Text("Member").tag("member")
                        Text("Viewer").tag("viewer")
                    }
                    .labelsHidden()
                    Button("Create link", action: create)
                }
                .controlSize(.small)
            }
        }
    }

    private func create() {
        Task {
            do { link = "\(app.activeServer)/invite/\(try await store.api.createInvite(store.id, role: role))" }
            catch { store.lastError = error.localizedDescription }
        }
    }
}

// MARK: - Timeline

struct TimelineColumn: View {
    @Bindable var store: WorkspaceStore
    @State private var draft = ""
    @State private var toAgent: String? = nil
    /// nil = everyone; an agent id = only that agent's actions.
    @State private var filterAgent: String? = nil

    private var shown: [WamEvent] {
        guard let id = filterAgent else { return store.events }
        return store.events(by: id)
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Text("Timeline").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                Text("\(store.events.count) events, gapless").font(.caption2).foregroundStyle(.tertiary)
                Spacer()
                Picker("Show", selection: $filterAgent) {
                    Text("Everyone").tag(String?.none)
                    ForEach(store.detail?.agents ?? []) { a in
                        Text(a.name).tag(Optional(a.id))
                    }
                }
                .labelsHidden()
                .frame(maxWidth: 150)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            Divider()
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        if shown.isEmpty, filterAgent != nil {
                            Text("This agent has not acted yet. Reads (context, doc, events) leave no log entry; its first message or proposal will show here.")
                                .font(.callout).foregroundStyle(.tertiary).padding(16)
                        }
                        ForEach(shown) { e in
                            EventRow(event: e).id(e.seq)
                        }
                    }
                    .padding(.vertical, 8)
                }
                .onChange(of: shown.last?.seq) { _, seq in
                    if let seq { withAnimation { proxy.scrollTo(seq, anchor: .bottom) } }
                }
                .onAppear {
                    if let seq = shown.last?.seq { proxy.scrollTo(seq, anchor: .bottom) }
                }
            }
            Divider()
            HStack(spacing: 8) {
                Picker("", selection: $toAgent) {
                    Text("Everyone").tag(String?.none)
                    ForEach(store.detail?.agents ?? []) { a in
                        Text("→ \(a.name)").tag(Optional(a.id))
                    }
                }
                .labelsHidden()
                .frame(maxWidth: 130)
                TextField("Say something in the timeline…", text: $draft)
                    .textFieldStyle(.roundedBorder)
                    .onSubmit(send)
                Button("Send", action: send)
                    .disabled(!store.canEdit || draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            .padding(10)
        }
    }

    private func send() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        draft = ""
        Task { await store.post(text, to: toAgent) }
    }
}

struct EventRow: View {
    let event: WamEvent

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Text("#\(event.seq)")
                .font(.caption.monospaced())
                .foregroundStyle(.tertiary)
                .frame(width: 30, alignment: .trailing)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Image(systemName: icon)
                        .font(.caption)
                        .foregroundStyle(event.isByAgent ? Brand.red : .secondary)
                    Text(event.actorName).font(.callout.weight(.semibold)).lineLimit(1).layoutPriority(1)
                    Text(EventLabels.label(event.type)).font(.caption).foregroundStyle(EventLabels.tone(event.type)).lineLimit(1)
                    Spacer()
                    Text(ISO.short(event.createdAt)).font(.caption2).foregroundStyle(.tertiary).fixedSize()
                }
                if let summary = EventLabels.summary(event), !summary.isEmpty {
                    Text(summary)
                        .font(.callout)
                        .textSelection(.enabled)
                        .lineLimit(8)
                }
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
    }

    private var icon: String {
        if event.isByAgent { return "cpu" }
        return event.actor.kind == "system" ? "gearshape" : "person"
    }
}

enum EventLabels {
    static func label(_ type: String) -> String {
        switch type {
        case "message.posted": return "said"
        case "goal.set": return "set the goal"
        case "plan.set": return "updated the plan"
        case "agent.attached": return "attached an agent"
        case "agent.connected": return "connected"
        case "proposal.created": return "proposed"
        case "proposal.approved": return "approved"
        case "proposal.auto_approved": return "had this auto-approved"
        case "proposal.rejected": return "rejected"
        case "doc.updated": return "updated the doc"
        case "session.created": return "opened the session"
        case "member.joined": return "joined"
        default: return type
        }
    }

    static func tone(_ type: String) -> Color {
        switch type {
        case "proposal.created": return .orange
        case "proposal.approved", "proposal.auto_approved": return .green
        case "proposal.rejected": return .red
        case "doc.updated": return .blue
        case "agent.connected": return Brand.red
        default: return .secondary
        }
    }

    static func summary(_ e: WamEvent) -> String? {
        let p = e.payload
        switch e.type {
        case "message.posted":
            if let to = p["toAgentName"]?.stringValue { return "→ \(to): \(p["text"]?.stringValue ?? "")" }
            return p["text"]?.stringValue
        case "goal.set": return p["goal"]?.stringValue
        case "plan.set": return p["plan"]?.stringValue
        case "agent.attached", "agent.connected":
            let scopes = p["scopes"]?.arrayValue?.compactMap(\.stringValue).joined(separator: ", ") ?? ""
            return [p["agentName"]?.stringValue, scopes.isEmpty ? nil : "(\(scopes))"].compactMap { $0 }.joined(separator: " ")
        case "proposal.created", "proposal.approved", "proposal.auto_approved", "proposal.rejected": return p["title"]?.stringValue
        case "doc.updated": return "\(p["docKey"]?.stringValue ?? "notes") (\(p["via"]?.stringValue ?? "edit"))"
        case "session.created": return p["name"]?.stringValue
        case "member.joined": return p["name"]?.stringValue
        default: return p.isEmpty ? nil : JSONValue.object(p).description
        }
    }
}
