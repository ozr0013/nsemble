import Foundation

/// Loosely typed JSON, for event payloads whose shape depends on the event type.
enum JSONValue: Codable, Hashable, CustomStringConvertible {
    case string(String)
    case number(Double)
    case bool(Bool)
    case null
    case array([JSONValue])
    case object([String: JSONValue])

    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null; return }
        if let b = try? c.decode(Bool.self) { self = .bool(b); return }
        if let n = try? c.decode(Double.self) { self = .number(n); return }
        if let s = try? c.decode(String.self) { self = .string(s); return }
        if let a = try? c.decode([JSONValue].self) { self = .array(a); return }
        if let o = try? c.decode([String: JSONValue].self) { self = .object(o); return }
        throw DecodingError.dataCorruptedError(in: c, debugDescription: "Unsupported JSON value")
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .string(let s): try c.encode(s)
        case .number(let n): try c.encode(n)
        case .bool(let b): try c.encode(b)
        case .null: try c.encodeNil()
        case .array(let a): try c.encode(a)
        case .object(let o): try c.encode(o)
        }
    }

    var stringValue: String? {
        if case .string(let s) = self { return s }
        return nil
    }

    var arrayValue: [JSONValue]? {
        if case .array(let a) = self { return a }
        return nil
    }

    var description: String {
        switch self {
        case .string(let s): return s
        case .number(let n):
            if n == n.rounded(), n.magnitude < 1e15 { return String(Int(n)) }
            return String(n)
        case .bool(let b): return b ? "true" : "false"
        case .null: return "null"
        case .array(let a): return "[" + a.map(\.description).joined(separator: ", ") + "]"
        case .object(let o):
            return "{" + o.keys.sorted().map { "\($0): \(o[$0]!.description)" }.joined(separator: ", ") + "}"
        }
    }
}

struct User: Codable, Identifiable, Hashable {
    let id: String
    let name: String
    let email: String
}

struct Member: Codable, Identifiable, Hashable {
    let id: String
    let name: String
    let email: String
    let role: String
}

struct AgentInfo: Codable, Identifiable, Hashable {
    let id: String
    let name: String
    let ownerId: String
    let scopes: [String]
    let lastSeenAt: String?
    /// The start of the agent's token, so a client holding a token can tell which agent it is.
    var tokenPrefix: String? = nil
}

struct EventActor: Codable, Hashable {
    let kind: String   // user | agent | system
    let id: String
    let name: String
    let ownerId: String?
}

struct WamEvent: Codable, Identifiable, Hashable {
    let id: String
    let seq: Int
    let type: String
    let payload: [String: JSONValue]
    let createdAt: String
    let actor: EventActor

    /// A decision is logged against the agent whose proposal it was, with the
    /// person who made it in the payload. That person is who acted.
    private var decider: String? {
        type == "proposal.approved" || type == "proposal.rejected" ? payload["decidedBy"]?.stringValue : nil
    }
    var actorName: String { decider ?? actor.name }
    var isByAgent: Bool { decider == nil && actor.kind == "agent" }
}

struct ProposalAction: Codable, Hashable {
    let kind: String      // doc.append | doc.replace
    let docKey: String?
    let content: String
}

struct NamedRef: Codable, Hashable {
    let id: String
    let name: String
}

struct ProposalAgent: Codable, Hashable {
    let id: String
    let name: String
    let owner: NamedRef
}

struct Proposal: Codable, Identifiable, Hashable {
    let id: String
    let title: String
    let rationale: String
    let action: ProposalAction
    /// What kinds of credential it seems to contain. Older servers don't send it.
    var secrets: [String]? = nil
    let status: String    // pending | approved | rejected
    let createdAt: String
    let decidedAt: String?
    let decidedBy: NamedRef?
    let agent: ProposalAgent?

    var isPending: Bool { status == "pending" }
    var mayContainSecrets: Bool { !(secrets ?? []).isEmpty }

    /// Whether a compact surface (a notification, the menu bar) can show all of
    /// this change. Approving means having seen it, so anything longer, any
    /// rewrite of the whole doc, and anything that looks like a credential is
    /// decided in the app instead.
    var fitsCompactReview: Bool {
        action.kind == "doc.append" && !mayContainSecrets && action.content.count <= 180
            && action.content.split(separator: "\n", omittingEmptySubsequences: false).count <= 3
    }
}

struct WorkspaceCounts: Codable, Hashable {
    let members: Int
    let agents: Int
    let events: Int
}

struct WorkspaceSummary: Codable, Identifiable, Hashable {
    let id: String
    let name: String
    let goal: String
    let role: String
    let createdAt: String?
    let counts: WorkspaceCounts
}

struct WorkspaceDetail: Codable, Hashable {
    let id: String
    let name: String
    let goal: String
    let plan: String
    let members: [Member]
    let agents: [AgentInfo]
}

struct Participant: Codable, Hashable {
    let kind: String
    let id: String
    let name: String
    var key: String { "\(kind):\(id)" }
}

enum ISO {
    private static let fractional: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()
    private static let plain = ISO8601DateFormatter()

    static func date(_ s: String) -> Date? {
        fractional.date(from: s) ?? plain.date(from: s)
    }

    /// "14:32" today, "Tue 14:32" this week, else "Oct 4".
    static func short(_ s: String) -> String {
        guard let d = date(s) else { return "" }
        let cal = Calendar.current
        let f = DateFormatter()
        if cal.isDateInToday(d) { f.dateFormat = "HH:mm" }
        else if let week = cal.date(byAdding: .day, value: -6, to: Date()), d > week { f.dateFormat = "EEE HH:mm" }
        else { f.dateFormat = "MMM d" }
        return f.string(from: d)
    }
}
