import AppKit
import Foundation
import NsembleKit
import Observation
#if canImport(ManagedApp)
import ManagedApp
#endif

/// The organization's policy, from both ways a Mac can receive one:
///
/// - **MDM:** a configuration profile for the `ai.nsemble.mac` preference domain.
///   Only values the system reports as forced count. A person can write the same
///   keys with `defaults`, and that must not look like, or loosen, a policy.
/// - **DDM:** the `AppConfig` of an `app.managed` declaration, through ManagedApp.
///
/// With both, every restriction from either applies.
@Observable @MainActor
final class ManagedSettings {
    static let shared = ManagedSettings()

    private(set) var policy: ManagedPolicy
    @ObservationIgnored var onChange: (ManagedPolicy) -> Void = { _ in }
    @ObservationIgnored private var declared = ManagedPolicy.unmanaged

    private init() { policy = Self.profile() }

    func start() {
        for name in [UserDefaults.didChangeNotification, NSApplication.didBecomeActiveNotification] {
            NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { _ in
                MainActor.assumeIsolated { ManagedSettings.shared.refresh() }
            }
        }
        #if canImport(ManagedApp)
        Task {
            for await configuration in await ManagedAppConfigurationProvider().configurations(ManagedPolicy.self) {
                declared = configuration ?? .unmanaged
                refresh()
            }
        }
        #endif
    }

    func refresh() {
        let new = Self.profile().combined(with: declared)
        guard new != policy else { return }
        policy = new
        onChange(new)
    }

    private static func profile() -> ManagedPolicy {
        let defaults = UserDefaults.standard
        var values: [String: Any] = [:]
        for key in ManagedPolicy.Key.allCases where defaults.objectIsForced(forKey: key.rawValue) {
            values[key.rawValue] = defaults.object(forKey: key.rawValue)
        }
        return ManagedPolicy(values: values)
    }
}

extension ManagedPolicy {
    /// Ollama counts as off device: it is an address, and may be anyone's machine.
    func allows(_ provider: Provider) -> Bool { provider.isOnDevice || !onDeviceModelsOnly }
}
