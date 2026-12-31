import NsembleKit
import SwiftUI

struct AgentsSection: View {
    @Bindable var store: WorkspaceStore
    @Environment(AppState.self) private var app
    @State private var showAttach = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                SectionLabel(text: "Agents")
                Spacer()
                Button { showAttach = true } label: { Label("Attach", systemImage: "plus") }.controlSize(.small).disabled(!store.canEdit)
            }
            ForEach(store.detail?.agents ?? []) { a in
                let activity = store.activity(of: a)
                HStack(alignment: .top, spacing: 8) {
                    Circle()
                        .fill(dot(activity))
                        .frame(width: 7, height: 7)
                        .padding(.top, 5)
                        .overlay {
                            if activity == .live {
                                Circle().stroke(Color.green.opacity(0.35), lineWidth: 3).frame(width: 11, height: 11).padding(.top, 5)
                            }
                        }
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 6) {
                            Text(a.name).font(.callout)
                            if activity == .live {
                                Text("active now").font(.caption2.weight(.semibold)).foregroundStyle(.green)
                            }
                        }
                        Text(a.scopes.joined(separator: ", ")).font(.caption2.monospaced()).foregroundStyle(.secondary)
                        if let last = store.lastAction(of: a), let summary = EventLabels.summary(last) {
                            Text("\(EventLabels.label(last.type)): \(summary)")
                                .font(.caption2).foregroundStyle(.secondary).lineLimit(2)
                        }
                        Text(seenText(a, activity)).font(.caption2).foregroundStyle(.tertiary)
                    }
                    Spacer()
                    Menu {
                        Button("Revoke token", role: .destructive) { Task { await store.revokeAgent(a) } }
                    } label: {
                        Image(systemName: "ellipsis")
                    }
                    .menuStyle(.borderlessButton)
                    .menuIndicator(.hidden)
                    .tint(.secondary)
                    .frame(width: 22)
                    .opacity(a.ownerId == app.user?.id ? 1 : 0)
                    .disabled(a.ownerId != app.user?.id)
                    .accessibilityLabel("Actions for \(a.name)")
                }
            }
            if (store.detail?.agents ?? []).isEmpty {
                Text("No agents attached yet.").font(.caption).foregroundStyle(.tertiary)
            }
        }
        .sheet(isPresented: $showAttach) { AttachAgentSheet(store: store) }
    }

    private func dot(_ a: WorkspaceStore.Activity) -> Color {
        switch a {
        case .live: return .green
        case .recent: return .yellow
        case .idle: return .gray.opacity(0.35)
        case .never: return .gray.opacity(0.2)
        }
    }

    private func seenText(_ agent: AgentInfo, _ a: WorkspaceStore.Activity) -> String {
        switch a {
        case .live: return "calling the workspace API"
        case .recent: return "last call \(ISO.short(agent.lastSeenAt ?? ""))"
        case .idle: return "last seen \(ISO.short(agent.lastSeenAt ?? ""))"
        case .never: return "token issued, never connected"
        }
    }
}

struct AttachAgentSheet: View {
    let store: WorkspaceStore
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var propose = true
    @State private var write = false
    @State private var created: APIClient.AgentCreated?
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(created == nil ? "Attach an agent" : "Agent attached").font(.title2.weight(.semibold))

            if let r = created {
                Text("This token is shown once. Put it in your assistant's MCP config and it joins this workspace with \(r.agent.scopes.joined(separator: " + ")).")
                    .font(.callout).foregroundStyle(.secondary)
                CopyField(label: "Agent token", value: r.token, mono: true)
                CopyField(label: "MCP config (Claude Desktop, Cursor, any MCP client)", value: mcpConfig(r.token), mono: true, lines: 10)
                CopyField(label: "Claude Code", value: claudeCommand(r.token), mono: true, lines: 2)
                Text("Replace /path/to/nsemble with where the repo lives on that machine.").font(.caption2).foregroundStyle(.tertiary)
                HStack { Spacer(); Button("Done") { dismiss() }.keyboardShortcut(.defaultAction).buttonStyle(.borderedProminent) }
            } else {
                TextField("Name, e.g. Omar's Claude Code", text: $name).textFieldStyle(.roundedBorder)
                Toggle("propose: queue writes for a teammate to approve", isOn: $propose)
                if ManagedSettings.shared.policy.allowWriteScope {
                    Toggle("write: skip the approval gate (not recommended)", isOn: $write)
                } else {
                    ManagedNote("Agents can't be given write access.")
                }
                Text("read is always granted. Scopes are per token and can't be widened later; attach a new agent instead.")
                    .font(.caption).foregroundStyle(.tertiary)
                if let error { Text(error).foregroundStyle(.red).font(.callout) }
                HStack {
                    Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction)
                    Spacer()
                    Button("Create token") { Task { await create() } }
                        .keyboardShortcut(.defaultAction)
                        .buttonStyle(.borderedProminent)
                        .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
        }
        .padding(20)
        .frame(width: 560)
    }

    private var scopes: [String] {
        var s = ["read"]
        if propose { s.append("propose") }
        if write { s.append("write") }
        return s
    }

    private func create() async {
        do { created = try await store.createAgent(name: name.trimmingCharacters(in: .whitespaces), scopes: scopes) }
        catch { self.error = error.localizedDescription }
    }

    private func mcpConfig(_ token: String) -> String {
        """
        {
          "mcpServers": {
            "nsemble": {
              "command": "npx",
              "args": ["tsx", "/path/to/nsemble/mcp/src/index.ts"],
              "env": {
                "WAM_AGENT_TOKEN": "\(token)",
                "WAM_URL": "\(app.activeServer)"
              }
            }
          }
        }
        """
    }

    private func claudeCommand(_ token: String) -> String {
        "claude mcp add nsemble -e WAM_AGENT_TOKEN=\(token) -e WAM_URL=\(app.activeServer) -- npx tsx /path/to/nsemble/mcp/src/index.ts"
    }
}
