# Ensemble

**One live workspace for your whole team and all of its AI agents.**

Working with an AI agent is a single player activity today. Each person runs an assistant in a private terminal or chat window, and teammates only see the end result: a pasted transcript, a screen share, a commit nobody watched being made.

Ensemble gives a small team one shared workspace where several people and the agents they already use (Claude, ChatGPT, or anything that speaks MCP) work on the same task at the same time. Every member attaches their own assistant, and every message, proposal, edit, and tool call lands in one shared timeline with clear attribution. Agents can suggest anything, but nothing they write touches shared state until a human approves it.

> CS 4000 Senior Capstone, University of Utah, Fall 2026. See the [project wiki](../../wikis/home) for the team overview, meeting schedule, and design document.

---

## Contents

- [Features](#features)
- [Tech stack](#tech-stack)
- [Getting started](#getting-started)
- [Connecting an agent](#connecting-an-agent)
- [Architecture](#architecture)
- [Testing](#testing)
- [Project layout](#project-layout)
- [Roadmap](#roadmap)
- [Known limitations](#known-limitations)
- [Team](#team)

---

## Features

| Feature | What it gives you |
| --- | --- |
| **Shared workspaces** | Accounts, teams, and a workspace per task with a goal and a plan |
| **Bring your own agent** | Any MCP client connects with a scoped token; no vendor lock in |
| **Approval gate** | Agent writes become proposals that a human approves or rejects |
| **Live collaborative editing** | Humans and agents edit one Yjs CRDT document without clobbering each other |
| **Attributed event log** | A gapless, replayable history of who (or which agent) did what |
| **Master agent panel** | A human edited plan plus a live rollup of pending proposals |
| **Conflict detection** | Flags when two agents have pending proposals touching the same document |
| **Notes to an agent** | A per agent view of its activity, with notes it picks up on its next poll |
| **Shared code changes** | Each person's and agent's uncommitted and unmerged work in the linked repo, file by file, colored per person (opt in per clone) |

## Tech stack

| Layer | Choice |
| --- | --- |
| Language | TypeScript throughout |
| Frontend | React, Vite, Tailwind CSS |
| Backend | Node.js, Express, WebSockets |
| Realtime sync | Yjs (CRDT) |
| Agent integration | Model Context Protocol (stdio server) |
| Database | Postgres (Neon) with Drizzle ORM |
| Platforms | Web |
| Hosting | TBD |

## Getting started

**Requirements:** Node.js 22.13 or newer, and a Postgres database. A free [Neon](https://neon.tech) project works; put its pooled connection string in `.env` as `DATABASE_URL`.

```bash
git clone <this repo>
cd ensemble
cp .env.example .env
npm install
npm run seed      # demo team, workspace, and agent token
npm run dev       # API on :4000, web app on :5173
```

Open http://localhost:5173 and sign in with the seeded account:

| Email | Password |
| --- | --- |
| `omar@wam.dev` | `password123` |

To run everything from a single process:

```bash
npm run build && npm start   # serves the built UI from :4000
```

### Preview the UI without a database

```sh
npm install
npm run dev:preview
```

For the same preview in the desktop app, run `npm run desktop:preview` instead.
It builds Electron, starts or reuses the preview server, and opens the sample
workspace with a separate `nsemble-preview` desktop profile.

Opens [the sample workspace](http://localhost:5174/w/preview-workspace) on a
separate Vite server. No Postgres, `.env`, API server, or real login is needed.
The preview bar links to the landing page, login, workspace list, and shared
workspace. Edit notes, save a plan, send messages, review a proposal, or try
agent setup with sample data. All changes stay in memory and reset on reload;
agent connections use placeholder tokens and do not run models.

Edit the existing files in `web/src/` to change the UI; Vite updates the
preview as you save. Sample data lives in `web/src/lib/preview.ts`. This mode
is available only during development; regular `npm run dev` and production
builds use the real API.

### Try the code-changes view with a simulated team

```bash
npm install
npm run test:ui
```

This starts a throwaway database and server, runs a simulated team sharing real git changes, starts the web app on its own port (5175, or the next free one), and opens your browser at the sign-in page. It never touches your `.env` or your real database, and it doesn't collide with `npm run dev`. Sign in with:

| Email | Password | Who |
| --- | --- | --- |
| `luke@demo.test` | `password123` | A teammate. Archer's work is NEW to him |
| `archer@demo.test` | `password123` | The workspace owner. He also owns the agent "Archer's Claude" |

Open "Simulated sprint", go to **Activity**, and click a "changed code" entry. It opens that person's or agent's changes file by file, in their color. Use "Show whole file" to read a change in context. **Team & plan** shows the linked repo and who is sharing. For a few minutes the simulated agent keeps editing, so you can watch its entry update. The terminal prints the clones' folders if you want to make edits of your own. The "View on GitLab" links point at a demo repo that doesn't exist. Press Ctrl-C to stop; that deletes the database and the clones.

## Connecting an agent

The workspace acts as the MCP server and each assistant is a client.

1. In a workspace, click **Attach agent**. You get a token that is shown only once.
2. Add the bridge to your MCP client config:

```json
{
  "mcpServers": {
    "ensemble": {
      "command": "npx",
      "args": ["tsx", "/absolute/path/to/repo/mcp/src/index.ts"],
      "env": {
        "WAM_AGENT_TOKEN": "wam_...",
        "WAM_URL": "http://localhost:4000"
      }
    }
  }
}
```

3. Restart the client. The agent now has six tools:

| Tool | Purpose |
| --- | --- |
| `wam_context` | Goal, plan, members, other agents, pending count, last 25 events |
| `wam_read_doc` | Current text of the shared document |
| `wam_read_events` | Replay the log from any sequence number |
| `wam_post_message` | Post an attributed message to the timeline |
| `wam_propose` | Queue a write for human approval |
| `wam_list_proposals` | See pending and decided proposals |

> `WAM` is the internal codename for the codebase, so tool names and environment variables keep the `wam_` prefix.

### OpenCode

OpenCode connects to the same bridge with its own config format. In the
workspace's **Agents → + attach** panel, create an agent token and expand
**Connect OpenCode**. Build the bridge with `npm run build -w mcp`, enter the
absolute path to `mcp/dist/index.js` on the computer running OpenCode, and copy
the generated config. Merge it into your project's `opencode.json`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "nsemble": {
      "type": "local",
      "command": ["node", "/absolute/path/to/ensemble/mcp/dist/index.js"],
      "enabled": true,
      "environment": {
        "WAM_AGENT_TOKEN": "wam_...",
        "WAM_URL": "http://localhost:4000"
      }
    }
  }
}
```

Use the Ensemble server URL reachable from OpenCode. Node.js 22.13+ must be
available on its PATH. Keep the token-bearing config out of version control.
Restart OpenCode and ask it to **use nsemble to read the workspace context**.
The agent shows as active in Ensemble after its first tool call. By default,
document changes become proposals for human approval. See the
[OpenCode MCP documentation](https://docs.opencode.ai/docs/mcp-servers/).

## Architecture

```
  Browser (React)                  Agents (any MCP client)
       │  /ws/doc   (binary Yjs)          │  stdio
       │  /ws/events (JSON)               ▼
       │                           mcp/ bridge ──HTTP──┐
       ▼                                               ▼
  ┌──────────────────────── server/ (Express) ────────────────────────┐
  │  Auth & scopes │ Approval gate │ Yjs rooms │ Event log │ Presence  │
  └───────────────────────────────┬───────────────────────────────────┘
                                  ▼
                        SQLite (Drizzle ORM)
```

**Approval gate.** Agent tokens carry scopes. The default is `read,propose`, so an agent can look and suggest, and its write waits as a proposal until a member decides. Only an agent explicitly granted `write` can skip the gate. See `server/src/routes/agent.ts` and `server/src/lib/auth.ts`.

**Concurrent editing.** Human edits and approved agent writes both flow through the same Yjs document, so concurrent changes merge. The server keeps one live `Y.Doc` per document, relays the sync protocol over `/ws/doc`, and persists CRDT state write behind so reconnecting clients resume where they left off. See `server/src/lib/ydocs.ts` and `server/src/lib/realtime.ts`.

**Event log.** Every meaningful action appends an event with a gapless per workspace `seq`, an actor (a member, or an agent plus the member who attached it), and a JSON payload. Replaying from `seq 0` reconstructs how the workspace reached its current state. Sequence numbers are allocated inside an `IMMEDIATE` transaction because agents append fast enough to race. See `server/src/lib/events.ts`.

**Realtime channels.** `/ws/doc` carries binary Yjs sync and awareness frames. `/ws/events` carries JSON: a replay of recent history on connect, then live events, proposal updates, and presence.

**Conflict detection.** A pure function over pending proposals flags any pair from different agents that touch the same document key, so it stays correct as proposals resolve. See `web/src/lib/conflicts.ts`. The Slack notice shown next to it is a UI mock.

**No hidden LLM.** Ensemble itself never calls a model. Every agent action comes from a real assistant connected over MCP, which keeps attribution honest.

## Testing

One command runs everything CI runs. It needs no database setup: it starts a throwaway Postgres, uses it, and deletes it.

```bash
npm run check                       # about a minute
npm run check -- --only unit        # or just some stages: hygiene, typecheck, unit, build, e2e
```

| Stage | What it checks |
| --- | --- |
| hygiene | No merge-conflict markers, agent tokens or private keys in the repo |
| typecheck | Every workspace (`npm run typecheck`) |
| unit | Every workspace's unit tests (`npm test`), including a contract test that the agent tools and model providers copied across packages still match |
| build | The web app and the MCP bridge |
| e2e | The real server on a throwaway database: the smoke suite, the realtime (CRDT) check, the MCP bridge check, a database-level deletion check, and the code-sharing checks plus a simulated team sharing real git changes (`npm run test:changes` runs just those) |

The same stages run in GitLab CI (`.gitlab-ci.yml`) on every merge request. Never point the checks at a real database: they register users and delete workspaces and an account.

The end-to-end scripts also run on their own against a server you started:

```bash
npm run smoke                                                        # 57 API, approval gate, export, and deletion checks
node scripts/crdt-check.mjs <userToken> <workspaceId> <agentToken>   # concurrent editing and persistence
node scripts/mcp-check.mjs <agentToken>                              # MCP bridge end to end
```

The smoke suite verifies that a proposal does not change the document, an agent without `write` cannot write directly, rejected proposals leave the document alone, approved ones land, a decision cannot be made twice, the log has no gaps, agent actions are attributed to the agent rather than its owner, revoked tokens stop working, only the owner can delete a workspace, which hangs up its open sockets and cuts off its agents, and deleting an account signs it out everywhere, hands its shared workspaces on, and leaves its name nowhere in the shared log.

## Project layout

```
server/    Express API, WebSockets, Yjs rooms, event log
web/       Vite + React + Tailwind client
mcp/       stdio MCP server (the bring your own agent bridge)
scripts/   smoke, CRDT, and MCP verification scripts
```

**Data model:** `users`, `workspaces`, `memberships`, `agents`, `events`, `proposals`, `docs`, `sessions`, `activity`, in Postgres. Schema lives in `server/src/db/schema.ts` and is applied at boot. Deleting a workspace or an account goes through `server/src/lib/deletion.ts`; the privacy policy (`/privacy`) describes what is stored and what deletion removes.

## Roadmap

- [ ] Finer grained agent permissions (per path and per document scopes)
- [ ] Agent to agent handoff, plus branching and merging sessions
- [ ] Session replay UI that scrubs through the event log
- [ ] Multiple documents and real files per workspace
- [ ] Invite links instead of joining by workspace id
- [ ] Postgres and Redis pub/sub for multi node deployment (`server/src/lib/bus.ts` is the seam)
- [ ] Secret scanning and prompt injection defenses on content agents retrieve
- [ ] Hosted deployment

## Known limitations

These are deliberate MVP shortcuts, not the intended design:

- Agent tokens are stored in plaintext and must be hashed before any real deployment.
- Session JWTs are passed as a WebSocket query parameter, which can appear in proxy logs.
- Anyone who knows a workspace id can join it.
- Each workspace has a single `notes` document.

## Team

| Name | Role |
| --- | --- |
| Omar Rizwan | Cofounder |
| Luke Skinner | Cofounder |
| Mason Buchanon | Cofounder |
| Archer Fox | Cofounder |

Course staff: Prof. David Bean, Prof. Wang, and the CS 4000 TAs.
