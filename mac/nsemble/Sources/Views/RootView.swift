import SwiftUI

struct RootView: View {
    @Environment(AppState.self) private var app
    @State private var showsOfflineCopy = false

    var body: some View {
        @Bindable var app = app
        Group {
            if app.user != nil { signedIn }
            else if let message = app.offlineMessage {
                if showsOfflineCopy { OfflineView { showsOfflineCopy = false; Task { await app.bootstrap() } } } else { offline(message) }
            }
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
            if OfflineCopy.shared.isOn { Button("View offline copy") { showsOfflineCopy = true } }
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

/// The nsemble mark, from brand/nsemble-mark.svg (392 by 383).
struct BrandMark: View {
    var size: CGFloat = 20
    var body: some View {
        MarkShape().fill(Brand.red).frame(width: size, height: size).accessibilityHidden(true)
    }
}

private struct MarkShape: Shape {
    func path(in rect: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: 0, y: 352))
        p.addLine(to: CGPoint(x: 0, y: 115))
        p.addArc(center: CGPoint(x: 115, y: 115), radius: 115, startAngle: .degrees(180), endAngle: .degrees(270), clockwise: false)
        p.addCurve(to: CGPoint(x: 193, y: 35), control1: CGPoint(x: 155, y: 0), control2: CGPoint(x: 175, y: 15))
        p.addLine(to: CGPoint(x: 225, y: 80))
        p.addCurve(to: CGPoint(x: 115, y: 217), control1: CGPoint(x: 173, y: 90), control2: CGPoint(x: 115, y: 132))
        p.addLine(to: CGPoint(x: 115, y: 237))
        p.addArc(center: CGPoint(x: 0, y: 237), radius: 115, startAngle: .degrees(0), endAngle: .degrees(90), clockwise: false)
        p.closeSubpath()
        p.move(to: CGPoint(x: 225, y: 80))
        p.addCurve(to: CGPoint(x: 392, y: 237), control1: CGPoint(x: 323, y: 99), control2: CGPoint(x: 392, y: 147))
        p.addLine(to: CGPoint(x: 392, y: 383))
        p.addCurve(to: CGPoint(x: 225, y: 247), control1: CGPoint(x: 293, y: 377), control2: CGPoint(x: 225, y: 317))
        p.closeSubpath()
        let scale = min(rect.width / 392, rect.height / 383)
        return p.applying(CGAffineTransform(translationX: rect.midX - 196 * scale, y: rect.midY - 191.5 * scale).scaledBy(x: scale, y: scale))
    }
}

enum Brand {
    /// The logo's orange (#f84623).
    static let red = Color(red: 0.973, green: 0.275, blue: 0.137)
    static let ink = Color(red: 0.07, green: 0.08, blue: 0.07)
}

/// Why a control is missing or locked.
struct ManagedNote: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View {
        Label("\(text) Managed by your organization.", systemImage: "lock.fill")
            .font(.caption).foregroundStyle(.secondary)
    }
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
