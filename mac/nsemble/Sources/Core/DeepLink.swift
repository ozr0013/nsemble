import Foundation

/// `nsemble://` links, and invites pasted as text.
///
/// Any web page can open one of these, so a link only ever selects something:
/// an invite is confirmed by the person before it is accepted, and a link can
/// never change which server the app talks to.
enum DeepLink: Equatable {
    case invite(token: String)
    case workspace(id: String)

    init?(url: URL) {
        guard url.scheme?.lowercased() == "nsemble", let host = url.host()?.lowercased() else { return nil }
        let value = url.pathComponents.first { $0 != "/" } ?? ""
        guard Self.isIdentifier(value) else { return nil }
        switch host {
        case "invite": self = .invite(token: value)
        case "workspace": self = .workspace(id: value)
        default: return nil
        }
    }

    /// The token in a pasted invite link (https or nsemble), or a bare token.
    static func inviteToken(in pasted: String) -> String? {
        let text = pasted.trimmingCharacters(in: .whitespacesAndNewlines)
        let tail = text.components(separatedBy: "invite/").last ?? text
        let token = tail.components(separatedBy: CharacterSet(charactersIn: "?#/")).first ?? tail
        return isIdentifier(token) ? token : nil
    }

    private static func isIdentifier(_ s: String) -> Bool {
        !s.isEmpty && s.count <= 200 && s.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }
    }
}
