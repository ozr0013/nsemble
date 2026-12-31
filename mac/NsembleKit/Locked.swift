import os

/// A value only reachable while holding its lock, so it can't be touched
/// without one. For state read and written from several queues; never hold it
/// across a callback or slow work.
public final class Locked<Value>: @unchecked Sendable {
    private let lock: OSAllocatedUnfairLock<Void> = OSAllocatedUnfairLock()
    private var value: Value

    public init(_ value: Value) { self.value = value }

    public func withLock<R>(_ body: (inout Value) throws -> R) rethrows -> R {
        lock.lock()
        defer { lock.unlock() }
        return try body(&value)
    }
}
