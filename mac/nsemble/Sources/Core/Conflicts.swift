import Foundation

/// Two different agents with a pending proposal touching the same doc key.
/// Approving one could silently invalidate the intent behind the other, so
/// the UI flags it before a human approves either. Port of web/src/lib/conflicts.ts.
struct Conflict: Identifiable {
    let docKey: String
    let proposals: [Proposal]
    var id: String { docKey }
}

func detectConflicts(_ proposals: [Proposal]) -> [Conflict] {
    let pending = proposals.filter { $0.isPending && $0.agent != nil }
    var byKey: [String: [Proposal]] = [:]
    for p in pending { byKey[p.action.docKey ?? "notes", default: []].append(p) }
    return byKey.compactMap { key, list in
        Set(list.compactMap { $0.agent?.id }).count > 1 ? Conflict(docKey: key, proposals: list) : nil
    }.sorted { $0.docKey < $1.docKey }
}
