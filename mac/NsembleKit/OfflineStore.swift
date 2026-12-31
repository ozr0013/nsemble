import CoreData
import Foundation

public struct OfflineWorkspace: Codable, Equatable, Identifiable, Sendable {
    public let id: String
    public let name: String
    public let goal: String
    public let plan: String
    public let doc: String
    public let syncedAt: Date

    public init(id: String, name: String, goal: String, plan: String, doc: String, syncedAt: Date) {
        self.id = id; self.name = name; self.goal = goal; self.plan = plan; self.doc = doc; self.syncedAt = syncedAt
    }
}

/// The offline copy, in Core Data. Only the background agent opens it: one
/// process owns the file, and the app reads through XPC.
///
/// Every call runs on one background context, whose queue puts them in order.
public final class OfflineStore: @unchecked Sendable {
    /// Kept per workspace. The server has the whole log; this is for reading on a plane.
    public static let eventsKept = 1_000

    private let container: NSPersistentContainer
    private let context: NSManagedObjectContext

    /// Shared, because two models describing the same class confuse Core Data.
    private static let model: NSManagedObjectModel = {
        func attribute(_ name: String, _ type: NSAttributeDescription.AttributeType) -> NSAttributeDescription {
            let a = NSAttributeDescription()
            a.name = name; a.type = type; a.isOptional = false
            return a
        }
        let workspace = NSEntityDescription()
        workspace.name = "Workspace"
        workspace.properties = ["id", "name", "goal", "plan", "doc"].map { attribute($0, .string) } + [attribute("syncedAt", .date)]
        workspace.uniquenessConstraints = [["id"]]
        let event = NSEntityDescription()
        event.name = "Event"
        event.properties = [attribute("workspaceID", .string), attribute("seq", .integer64), attribute("json", .binaryData)]
        // Fetching the same stretch of the log twice updates rows, never doubles them.
        event.uniquenessConstraints = [["workspaceID", "seq"]]
        let model = NSManagedObjectModel()
        model.entities = [workspace, event]
        return model
    }()

    /// nil keeps it in memory, for tests.
    public init(url: URL?) throws {
        container = NSPersistentContainer(name: "Offline", managedObjectModel: Self.model)
        let description = NSPersistentStoreDescription(url: url ?? URL(fileURLWithPath: "/dev/null"))
        description.shouldAddStoreAsynchronously = false
        container.persistentStoreDescriptions = [description]
        var failure: Error?
        container.loadPersistentStores { _, error in failure = error }
        if let failure { throw failure }
        context = container.newBackgroundContext()
        context.mergePolicy = NSMergePolicy(merge: .mergeByPropertyObjectTrumpMergePolicyType)
        context.undoManager = nil
    }

    private func onContext<R>(_ body: (NSManagedObjectContext) throws -> R) throws -> R {
        try context.performAndWait {
            defer { context.reset() }
            do { return try body(context) } catch { context.rollback(); throw error }
        }
    }

    public func save(_ w: OfflineWorkspace) throws {
        try onContext { c in
            let row = NSEntityDescription.insertNewObject(forEntityName: "Workspace", into: c)
            for (key, value) in ["id": w.id, "name": w.name, "goal": w.goal, "plan": w.plan, "doc": w.doc] { row.setValue(value, forKey: key) }
            row.setValue(w.syncedAt, forKey: "syncedAt")
            try c.save()
        }
    }

    public func append(_ events: [(seq: Int, json: Data)], to workspaceID: String) throws {
        guard !events.isEmpty else { return }
        try onContext { c in
            for e in events {
                let row = NSEntityDescription.insertNewObject(forEntityName: "Event", into: c)
                row.setValue(workspaceID, forKey: "workspaceID")
                row.setValue(Int64(e.seq), forKey: "seq")
                row.setValue(e.json, forKey: "json")
            }
            try c.save()
            // Drop what fell out of the window.
            let old = Self.events(in: workspaceID)
            old.fetchOffset = Self.eventsKept
            for row in try c.fetch(old) { c.delete(row) }
            if c.hasChanges { try c.save() }
        }
    }

    /// Newest first.
    private static func events(in workspaceID: String) -> NSFetchRequest<NSManagedObject> {
        let r = NSFetchRequest<NSManagedObject>(entityName: "Event")
        r.predicate = NSPredicate(format: "workspaceID == %@", workspaceID)
        r.sortDescriptors = [NSSortDescriptor(key: "seq", ascending: false)]
        return r
    }

    /// -1 when there are none, which is what the server's `since` expects.
    public func lastSeq(in workspaceID: String) throws -> Int {
        try onContext { c in
            let r = Self.events(in: workspaceID)
            r.fetchLimit = 1
            return try c.fetch(r).first.flatMap { $0.value(forKey: "seq") as? Int64 }.map(Int.init) ?? -1
        }
    }

    public func workspaces() throws -> [OfflineWorkspace] {
        try onContext { c in
            let r = NSFetchRequest<NSManagedObject>(entityName: "Workspace")
            r.sortDescriptors = [NSSortDescriptor(key: "name", ascending: true)]
            return try c.fetch(r).map { row in
                func s(_ k: String) -> String { row.value(forKey: k) as? String ?? "" }
                return OfflineWorkspace(id: s("id"), name: s("name"), goal: s("goal"), plan: s("plan"), doc: s("doc"),
                                        syncedAt: row.value(forKey: "syncedAt") as? Date ?? .distantPast)
            }
        }
    }

    /// Oldest first.
    public func events(in workspaceID: String, limit: Int) throws -> [Data] {
        try onContext { c in
            let r = Self.events(in: workspaceID)
            r.fetchLimit = limit
            return try c.fetch(r).compactMap { $0.value(forKey: "json") as? Data }.reversed()
        }
    }

    /// Forgets workspaces this person can no longer see.
    public func keepOnly(_ ids: Set<String>) throws {
        try onContext { c in
            for (entity, key) in [("Workspace", "id"), ("Event", "workspaceID")] {
                let r = NSFetchRequest<NSManagedObject>(entityName: entity)
                r.predicate = NSPredicate(format: "NOT (%K IN %@)", key, Array(ids))
                for row in try c.fetch(r) { c.delete(row) }
            }
            if c.hasChanges { try c.save() }
        }
    }

    public func wipe() throws { try keepOnly([]) }
}
