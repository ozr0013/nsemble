import Foundation

/// The six nsemble tools, the same surface the MCP bridge exposes, executed
/// natively against the agent-scoped API with this console's agent token.
struct AgentToolbox: Sendable {
    let api: APIClient
    let agentToken: String
    /// Longest tool result handed to the model. On-device models have small
    /// context windows, so they get less.
    var outputLimit = 16_000

    private static func schema(_ properties: [String: Any], required: [String] = []) -> [String: Any] {
        var s: [String: Any] = ["type": "object", "properties": properties]
        if !required.isEmpty { s["required"] = required }
        return s
    }

    static let specs: [ToolSpec] = [
        ToolSpec(
            name: "wam_context",
            description: "Orient yourself in the shared nsemble workspace: the goal, the plan, who else is here, how many proposals are waiting, and the last 25 events. Call this first.",
            parameters: schema([:])
        ),
        ToolSpec(
            name: "wam_read_doc",
            description: "Read the current contents of a shared document in the workspace.",
            parameters: schema(["key": ["type": "string", "description": "Document key, defaults to 'notes'"]])
        ),
        ToolSpec(
            name: "wam_read_events",
            description: "Read the attributed event log from a sequence number forward, to catch up on what teammates and their agents did.",
            parameters: schema(["since": ["type": "integer", "description": "Return events with seq greater than this. -1 returns everything."]])
        ),
        ToolSpec(
            name: "wam_post_message",
            description: "Say something in the shared timeline, attributed to you. Use it to explain what you are about to do so teammates can follow along.",
            parameters: schema(["text": ["type": "string"]], required: ["text"])
        ),
        ToolSpec(
            name: "wam_propose",
            description: "Propose a change to a shared document. This does NOT write anything: the proposal appears in the workspace for a human teammate to approve or reject. This is the only way to change shared state.",
            parameters: schema([
                "title": ["type": "string", "description": "One line describing the change"],
                "rationale": ["type": "string", "description": "Why this change, for the human reviewing it"],
                "kind": ["type": "string", "enum": ["doc.append", "doc.replace"], "description": "append adds to the end; replace rewrites the whole document"],
                "docKey": ["type": "string", "description": "Document key, defaults to 'notes'"],
                "content": ["type": "string", "description": "The text to append, or the full replacement text"],
            ], required: ["title", "content"])
        ),
        ToolSpec(
            name: "wam_list_proposals",
            description: "List proposals in the workspace and their approval status.",
            parameters: schema([:])
        ),
    ]

    func run(_ call: ToolCall) async -> String {
        let args = JSONHTTP.object(call.argumentsJSON)
        do {
            switch call.name {
            case "wam_context":
                return pretty(try await api.agentCall("/context", agentToken: agentToken))
            case "wam_read_doc":
                // Alphanumerics only: `urlQueryAllowed` lets & and = through.
                let key = (args["key"] as? String ?? "notes")
                    .addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "notes"
                return pretty(try await api.agentCall("/doc?key=\(key)", agentToken: agentToken))
            case "wam_read_events":
                let since = (args["since"] as? Int) ?? Int((args["since"] as? Double) ?? -1)
                return pretty(try await api.agentCall("/events?since=\(since)", agentToken: agentToken))
            case "wam_post_message":
                guard let text = args["text"] as? String, !text.isEmpty else { return failure("text is required") }
                return pretty(try await api.agentCall("/messages", method: "POST", body: ["text": text], agentToken: agentToken))
            case "wam_propose":
                guard let title = args["title"] as? String, !title.isEmpty,
                      let content = args["content"] as? String, !content.isEmpty
                else { return failure("title and content are required") }
                let body: [String: Any] = [
                    "title": title,
                    "rationale": args["rationale"] as? String ?? "",
                    "action": [
                        "kind": args["kind"] as? String ?? "doc.append",
                        "docKey": args["docKey"] as? String ?? "notes",
                        "content": content,
                    ],
                ]
                return pretty(try await api.agentCall("/proposals", method: "POST", body: body, agentToken: agentToken))
            case "wam_list_proposals":
                return pretty(try await api.agentCall("/proposals", agentToken: agentToken))
            default:
                return failure("unknown tool \(call.name)")
            }
        } catch {
            return failure(error.localizedDescription)
        }
    }

    private func failure(_ message: String) -> String {
        JSONHTTP.string(["error": message])
    }

    /// Re-serialized for readability, truncated so a long log cannot blow the context.
    private func pretty(_ data: Data) -> String {
        let object = (try? JSONSerialization.jsonObject(with: data)) ?? [:]
        let text = (try? JSONSerialization.data(withJSONObject: object, options: outputLimit < 16_000 ? [.sortedKeys] : [.prettyPrinted, .sortedKeys]))
            .flatMap { String(data: $0, encoding: .utf8) } ?? String(data: data, encoding: .utf8) ?? ""
        return text.count > outputLimit ? String(text.prefix(outputLimit)) + "\n… (truncated)" : text
    }
}
