import Foundation

/// The model providers the console can drive. The workspace does not care
/// which one runs; every write still goes through the approval gate.
enum Provider: String, CaseIterable, Identifiable, Codable {
    case apple, coreai, openai, xai, anthropic, ollama

    var id: String { rawValue }

    var label: String {
        switch self {
        case .apple: return "Apple Intelligence (on device)"
        case .coreai: return "Core AI model (on device)"
        case .openai: return "OpenAI"
        case .xai: return "xAI Grok"
        case .anthropic: return "Anthropic Claude"
        case .ollama: return "Ollama (local GPU)"
        }
    }

    var defaultModel: String {
        switch self {
        case .apple: return "Apple Foundation Model"
        case .coreai: return ""
        case .openai: return "gpt-5"
        case .xai: return "grok-4"
        case .anthropic: return "claude-sonnet-5"
        case .ollama: return "qwen3:8b"
        }
    }

    /// Runs in this process on Apple silicon, through a LanguageModelSession.
    var isOnDevice: Bool { self == .apple || self == .coreai }
    var needsKey: Bool { !isOnDevice && self != .ollama }
    var keychainKey: String { "provider.\(rawValue).key" }

    func baseURL(ollamaHost: String) -> URL? {
        switch self {
        case .apple, .coreai: return nil
        case .openai: return URL(string: "https://api.openai.com/v1")
        case .xai: return URL(string: "https://api.x.ai/v1")
        case .anthropic: return URL(string: "https://api.anthropic.com/v1")
        case .ollama: return URL(string: ollamaHost.trimmingCharacters(in: .whitespaces).trimmingTrailingSlash + "/v1")
        }
    }
}

struct ToolSpec {
    let name: String
    let description: String
    /// JSON Schema for the arguments, as a plain dictionary.
    let parameters: [String: Any]
}

struct ToolCall: Identifiable {
    let id: String
    let name: String
    let argumentsJSON: String
}

/// Provider-neutral transcript. Each client renders it into its wire format.
enum Turn {
    case system(String)
    case user(String)
    case assistant(text: String?, toolCalls: [ToolCall])
    case toolResult(callID: String, name: String, content: String)
}

struct AssistantReply {
    let text: String?
    let toolCalls: [ToolCall]
    let stopReason: String?
}

enum LLMError: LocalizedError {
    case http(Int, String)
    case malformed(String)
    case missingKey(String)

    var errorDescription: String? {
        switch self {
        case .http(let code, let m): return "\(m) (HTTP \(code))"
        case .malformed(let m): return "Unexpected provider response: \(m)"
        case .missingKey(let p): return "\(p) needs an API key. Add it in Settings → Providers."
        }
    }
}

protocol LLMClient {
    func reply(turns: [Turn], tools: [ToolSpec], model: String) async throws -> AssistantReply
    func listModels() async throws -> [String]
}

// MARK: - helpers shared by both wire formats

enum JSONHTTP {
    private static let session: URLSession = {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.timeoutIntervalForRequest = 240
        return URLSession(configuration: cfg)
    }()

    static func send(_ url: URL, method: String = "POST", headers: [String: String], body: [String: Any]?) async throws -> [String: Any] {
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.setValue("application/json", forHTTPHeaderField: "content-type")
        for (k, v) in headers { req.setValue(v, forHTTPHeaderField: k) }
        if let body { req.httpBody = try JSONSerialization.data(withJSONObject: body) }
        let (data, response) = try await session.data(for: req)
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        guard (200..<300).contains(code) else {
            let message = ((json["error"] as? [String: Any])?["message"] as? String)
                ?? (json["error"] as? String)
                ?? String(data: data, encoding: .utf8)
                ?? "request failed"
            throw LLMError.http(code, message)
        }
        return json
    }

    static func string(_ object: Any) -> String {
        guard JSONSerialization.isValidJSONObject(object),
              let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]),
              let s = String(data: data, encoding: .utf8) else { return "{}" }
        return s
    }

    static func object(_ json: String) -> [String: Any] {
        (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Any] ?? [:]
    }
}

// MARK: - OpenAI-compatible (OpenAI, xAI, Ollama)

struct OpenAICompatibleClient: LLMClient {
    let baseURL: URL
    let apiKey: String?

    private var headers: [String: String] {
        guard let apiKey, !apiKey.isEmpty else { return [:] }
        return ["authorization": "Bearer \(apiKey)"]
    }

    func reply(turns: [Turn], tools: [ToolSpec], model: String) async throws -> AssistantReply {
        var messages: [[String: Any]] = []
        for turn in turns {
            switch turn {
            case .system(let s):
                messages.append(["role": "system", "content": s])
            case .user(let u):
                messages.append(["role": "user", "content": u])
            case .assistant(let text, let calls):
                var m: [String: Any] = ["role": "assistant", "content": text ?? ""]
                if !calls.isEmpty {
                    m["tool_calls"] = calls.map {
                        ["id": $0.id, "type": "function", "function": ["name": $0.name, "arguments": $0.argumentsJSON]]
                    }
                }
                messages.append(m)
            case .toolResult(let id, let name, let content):
                messages.append(["role": "tool", "tool_call_id": id, "name": name, "content": content])
            }
        }
        var body: [String: Any] = ["model": model, "messages": messages]
        if !tools.isEmpty {
            body["tools"] = tools.map {
                ["type": "function", "function": ["name": $0.name, "description": $0.description, "parameters": $0.parameters]]
            }
        }
        let json = try await JSONHTTP.send(baseURL.appendingPathComponent("chat/completions"), headers: headers, body: body)
        guard let choices = json["choices"] as? [[String: Any]],
              let first = choices.first,
              let message = first["message"] as? [String: Any] else {
            throw LLMError.malformed("no choices in response")
        }
        let text = message["content"] as? String
        var calls: [ToolCall] = []
        for tc in message["tool_calls"] as? [[String: Any]] ?? [] {
            let fn = tc["function"] as? [String: Any] ?? [:]
            var args = fn["arguments"] as? String ?? "{}"
            if let dict = fn["arguments"] as? [String: Any] { args = JSONHTTP.string(dict) }
            calls.append(ToolCall(
                id: tc["id"] as? String ?? "call_\(UUID().uuidString.prefix(8))",
                name: fn["name"] as? String ?? "",
                argumentsJSON: args
            ))
        }
        return AssistantReply(
            text: (text?.isEmpty ?? true) ? nil : text,
            toolCalls: calls,
            stopReason: first["finish_reason"] as? String
        )
    }

    func listModels() async throws -> [String] {
        let json = try await JSONHTTP.send(baseURL.appendingPathComponent("models"), method: "GET", headers: headers, body: nil)
        let data = json["data"] as? [[String: Any]] ?? []
        return data.compactMap { $0["id"] as? String }.sorted()
    }
}

// MARK: - Anthropic Messages API

struct AnthropicClient: LLMClient {
    let apiKey: String
    private let base = URL(string: "https://api.anthropic.com/v1")!

    private var headers: [String: String] {
        ["x-api-key": apiKey, "anthropic-version": "2023-06-01"]
    }

    func reply(turns: [Turn], tools: [ToolSpec], model: String) async throws -> AssistantReply {
        guard !apiKey.isEmpty else { throw LLMError.missingKey("Anthropic") }
        var system = ""
        var messages: [[String: Any]] = []
        var pendingResults: [[String: Any]] = []

        func flushResults() {
            if !pendingResults.isEmpty {
                messages.append(["role": "user", "content": pendingResults])
                pendingResults = []
            }
        }

        for turn in turns {
            switch turn {
            case .system(let s):
                system += (system.isEmpty ? "" : "\n") + s
            case .user(let u):
                flushResults()
                messages.append(["role": "user", "content": u])
            case .assistant(let text, let calls):
                flushResults()
                var content: [[String: Any]] = []
                if let text, !text.isEmpty { content.append(["type": "text", "text": text]) }
                for c in calls {
                    content.append(["type": "tool_use", "id": c.id, "name": c.name, "input": JSONHTTP.object(c.argumentsJSON)])
                }
                if content.isEmpty { content.append(["type": "text", "text": "(no output)"]) }
                messages.append(["role": "assistant", "content": content])
            case .toolResult(let id, _, let content):
                pendingResults.append(["type": "tool_result", "tool_use_id": id, "content": content])
            }
        }
        flushResults()

        var body: [String: Any] = ["model": model, "max_tokens": 16_000, "messages": messages]
        if !system.isEmpty { body["system"] = system }
        if !tools.isEmpty {
            body["tools"] = tools.map { ["name": $0.name, "description": $0.description, "input_schema": $0.parameters] }
        }
        let json = try await JSONHTTP.send(base.appendingPathComponent("messages"), headers: headers, body: body)
        var text = ""
        var calls: [ToolCall] = []
        for block in json["content"] as? [[String: Any]] ?? [] {
            switch block["type"] as? String {
            case "text":
                text += block["text"] as? String ?? ""
            case "tool_use":
                calls.append(ToolCall(
                    id: block["id"] as? String ?? "toolu_\(UUID().uuidString.prefix(8))",
                    name: block["name"] as? String ?? "",
                    argumentsJSON: JSONHTTP.string(block["input"] ?? [:])
                ))
            default: break
            }
        }
        return AssistantReply(text: text.isEmpty ? nil : text, toolCalls: calls, stopReason: json["stop_reason"] as? String)
    }

    func listModels() async throws -> [String] {
        guard !apiKey.isEmpty else { throw LLMError.missingKey("Anthropic") }
        let json = try await JSONHTTP.send(base.appendingPathComponent("models"), method: "GET", headers: headers, body: nil)
        let data = json["data"] as? [[String: Any]] ?? []
        return data.compactMap { $0["id"] as? String }.sorted()
    }
}
