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

    var body: some View {
        @Bindable var app = app
        TabView {
            Form {
                Toggle("Open nsemble at login", isOn: $opensAtLogin)
                    .onChange(of: opensAtLogin) { _, on in setOpensAtLogin(on) }
                Text(loginError ?? "Keeps the menu bar item and notifications ready.")
                    .font(.caption).foregroundStyle(loginError == nil ? .secondary : Color.red)
            }
            .formStyle(.grouped)
            .tabItem { Label("General", systemImage: "gearshape") }

            Form {
                TextField("Server URL", text: $app.serverURLString)
                Text("Where the nsemble server runs, for example https://nsemble.example.com, or a computer on your own network. Takes effect at the next sign in.")
                    .font(.caption).foregroundStyle(.secondary)
            }
            .formStyle(.grouped)
            .tabItem { Label("Server", systemImage: "server.rack") }

            Form {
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
        .frame(width: 520, height: 340)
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
