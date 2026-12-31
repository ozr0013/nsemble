import NsembleKit
import SwiftUI

/// The offline copy, read-only: writing here would mean merging later, and the
/// server is where changes are agreed.
struct OfflineView: View {
    let close: () -> Void
    @State private var workspaces: [OfflineWorkspace] = []
    @State private var selected: String?
    @State private var events: [WamEvent] = []
    @State private var error: String?
    @State private var loaded = false

    var body: some View {
        NavigationSplitView {
            List(workspaces, selection: $selected) { w in
                VStack(alignment: .leading, spacing: 2) {
                    Text(w.name).lineLimit(1)
                    Text("Copied \(w.syncedAt.formatted(.relative(presentation: .named)))").font(.caption).foregroundStyle(.secondary)
                }
                .tag(w.id)
            }
            .navigationSplitViewColumnWidth(min: 180, ideal: 220, max: 320)
        } detail: {
            if let w = workspaces.first(where: { $0.id == selected }) {
                HStack(spacing: 0) {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 14) {
                            if !w.goal.isEmpty { SectionLabel(text: "Goal"); Text(w.goal) }
                            if !w.plan.isEmpty { SectionLabel(text: "Plan"); Text(w.plan).font(.callout.monospaced()) }
                            SectionLabel(text: "Document")
                            Text(w.doc.isEmpty ? "Empty" : w.doc).font(.body.monospaced())
                        }
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(16)
                    }
                    Divider()
                    List(events) { EventRow(event: $0).listRowInsets(EdgeInsets()) }.frame(width: 380)
                }
                .navigationTitle(w.name)
                .navigationSubtitle("Offline copy, read-only")
            } else if loaded {
                ContentUnavailableView("Nothing copied yet", systemImage: "arrow.down.circle",
                                       description: Text(error ?? "The offline copy fills in the next time nsemble reaches the server."))
            } else { ProgressView() }
        }
        .toolbar { Button("Try the server again", action: close) }
        .task {
            do { workspaces = try await OfflineCopy.shared.workspaces(); selected = workspaces.first?.id }
            catch { self.error = error.localizedDescription }
            loaded = true
        }
        .task(id: selected) {
            guard let selected else { return }
            events = (try? await OfflineCopy.shared.events(in: selected)) ?? []
        }
    }
}
