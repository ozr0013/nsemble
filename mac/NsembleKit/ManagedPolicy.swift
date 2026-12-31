import Foundation

/// What an organization may decide for the nsemble app on its Macs. Delivered
/// as a configuration profile (MDM) or a declarative app configuration (DDM);
/// both use the same keys, documented in mac/managed/README.md.
///
/// Reading is lenient about everything except direction: a restriction that is
/// present but malformed counts as on. An administrator's typo should leave an
/// app too strict, never quietly unmanaged.
public struct ManagedPolicy: Equatable, Sendable, Decodable {
    public enum Key: String, CodingKey, CaseIterable, Sendable {
        case serverURL = "ServerURL"
        case onDeviceModelsOnly = "OnDeviceModelsOnly"
        case allowWriteScope = "AllowWriteScope"
        case allowOfflineCopy = "AllowOfflineCopy"
        case allowQuickApproval = "AllowQuickApproval"
    }

    /// The only server people may sign in to. nil when it's up to them.
    public private(set) var serverURL: String?
    public private(set) var onDeviceModelsOnly = false
    public private(set) var allowWriteScope = true
    public private(set) var allowOfflineCopy = true
    /// Approving from a notification or the menu bar, rather than in the app.
    public private(set) var allowQuickApproval = true
    /// Keys that were set to something unusable, for the administrator.
    public private(set) var problems: [String] = []

    public static let unmanaged = ManagedPolicy()
    public init() {}

    public var isManaged: Bool { self != .unmanaged }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        read(server: c.contains(.serverURL) ? .some(try? c.decode(String.self, forKey: .serverURL)) : nil) { key in
            c.contains(key) ? .some(try? c.decode(Bool.self, forKey: key)) : nil
        }
    }

    /// From a profile's values. Pass only keys the system reports as forced.
    public init(values: [String: Any]) {
        read(server: values[Key.serverURL.rawValue].map { $0 as? String }) { key in
            values[key.rawValue].map { value in
                // A plist <string>true</string> or <integer>1</integer> is a mistake, not a Boolean.
                CFGetTypeID(value as CFTypeRef) == CFBooleanGetTypeID() ? (value as? Bool) : nil
            }
        }
    }

    /// Outer nil: the key isn't there. Inner nil: it's there and unusable.
    private mutating func read(server: String??, flag: (Key) -> Bool??) {
        if let server {
            if let valid = server.flatMap(Self.validServer) { serverURL = valid } else { problems.append(Key.serverURL.rawValue) }
        }
        func value(_ key: Key, strict: Bool, unset: Bool) -> Bool {
            guard let present = flag(key) else { return unset }
            if present == nil { problems.append(key.rawValue) }
            return present ?? strict
        }
        onDeviceModelsOnly = value(.onDeviceModelsOnly, strict: true, unset: false)
        allowWriteScope = value(.allowWriteScope, strict: false, unset: true)
        allowOfflineCopy = value(.allowOfflineCopy, strict: false, unset: true)
        allowQuickApproval = value(.allowQuickApproval, strict: false, unset: true)
    }

    /// Two sources at once: every restriction from either applies.
    public func combined(with other: ManagedPolicy) -> ManagedPolicy {
        var p = self
        p.serverURL = serverURL ?? other.serverURL
        p.onDeviceModelsOnly = onDeviceModelsOnly || other.onDeviceModelsOnly
        p.allowWriteScope = allowWriteScope && other.allowWriteScope
        p.allowOfflineCopy = allowOfflineCopy && other.allowOfflineCopy
        p.allowQuickApproval = allowQuickApproval && other.allowQuickApproval
        p.problems = problems + other.problems.filter { !problems.contains($0) }
        return p
    }

    static func validServer(_ s: String) -> String? {
        var text = s.trimmingCharacters(in: .whitespacesAndNewlines)
        while text.hasSuffix("/") { text.removeLast() }
        guard let url = URL(string: text), ["https", "http"].contains(url.scheme?.lowercased()), url.host()?.isEmpty == false,
              url.user() == nil, url.password() == nil else { return nil }
        return text
    }
}
