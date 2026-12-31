import Foundation
import NsembleKit
import UserNotifications

/// Tells you an agent is waiting. A short append can be decided from the
/// notification itself; anything the banner can't show in full only offers
/// Review, so nobody approves a change they haven't seen.
@MainActor
final class Notifier: NSObject, UNUserNotificationCenterDelegate {
    static let shared = Notifier()

    private enum Category { static let decide = "PROPOSAL_DECIDE"; static let review = "PROPOSAL_REVIEW" }
    private enum Action { static let approve = "APPROVE"; static let reject = "REJECT"; static let review = "REVIEW" }

    private var center: UNUserNotificationCenter { .current() }

    func install() {
        center.delegate = self
        let approve = UNNotificationAction(identifier: Action.approve, title: "Approve", options: [.authenticationRequired])
        let reject = UNNotificationAction(identifier: Action.reject, title: "Reject", options: [.authenticationRequired])
        let review = UNNotificationAction(identifier: Action.review, title: "Review", options: [.foreground])
        center.setNotificationCategories([
            UNNotificationCategory(identifier: Category.decide, actions: [approve, reject], intentIdentifiers: []),
            UNNotificationCategory(identifier: Category.review, actions: [review], intentIdentifiers: []),
        ])
    }

    func requestPermission() async {
        _ = try? await center.requestAuthorization(options: [.alert, .sound, .badge])
    }

    func announce(_ proposal: Proposal, workspace: WorkspaceStore) {
        let content = UNMutableNotificationContent()
        content.title = proposal.title
        content.subtitle = "\(proposal.agent?.name ?? "An agent") in \(workspace.detail?.name ?? "nsemble")"
        if proposal.fitsCompactReview {
            content.body = "Adds: \(proposal.action.content)"
        } else if proposal.mayContainSecrets {
            content.body = "This may contain a credential. Review it before anyone approves."
        } else if proposal.action.kind == "doc.replace" {
            content.body = "Rewrites the shared document. Open it to review the change."
        } else {
            content.body = "Open it to review the whole change."
        }
        content.sound = .default
        content.threadIdentifier = workspace.id
        content.categoryIdentifier = proposal.fitsCompactReview && workspace.canEdit && ManagedSettings.shared.policy.allowQuickApproval ? Category.decide : Category.review
        content.userInfo = ["workspace": workspace.id, "proposal": proposal.id]
        center.add(UNNotificationRequest(identifier: proposal.id, content: content, trigger: nil))
    }

    /// Someone decided it, here or elsewhere.
    func withdraw(_ proposalIDs: [String]) {
        guard !proposalIDs.isEmpty else { return }
        center.removeDeliveredNotifications(withIdentifiers: proposalIDs)
    }

    func clear() { center.removeAllDeliveredNotifications() }

    // MARK: UNUserNotificationCenterDelegate

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse
    ) async {
        let info = response.notification.request.content.userInfo
        guard let workspaceID = info["workspace"] as? String, let proposalID = info["proposal"] as? String else { return }
        await handle(action: response.actionIdentifier, workspaceID: workspaceID, proposalID: proposalID)
    }

    private func handle(action: String, workspaceID: String, proposalID: String) async {
        let app = AppState.shared
        // The click may be what launched the app.
        await app.bootstrap()
        guard app.user != nil else { return }
        switch action {
        case Action.approve, Action.reject:
            let store = app.store(for: workspaceID)
            await store.refreshProposals()
            // Check it again: the server's copy decides, not what the banner said.
            guard let proposal = store.pending.first(where: { $0.id == proposalID }), proposal.fitsCompactReview,
                  ManagedSettings.shared.policy.allowQuickApproval else {
                app.show(workspace: workspaceID, tab: .proposals)
                return
            }
            if action == Action.approve { await store.approve(proposal) } else { await store.reject(proposal) }
        default:
            app.show(workspace: workspaceID, tab: .proposals)
        }
    }
}
