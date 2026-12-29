import SwiftUI

struct RootView: View {
    @Environment(AppState.self) private var app

    var body: some View {
        @Bindable var app = app
        Group {
            if app.user != nil { signedIn }
            else if let message = app.offlineMessage { offline(message) }
            else if app.token != nil { ProgressView("Signing in…").frame(maxWidth: .infinity, maxHeight: .infinity) }
            else { LoginView() }
        }
        .alert("nsemble", isPresented: Binding(get: { app.notice != nil }, set: { if !$0 { app.notice = nil } })) {
            Button("OK", role: .cancel) {}
        } message: { Text(app.notice ?? "") }
        .confirmationDialog("Join this workspace?", isPresented: Binding(
            get: { app.pendingInvite != nil && app.user != nil }, set: { if !$0 { app.pendingInvite = nil } }
        ), presenting: app.pendingInvite) { token in
            Button("Join") {
                Task {
                    do { try await app.joinWorkspace(invite: token) } catch { app.notice = error.localizedDescription }
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: { _ in
            Text("An invite link was opened. Its members will see your name and email, on \(app.activeServer).")
        }
    }

    private func offline(_ message: String) -> some View {
        ContentUnavailableView {
            Label("Can't reach the server", systemImage: "wifi.exclamationmark")
        } description: {
            Text(message)
        } actions: {
            Button("Try again") { Task { await app.bootstrap() } }.buttonStyle(.borderedProminent).disabled(app.busy)
            Button("Sign out") { app.signOutLocally() }
        }
    }

    private var signedIn: some View {
            NavigationSplitView {
                SidebarView()
            } detail: {
                if let store = app.selectedStore {
                    WorkspaceView(store: store).id(store.id)
                } else {
                    ContentUnavailableView(
                        "Pick a workspace",
                        systemImage: "square.grid.2x2",
                        description: Text("Create one, or join with an invite link, from the sidebar.")
                    )
                }
            }
    }
}

/// The asterisk from the nsemble wordmark.
struct BrandMark: View {
    var size: CGFloat = 20
    var body: some View {
        Image(systemName: "asterisk")
            .font(.system(size: size, weight: .bold))
            .foregroundStyle(Brand.red)
    }
}

enum Brand {
    /// The logo's orange (#f84623).
    static let red = Color(red: 0.973, green: 0.275, blue: 0.137)
    static let ink = Color(red: 0.07, green: 0.08, blue: 0.07)
}

/// Section header used across the context column.
struct SectionLabel: View {
    let text: String
    var body: some View {
        Text(text.uppercased())
            .font(.caption.weight(.semibold))
            .foregroundStyle(.secondary)
            .kerning(0.6)
    }
}

/// A value with a copy button, for tokens and config snippets.
struct CopyField: View {
    let label: String
    let value: String
    var mono = false
    var lines: Int = 1

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if !label.isEmpty {
                Text(label).font(.caption).foregroundStyle(.secondary)
            }
            HStack(alignment: .top, spacing: 6) {
                Text(value)
                    .font(mono ? .caption.monospaced() : .callout)
                    .textSelection(.enabled)
                    .lineLimit(lines, reservesSpace: lines > 1)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(8)
                    .background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                Button {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(value, forType: .string)
                } label: {
                    Image(systemName: "doc.on.doc")
                }
                .buttonStyle(.borderless)
                .help("Copy")
                .accessibilityLabel(label.isEmpty ? "Copy" : "Copy \(label)")
            }
        }
    }
}
