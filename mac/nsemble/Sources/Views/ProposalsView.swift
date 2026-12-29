import SwiftUI

struct ProposalsView: View {
    @Bindable var store: WorkspaceStore

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                ForEach(store.conflicts) { c in
                    HStack(alignment: .top, spacing: 8) {
                        Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.orange)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(c.proposals.count) agents have pending proposals on \(c.docKey)")
                                .font(.callout.weight(.semibold))
                            Text("Approving one may invalidate the intent behind the other. Read both before deciding.")
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    .padding(10)
                    .background(.orange.opacity(0.12), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                }

                if store.pending.isEmpty {
                    ContentUnavailableView(
                        "Nothing waiting",
                        systemImage: "checkmark.seal",
                        description: Text("Agent proposals land here. Nothing changes until someone approves.")
                    )
                    .frame(maxWidth: .infinity, minHeight: 200)
                }

                ForEach(store.pending) { p in
                    ProposalCard(proposal: p, store: store)
                }

                if !store.decided.isEmpty {
                    DisclosureGroup("Decided (\(store.decided.count))") {
                        VStack(alignment: .leading, spacing: 6) {
                            ForEach(store.decided) { p in
                                HStack(alignment: .top, spacing: 8) {
                                    Image(systemName: p.status == "approved" ? "checkmark.circle.fill" : "xmark.circle.fill")
                                        .foregroundStyle(p.status == "approved" ? .green : .red)
                                    VStack(alignment: .leading, spacing: 1) {
                                        Text(p.title).font(.callout)
                                        Text("\(p.agent?.name ?? "someone") · \(p.status) by \(p.decidedBy?.name ?? "?") · \(ISO.short(p.decidedAt ?? p.createdAt))")
                                            .font(.caption).foregroundStyle(.secondary)
                                    }
                                }
                            }
                        }
                        .padding(.top, 6)
                    }
                    .font(.callout)
                }
            }
            .padding(12)
        }
    }
}

struct ProposalCard: View {
    let proposal: Proposal
    let store: WorkspaceStore
    @State private var expanded = false
    @State private var deciding = false
    @State private var brief: ProposalBrief?
    @State private var briefing = false
    @State private var briefError: String?

    var body: some View {
        GroupBox {
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .firstTextBaseline) {
                    Text(proposal.title).font(.headline)
                    Spacer()
                    Text(proposal.action.kind.replacingOccurrences(of: "doc.", with: ""))
                        .font(.caption.monospaced())
                        .padding(.horizontal, 6).padding(.vertical, 2)
                        .background(.quaternary, in: Capsule())
                }
                if let a = proposal.agent {
                    HStack(spacing: 4) {
                        Image(systemName: "cpu").foregroundStyle(Brand.red)
                        Text("\(a.name) · attached by \(a.owner.name) · \(ISO.short(proposal.createdAt))")
                    }
                    .font(.caption).foregroundStyle(.secondary)
                }
                if let secrets = proposal.secrets, !secrets.isEmpty {
                    Text("This may contain \(secrets.joined(separator: ", ")). Approving shares it with everyone here and their agents.")
                        .font(.callout)
                        .foregroundStyle(.red)
                }
                if !proposal.rationale.isEmpty {
                    Text(proposal.rationale).font(.callout)
                }
                Text(proposal.action.content)
                    .font(.callout.monospaced())
                    .lineLimit(expanded ? nil : 8)
                    .textSelection(.enabled)
                    .padding(8)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                    .onTapGesture { expanded.toggle() }
                briefing(for: proposal)
                HStack {
                    Text("→ \(proposal.action.docKey ?? "notes")").font(.caption).foregroundStyle(.tertiary)
                    Spacer()
                    if OnDeviceAssistant.unavailableReason == nil, brief == nil {
                        Button { explain() } label: { Label(briefing ? "Reading…" : "Explain", systemImage: "apple.intelligence") }
                            .disabled(briefing)
                            .help("Explains this change with the model on this Mac. Nothing is sent anywhere.")
                    }
                    Button("Reject") { decide { await store.reject(proposal) } }
                        .disabled(deciding || !store.canEdit)
                    Button("Approve") { decide { await store.approve(proposal) } }
                        .buttonStyle(.borderedProminent)
                        .disabled(deciding || !store.canEdit)
                }
            }
            .padding(4)
        }
    }

    @ViewBuilder
    private func briefing(for proposal: Proposal) -> some View {
        if let brief {
            VStack(alignment: .leading, spacing: 4) {
                Label("Explained on this Mac. It can be wrong, so read the change too.", systemImage: "apple.intelligence")
                    .font(.caption2).foregroundStyle(.secondary)
                Text(brief.summary).font(.callout)
                ForEach(brief.checks, id: \.self) { Label($0, systemImage: "magnifyingglass").font(.caption) }
            }
            .padding(8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Brand.red.opacity(0.08), in: RoundedRectangle(cornerRadius: 6, style: .continuous))
        } else if let briefError {
            Text(briefError).font(.caption).foregroundStyle(.secondary)
        }
    }

    private func explain() {
        briefing = true
        briefError = nil
        Task {
            do { brief = try await OnDeviceAssistant.brief(proposal, currentDoc: store.draft.base) }
            catch { briefError = error.localizedDescription }
            briefing = false
        }
    }

    private func decide(_ action: @escaping () async -> Void) {
        deciding = true
        Task { await action(); deciding = false }
    }
}
