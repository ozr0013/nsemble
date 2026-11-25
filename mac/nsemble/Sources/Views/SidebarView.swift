import SwiftUI

struct SidebarView: View {
    @Environment(AppState.self) private var app
    @State private var showNew = false
    @State private var showJoin = false

    var body: some View {
        @Bindable var app = app
        List(selection: $app.selectedWorkspaceID) {
            Section("Workspaces") {
                ForEach(app.workspaces) { w in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(w.name).lineLimit(1)
                        Text("\(w.counts.members) people · \(w.counts.agents) agents · \(w.counts.events) events")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    .tag(w.id)
                }
            }
        }
        .navigationSplitViewColumnWidth(min: 220, ideal: 260, max: 340)
        .safeAreaInset(edge: .bottom) { footer }
        .toolbar {
            ToolbarItemGroup {
                Button { showNew = true } label: { Label("New workspace", systemImage: "plus") }
                Button { showJoin = true } label: { Label("Join with invite", systemImage: "link") }
            }
        }
        .sheet(isPresented: $showNew) { NewWorkspaceSheet() }
        .sheet(isPresented: $showJoin) { JoinWorkspaceSheet() }
    }

    private var footer: some View {
        HStack(spacing: 8) {
            BrandMark(size: 11)
            VStack(alignment: .leading, spacing: 1) {
                Text(app.user?.name ?? "").font(.callout)
                Text(app.serverURLString).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer()
            Button("Sign out") { Task { await app.signOut() } }
                .buttonStyle(.plain)
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        .padding(10)
        .background(.bar)
    }
}

struct NewWorkspaceSheet: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var goal = ""
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("New workspace").font(.title2.weight(.semibold))
            TextField("Name, e.g. Q3 pricing model", text: $name).textFieldStyle(.roundedBorder)
            TextField("Goal: what this session is for", text: $goal, axis: .vertical)
                .textFieldStyle(.roundedBorder)
                .lineLimit(2...4)
            if let error { Text(error).foregroundStyle(.red).font(.callout) }
            HStack {
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction)
                Spacer()
                Button("Create") {
                    Task {
                        do { try await app.createWorkspace(name: name, goal: goal); dismiss() }
                        catch { self.error = error.localizedDescription }
                    }
                }
                .keyboardShortcut(.defaultAction)
                .buttonStyle(.borderedProminent)
                .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .padding(20)
        .frame(width: 440)
    }
}

struct JoinWorkspaceSheet: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var id = ""
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Join a workspace").font(.title2.weight(.semibold))
            Text("Paste the invite link the workspace owner sent you.").font(.callout).foregroundStyle(.secondary)
            TextField("invite link", text: $id).textFieldStyle(.roundedBorder).font(.body.monospaced())
            if let error { Text(error).foregroundStyle(.red).font(.callout) }
            HStack {
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction)
                Spacer()
                Button("Join") {
                    Task {
                        do { try await app.joinWorkspace(invite: id.trimmingCharacters(in: .whitespacesAndNewlines)); dismiss() }
                        catch { self.error = error.localizedDescription }
                    }
                }
                .keyboardShortcut(.defaultAction)
                .buttonStyle(.borderedProminent)
                .disabled(id.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .padding(20)
        .frame(width: 440)
    }
}
