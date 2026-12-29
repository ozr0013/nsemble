import Foundation

/// The /ws/events channel: a JSON replay of the recent log on connect, then live
/// events, proposal changes, and presence. Reconnects with backoff.
final class EventSocket: NSObject, URLSessionWebSocketDelegate {
    enum Frame {
        case connected
        case disconnected(String?)
        case replay([WamEvent])
        case event(WamEvent)
        case proposals
        case agents
        case presence([Participant])
        /// The workspace was deleted or this person lost access. No reconnect follows.
        case ended(String)
    }

    /// The server's close codes for "don't come back" (server/src/lib/realtime.ts).
    private static let deletedCode = 4404
    private static let revokedCode = 4403

    private struct Raw: Decodable {
        let type: String
        let events: [WamEvent]?
        let event: WamEvent?
        let participants: [Participant]?
    }

    private let request: URLRequest
    private let onFrame: @MainActor (Frame) -> Void
    private var session: URLSession?
    private var task: URLSessionWebSocketTask?
    private var pingTimer: Timer?
    private var closed = false
    private var attempt = 0

    init(request: URLRequest, onFrame: @escaping @MainActor (Frame) -> Void) {
        self.request = request
        self.onFrame = onFrame
    }

    func connect() {
        closed = false
        if session == nil {
            session = URLSession(configuration: .ephemeral, delegate: self, delegateQueue: nil)
        }
        let t = session!.webSocketTask(with: request)
        task = t
        t.resume()
        receive(on: t)
    }

    func close() {
        closed = true
        DispatchQueue.main.async { [weak self] in
            self?.pingTimer?.invalidate()
            self?.pingTimer = nil
        }
        task?.cancel(with: .goingAway, reason: nil)
        task = nil
        session?.invalidateAndCancel()
        session = nil
    }

    private func receive(on t: URLSessionWebSocketTask) {
        t.receive { [weak self] result in
            guard let self, !self.closed, self.task === t else { return }
            switch result {
            case .success(let message):
                switch message {
                case .string(let s): self.handle(Data(s.utf8))
                case .data(let d): self.handle(d)
                @unknown default: break
                }
                self.receive(on: t)
            case .failure(let error):
                self.emit(.disconnected(error.localizedDescription))
                self.scheduleReconnect()
            }
        }
    }

    private func handle(_ data: Data) {
        guard let raw = try? JSONDecoder().decode(Raw.self, from: data) else { return }
        switch raw.type {
        case "replay": emit(.replay(raw.events ?? []))
        case "event": if let e = raw.event { emit(.event(e)) }
        case "proposals": emit(.proposals)
        case "agents": emit(.agents)
        case "presence": emit(.presence(raw.participants ?? []))
        case "workspace.deleted": end("This workspace was deleted.")
        default: break
        }
    }

    private func end(_ reason: String) {
        guard !closed else { return }
        closed = true
        emit(.ended(reason))
    }

    private func scheduleReconnect() {
        guard !closed else { return }
        attempt += 1
        let delay = min(30.0, pow(2.0, Double(min(attempt, 5))))
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
            guard let self, !self.closed else { return }
            self.connect()
        }
    }

    private func emit(_ frame: Frame) {
        Task { @MainActor in self.onFrame(frame) }
    }

    // MARK: URLSessionWebSocketDelegate

    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol protocol: String?) {
        attempt = 0
        emit(.connected)
        DispatchQueue.main.async { [weak self] in
            self?.pingTimer?.invalidate()
            self?.pingTimer = Timer.scheduledTimer(withTimeInterval: 25, repeats: true) { [weak self] _ in
                self?.task?.sendPing { _ in }
            }
        }
    }

    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {
        switch closeCode.rawValue {
        case Self.deletedCode: end("This workspace was deleted.")
        case Self.revokedCode: end("You no longer have access to this workspace.")
        default: emit(.disconnected(nil))
        }
    }
}
