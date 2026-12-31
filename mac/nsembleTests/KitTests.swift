import Foundation
import NsembleKit
import XCTest

final class ManagedPolicyTests: XCTestCase {
    func testNothingSetIsUnmanaged() {
        XCTAssertFalse(ManagedPolicy(values: [:]).isManaged)
    }

    func testReadsAProfile() {
        let p = ManagedPolicy(values: ["ServerURL": "https://nsemble.school.edu/", "OnDeviceModelsOnly": true, "AllowWriteScope": false])
        XCTAssertEqual(p.serverURL, "https://nsemble.school.edu")
        XCTAssertTrue(p.onDeviceModelsOnly)
        XCTAssertFalse(p.allowWriteScope)
        XCTAssertTrue(p.allowOfflineCopy)
        XCTAssertEqual(p.problems, [])
    }

    func testAMalformedRestrictionIsStrict() {
        let p = ManagedPolicy(values: ["OnDeviceModelsOnly": "true", "AllowOfflineCopy": 1, "ServerURL": "javascript:alert(1)"])
        XCTAssertTrue(p.onDeviceModelsOnly)
        XCTAssertFalse(p.allowOfflineCopy)
        XCTAssertNil(p.serverURL)
        XCTAssertEqual(Set(p.problems), ["OnDeviceModelsOnly", "AllowOfflineCopy", "ServerURL"])
    }

    func testADeclarationReadsTheSameWay() throws {
        let json = #"{"ServerURL":"https://a.example","AllowQuickApproval":"no","OnDeviceModelsOnly":true}"#
        let p = try JSONDecoder().decode(ManagedPolicy.self, from: Data(json.utf8))
        XCTAssertEqual(p.serverURL, "https://a.example")
        XCTAssertFalse(p.allowQuickApproval)
        XCTAssertTrue(p.onDeviceModelsOnly)
    }

    func testTwoSourcesKeepEveryRestriction() {
        let a = ManagedPolicy(values: ["OnDeviceModelsOnly": true, "AllowWriteScope": true])
        let b = ManagedPolicy(values: ["OnDeviceModelsOnly": false, "AllowWriteScope": false, "ServerURL": "https://b.example"])
        for p in [a.combined(with: b), b.combined(with: a)] {
            XCTAssertTrue(p.onDeviceModelsOnly)
            XCTAssertFalse(p.allowWriteScope)
            XCTAssertEqual(p.serverURL, "https://b.example")
        }
    }
}

final class ConcurrencyTests: XCTestCase {
    func testLockedLosesNoUpdates() {
        let n = Locked(0)
        DispatchQueue.concurrentPerform(iterations: 20_000) { _ in n.withLock { $0 += 1 } }
        XCTAssertEqual(n.withLock { $0 }, 20_000)
    }

    /// Hammered from many threads: never two jobs at once, and everyone who
    /// asked hears back from a run that started after they asked.
    func testSchedulerNeverOverlapsAndAnswersEveryone() {
        struct Runs { var active = 0; var most = 0; var started = 0 }
        let runs = Locked(Runs())
        let scheduler = SyncScheduler(label: "test", every: .seconds(3600), leeway: .seconds(1)) { done in
            runs.withLock { $0.active += 1; $0.started += 1; $0.most = max($0.most, $0.active) }
            DispatchQueue.global().asyncAfter(deadline: .now() + .milliseconds(2)) {
                runs.withLock { $0.active -= 1 }
                done()
            }
        }
        let asked = 2_000
        let answered = expectation(description: "answered")
        answered.expectedFulfillmentCount = asked
        let stale = Locked(0)
        DispatchQueue.concurrentPerform(iterations: asked) { _ in
            let before = runs.withLock { (started: $0.started, active: $0.active) }
            scheduler.request {
                // If one was running when we asked, that one doesn't count.
                let now = runs.withLock { $0.started }
                if now < before.started + 1 { stale.withLock { $0 += 1 } }
                answered.fulfill()
            }
        }
        wait(for: [answered], timeout: 20)
        XCTAssertEqual(runs.withLock { $0.most }, 1)
        XCTAssertEqual(stale.withLock { $0 }, 0)
        XCTAssertLessThan(runs.withLock { $0.started }, asked, "bursts should share runs")
    }
}

final class OfflineStoreTests: XCTestCase {
    private func workspace(_ id: String, doc: String = "") -> OfflineWorkspace {
        OfflineWorkspace(id: id, name: id, goal: "", plan: "", doc: doc, syncedAt: Date(timeIntervalSince1970: 1))
    }
    private func rows(_ r: Range<Int>) -> [(seq: Int, json: Data)] { r.map { ($0, Data("{\"seq\":\($0)}".utf8)) } }

    func testSavingAgainUpdates() throws {
        let s = try OfflineStore(url: nil)
        try s.save(workspace("a", doc: "one"))
        try s.save(workspace("a", doc: "two"))
        XCTAssertEqual(try s.workspaces().map(\.doc), ["two"])
    }

    func testOverlappingEventsAreNotDoubled() throws {
        let s = try OfflineStore(url: nil)
        XCTAssertEqual(try s.lastSeq(in: "a"), -1)
        try s.append(rows(0..<10), to: "a")
        try s.append(rows(5..<15), to: "a")
        XCTAssertEqual(try s.lastSeq(in: "a"), 14)
        XCTAssertEqual(try s.events(in: "a", limit: 100).count, 15)
        XCTAssertEqual(try s.events(in: "a", limit: 2), rows(13..<15).map(\.json))
    }

    func testKeepsTheNewestEvents() throws {
        let s = try OfflineStore(url: nil)
        try s.append(rows(0..<(OfflineStore.eventsKept + 50)), to: "a")
        let kept = try s.events(in: "a", limit: 5_000)
        XCTAssertEqual(kept.count, OfflineStore.eventsKept)
        XCTAssertEqual(kept.first, rows(50..<51)[0].json)
    }

    func testLosingAccessForgetsAWorkspace() throws {
        let s = try OfflineStore(url: nil)
        for id in ["a", "b"] { try s.save(workspace(id)); try s.append(rows(0..<3), to: id) }
        try s.keepOnly(["b"])
        XCTAssertEqual(try s.workspaces().map(\.id), ["b"])
        XCTAssertEqual(try s.events(in: "a", limit: 10).count, 0)
        try s.wipe()
        XCTAssertEqual(try s.workspaces().count, 0)
    }

    func testManyThreadsAtOnce() throws {
        let s = try OfflineStore(url: nil)
        let failures = Locked(0)
        DispatchQueue.concurrentPerform(iterations: 200) { i in
            do { try s.append(rows((i * 5)..<(i * 5 + 5)), to: "w"); _ = try s.events(in: "w", limit: 50) }
            catch { failures.withLock { $0 += 1 } }
        }
        XCTAssertEqual(failures.withLock { $0 }, 0)
        XCTAssertEqual(try s.events(in: "w", limit: 5_000).count, 1_000)
    }
}
