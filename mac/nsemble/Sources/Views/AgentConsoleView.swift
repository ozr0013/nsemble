import FoundationModels
import NsembleKit
import SwiftUI
import UniformTypeIdentifiers

/// Run an agent from the Mac. Pick a provider and model, give it a task, and
/// watch it work through the same six tools any MCP client gets. It is
/// attached to the workspace as its own agent, so everything it does is
/// attributed and every write waits for a human.
struct AgentConsoleView: View {
    @Bindable var store: WorkspaceStore
    @Environment(AppState.self) private var app

    @AppStorage("nsemble.provider") private var providerRaw = Provider.apple.rawValue
    @AppStorage("nsemble.ollamaHost") private var ollamaHost = ""
    @State private var model = ""
    @State private var models: [String] = []
    @State private var apiKey = ""
    @State private var task = ""
    @State private var runner = AgentRunner()
    @State private var consoleToken: String?
    @State private var status: String?
    @State private var choosingModel = false
    private var library: CoreAIModelLibrary { .shared }

    private var provider: Provider { Provider(rawValue: providerRaw) ?? .apple }
    private var tokenKey: String { "console.agent.\(app.user?.id ?? "").\(store.id)" }
    private var agentName: String { "\(app.user?.name ?? "Someone")'s Mac console" }

    private var canRun: Bool {
        !task.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && consoleToken != nil
            && (provider.isOnDevice || !model.isEmpty)
            && (provider != .apple || OnDeviceAssistant.unavailableReason == nil)
            && (provider != .coreai || (library.name != nil && !library.loading))
            && (!provider.needsKey || !apiKey.isEmpty)
    }

    var body: some View {
        VStack(spacing: 0) {
            configuration
            Divider()
            transcript
            Divider()
            composer
        }
        .onAppear(perform: load)
        .onChange(of: providerRaw) { _, _ in
            apiKey = Keychain.get(provider.keychainKey) ?? ""
            model = provider.defaultModel
            models = []
            status = nil
        }
    }

    private var configuration: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Picker("Provider", selection: $providerRaw) {
                    ForEach(Provider.allCases.filter(ManagedSettings.shared.policy.allows)) { p in Text(p.label).tag(p.rawValue) }
                }
                .labelsHidden()
                .frame(maxWidth: provider.isOnDevice ? 280 : 150)
                if !provider.isOnDevice {
                TextField("model", text: $model)
                    .textFieldStyle(.roundedBorder)
                    .font(.body.monospaced())
                Menu {
                    if models.isEmpty { Text("Load models first") }
                    ForEach(models, id: \.self) { m in Button(m) { model = m } }
                } label: {
                    Image(systemName: "chevron.down")
                }
                .menuStyle(.borderlessButton)
                .frame(width: 24)
                Button("Load") { Task { await loadModels() } }.controlSize(.small)
                }
            }

            if provider == .apple {
                Text(OnDeviceAssistant.unavailableReason ?? "Runs on this Mac. No API key, and nothing is sent to a model provider.")
                    .font(.caption).foregroundStyle(.secondary)
            } else if provider == .coreai {
                coreAIConfiguration
            } else if provider.needsKey {
                SecureField("\(provider.label) API key (saved in your Keychain)", text: $apiKey)
                    .textFieldStyle(.roundedBorder)
                    .onChange(of: apiKey) { _, v in Keychain.set(v, for: provider.keychainKey) }
            } else {
                TextField("Ollama host, e.g. http://192.168.1.20:11434", text: $ollamaHost)
                    .textFieldStyle(.roundedBorder)
            }

            HStack(spacing: 8) {
                if consoleToken == nil {
                    Button("Attach as agent") { Task { await attach() } }.controlSize(.small).disabled(!store.canEdit)
                    Text("Creates an agent token with read + propose, kept in your Keychain.")
                        .font(.caption2).foregroundStyle(.tertiary)
                } else {
                    Label("Attached as \(agentName)", systemImage: "checkmark.circle")
                        .font(.caption).foregroundStyle(.secondary)
                    Spacer()
                    Button("Detach") { Task { await detach() } }
                        .controlSize(.small).buttonStyle(.plain).foregroundStyle(.secondary)
                }
            }
            if let status {
                Text(status).font(.caption).foregroundStyle(.secondary).lineLimit(2)
            }
        }
        .padding(10)
    }

    private var coreAIConfiguration: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Button(library.name == nil ? "Choose model folder…" : "Change…") { choosingModel = true }
                    .controlSize(.small).disabled(library.loading)
                if let name = library.name {
                    Text(name).font(.callout.monospaced()).lineLimit(1).truncationMode(.middle)
                    if let size = library.sizeOnDisk {
                        Text(Int64(size), format: .byteCount(style: .file)).font(.caption).foregroundStyle(.secondary)
                    }
                    Button("Free memory") { library.unload() }.controlSize(.small).disabled(library.loading || runner.running)
                }
                if library.loading { ProgressView().controlSize(.small) }
            }
            Text("A folder exported with Apple's coreai-models, for example Qwen3. The first run prepares the model for this Mac and can take a few minutes.")
                .font(.caption).foregroundStyle(.secondary)
        }
        .fileImporter(isPresented: $choosingModel, allowedContentTypes: [.folder]) { result in
            Task {
                do { try await library.choose(try result.get()); status = nil }
                catch { status = error.localizedDescription }
            }
        }
    }

    private var transcript: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 8) {
                    if runner.items.isEmpty {
                        Text("Give the agent a task. It will orient itself with wam_context, explain what it is about to do in the timeline, and queue any change as a proposal for the team to approve.")
                            .font(.callout).foregroundStyle(.tertiary)
                            .padding(.top, 20)
                    }
                    ForEach(runner.items) { item in
                        ConsoleItemView(item: item).id(item.id)
                    }
                }
                .padding(10)
            }
            .onChange(of: runner.items.count) { _, _ in
                if let last = runner.items.last { withAnimation { proxy.scrollTo(last.id, anchor: .bottom) } }
            }
        }
    }

    private var composer: some View {
        HStack(alignment: .bottom, spacing: 8) {
            TextEditor(text: $task)
                .font(.body)
                .scrollContentBackground(.hidden)
                .frame(minHeight: 48, maxHeight: 140)
                .padding(6)
                .background(.quaternary.opacity(0.4), in: RoundedRectangle(cornerRadius: 6, style: .continuous))
            VStack(spacing: 6) {
                if runner.running {
                    Button("Stop") { runner.cancel() }
                } else {
                    Button("Run", action: run)
                        .buttonStyle(.borderedProminent)
                        .keyboardShortcut(.return, modifiers: .command)
                        .disabled(!canRun)
                }
                if !runner.items.isEmpty, !runner.running {
                    Button("Clear") { runner.clear() }.buttonStyle(.plain).font(.caption).foregroundStyle(.secondary)
                }
            }
        }
        .padding(10)
    }

    // MARK: actions

    private func load() {
        if !ManagedSettings.shared.policy.allows(provider) { providerRaw = Provider.apple.rawValue }
        consoleToken = Keychain.get(tokenKey)
        apiKey = Keychain.get(provider.keychainKey) ?? ""
        if model.isEmpty { model = provider.defaultModel }
        if ollamaHost.isEmpty { ollamaHost = defaultOllamaHost() }
    }

    /// Same machine as the nsemble server, Ollama's default port.
    private func defaultOllamaHost() -> String {
        guard let url = app.serverURL, var c = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
            return "http://localhost:11434"
        }
        c.port = 11434
        c.path = ""
        return c.string ?? "http://localhost:11434"
    }

    private func makeClient() -> LLMClient? {
        switch provider {
        case .apple, .coreai:
            return nil
        case .anthropic:
            return AnthropicClient(apiKey: apiKey)
        default:
            guard let base = provider.baseURL(ollamaHost: ollamaHost) else { return nil }
            return OpenAICompatibleClient(baseURL: base, apiKey: provider.needsKey ? apiKey : nil)
        }
    }

    private func loadModels() async {
        guard ManagedSettings.shared.policy.allows(provider) else { status = "Your organization only allows models that run on this Mac."; return }
        guard let client = makeClient() else { status = "Bad provider URL"; return }
        do {
            models = try await client.listModels()
            status = "\(models.count) models available"
            if !models.isEmpty, !models.contains(model) { model = models.first ?? model }
        } catch {
            status = error.localizedDescription
        }
    }

    private func attach() async {
        do {
            let created = try await store.createAgent(name: agentName, scopes: ["read", "propose"])
            Keychain.set(created.token, for: tokenKey)
            consoleToken = created.token
            status = "Attached. The console shows up in the workspace as an agent with read + propose."
        } catch {
            status = error.localizedDescription
        }
    }

    /// Revokes the agent on the server, then forgets its token. Forgetting it
    /// alone would leave a working credential nobody can see.
    private func detach() async {
        if let token = consoleToken, let agent = store.agent(withToken: token) {
            await store.revokeAgent(agent)
            if store.agent(withToken: token) != nil { return } // it failed; lastError says why
        }
        Keychain.delete(tokenKey)
        consoleToken = nil
    }

    private func run() {
        guard let token = consoleToken else { return }
        // A choice saved before the policy arrived would still be selected.
        guard ManagedSettings.shared.policy.allows(provider) else {
            status = "Your organization only allows models that run on this Mac."
            return
        }
        let prompt = task.trimmingCharacters(in: .whitespacesAndNewlines)
        let toolbox = AgentToolbox(api: app.api, agentToken: token)
        let userName = app.user?.name ?? "You"
        let name = agentName, model = model, provider = provider, client = makeClient()
        task = ""
        runner.start { runner in
            switch provider {
            case .apple:
                await runner.runOnDevice(task: prompt, model: SystemLanguageModel.default, label: provider.defaultModel,
                                         toolbox: toolbox, agentName: name, userName: userName)
            case .coreai:
                do {
                    let loaded = try await CoreAIModelLibrary.shared.loaded()
                    await runner.runOnDevice(task: prompt, model: loaded, label: CoreAIModelLibrary.shared.name ?? "Core AI",
                                             toolbox: toolbox, agentName: name, userName: userName)
                } catch { runner.fail("Core AI", error.localizedDescription) }
            default:
                guard let client else { runner.fail("Provider", "Bad provider URL"); return }
                await runner.run(task: prompt, client: client, model: model, toolbox: toolbox, agentName: name, userName: userName)
            }
        }
    }
}

struct ConsoleItemView: View {
    let item: AgentRunner.Item
    @State private var expanded = false

    var body: some View {
        switch item.kind {
        case .user:
            VStack(alignment: .leading, spacing: 3) {
                Text(item.title).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                Text(item.body).font(.callout).textSelection(.enabled)
            }
            .padding(8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(.quaternary.opacity(0.4), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        case .assistant:
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 4) {
                    Image(systemName: "cpu").foregroundStyle(Brand.red)
                    Text(item.title)
                }
                .font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                Text(item.body).font(.callout).textSelection(.enabled)
            }
            .padding(.horizontal, 4)
        case .toolCall:
            HStack(alignment: .top, spacing: 6) {
                Image(systemName: "wrench").font(.caption).foregroundStyle(.orange).padding(.top, 2)
                VStack(alignment: .leading, spacing: 2) {
                    Text(item.title).font(.caption.monospaced().weight(.semibold))
                    if item.body != "{}" {
                        Text(item.body).font(.caption.monospaced()).foregroundStyle(.secondary).lineLimit(4).textSelection(.enabled)
                    }
                }
            }
            .padding(.leading, 6)
        case .toolResult:
            DisclosureGroup(isExpanded: $expanded) {
                Text(item.body)
                    .font(.caption.monospaced())
                    .textSelection(.enabled)
                    .padding(6)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(.quaternary.opacity(0.4), in: RoundedRectangle(cornerRadius: 6, style: .continuous))
            } label: {
                Text("← \(item.title) · \(item.body.count) chars").font(.caption).foregroundStyle(.tertiary)
            }
            .padding(.leading, 6)
        case .error:
            Label(item.body, systemImage: "exclamationmark.triangle")
                .font(.callout).foregroundStyle(.red)
        case .done:
            Label(item.body, systemImage: "checkmark.circle")
                .font(.caption).foregroundStyle(.green)
        }
    }
}
