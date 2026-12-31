import AppKit
import CoreSpotlight
import SwiftUI

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        // Before launch finishes, or a click on a notification that started the app is lost.
        Notifier.shared.install()
    }

    /// The menu bar item keeps working with the window closed.
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
}

@main
struct NsembleApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @State private var app = AppState.shared

    /// A template image, so macOS tints it for light, dark and highlighted menu bars.
    private static let menuBarIcon: NSImage = {
        let image = NSImage(named: "MenuBarTemplate") ?? NSImage()
        image.isTemplate = true
        return image
    }()

    var body: some Scene {
        // One window: links and notifications bring it forward instead of opening another.
        Window("nsemble", id: "main") {
            RootView()
                .environment(app)
                .frame(minWidth: 1000, minHeight: 620)
                .tint(Brand.red)
                .task { await LiveCheck.run(app) }
                .onOpenURL { app.open($0) }
                .onContinueUserActivity(CSSearchableItemActionType) { activity in
                    if let id = SpotlightIndex.workspaceID(from: activity) { app.show(workspace: id) }
                }
        }
        .defaultSize(width: 1320, height: 820)
        .commands {
            SidebarCommands()
            CommandMenu("Workspace") {
                ForEach(Array(WorkspaceTab.allCases.enumerated()), id: \.element) { index, tab in
                    Button(tab.rawValue) { app.open(tab: tab) }
                        .keyboardShortcut(KeyEquivalent(Character("\(index + 1)")), modifiers: .command)
                }
                Divider()
                Button("Refresh") { Task { await app.selectedStore?.refreshAll() } }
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
                Image(nsImage: Self.menuBarIcon)
                if app.pendingCount > 0 { Text("\(app.pendingCount)") }
            }
            .accessibilityLabel(app.pendingCount > 0 ? "nsemble, \(app.pendingCount) waiting" : "nsemble")
        }
        .menuBarExtraStyle(.window)
    }
}
