import Foundation

/// What someone is typing against the shared document, and what the server has.
///
/// A save replaces the whole document, so the editor must know which version the
/// text was written against. A clean editor follows the server. A dirty one
/// keeps its text, and a newer server version waits in `remote` until the person
/// picks one, so nobody's edit is replaced by text that never included it.
struct DocDraft: Equatable {
    var text = ""
    /// The server's document that `text` started from.
    private(set) var base = ""
    /// A newer server document that arrived while there was unsaved typing.
    private(set) var remote: String?
    private(set) var loaded = false

    var isDirty: Bool { loaded && text != base }
    var hasConflict: Bool { remote != nil }

    /// The server's document, whenever it is fetched.
    mutating func receive(_ server: String) {
        if !loaded || !isDirty || server == text {
            text = server
            base = server
            remote = nil
            loaded = true
        } else {
            remote = server == base ? nil : server
        }
    }

    /// Drops unsaved typing and shows the newest server version.
    mutating func takeTheirs() {
        let newest = remote ?? base
        text = newest
        base = newest
        remote = nil
    }

    /// Keeps the typing, having seen that it replaces the newer version.
    mutating func keepMine() {
        if let remote { base = remote }
        remote = nil
    }

    /// `sent` was saved. Anything typed while it was in flight stays unsaved.
    mutating func saved(_ sent: String, server: String) {
        if text == sent { text = server }
        base = server
        remote = nil
    }
}
