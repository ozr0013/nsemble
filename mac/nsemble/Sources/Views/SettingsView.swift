import NsembleKit
import ServiceManagement
import SwiftUI

struct SettingsView: View {
    @Environment(AppState.self) private var app
    @State private var openai = Keychain.get(Provider.openai.keychainKey) ?? ""
    @State private var xai = Keychain.get(Provider.xai.keychainKey) ?? ""
    @State private var anthropic = Keychain.get(Provider.anthropic.keychainKey) ?? ""
    @AppStorage("nsemble.ollamaHost") private var ollamaHost = ""
    @State private var opensAtLogin = SMAppService.mainApp.status == .enabled
    @State private var loginError: String?
    @State private var offlineError: String?
    @State private var offlineBusy = false
    private var policy: ManagedPolicy { ManagedSettings.shared.policy }
    private var offline: OfflineCopy { .shared }

    var body: some View {
        @Bindable var app = app
        TabView {
            Form {
                Toggle("Open nsemble at login", isOn: $opensAtLogin)
                    .onChange(of: opensAtLogin) { _, on in setOpensAtLogin(on) }
                Text(loginError ?? "Keeps the menu bar item and notifications ready.")
                    .font(.caption).foregroundStyle(loginError == nil ? .secondary : Color.red)
                offlineSection
                if policy.isManaged {
                    Section("Managed by your organization") {
                        ForEach(managedRules, id: \.self) { Label($0, systemImage: "lock.fill") }
                        if !policy.problems.isEmpty {
                            Label("Not understood, tell your administrator: \(policy.problems.joined(separator: ", "))", systemImage: "exclamationmark.triangle")
                        }
                    }
                }
            }
            .formStyle(.grouped)
            .tabItem { Label("General", systemImage: "gearshape") }

            Form {
                if let server = policy.serverURL {
                    LabeledContent("Server URL", value: server)
                    ManagedNote("Everyone signs in here.")
                } else {
                TextField("Server URL", text: $app.serverURLString)
                Text("Where the nsemble server runs, for example https://nsemble.example.com, or a computer on your own network. Takes effect at the next sign in.")
                    .font(.caption).foregroundStyle(.secondary)
                }
            }
            .formStyle(.grouped)
            .tabItem { Label("Server", systemImage: "server.rack") }

            Form {
                if policy.onDeviceModelsOnly { ManagedNote("Agents here may only use models on this Mac.") }
                Section("API keys (stored in your Keychain)") {
                    SecureField("OpenAI", text: $openai)
                        .onChange(of: openai) { _, v in Keychain.set(v, for: Provider.openai.keychainKey) }
                    SecureField("xAI (Grok)", text: $xai)
                        .onChange(of: xai) { _, v in Keychain.set(v, for: Provider.xai.keychainKey) }
                    SecureField("Anthropic", text: $anthropic)
                        .onChange(of: anthropic) { _, v in Keychain.set(v, for: Provider.anthropic.keychainKey) }
                }
                Section("Local models") {
                    TextField("Ollama host", text: $ollamaHost, prompt: Text("http://192.168.1.20:11434"))
                    Text("Ollama on the GPU machine. Set OLLAMA_HOST=0.0.0.0 there so it listens on the LAN.")
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            .formStyle(.grouped)
            .tabItem { Label("Providers", systemImage: "cpu") }
        }
        .frame(width: 540, height: 440)
    }

    private var managedRules: [String] {
        [policy.serverURL.map { "Server: \($0)" },
         policy.onDeviceModelsOnly ? "On-device models only" : nil,
         policy.allowWriteScope ? nil : "Agents always need approval",
         policy.allowOfflineCopy ? nil : "No offline copy",
         policy.allowQuickApproval ? nil : "Approve only in the app"].compactMap { $0 }
    }

    @ViewBuilder
    private var offlineSection: some View {
        Section("Offline") {
            if policy.allowOfflineCopy {
                Toggle("Keep an offline copy of my workspaces", isOn: Binding(get: { offline.isOn }, set: setOffline))
                    .disabled(offlineBusy || app.syncSession == nil)
                Text(offlineError ?? offlineStatus).font(.caption).foregroundStyle(offlineError == nil ? .secondary : Color.red)
            } else {
                ManagedNote("Offline copies are off.")
            }
        }
        .task { if offline.isOn { await offline.syncNow() } }
    }

    private var offlineStatus: String {
        guard offline.isOn else { return "A background agent copies your workspaces to this Mac, so you can read them without a connection. Signing out erases it." }
        if let error = offline.status.error { return "Last try failed: \(error)" }
        return offline.status.lastSync.map { "Copied \($0.formatted(.relative(presentation: .named)))." } ?? "Copying…"
    }

    private func setOffline(_ on: Bool) {
        offlineBusy = true
        Task {
            do {
                if on, let session = app.syncSession { try await offline.turnOn(session: session); await offline.syncNow() }
                else if !on { try await offline.turnOff() }
                offlineError = nil
            } catch { offlineError = error.localizedDescription }
            offlineBusy = false
        }
    }

    private func setOpensAtLogin(_ on: Bool) {
        guard on != (SMAppService.mainApp.status == .enabled) else { return }
        do {
            if on { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() }
            loginError = nil
        } catch {
            loginError = error.localizedDescription
            opensAtLogin = SMAppService.mainApp.status == .enabled
        }
    }
}
