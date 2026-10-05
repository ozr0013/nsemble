import SwiftUI

/// The shared `notes` document. Saves go through the server's Y.Doc, so web
/// clients see the change live; incoming changes refresh here unless the
/// editor has unsaved typing, in which case they are offered, not forced.
struct SharedDocView: View {
    @Bindable var store: WorkspaceStore
    @State private var text = ""
    @State private var seenVersion = -1
    @State private var remoteChanged = false
    @State private var saving = false

    private var dirty: Bool { text != store.doc }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Text("notes").font(.caption.monospaced()).foregroundStyle(.secondary)
                if dirty { Text("unsaved").font(.caption).foregroundStyle(.orange) }
                Spacer()
                if remoteChanged {
                    Button("Load remote changes") { text = store.doc; remoteChanged = false }.controlSize(.small)
                }
                if dirty {
                    Button("Revert") { text = store.doc }.controlSize(.small)
                    Button(saving ? "Saving…" : "Save") {
                        Task { saving = true; await store.saveDoc(text); saving = false }
                    }
                    .controlSize(.small)
                    .buttonStyle(.borderedProminent)
                    .keyboardShortcut("s", modifiers: .command)
                    .disabled(saving)
                }
            }
            .padding(10)
            Divider()
            TextEditor(text: $text)
                .font(.body.monospaced())
                .scrollContentBackground(.hidden)
                .padding(8)
            Divider()
            Text("Saves land through the same CRDT document as every agent write, attributed to you.")
                .font(.caption2).foregroundStyle(.tertiary)
                .padding(8)
        }
        .onChange(of: store.docVersion, initial: true) { _, version in
            if seenVersion == -1 || !dirty {
                text = store.doc
                remoteChanged = false
            } else {
                remoteChanged = true
            }
            seenVersion = version
        }
    }
}
