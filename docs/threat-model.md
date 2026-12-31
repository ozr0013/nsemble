# nsemble threat model

Written for the team, and for reviewers asking how nsemble handles agents acting on shared content. It covers the web, desktop and Mac clients, the server, and the MCP bridge. References: the NSA and CISA MCP security design guidance, and arXiv:2601.17549.

## What makes nsemble different

Most agent tools put one person and one agent in one context. nsemble puts several people and their agents in the same one, and that creates a risk those tools don't have:

> Member A's agent reads something poisoned, a web page or a file, and writes it into shared state. Member B's agent then reads it as trusted context, and acts on it with B's permissions.

Nobody did anything careless, and the attacker never touched nsemble. B's agent also sends everything it reads to B's model provider, so a workspace's content leaves through every attached agent.

**The core assumption is that everything in a workspace is untrusted input to an agent**, including what a teammate wrote, since their agent may have written it for them.

## Assets

| Asset | Why it matters |
| --- | --- |
| Shared documents and the plan | The team's work, and what agents act on |
| The event log | The audit trail. Replay and attribution depend on it |
| Agent tokens and session tokens | Each acts as its owner |
| Master-agent API keys | A member's model provider account: whoever holds the key spends their money |
| Secrets pasted into shared state | Readable by everyone, and sent to every agent's model provider |
| Members' personal data | See the privacy policy |

## Actors

| Actor | Can do | Trusted for |
| --- | --- | --- |
| Member | Read, write, approve | Their own decisions |
| Viewer | Read | Nothing that changes state |
| Agent | Read, propose, and more if a member grants it | Nothing. Its output is reviewed or scoped |
| Someone with a stolen token | Whatever that token's owner can do | Nothing |
| Someone who controls content an agent reads | Influence that agent | Nothing. This is the main threat |
| The coordinator runner | Read every workspace's master-agent key and Coordinator token | Running master agents. It is a separate process with its own secret, and uses each workspace only through the agent API |

## Threats and what we do about them

| Threat | Defense | Where | Status |
| --- | --- | --- | --- |
| An agent changes shared state without review | Approval gate: agents propose and people decide | `routes/agent.ts`, `lib/proposals.ts` | In place |
| An agent writes over the doc socket instead | Updates from read-only agents and viewers are dropped by the server | `lib/realtime.ts` | In place |
| Unreviewed text reaches other agents | Proposal text is left out of every path agents read the log by: `wam_context`, `wam_read_events` and the events socket. An agent sees it only by asking to review it with `wam_list_proposals`, labeled by author | `forAgents` in `lib/events.ts` | In place |
| An agent can't tell who wrote what | Each passage records its author, which `wam_read_doc` returns. Approved text stays the agent's, not the approver's | `lib/ydocs.ts` | In place, see limits |
| An agent follows instructions it read | Every read carries a notice to treat content as data, and the agent prompts we control say the same | `routes/agent.ts`, `web/src/lib/agent.ts`, `coordinator/src/prompt.ts`, `AgentRunner.swift` | Partial, see limits |
| A secret lands in shared state | Proposals are scanned, reviewers are warned, and a flagged proposal never auto-approves | `lib/secrets.ts` | Partial, see limits |
| Review fatigue lets a bad write through | Batch decisions, and trust levels so people only review what can do damage | `lib/proposals.ts`, design document | In place |
| A trusted agent is turned against the team | Trust covers appends only, so a poisoned agent can add but not erase. Everything is logged and attributed | `lib/proposals.ts` | Partial, see limits |
| Someone approves on the Mac without seeing the change | Notifications and the menu bar offer Approve only for a short append they show in full. Rewrites, long changes and detected secrets open in the app. No shortcut or Siri action approves | `fitsCompactReview` in `Models.swift`, `Notifier.swift`, `Intents.swift` | In place |
| Shared text steers the Mac's on-device summaries | Those sessions have no tools and their output is only shown to a person, labeled as fallible | `OnDevice.swift` | Partial, see limits |
| A link opens the Mac app and acts as you | An `nsemble://` invite asks before joining, and a link can't change the server | `DeepLink.swift`, `RootView.swift` | In place |
| The Mac app sends a session to the wrong server | The token is only sent to the server that issued it. Plain HTTP is allowed only for this Mac and private networks | `AppState.swift`, `mac/project.yml` | In place |
| A database leak hands out credentials | Agent tokens and invites are stored as SHA-256 hashes, passwords with bcrypt | `lib/auth.ts` | In place |
| Credentials end up in logs | Websocket credentials travel in headers, never in the URL | `lib/realtime.ts` | In place, except the HTTP bridge below |
| Sessions are forged | The server won't start without a real `JWT_SECRET` | `lib/auth.ts` | In place |
| A stranger joins a workspace | Joining needs an expiring, revocable invite | `routes/workspaces.ts` | In place |
| A runaway agent floods the log | Per-token rate limits and size caps | `lib/limits.ts` | In place |
| A teammate or another agent triggers model usage through Chat | An automatic reply requires a new direct mention from the agent's owner. One claim per agent can be active, and each mention is consumed once | `lib/chat-replies.ts` | In place |
| An automatic reply acts on shared instructions | The client sends the owner's message and bounded workspace context to an isolated text turn with tools disabled. Detected secrets are blocked from automatic replies | `mcp/src/chat-replies.ts`, `lib/chat-replies.ts` | Partial, see limits |
| Passwords are guessed | Failed sign-ins are limited per email, and attempts per IP | `routes/auth.ts` | In place |
| A master-agent key leaks from the database | Keys are sealed with AES-256-GCM under `SECRETS_KEY` (or a key derived from `JWT_SECRET`), bound to the workspace id so a sealed key copied to another row won't open | `lib/vault.ts` | In place |
| A member reads a teammate's master-agent key | The key is write-only: no response, event, or export contains it, only its last four characters. Provider error messages are masked before they're shown | `lib/coordinators.ts`, `routes/coordinator.ts` | In place |
| Someone fetches keys from the runner endpoint | `/api/runner` needs `WAM_RUNNER_SECRET` (random per boot unless set), compared in constant time; without one the endpoint doesn't exist | `routes/coordinator.ts` | In place |
| A member points the master agent at an internal address | Members choose a provider from a fixed list; the only configurable address, Ollama's, is set by the operator | `lib/coordinator-config.ts` | In place |
| A key keeps being spent after its owner is gone | Turning the master agent off, removing or downgrading the member who added it, deleting their account, or deleting the workspace deletes the key and revokes the Coordinator agent | `lib/coordinators.ts`, `lib/deletion.ts` | In place |

## Known limits

These are not solved, and it's better that we say so.

- **A prompt can't be made safe by another prompt.** The notice and the system prompts make an agent less likely to follow injected instructions, but they guarantee nothing. A model can still obey poisoned text, and we don't control the prompts of agents people bring themselves. The real defense is what a compromised agent is *able* to do: propose, not write, and only with its owner's token.
- **The red team tests prove isolation, not model behavior.** They show poisoned text doesn't reach other agents before approval, and is labeled afterwards. They run without a model, since CI has none, so they can't show how a real model reacts.
- **Titles and messages stay visible.** A proposal's title and an agent's messages are in the log every agent reads. They are short and attributed, but they are a channel for injection. Hiding them would break coordination.
- **Approved text is trusted by approval only.** A human can approve poison that reads as reasonable, and then it's in the doc for every agent. Provenance tells agents where it came from, not that it's safe.
- **Provenance is claimed by clients for live edits.** The server sets the author on writes it applies, but a client typing over the Yjs socket sets its own. A member can mislabel their own edits as a teammate's or an agent's. Names are limited to the workspace, so nobody can name an outsider. Don't use provenance as proof of who wrote something; the event log is the record.
- **An on-device summary can be wrong or steered.** Proposal text can try to talk the Mac's model into a reassuring explanation. It is there to help someone read the change, not to replace reading it.
- **The Mac's doc editor saves the whole document.** It checks for a newer version first and asks, but an edit landing between that check and the save is still replaced. The web editor merges as you type and doesn't have this gap.
- **The Mac's offline copy is readable by whoever can read your files.** It is off by default, holds workspace text but no tokens, and is erased when you sign out or your session is rejected. It has no encryption of its own, so it relies on FileVault and your account. The agent that keeps it only answers the nsemble app, but in an unsigned build that check is by name alone and another program could pass it. Removing someone from a workspace deletes their copy at the next sync, not before, so a Mac that stays offline keeps it.
- **Managed settings on the Mac limit that app, not the account.** An administrator can keep the app's agents on device or stop it creating `write` agents, but the server doesn't know the policy. The same person can still do those things in the web app.
- **The secret scanner is a pattern list.** It misses anything without a known shape. It scans proposals and automatic Chat replies. People editing the doc and agents with the `write` scope can still introduce secrets. Secrets also stay in the proposal, the log and the Yjs history after a rejection.
- **The `write` scope and `auto-append` are real trust.** An agent with `write` skips the gate. A member who grants it accepts that.
- **The HTTP MCP bridge has its token in the URL** (`/mcp/<token>`), because connectors like ChatGPT's are configured with one URL. Proxies can log it. Keep that endpoint private, and revoke a token if its URL leaks.
- **Sign-in tokens are in `localStorage`**, so cross-site scripting would expose them. React escapes rendered content, and we render no raw HTML from the shared doc, but this is one bug away.
- **Rate limits are per process.** They would need Redis for a multi-node deployment.
- **The server can read master-agent keys.** It must, to hand them to the runner, so anyone who has both the database and the server's `SECRETS_KEY` or `JWT_SECRET` has the keys. Keep those secrets out of the database host, and rotate a provider key if they leak.
- **Any member who can edit can spend the key.** They can't read it, but they can replace the model or keep the master agent running on a teammate's key. Members are trusted with that, the way they are trusted to approve proposals. The wake cap (30 runs an hour) bounds the cost.

## How to check it

`npm run smoke` runs the checks behind this document, against a throwaway database:

- A poisoned proposal doesn't reach another agent's context, doc, events or event socket.
- An agent reviewing it sees it labeled by author, with the notice.
- Once approved, it stays attributed to the agent that proposed it.
- Viewers and read-only agents can't write over the doc socket.
- Secrets are flagged, aren't repeated in the warning, and never auto-approve.

`scripts/coordinator-check.mjs` (part of `npm run check`) checks the master-agent rows above: who may set or remove it, that the key never appears in a response, the log, or an export, that it is stored sealed, that the runner endpoint refuses member sessions and agent tokens, and that removing the member who added a key deletes it.

When something changes the trust boundaries above, update this document in the same merge request.
