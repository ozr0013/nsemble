import SwiftUI

@main
struct NsembleApp: App {
    @State private var app = AppState()

    var body: some Scene {
        WindowGroup("nsemble", id: "main") {
            RootView()
                .environment(app)
                .frame(minWidth: 1040, minHeight: 640)
                .task { await app.bootstrap() }
        }
        .defaultSize(width: 1320, height: 820)
        .commands {
            SidebarCommands()
            CommandGroup(after: .newItem) {
                Button("Refresh workspace") { Task { await app.selectedStore?.refreshAll() } }
                    .keyboardShortcut("r", modifiers: .command)
                    .disabled(app.selectedStore == nil)
            }
        }

        Settings {
            SettingsView().environment(app)
        }

        MenuBarExtra {
            MenuBarView().environment(app)
        } label: {
            HStack(spacing: 3) {
                Image(systemName: app.pendingCount > 0 ? "asterisk.circle.fill" : "asterisk.circle")
                if app.pendingCount > 0 { Text("\(app.pendingCount)") }
            }
        }
        .menuBarExtraStyle(.window)
    }
}
