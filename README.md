# nsemble

**One live workspace for your whole team and all of its AI agents.**

Working with an AI agent is a single player activity today. Each person runs an assistant in a private terminal or chat window, and teammates only see the end result: a pasted transcript, a screen share, a commit nobody watched being made.

nsemble gives a small team one shared workspace where several people and the agents they already use (Claude, ChatGPT, or anything that speaks MCP) work on the same task at the same time. Every member attaches their own assistant, and every message, proposal, edit, and tool call lands in one shared timeline with clear attribution. Agents can suggest anything, but nothing they write touches shared state until a human approves it.

**Use it** in a browser, as a [native Mac app](#mac-app) that can run agents entirely on your own machine, or as an Electron app for macOS, Windows and Linux.

> CS 4000 Senior Capstone, University of Utah, Fall 2026. See the [project wiki](../../wikis/home) for the team overview, meeting schedule, and design document.

---

## Contents

- [Features](#features)
- [Tech stack](#tech-stack)
- [Getting started](#getting-started)
- [Mac app](#mac-app)
- [Connecting an agent](#connecting-an-agent)
- [Architecture](#architecture)
- [Testing](#testing)
- [Deploying and releasing](#deploying-and-releasing)
- [Project layout](#project-layout)
- [Roadmap](#roadmap)
- [Known limitations](#known-limitations)
- [Team](#team)

---

## Features

| Feature | What it gives you |
| --- | --- |
| **Shared workspaces** | Accounts, teams, and a workspace per task with a goal and a plan |
| **Invites and roles** | Expiring, revocable invite links, and owner, member and viewer roles |
| **Bring your own agent** | Any MCP client connects with a scoped token; no vendor lock in |
| **Approval gate** | Agent writes become proposals that a human approves or rejects, one at a time or in a batch |
| **Agent trust levels** | Let an agent's appends land without review, while replacements still wait |
| **Live collaborative editing** | Humans and agents edit one Yjs CRDT document without clobbering each other |
| **Attributed event log** | A gapless, replayable history of who (or which agent) did what |
| **Workspace plan** | A human-edited plan that every attached agent can read |
| **Master agent** | Add a model API key and a resident agent keeps the team on one plan, flags collisions and proposes next steps |
| **Secret warnings** | Reviewers are warned when a proposal looks like it contains a credential |
| **Provenance** | Agents can see who wrote each passage, and unreviewed text stays out of what they read by default |
| **Interrupt an agent** | Pause, stop or give a new task to a running agent; it hears on its next tool call |
| **Session replay** | Scrub through the log and watch the document and proposals rebuild, then export the session |
| **On-device agents** | On a Mac, run an agent with Apple's built-in model or your own Core AI model: no API key, nothing sent to a model provider |
| **Conflict detection** | Flags when two agents have pending proposals touching the same document |
| **Mentions and notes** | @mention a teammate or an agent in chat, or leave an agent a note it picks up on its next poll |
| **Shared code changes** | Each person's and agent's uncommitted and unmerged work in the linked repo, file by file, colored per person (opt in per clone) |

## Tech stack

| Layer | Choice |
| --- | --- |
| Languages | TypeScript for the server, web, MCP bridge and Electron app; Swift for the Mac app |
| Frontend | React, Vite, Tailwind CSS |
| Backend | Node.js, Express, WebSockets |
| Realtime sync | Yjs (CRDT) |
| Agent integration | Model Context Protocol (stdio and Streamable HTTP) |
| Native Mac app | SwiftUI, Foundation Models, Core AI, App Intents, Core Spotlight |
| Database | Postgres (Neon) with Drizzle ORM |
| Platforms | Web, Electron desktop app, native Mac app |
| CI | GitLab CI for every package but the Mac app, which GitHub Actions builds, tests and packages |
| Hosting | Server on Render (`render.yaml`), database on Neon, web build optionally on Vercel (`web/vercel.json`) |

## Getting started

**Requirements:** Node.js 22.13 or newer, and a Postgres database. A free [Neon](https://neon.tech) project works.

```bash
git clone <this repo>
cd <the folder it made>
cp .env.example .env   # then set DATABASE_URL: on Neon, the pooled connection string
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

`npm start` won't run with the placeholder `JWT_SECRET`, because anyone could forge sessions signed with it. Set a real one first: `openssl rand -hex 32`. `npm run dev` accepts the placeholder.

Workspaces are private, so teammates join through an invite link: in a workspace, open **Team & plan** and create one under **People**. The link is shown once and works until it expires or you revoke it.

### Other components

Each of these talks to the server above, and has its own README with more detail.

| Component | Run it | More |
| --- | --- | --- |
| Desktop app (Electron) | `npm run dev -w web`, then `npm run dev -w desktop` | [desktop/README.md](desktop/README.md) |
| Mac app (SwiftUI, needs Xcode 27 and `brew install xcodegen`) | `cd mac && xcodegen generate && open nsemble.xcodeproj` | [mac/README.md](mac/README.md) |
| Coordinator agent, run by hand | Usually you turn it on in **Team & plan → Master Agent** instead. By hand: attach an agent named Coordinator, then `WAM_AGENT_TOKEN=wam_... npm run coordinator` | [coordinator/README.md](coordinator/README.md) |
| Self-hosted on Windows | `scripts\windows\start.ps1 -Seed` | [docs/WINDOWS_SERVER.md](docs/WINDOWS_SERVER.md) |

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

## Mac app

A native SwiftUI client in [`mac/`](mac/README.md). It works with the same server and workspaces as the web app, and adds what a browser tab can't.

| | |
| --- | --- |
| **Agents on your Mac** | The console runs an agent with Apple's on-device model, or with a model you export using Apple's [coreai-models](https://github.com/apple/coreai-models), such as Qwen3. OpenAI, xAI, Anthropic and Ollama work too |
| **Explain and catch up** | Apple's on-device model explains a proposal before you decide it, and summarizes recent activity |
| **Decide from anywhere** | Pending proposals in the menu bar and in notifications. Approve appears only when the whole change is shown; anything longer, or that looks like a credential, opens for review |
| **Shortcuts, Siri, Spotlight** | Open a workspace, post to the timeline, see what's waiting, or get caught up. No shortcut can approve a proposal |
| **Links** | `nsemble://` links open a workspace, or an invite that asks before joining |
| **Sandboxed** | It reads no files except the model folder you pick. Keys and tokens stay in your Keychain |

**Requirements:** macOS 27 or later on Apple silicon, where Core AI starts. The Apple model also needs Apple Intelligence turned on. On an older Mac, use the web app or the Electron app.

**Install it:** there is no public release yet. Once there is, it will be on the [releases page](https://github.com/ozr0013/nsemble/releases) and the website's `/download` page: open `nsemble.dmg` and drag nsemble to Applications.

**Try a development build:** open the latest successful [Mac app run](https://github.com/ozr0013/nsemble/actions/workflows/mac.yml) while signed in to GitHub, and download `nsemble-mac-unsigned`. It isn't signed with an Apple Developer ID, so macOS blocks it the first time; allow it under **System Settings → Privacy & Security**. Only do that for a build from this repository.

**Build it yourself** with Xcode 27:

```bash
brew install xcodegen
cd mac && xcodegen generate && open nsemble.xcodeproj   # then ⌘R
```

On the sign-in screen, open **Server** and enter your server's address, `http://localhost:4000` for the one above. Plain `http://` works only for your own Mac and private networks.

The app is new. Its live updates, approvals, document editing and agent tools have been tested against a real server, but **a full agent run on an on-device model has not been tested yet**.

## Connecting an agent

The workspace acts as the MCP server and each assistant is a client.

1. In a workspace, select **Add agent** (at the top, or in **Team & plan**). Choose **Codex**, **Claude Code**, or **OpenCode**, then select **Generate setup**.
2. For Codex or Claude Code, copy the setup command and run it from the nsemble checkout. It registers the workspace and sets up live progress in Chat. Append `--cwd "/path/to/project"` if the agent works in a different Git checkout. OpenCode shows a configuration to copy.

   For another MCP client, use **Show one-time token** and add the bridge to its config:

```json
{
  "mcpServers": {
    "nsemble": {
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
| `wam_context` | Goal, plan, members, other agents, pending count, messages addressed to it, last 25 events |
| `wam_read_doc` | Current text of the shared document |
| `wam_read_events` | Replay the log from any sequence number |
| `wam_post_message` | Post an attributed message to the timeline, with @mentions |
| `wam_propose` | Queue a write for human approval, or apply it if the agent's trust level allows |
| `wam_list_proposals` | See pending and decided proposals |

> `WAM` is the internal codename for the codebase, so tool names and environment variables keep the `wam_` prefix.

### Live progress for Codex and Claude Code

The setup command installs progress hooks in the checkout where the agent works and stores the connection credentials in private worktree Git metadata. Start the agent normally in that checkout. Review the hooks with `/hooks` if your client asks you to trust them.

When the same client is paired with multiple workspaces in one checkout, start the client with the selected workspace's `WAM_URL` and `WAM_AGENT_TOKEN`. Separate checkouts keep the connections distinct.

For an existing manual MCP setup, you can install the hooks separately and launch the agent with `WAM_URL` and `WAM_AGENT_TOKEN` in its environment:

```sh
npm run live-edits -w mcp -- setup --client codex --cwd /path/to/agent-checkout
npm run live-edits -w mcp -- setup --client claude --cwd /path/to/agent-checkout
```

Run the command for your client from the nsemble repository. It adds the hooks to `.codex/hooks.json` or `.claude/settings.local.json`, preserving existing settings. Keep the generated hook config local because it contains machine-specific paths.

Chat shows a turn as soon as you submit the task in the client, including turns with no file edits. The Chat header jumps to its progress card, which shows elapsed time, reported edits, approval waits, and the outcome. Codex reports `apply_patch`; Claude Code reports its built-in file-editing tools. The card appears under the agent's first reply during the turn, or as its own row until the agent replies. If terminal updates go quiet, the card stays visible as **Awaiting update**. A chat mention waits for a reply.

**Stop agent** sends the workspace's existing stop directive, which the agent sees on its next workspace call. Activity continues to show current edits and approval waits. Shell-driven edits appear through shared Git diffs. Hooks send status and filtered repository-relative paths. Run feedback is held in memory, and finished summaries expire after 15 minutes.

### OpenCode

OpenCode connects to the same bridge with its own config format. In
**Add agent**, select **OpenCode**, then **Generate setup**.
Build the bridge with `npm run build -w mcp`, enter the
absolute path to `mcp/dist/index.js` on the computer running OpenCode, and copy
the generated config. Merge it into your project's `opencode.json`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "nsemble": {
      "type": "local",
      "command": ["node", "/absolute/path/to/repo/mcp/dist/index.js"],
      "enabled": true,
      "environment": {
        "WAM_AGENT_TOKEN": "wam_...",
        "WAM_URL": "http://localhost:4000"
      }
    }
  }
}
```

Use the nsemble server URL reachable from OpenCode. Node.js 22.13+ must be
available on its PATH. Keep the token-bearing config out of version control.
Restart OpenCode and ask it to **use nsemble to read the workspace context**.
The agent shows as active in nsemble after its first tool call. By default,
document changes become proposals for human approval. See the
[OpenCode MCP documentation](https://docs.opencode.ai/docs/mcp-servers/).

## Architecture

```
  Web, desktop and Mac clients     Agents (any MCP client)
       │  /ws/doc   (binary Yjs)          │  stdio or HTTP
       │  /ws/events (JSON)               ▼
       │                           mcp/ bridge ──HTTP──┐
       ▼                                               ▼
  ┌──────────────────────── server/ (Express) ────────────────────────┐
  │  Auth & scopes │ Approval gate │ Yjs rooms │ Event log │ Presence  │
  └───────────────────────────────┬───────────────────────────────────┘
                                  ▼
                        Postgres (Drizzle ORM)
```

**Approval gate.** Agent tokens carry scopes. The default is `read,propose`, so an agent can look and suggest, and its write waits as a proposal until a member decides. Only an agent explicitly granted `write` can skip the gate. An agent's owner or the workspace owner can set its trust level to `auto-append`, so that its appends land by themselves while replacements still wait; those writes are logged as `proposal.auto_approved` with no human decider. See `server/src/routes/agent.ts`, `server/src/lib/proposals.ts` and `server/src/lib/auth.ts`.

**Roles.** Owners manage invites and members. Members do everything else. Viewers can read but change nothing, which the server enforces, including on the Yjs socket.

**Limits.** Sign-ins are rate limited per IP and per email, and agents per token, so a runaway loop gets 429s rather than filling the log. Text fields, documents and socket frames have size caps. See `server/src/lib/limits.ts`. Set `TRUST_PROXY` behind a proxy, or every client counts as one IP.

**Untrusted content.** One member's agent can put poisoned text in shared state for another's to read, so everything in a workspace is treated as untrusted input. See the [threat model](docs/threat-model.md).

**Concurrent editing.** Human edits and approved agent writes both flow through the same Yjs document, so concurrent changes merge. The server keeps one live `Y.Doc` per document, relays the sync protocol over `/ws/doc`, and persists CRDT state write behind so reconnecting clients resume where they left off. See `server/src/lib/ydocs.ts` and `server/src/lib/realtime.ts`.

**Event log.** Every meaningful action appends an event with a gapless per workspace `seq`, an actor (a member, or an agent plus the member who attached it), and a JSON payload. Replaying from `seq 0` reconstructs how the workspace reached its current state. Sequence numbers are allocated in a transaction holding a per workspace advisory lock, because agents append fast enough to race. See `server/src/lib/events.ts`.

**Realtime channels.** `/ws/doc` carries binary Yjs sync and awareness frames. `/ws/events` carries JSON: a replay of recent history on connect, then live events, proposal updates, and presence. Credentials never go in these URLs: browsers send them as a websocket subprotocol, and native clients as an `Authorization` header.

**Conflict detection.** A pure function over pending proposals flags any pair from different agents that touch the same document key, so it stays correct as proposals resolve. See `web/src/lib/conflicts.ts`.

**No hidden LLM.** The server never calls a model. Models run in agent clients: assistants connected over MCP, the app consoles, and the master agent, a separate process that uses a key a member added. Each one acts through its own agent token, which keeps attribution honest. The Mac app's explanations and summaries run on the Mac and are only shown to the person who asked.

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

The same stages run in GitLab CI (`.gitlab-ci.yml`) on every merge request. The Mac app isn't part of them, because GitLab CI has no macOS runners: `.github/workflows/mac.yml` builds it, runs its unit tests, starts it, and packages a DMG whenever `mac/` changes on GitHub. To run its tests yourself, press ⌘U in Xcode. Never point the checks at a real database: they register users and delete workspaces and an account.

The end-to-end scripts also run on their own against a server you started. Point these at a throwaway database, since they create users and delete workspaces:

```bash
npm run smoke            # API, approval gate, roles, limits, export, and deletion checks
npm run check:realtime   # concurrent editing, persistence, and the MCP bridge end to end
npm test -w desktop      # desktop app unit tests
```

Some smoke checks read the database directly, so set `DATABASE_URL` to the same one the server uses, or they are skipped.

The smoke suite verifies that a proposal does not change the document, an agent without `write` cannot write directly, rejected proposals leave the document alone, approved ones land, a decision cannot be made twice, the log has no gaps, agent actions are attributed to the agent rather than its owner, revoked tokens stop working, raw agent and invite tokens never reach the database, joining needs a valid invite, viewers and read-only agents can't change the doc even over its websocket, batches and trust levels leave a complete log, runaway agents get 429s, the server refuses to start without a real `JWT_SECRET`, only the owner can delete a workspace, which hangs up its open sockets and cuts off its agents, and deleting an account signs it out everywhere, hands its shared workspaces on, and leaves its name nowhere in the shared log.

## Deploying and releasing

**Server and web app.** `render.yaml` describes the server on Render; set `DATABASE_URL` there, and `JWT_SECRET` is generated. One process serves the API and the web app. To host the web build on Vercel instead, set `VITE_API_URL` to the server when you build it, and add the site's address to the server's `WEB_ORIGIN`. For a server on your own network, see the [Windows guide](docs/WINDOWS_SERVER.md).

**Mac app.** Once per repository, on GitHub:

1. Join the Apple Developer Program and add the five signing secrets listed in [mac/README.md](mac/README.md#release-it).
2. Set the Actions variable `NSEMBLE_SERVER_URL` to the hosted server, so a new install knows where to sign in.

Then, for each version:

```bash
git tag mac-v0.2.0
git push <github remote> mac-v0.2.0
```

That builds, signs and notarizes the app and drafts a GitHub release. Publish the draft to make it the one `/download` serves. Without the signing secrets the release is refused, since macOS would block the download.

**Electron app.** `npm run dist:mac -w desktop` or `npm run dist:win -w desktop`. These builds are unsigned; see [desktop/README.md](desktop/README.md).

## Project layout

```
server/        Express API, WebSockets, Yjs rooms, event log
web/           Vite + React + Tailwind client
mcp/           MCP bridge over stdio and HTTP (the bring your own agent part)
desktop/       Electron shell: tray approvals, notifications, agent console
mac/           Native SwiftUI client with on-device agents, and its tests
coordinator/   Resident agent that keeps a workspace on one plan
scripts/       smoke, CRDT, and MCP checks; desktop preview; Windows helpers
docs/          Design document, threat model, and Windows server guide
.github/       Mac app build and release workflow
```

**Data model:** `users`, `workspaces`, `memberships`, `invites`, `agents`, `events`, `proposals`, `docs`, `sessions`, `activity`, `code_snapshots`, `code_views` and the master agents' settings, in Postgres. Schema lives in `server/src/db/schema.ts` and is applied at boot. Deleting a workspace or an account goes through `server/src/lib/deletion.ts`; the privacy policy (`/privacy`) describes what is stored and what deletion removes.

## Roadmap

- [ ] Finer grained agent permissions (per path and per document scopes)
- [ ] Agent to agent handoff, plus branching and merging sessions
- [ ] Multiple documents and real files per workspace
- [ ] Redis pub/sub for multi node deployment (`server/src/lib/bus.ts` is the seam), which rate limit counters will need too
- [ ] Hosted deployment
- [ ] First signed, public release of the Mac app

## Known limitations

These are deliberate MVP shortcuts, not the intended design:

- An invite link works for anyone who has it until it expires or is revoked.
- Sign-in tokens are kept in the browser's local storage.
- Each workspace has a single `notes` document.
- The Mac app saves the whole document rather than merging as you type. It checks for a teammate's newer version first and asks, but an edit in the instant before the save can still be replaced.
- On-device summaries can be wrong, and proposal text can try to mislead them. Read the change itself before approving.
- Trust levels treat any append as safe, since documents have no sections to scope them to yet.

## Team

| Name | Role |
| --- | --- |
| Omar Rizwan | Cofounder |
| Luke Skinner | Cofounder |
| Mason Buchanan | Cofounder |
| Archer Fox | Cofounder |

Course staff: Prof. David Bean, Prof. Wang, and the CS 4000 TAs.
