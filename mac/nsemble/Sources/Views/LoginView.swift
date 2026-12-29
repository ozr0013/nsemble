import SwiftUI

struct LoginView: View {
    @Environment(AppState.self) private var app
    @State private var email = ""
    @State private var password = ""
    @State private var name = ""
    @State private var registering = false
    @State private var health: String?

    var body: some View {
        @Bindable var app = app
        VStack(spacing: 18) {
            BrandMark(size: 40)
            Text("nsemble")
                .font(.system(size: 30, weight: .semibold, design: .monospaced))
            Text("one workspace · many people · many agents")
                .font(.callout)
                .foregroundStyle(.secondary)

            GroupBox {
                VStack(alignment: .leading, spacing: 10) {
                    LabeledContent("Server") {
                        HStack {
                            TextField("https://nsemble.example.com", text: $app.serverURLString)
                                .textFieldStyle(.roundedBorder)
                                .autocorrectionDisabled()
                            Button("Test") { Task { await test() } }
                        }
                    }
                    if let health {
                        Text(health).font(.caption).foregroundStyle(.secondary)
                    }
                    if registering {
                        LabeledContent("Name") {
                            TextField("Your name", text: $name).textFieldStyle(.roundedBorder)
                        }
                    }
                    LabeledContent("Email") {
                        TextField("you@team.dev", text: $email)
                            .textFieldStyle(.roundedBorder)
                            .autocorrectionDisabled()
                    }
                    LabeledContent("Password") {
                        SecureField("at least 8 characters", text: $password)
                            .textFieldStyle(.roundedBorder)
                            .onSubmit(submit)
                    }
                    if let err = app.authError {
                        Text(err).foregroundStyle(.red).font(.callout)
                    }
                    HStack {
                        Toggle("Create an account", isOn: $registering).toggleStyle(.checkbox)
                        Spacer()
                        if app.busy { ProgressView().controlSize(.small) }
                        Button(registering ? "Create and sign in" : "Sign in", action: submit)
                            .keyboardShortcut(.defaultAction)
                            .buttonStyle(.borderedProminent)
                            .disabled(app.busy || email.isEmpty || password.isEmpty || (registering && name.isEmpty))
                    }
                }
                .padding(6)
            }
            .frame(width: 460)

            #if DEBUG
            Text("A seeded server has omar@wam.dev / password123.")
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
