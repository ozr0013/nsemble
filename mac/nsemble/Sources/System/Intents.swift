import AppIntents
import Foundation

/// nsemble in Shortcuts, Siri and Spotlight. There is deliberately no intent
/// that approves a proposal: a shortcut can run with nobody looking, and the
/// approval gate exists so that somebody is.

struct WorkspaceEntity: AppEntity {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Workspace"
    static let defaultQuery = WorkspaceQuery()

    let id: String
    let name: String
    let goal: String

    var displayRepresentation: DisplayRepresentation {
        goal.isEmpty ? DisplayRepresentation(title: "\(name)") : DisplayRepresentation(title: "\(name)", subtitle: "\(goal)")
    }

    init(_ workspace: WorkspaceSummary) {
        id = workspace.id
        name = workspace.name
        goal = workspace.goal
    }
}

struct WorkspaceQuery: EntityStringQuery {
    @MainActor
    private func all() async throws -> [WorkspaceEntity] {
        try await signedIn().workspaces.map(WorkspaceEntity.init)
    }

    func entities(for identifiers: [String]) async throws -> [WorkspaceEntity] {
        try await all().filter { identifiers.contains($0.id) }
    }

    func entities(matching string: String) async throws -> [WorkspaceEntity] {
        try await all().filter { $0.name.localizedCaseInsensitiveContains(string) }
    }

    func suggestedEntities() async throws -> [WorkspaceEntity] { try await all() }
}

enum IntentFailure: Error, CustomLocalizedStringResourceConvertible {
    case signedOut
    case offline

    var localizedStringResource: LocalizedStringResource {
        switch self {
        case .signedOut: return "Open nsemble and sign in first."
        case .offline: return "nsemble can't reach its server right now."
        }
    }
}

/// The app's state with a restored session, since an intent can be what starts the app.
@MainActor
private func signedIn() async throws -> AppState {
    let app = AppState.shared
    await app.bootstrap()
    if app.user == nil { throw app.token == nil ? IntentFailure.signedOut : IntentFailure.offline }
    return app
}

struct OpenWorkspaceIntent: AppIntent {
    static let title: LocalizedStringResource = "Open Workspace"
    static let description = IntentDescription("Opens an nsemble workspace.")
    static let openAppWhenRun = true

    @Parameter(title: "Workspace") var workspace: WorkspaceEntity

    @MainActor
    func perform() async throws -> some IntentResult {
        try await signedIn().show(workspace: workspace.id)
        return .result()
    }
}

struct PostMessageIntent: AppIntent {
    static let title: LocalizedStringResource = "Post to Timeline"
    static let description = IntentDescription("Posts a message, as you, to a workspace's timeline.")

    @Parameter(title: "Message") var message: String
    @Parameter(title: "Workspace") var workspace: WorkspaceEntity

    static var parameterSummary: some ParameterSummary {
        Summary("Post \(\.$message) to \(\.$workspace)")
    }

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        _ = try await signedIn().api.postMessage(workspace.id, text: message, toAgentId: nil)
        return .result(dialog: "Posted to \(workspace.name).")
    }
}

struct PendingProposalsIntent: AppIntent {
    static let title: LocalizedStringResource = "Get Pending Proposals"
    static let description = IntentDescription("Lists what agents in a workspace are waiting for a person to decide.")

    @Parameter(title: "Workspace") var workspace: WorkspaceEntity

    @MainActor
    func perform() async throws -> some IntentResult & ReturnsValue<[String]> & ProvidesDialog {
        let pending = try await signedIn().api.proposals(workspace.id).filter(\.isPending)
        let titles = pending.map { "\($0.title) (\($0.agent?.name ?? "agent"))" }
        let dialog: IntentDialog = titles.isEmpty
            ? "Nothing is waiting in \(workspace.name)."
            : "\(titles.count) waiting in \(workspace.name): \(titles.prefix(3).joined(separator: ", "))"
        return .result(value: titles, dialog: dialog)
    }
}

struct CatchUpIntent: AppIntent {
    static let title: LocalizedStringResource = "Catch Me Up"
    static let description = IntentDescription("Summarizes recent activity in a workspace with the on-device Apple model.")

    @Parameter(title: "Workspace") var workspace: WorkspaceEntity

    @MainActor
    func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
        let events = try await signedIn().api.events(workspace.id)
        let summary = try await OnDeviceAssistant.catchUp(events: events, workspace: workspace.name)
        return .result(value: summary, dialog: "\(summary)")
    }
}

struct NsembleShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: CatchUpIntent(),
            phrases: ["Catch me up in \(.applicationName)", "Catch me up on \(\.$workspace) in \(.applicationName)"],
            shortTitle: "Catch Me Up", systemImageName: "text.line.first.and.arrowtriangle.forward")
        AppShortcut(
            intent: PendingProposalsIntent(),
            phrases: ["What's waiting in \(.applicationName)", "What's waiting in \(\.$workspace) in \(.applicationName)"],
            shortTitle: "Pending Proposals", systemImageName: "hourglass")
        AppShortcut(
            intent: OpenWorkspaceIntent(),
            phrases: ["Open \(\.$workspace) in \(.applicationName)"],
            shortTitle: "Open Workspace", systemImageName: "rectangle.stack")
    }
}
