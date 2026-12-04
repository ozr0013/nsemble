import SwiftUI

struct RootView: View {
    @Environment(AppState.self) private var app

    var body: some View {
        if app.user == nil {
            LoginView()
        } else {
            NavigationSplitView {
                SidebarView()
            } detail: {
                if let store = app.selectedStore {
                    WorkspaceView(store: store).id(store.id)
                } else {
                    ContentUnavailableView(
                        "Pick a workspace",
                        systemImage: "square.grid.2x2",
                        description: Text("Create one or join by id from the sidebar.")
                    )
                }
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
    static let red = Color(red: 1.0, green: 0.17, blue: 0.17)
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
            }
        }
    }
}
