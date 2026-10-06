# WAM

**One workspace, many people, many agents.**

Working with an AI agent is a single-player activity today. Each person runs an assistant in a private terminal or chat window, and teammates see only the end result: a pasted transcript, a screen share, a commit nobody watched being produced. WAM gives a small team one live workspace where several people and the AI agents they already use work on the same task at the same time. Each member attaches their own assistant over MCP, and every proposal, edit, and tool call lands in one shared, attributed timeline.

This is the MVP: accounts, workspaces, real-time shared state, a bring-your-own-agent integration layer, an ordered event log with attribution, and an approval gate on every write.

---

## Quick start

```bash
cp .env.example .env
npm install
npm run seed      # creates a demo team, workspace, and agent token
npm run dev       # api on :4000, web on :5173
```

Open http://localhost:5173 and sign in as `omar@wam.dev` / `password123`.

For a single-process build:

```bash
npm run build && npm start   # serves the built UI from :4000
```

## Attach your own assistant

The workspace is the MCP server; assistants are the clients. Create an agent in the workspace UI ("Attach agent") and it hands you a token, once. Then point any MCP client at the bridge:

```json
{
  "mcpServers": {
    "wam": {
      "command": "npx",
      "args": ["tsx", "/absolute/path/to/WAM/mcp/src/index.ts"],
      "env": {
        "WAM_AGENT_TOKEN": "wam_...",
        "WAM_URL": "http://localhost:4000"
      }
    }
  }
}
```

The assistant then sees six tools:

| Tool | What it does |
| --- | --- |
| `wam_context` | Goal, members, other agents, pending count, last 25 events |
| `wam_read_doc` | Current shared document text |
| `wam_read_events` | Replay the log from a sequence number |
| `wam_post_message` | Say something in the shared timeline, attributed |
| `wam_propose` | Queue a write for human approval |
| `wam_list_proposals` | See what is pending and what was decided |

Nothing an assistant does writes to shared state. `wam_propose` queues; a human approves.

### From a URL instead of a process

ChatGPT connectors, hosted agents, and anything else that can only reach a URL
use the same bridge over MCP's Streamable HTTP transport:

```bash
WAM_URL=http://localhost:4000 MCP_PORT=4010 npm run http -w mcp
# connector URL:  https://<public host>/mcp/<agent token>
```

The agent token is the path, so one URL is one agent in one workspace, and
the token never leaves the bridge. Put the bridge behind HTTPS (a Cloudflare
tunnel is enough for a demo: `cloudflared tunnel --url http://localhost:4010`).
Clients that can send headers may use `Authorization: Bearer <token>` on `/mcp`.

## How it works

**Approval gate.** An agent token carries scopes. The default is `read,propose`: the agent can look and suggest, and its intended write sits in the workspace as a proposal until a member approves or rejects it. Only an agent a member explicitly granted `write` can skip the gate. `server/src/routes/agent.ts` and `server/src/lib/auth.ts`.

**Concurrent editing.** Humans edit at human speed, approved agent writes land at machine speed, and both go through the same Yjs CRDT document, so concurrent edits merge instead of clobbering. The server holds one live `Y.Doc` per workspace document, relays the Yjs sync protocol over `/ws/doc`, and persists the encoded CRDT state write-behind so a reconnecting client resumes rather than restarts. `server/src/lib/ydocs.ts`, `server/src/lib/realtime.ts`.

**Attributed, replayable log.** Every meaningful action appends one event with a gapless per-workspace `seq`, an actor (a member, or an agent plus the member who attached it), and a JSON payload. Because seq is gapless, any participant can reconstruct how the workspace reached its current state by replaying from 0. Sequence allocation happens inside an `IMMEDIATE` transaction rather than as a read-then-write, since agents append fast enough to race. `server/src/lib/events.ts`.

**Two channels.** `/ws/doc` carries binary Yjs sync and awareness frames. `/ws/events` carries JSON: a replay of the recent log on connect, then live events, proposal changes, and presence.

**Master agent panel.** Each workspace has a `plan` field next to its `goal` — a human-edited, multi-line breakdown of the session, editable from the dashboard and readable by attached agents via `wam_context`. Below it, "next steps" is a live rollup of pending proposals: not an AI guessing, just what's actually queued right now. `server/src/routes/workspaces.ts`, `web/src/components/MasterAgent.tsx`.

**Conflict detection.** When two different agents each have a pending proposal touching the same doc key, the dashboard flags it: approving one could silently invalidate the intent behind the other. Detection is a pure function over the same proposal data the approval gate already shows, so it stays correct as proposals resolve. `web/src/lib/conflicts.ts`. The Slack notice shown alongside it is a UI mock, not wired to a real webhook.

**Notes to an agent.** A per-agent panel filters the same event log down to one agent's messages and proposals, plus any note a member leaves it. It's explicitly not a live chat: a note sits until that agent's actual assistant next polls the workspace over MCP. (The resident coordinator is the exception that proves the rule: it is just another agent that polls continuously.) `web/src/components/AgentChannel.tsx`.

## Desktop app

[`desktop/`](desktop/README.md) wraps the web workspace in Electron for macOS,
Windows, and Linux: a tray with approvals, notifications when agents propose
or connect, and an agent console that runs OpenAI, xAI Grok, Anthropic Claude,
or a local Ollama model as an nsemble agent with read + propose.
`npm run start -w desktop`.

A native SwiftUI client with the same features lives in [`mac/`](mac/README.md);
the team has chosen Electron, so treat it as a reference.

## Resident coordinator

[`coordinator/`](coordinator/README.md) is a master agent that lives on the
server instead of in someone's terminal. It joins a workspace as an ordinary
agent (its own token, read + propose), wakes when anyone else acts, welcomes
agents as they connect, flags colliding proposals, and proposes the next step
when a phase is approved. Like every agent, it can only propose. It runs on a
model API, on Ollama on the server's GPU, or on Claude Code itself.
`WAM_AGENT_TOKEN=wam_... npm run coordinator`.

## Server on Windows

The server runs anywhere Node 22 runs. [`docs/WINDOWS_SERVER.md`](docs/WINDOWS_SERVER.md)
walks through a Windows machine on the LAN, including Ollama on its GPU for
local models, with `scripts/windows/start.ps1` and `firewall.ps1`.

## Layout

```
server/    Express API, websockets, Yjs rooms, event log      (TypeScript)
web/       Vite + React + Tailwind client                     (TypeScript)
mcp/       stdio MCP server — the bring-your-own-agent bridge  (TypeScript)
desktop/   Electron shell: tray, notifications, agent console  (TypeScript)
coordinator/ resident master agent that keeps a workspace on one plan (TypeScript)
mac/       native SwiftUI client (reference)                   (Swift)
scripts/   smoke, realtime/CRDT, and MCP verification; windows/ server scripts
docs/      running the server on Windows
```

## Data model

`users`, `workspaces`, `memberships`, `agents`, `events`, `proposals`, `docs`. Drizzle ORM over SQLite via Node's built-in `node:sqlite` driver, so there is no native build step. Table definitions are plain (text ids, ISO timestamps, no SQLite-only types) so the same Drizzle schema ports to Postgres by swapping the dialect in `server/src/db/index.ts`. Schema and DDL live in `server/src/db/schema.ts` and are applied at boot.

## Verifying it

With the server running:

```bash
npm run smoke                                          # API + approval gate, 29 checks
node scripts/crdt-check.mjs <userToken> <wsId> <agentToken>   # concurrent editing + persistence
node scripts/mcp-check.mjs <agentToken>                # the MCP bridge end to end
```

The smoke test proves the parts that matter: a proposal does not touch the document, an agent without the `write` scope cannot write directly, a rejected proposal leaves the document alone, an approved one lands, a decision cannot be made twice, the log is gapless, agent actions are attributed to the agent rather than to its owner, and a revoked token stops working.

## Where this goes next

Roughly in the order the capstone proposal sets out:

- Per-agent permission scoping beyond read/propose/write — path and document-level scopes.
- Agent-to-agent handoff, and branching a session then merging it back.
- Full session replay in the UI, scrubbing the event log.
- Multiple documents and real files per workspace, not one `notes` document.
- Invite links instead of joining by workspace id.
- Postgres and Redis pub/sub for multi-node deployment (`server/src/lib/bus.ts` is the seam).
- Secret scanning and prompt-injection defenses on content an agent retrieves, per the ethics section of the proposal.

## Security notes for the MVP

Agent tokens are shown once and stored in plaintext in the database; hash them before this leaves a laptop. Session JWTs are passed as a websocket query parameter, which is fine over TLS but shows up in proxy logs. Joining a workspace only requires knowing its id. All three are deliberate MVP shortcuts, not the intended design.

## Deploy

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/ozr0013/WAM)

`render.yaml` describes a single free web service that builds the UI, seeds the demo team on first boot, and serves API, websockets and the built frontend from one origin. Any host that runs Node 22 works the same way: `npm install && npm run build`, then `npm run seed && npm start`.
