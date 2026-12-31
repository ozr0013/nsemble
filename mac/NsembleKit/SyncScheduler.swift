import Dispatch

/// Runs one job repeatedly, never two at once.
///
/// Requests can come from the timer and from any XPC connection. One that
/// arrives while the job is running doesn't start a second: it asks for one more
/// run afterwards, so whoever asked gets a result no older than their request,
/// and a burst of requests costs two runs instead of many.
public final class SyncScheduler: @unchecked Sendable {
    public typealias Job = @Sendable (_ done: @escaping @Sendable () -> Void) -> Void

    private struct State {
        var running = false
        var again = false
        /// Called when a run that started after they asked has finished.
        var waiting: [@Sendable () -> Void] = []
        var next: [@Sendable () -> Void] = []
    }

    private let queue: DispatchQueue
    private let state = Locked(State())
    private let job: Job
    private let timer: DispatchSourceTimer

    public init(label: String, every interval: DispatchTimeInterval, leeway: DispatchTimeInterval, job: @escaping Job) {
        queue = DispatchQueue(label: label, qos: .utility)
        self.job = job
        timer = DispatchSource.makeTimerSource(queue: queue)
        // The leeway lets the system line this up with other wakeups and save power.
        timer.schedule(deadline: .now() + interval, repeating: interval, leeway: leeway)
        timer.setEventHandler { [weak self] in self?.request() }
        timer.activate()
    }

    deinit { timer.cancel() }

    public func request(_ completion: (@Sendable () -> Void)? = nil) {
        let start = state.withLock { s -> Bool in
            if s.running {
                s.again = true
                if let completion { s.next.append(completion) }
                return false
            }
            s.running = true
            if let completion { s.waiting.append(completion) }
            return true
        }
        if start { queue.async { self.run() } }
    }

    private func run() {
        job { [weak self] in
            guard let self else { return }
            let (finished, more) = self.state.withLock { s -> ([@Sendable () -> Void], Bool) in
                let finished = s.waiting
                s.waiting = s.next
                s.next = []
                let more = s.again
                s.again = false
                s.running = more
                return (finished, more)
            }
            // Outside the lock: a completion may well ask for another run.
            finished.forEach { $0() }
            if more { self.queue.async { self.run() } }
        }
    }
}
