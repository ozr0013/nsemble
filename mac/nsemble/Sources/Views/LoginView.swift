import NsembleKit
import SwiftUI

struct LoginView: View {
    @Environment(AppState.self) private var app
    @State private var email = ""
    @State private var password = ""
    @State private var name = ""
    @State private var registering = false
    @State private var health: String?
    /// Open when there is no hosted server built in, since then it has to be typed.
    @State private var showServer = AppState.shared.serverURLString.contains("localhost")

    var body: some View {
        @Bindable var app = app
        VStack(spacing: 18) {
            BrandMark(size: 40)
            Text("nsemble")
                .font(.system(size: 30, weight: .bold, design: .rounded))
            Text("one workspace · many people · many agents")
                .font(.callout)
                .foregroundStyle(.secondary)

            Form {
                if registering {
                    TextField("Name", text: $name, prompt: Text(verbatim: "Your name"))
                        .textContentType(.name)
                }
                TextField("Email", text: $email, prompt: Text(verbatim: "you@example.com"))
                    .textContentType(.username)
                    .autocorrectionDisabled()
                SecureField("Password", text: $password, prompt: Text(verbatim: registering ? "At least 8 characters" : "Required"))
                    .textContentType(registering ? .newPassword : .password)
                    .onSubmit(submit)
                if let server = ManagedSettings.shared.policy.serverURL {
                    LabeledContent("Server") { Label(server, systemImage: "lock.fill").help("Managed by your organization") }
                } else {
                DisclosureGroup("Server", isExpanded: $showServer) {
                    TextField("Address", text: $app.serverURLString, prompt: Text(verbatim: "https://nsemble.example.com"))
                        .autocorrectionDisabled()
                    HStack {
                        Text(health ?? "Your team's nsemble server.").font(.caption).foregroundStyle(.secondary)
                        Spacer()
                        Button("Test") { Task { await test() } }.controlSize(.small)
                    }
                }
                }
                if let err = app.authError {
                    Label(err, systemImage: "exclamationmark.triangle").foregroundStyle(.red).font(.callout)
                }
            }
            .formStyle(.grouped)
            .scrollDisabled(true)
            .scrollContentBackground(.hidden)
            .fixedSize(horizontal: false, vertical: true)
            .frame(width: 440)

            Button(action: submit) {
                Text(registering ? "Create account" : "Sign in").frame(maxWidth: .infinity)
            }
            .keyboardShortcut(.defaultAction)
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .frame(width: 400)
            .disabled(app.busy || email.isEmpty || password.isEmpty || (registering && name.isEmpty))

            Button(registering ? "I already have an account" : "Create an account") { registering.toggle(); app.authError = nil }
                .buttonStyle(.link)

            #if DEBUG
            Text(verbatim: "A seeded server has omar@wam.dev / password123.")
                .font(.caption2)
                .foregroundStyle(.tertiary)
            #endif
        }
        .padding(40)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func submit() {
        Task {
            if registering { await app.register(email: email, password: password, name: name) }
            else { await app.login(email: email, password: password) }
        }
    }

    private func test() async {
        do {
            let h = try await app.api.health()
            health = h.ok ? "Connected to \(h.service ?? "server") \(h.version ?? "")" : "Server answered but is not healthy"
        } catch {
            health = "Could not reach the server: \(error.localizedDescription)"
        }
    }
}
