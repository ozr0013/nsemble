import Foundation
import XCTest

// The logic files are compiled into this bundle directly (see project.yml), so
// these run without launching the app, its Keychain or its sockets.

final class DocDraftTests: XCTestCase {
    private func loaded(_ text: String) -> DocDraft {
        var d = DocDraft()
        d.receive(text)
        return d
    }

    func testNothingIsDirtyBeforeTheFirstLoad() {
        XCTAssertFalse(DocDraft().isDirty)
        XCTAssertFalse(DocDraft().loaded)
    }

    func testACleanEditorFollowsTheServer() {
        var d = loaded("one")
        d.receive("two")
        XCTAssertEqual(d.text, "two")
        XCTAssertFalse(d.isDirty)
        XCTAssertFalse(d.hasConflict)
    }

    func testTypingSurvivesARemoteChange() {
        var d = loaded("one")
        d.text = "one, mine"
        d.receive("one, theirs")
        XCTAssertEqual(d.text, "one, mine")
        XCTAssertEqual(d.remote, "one, theirs")
        XCTAssertTrue(d.isDirty)
    }

    func testRefetchingTheSameServerTextIsNotAConflict() {
        var d = loaded("one")
        d.text = "mine"
        d.receive("one")
        XCTAssertFalse(d.hasConflict)
        XCTAssertTrue(d.isDirty)
    }

    func testChoosingASide() {
        var theirs = loaded("one")
        theirs.text = "mine"
        theirs.receive("two")
        var mine = theirs
        theirs.takeTheirs()
        XCTAssertEqual(theirs.text, "two")
        XCTAssertFalse(theirs.isDirty)
        mine.keepMine()
        XCTAssertEqual(mine.text, "mine")
        XCTAssertEqual(mine.base, "two")
        XCTAssertTrue(mine.isDirty)
        XCTAssertFalse(mine.hasConflict)
    }

    func testTypingDuringASaveStaysUnsaved() {
        var d = loaded("one")
        d.text = "two"
        let sent = d.text
        d.text = "two and more"
        d.saved(sent, server: "two")
        XCTAssertEqual(d.text, "two and more")
        XCTAssertTrue(d.isDirty)
    }
}

final class DeepLinkTests: XCTestCase {
    func testLinks() throws {
        XCTAssertEqual(DeepLink(url: try XCTUnwrap(URL(string: "nsemble://invite/abc_-123"))), .invite(token: "abc_-123"))
        XCTAssertEqual(DeepLink(url: try XCTUnwrap(URL(string: "nsemble://workspace/w-1"))), .workspace(id: "w-1"))
        for bad in ["https://invite/abc", "nsemble://server/evil.example", "nsemble://invite/", "nsemble://invite/a%2Fb"] {
            XCTAssertNil(DeepLink(url: try XCTUnwrap(URL(string: bad))), bad)
        }
    }

    func testPastedInvites() {
        XCTAssertEqual(DeepLink.inviteToken(in: " https://x.dev/invite/tok_1?ref=a \n"), "tok_1")
        XCTAssertEqual(DeepLink.inviteToken(in: "nsemble://invite/tok_1"), "tok_1")
        XCTAssertEqual(DeepLink.inviteToken(in: "tok_1"), "tok_1")
        XCTAssertNil(DeepLink.inviteToken(in: "https://x.dev/"))
        XCTAssertNil(DeepLink.inviteToken(in: ""))
    }
}

final class ProposalTests: XCTestCase {
    private func proposal(id: String = "p", kind: String = "doc.append", content: String = "short", secrets: [String]? = nil, agent: String = "a") -> Proposal {
        Proposal(
            id: id, title: "t", rationale: "", action: ProposalAction(kind: kind, docKey: nil, content: content),
            secrets: secrets, status: "pending", createdAt: "", decidedAt: nil, decidedBy: nil,
            agent: ProposalAgent(id: agent, name: agent, owner: NamedRef(id: "o", name: "o")))
    }

    func testOnlyChangesShownInFullCanBeDecidedFromACompactSurface() {
        XCTAssertTrue(proposal().fitsCompactReview)
        XCTAssertFalse(proposal(kind: "doc.replace").fitsCompactReview)
        XCTAssertFalse(proposal(secrets: ["an API key"]).fitsCompactReview)
        XCTAssertFalse(proposal(content: String(repeating: "x", count: 181)).fitsCompactReview)
        XCTAssertFalse(proposal(content: "1\n2\n3\n4").fitsCompactReview)
    }

    func testConflictsNeedTwoAgents() {
        XCTAssertTrue(detectConflicts([proposal(id: "1"), proposal(id: "2")]).isEmpty)
        XCTAssertEqual(detectConflicts([proposal(id: "1"), proposal(id: "2", agent: "b")]).count, 1)
    }

    func testADecisionIsCreditedToThePersonWhoMadeIt() {
        func event(_ type: String) -> WamEvent {
            WamEvent(id: "e", seq: 1, type: type, payload: ["decidedBy": .string("Omar")], createdAt: "",
                     actor: EventActor(kind: "agent", id: "a", name: "Claude", ownerId: "u"))
        }
        XCTAssertEqual(event("proposal.approved").actorName, "Omar")
        XCTAssertFalse(event("proposal.approved").isByAgent)
        XCTAssertEqual(event("proposal.created").actorName, "Claude")
    }

    /// The shape GET /api/workspaces/:id sends, with fields this app doesn't know.
    func testDecodesTheServersWorkspace() throws {
        let json = #"""
        {"id":"w","name":"n","goal":"","plan":"","repoUrl":"","baseBranch":"main",
         "members":[{"id":"u","name":"U","email":"u@x.dev","role":"viewer","codeHue":null}],
         "agents":[{"id":"a","name":"A","ownerId":"u","scopes":["read"],"trust":"gated",
                    "control":{"state":"running","acknowledged":true},"tokenPrefix":"wam_abcd","lastSeenAt":null}]}
        """#
        let detail = try JSONDecoder().decode(WorkspaceDetail.self, from: Data(json.utf8))
        XCTAssertEqual(detail.agents.first?.tokenPrefix, "wam_abcd")
        XCTAssertEqual(detail.members.first?.role, "viewer")
    }
}
