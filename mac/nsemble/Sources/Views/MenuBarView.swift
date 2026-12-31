import NsembleKit
import SwiftUI

/// Pending approvals one click from the menu bar, so a reviewer never has to
/// leave the terminal to let an agent's change land.
struct MenuBarView: View {
    @Environment(AppState.self) private var app
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                BrandMark(size: 12)
                Text("nsemble").font(.system(.headline, design: .rounded, weight: .bold))
                Spacer()
                if let s = app.selectedStore {
                    Circle().fill(s.connected ? Color.green : Color.orange).frame(width: 7, height: 7)
                }
            }

            if app.user == nil {
                Text("Not signed in.").font(.callout).foregroundStyle(.secondary)
            } else if let store = app.selectedStore {
                Text(store.detail?.name ?? "").font(.callout).foregroundStyle(.secondary).lineLimit(1)
                if store.pending.isEmpty {
                    Text("No proposals waiting.").font(.callout).foregroundStyle(.tertiary)
                }
                ForEach(store.pending.prefix(5)) { p in
                    VStack(alignment: .leading, spacing: 5) {
                        Text(p.title).font(.callout.weight(.medium)).lineLimit(2)
                        if let a = p.agent {
                            Text("\(a.name) · \(p.action.kind.replacingOccurrences(of: "doc.", with: "")) → \(p.action.docKey ?? "notes")")
                                .font(.caption).foregroundStyle(.secondary)
                        }
                        if p.fitsCompactReview, ManagedSettings.shared.policy.allowQuickApproval {
                            Text(p.action.content).font(.caption.monospaced()).foregroundStyle(.secondary)
                                .fixedSize(horizontal: false, vertical: true)
                            if store.canEdit {
                                HStack {
                                    Button("Reject") { Task { await store.reject(p) } }.controlSize(.small)
                                    Button("Approve") { Task { await store.approve(p) } }.controlSize(.small).buttonStyle(.borderedProminent)
                                }
                            }
                        } else {
                            Text(p.mayContainSecrets ? "May contain a credential." : "Review this one in the app.")
                                .font(.caption).foregroundStyle(p.mayContainSecrets ? .red : .secondary)
                            Button("Review in nsemble") { app.show(workspace: store.id, tab: .proposals); openMain() }.controlSize(.small)
                        }
                    }
                    .padding(8)
                    .background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                }
                if store.pending.count > 5 {
                    Text("+\(store.pending.count - 5) more in the app").font(.caption).foregroundStyle(.tertiary)
                }
            } else {
                Text("No workspace selected.").font(.callout).foregroundStyle(.secondary)
            }

            Divider()
            HStack {
                Button("Open nsemble", action: openMain)
                Spacer()
                Button("Quit") { NSApp.terminate(nil) }.buttonStyle(.plain).foregroundStyle(.secondary)
            }
        }
        .padding(12)
        .frame(width: 320)
    }

    private func openMain() {
        openWindow(id: "main")
        NSApp.activate()
    }
}
