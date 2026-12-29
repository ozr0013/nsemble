import SwiftUI

/// The shared `notes` document. Saves go through the server's Y.Doc, so web
/// clients see the change live. `DocDraft` decides what happens when somebody
/// else's change arrives while there is unsaved typing here.
struct SharedDocView: View {
    @Bindable var store: WorkspaceStore
    @State private var saving = false

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Text("notes").font(.caption.monospaced()).foregroundStyle(.secondary)
                if store.draft.isDirty { Text("unsaved").font(.caption).foregroundStyle(.orange) }
                Spacer()
                if store.draft.isDirty && !store.draft.hasConflict {
                    Button("Revert") { store.draft.takeTheirs() }.controlSize(.small)
                    Button(saving ? "Saving…" : "Save", action: save)
                        .controlSize(.small)
                        .buttonStyle(.borderedProminent)
                        .keyboardShortcut("s", modifiers: .command)
                        .disabled(saving)
                }
            }
            .padding(10)
            if store.draft.hasConflict { conflict }
            Divider()
            if store.draft.loaded {
                if store.canEdit {
                    TextEditor(text: $store.draft.text)
                        .font(.body.monospaced())
                        .scrollContentBackground(.hidden)
                        .padding(8)
                        .accessibilityLabel("Shared document")
                } else {
                    ScrollView {
                        Text(store.draft.text).font(.body.monospaced()).textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading).padding(12)
                    }
                }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            Divider()
            Text(store.canEdit ? "Saves are attributed to you in the timeline." : "You're a viewer here, so the document is read-only.")
                .font(.caption2).foregroundStyle(.tertiary)
                .padding(8)
        }
    }

    private var conflict: some View {
        HStack(alignment: .top, spacing: 8) {
            Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.orange)
            VStack(alignment: .leading, spacing: 6) {
                Text("Someone else changed this document while you were typing.").font(.callout.weight(.semibold))
                Text("Copy anything you need before choosing. Keeping yours replaces their version when you save.")
                    .font(.caption).foregroundStyle(.secondary)
                HStack {
                    Button("Use theirs") { store.draft.takeTheirs() }
                    Button("Keep mine") { store.draft.keepMine() }
                }
                .controlSize(.small)
            }
            Spacer()
        }
        .padding(10)
        .background(.orange.opacity(0.12))
    }

    private func save() {
        Task { saving = true; await store.saveDoc(); saving = false }
    }
}
