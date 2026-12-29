import CoreSpotlight
import Foundation
import UniformTypeIdentifiers

/// Workspace names and goals in Spotlight. Timelines and documents stay out:
/// they hold other people's work, and the index outlives access to it.
enum SpotlightIndex {
    private static let domain = "ai.nsemble.workspaces"

    static func update(_ workspaces: [WorkspaceSummary]) {
        let items = workspaces.map { workspace in
            let attributes = CSSearchableItemAttributeSet(contentType: .content)
            attributes.title = workspace.name
            attributes.contentDescription = workspace.goal
            attributes.keywords = ["nsemble", "workspace"]
            return CSSearchableItem(uniqueIdentifier: workspace.id, domainIdentifier: domain, attributeSet: attributes)
        }
        let index = CSSearchableIndex.default()
        // Replace rather than add, so a workspace you left stops showing up.
        index.deleteSearchableItems(withDomainIdentifiers: [domain]) { _ in
            CSSearchableIndex.default().indexSearchableItems(items, completionHandler: nil)
        }
    }

    static func clear() {
        CSSearchableIndex.default().deleteSearchableItems(withDomainIdentifiers: [domain], completionHandler: nil)
    }

    static func workspaceID(from activity: NSUserActivity) -> String? {
        activity.userInfo?[CSSearchableItemActivityIdentifier] as? String
    }
}
