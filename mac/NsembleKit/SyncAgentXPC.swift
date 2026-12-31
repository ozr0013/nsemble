import Foundation
import Security

/// What the app asks of the background agent. Payloads are JSON `Data`, so
/// neither side ever unarchives an object graph the other one sent.
@objc public protocol SyncAgentProtocol {
    /// `session` is a `SyncSession`. Replies with an error message, or nil.
    func startSession(_ session: Data, reply: @escaping @Sendable (String?) -> Void)
    /// Forgets the session and erases the offline copy.
    func endSession(reply: @escaping @Sendable (String?) -> Void)
    /// Syncs, then replies with a `SyncStatus`.
    func syncNow(reply: @escaping @Sendable (Data?) -> Void)
    /// `[OfflineWorkspace]`
    func workspaces(reply: @escaping @Sendable (Data?) -> Void)
    /// A JSON array of events exactly as the server sent them, oldest first.
    func events(workspaceID: String, reply: @escaping @Sendable (Data?) -> Void)
}

public struct SyncSession: Codable, Equatable, Sendable {
    public let server: String
    public let token: String
    public let userID: String
    public init(server: String, token: String, userID: String) { self.server = server; self.token = token; self.userID = userID }
}

public struct SyncStatus: Codable, Equatable, Sendable {
    public var lastSync: Date?
    public var error: String?
    public init(lastSync: Date? = nil, error: String? = nil) { self.lastSync = lastSync; self.error = error }
}

public enum SyncAgent {
    public static let appIdentifier = "ai.nsemble.mac"
    public static let agentIdentifier = "ai.nsemble.mac.agent"
    /// Also the launch agent's label and Mach service.
    public static let machService = "ai.nsemble.mac.agent"
    public static let plistName = "ai.nsemble.mac.agent.plist"

    public static var interface: NSXPCInterface { NSXPCInterface(with: SyncAgentProtocol.self) }

    /// The code signature the other side must have. The agent holds a session
    /// token and a copy of a team's work, and any process this person runs can
    /// find its Mach service, so the connection itself has to refuse strangers.
    ///
    /// Signed builds pin the team as well. Development builds are ad-hoc signed
    /// and have no team, which leaves only the identifier: that stops accidents,
    /// not an attacker, and is one reason those builds aren't for release.
    public static func requirement(peer identifier: String) -> String {
        guard let team = ownTeam() else { return "identifier \"\(identifier)\"" }
        return "anchor apple generic and identifier \"\(identifier)\" and certificate leaf[subject.OU] = \"\(team)\""
    }

    private static func ownTeam() -> String? {
        var code: SecCode?
        var file: SecStaticCode?
        var info: CFDictionary?
        guard SecCodeCopySelf([], &code) == errSecSuccess, let code,
              SecCodeCopyStaticCode(code, [], &file) == errSecSuccess, let file,
              SecCodeCopySigningInformation(file, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess
        else { return nil }
        return (info as? [String: Any])?[kSecCodeInfoTeamIdentifier as String] as? String
    }
}
