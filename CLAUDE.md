# CLAUDE.md

nsemble: a shared, live workspace where a small team and the AI agents they already use (Claude Code, Codex, ChatGPT, anything that speaks MCP) work on one task together. Agents read and propose; humans approve. CS 4000 senior capstone, University of Utah, Fall 2026.

## Names

The product is **nsemble** (the README still says "Ensemble"). The codebase codename is **WAM**, and it is load-bearing: npm packages are `@wam/*`, agent tokens start with `wam_`, MCP tools are `wam_*`, env vars are `WAM_*`, the DB file is `wam.db`. Do not rename `wam_` identifiers. Connected agents and the MCP config depend on them.

## Commands

Node 22.13+ is required (`node:sqlite`). This is an npm workspaces monorepo, so run everything from the repo root.

```bash
npm install                 # all workspaces
npm run seed                # demo user omar@wam.dev / password123, a workspace, an agent token
npm run dev                 # server :4000 (tsx watch) + web :5173 (Vite, proxies /api and /ws)
npm run build && npm start  # single process: server also serves web/dist on :4000
npm run coordinator         # resident coordinator agent (needs WAM_AGENT_TOKEN, see coordinator/README.md)
npm run typecheck -w <server|web|mcp|coordinator|desktop>   # no root typecheck script
```

Tests are end-to-end scripts against a running server. There is no unit test runner.

```bash
npm run smoke                                                       # API + approval-gate checks
node scripts/crdt-check.mjs <userToken> <workspaceId> <agentToken>  # concurrent Yjs editing + persistence
node scripts/mcp-check.mjs <agentToken>                             # MCP bridge end to end
```

The Go CLI (`cli/`, its own module, Go 1.21+) is outside the npm workspaces. Run its commands from `cli/`:

```bash
go run ./cmd/nsemble-stub   # placeholder API on :4100 (or `npm run cli:stub` from the root)
go run ./cmd/nsemble        # interactive session (or `npm run cli`)
go test ./...               # contract, registry, and TUI tests; add -race on CI
go vet ./... && gofmt -l .
```

Windows: `scripts/windows/start.ps1 [-Build] [-Seed]` runs the server for LAN demos. `npm run dev -w desktop` uses POSIX `VAR=x cmd` syntax and fails in PowerShell. Set `$env:NSEMBLE_DEV_URL` first and run `npm run build -w desktop; npx electron desktop`.

## Layout

| Path | What it is |
| --- | --- |
| `server/` | Express API, WebSockets, Yjs rooms, event log, SQLite via Drizzle. The only process that touches the DB. |
| `web/` | Vite + React + Tailwind client. `pages/Workspace.tsx` is the main screen. |
| `mcp/` | The "bring your own agent" bridge. `tools.ts` defines the six `wam_*` tools; `index.ts` serves them over stdio and `http.ts` over Streamable HTTP (`/mcp/<token>`). |
| `coordinator/` | Long-running "master agent" that polls the event log and proposes plans. Engines: `api` (in-process MCP + `desktop/src/llm.ts`) or `claude-code` (`claude -p` with the stdio bridge). |
| `desktop/` | Electron shell around the web app: tray approvals, notifications, agent console. `llm.ts` is the multi-provider model client (OpenAI, xAI, Anthropic, Ollama). |
| `mac/` | Native SwiftUI Mac client (xcodegen `project.yml`). Talks to the same human and agent APIs as the web app. |
| `cli/` | Go + Cobra + Bubble Tea terminal client in the style of Claude Code: connect to a session, set up an agent, send prompts. A UI frontend over a placeholder API for now. See `cli/README.md`. |
| `scripts/` | Smoke, CRDT, and MCP check scripts; Windows helpers. |
| `docs/` | Design document (LaTeX) and `WINDOWS_SERVER.md`. |

## Architecture

Two APIs on one server:

- **Human API** `/api/auth`, `/api/workspaces/*`. Session JWT in the `wam_session` cookie or `Authorization: Bearer`. Gated by `requireUser` + `requireMember` (`server/src/lib/auth.ts`).
- **Agent API** `/api/agent/*`. Agent token as `Authorization: Bearer wam_...`, gated by `requireAgent` + `requireScope(read|propose|write)`. Every agent client (MCP bridge, coordinator, desktop console) goes through this surface and nothing else.

Realtime (`server/src/lib/realtime.ts`): `/ws/doc?workspace=&doc=&token=` carries binary Yjs sync + awareness frames. `/ws/events?workspace=&token=` carries JSON: a `replay` of the last 100 events, then live `event` / `proposals` / `agents` / `presence` messages from the in-process bus (`lib/bus.ts`, the seam for Redis later).

Data model (`server/src/db/schema.ts`): `users`, `workspaces` (goal, plan), `memberships`, `agents` (token, scopes), `events`, `proposals`, `docs` (text projection + `ystate` blob).

## Invariants

These are the product. Don't break them, and check `npm run smoke` after touching auth, proposals, or events.

1. **Approval gate.** Agents with the default `read,propose` scopes cannot change shared state. `POST /api/agent/proposals` only queues. The doc changes only in `decide()` (`routes/workspaces.ts`) when a member approves, or through `POST /api/agent/doc` for an agent explicitly granted `write`.
2. **Gapless event log.** Every meaningful action calls `appendEvent()` (`lib/events.ts`), which allocates `seq` inside `transactSync` (BEGIN IMMEDIATE). Never write to `events` directly, and never `await` inside `transactSync`.
3. **Attribution.** Agent actions record both `agentId` and the owning `userId`. A human decision on an agent's proposal records both the decider and the proposing agent.
4. **One write path for docs.** All doc mutations go through `applyAction()` (`lib/ydocs.ts`) on the shared server-side `Y.Doc`, so connected clients watch the change arrive. Don't write `docs.text` directly.
5. **No hidden LLM in the server.** The server never calls a model. Model calls live in agent clients (desktop main process, coordinator), and those clients use only the agent API.

## Conventions

- TypeScript, ESM (`"type": "module"`), strict. Server imports use `.js` suffixes on relative paths. Run with `tsx`; only `mcp` and `desktop` compile with `tsc`.
- Validate request bodies with `zod` `safeParse`, then return `400 { error }`. Errors are `{ error: string }` JSON.
- IDs are `randomUUID()` (`db/index.ts` `id`), timestamps are ISO strings (`now`). Keep column types portable; Postgres is the planned move.
- New columns on existing tables need an idempotent `ensureColumn(...)` in `db/index.ts` as well as the DDL, because `CREATE TABLE IF NOT EXISTS` won't alter an existing `wam.db`.
- New event types must be added to the `EventType` union in `lib/events.ts`.
- Comments explain *why* (see the existing doc comments); match that density.
- Agent tools are defined in three places that must stay in sync: `mcp/src/tools.ts` (canonical), `web/src/lib/agent.ts` (desktop console, hand-written JSON schemas), and the allowlist in `coordinator/src/brain.ts`. The provider table is duplicated between `desktop/src/llm.ts` and `web/src/lib/agent.ts`.
- The coordinator imports other workspaces by relative source path (`../../mcp/src/tools.js`, `../../desktop/src/llm.js`) rather than through package names.

## CLI (`cli/`)

- **The contract is `cli/internal/api/types.go`.** The client, the placeholder server (`internal/stub`), and the tests all use it. Endpoints that exist on the Node server keep its paths and JSON field names. The usage and prompt endpoints are new: only the stub serves them. If you change a shape, change it there and in `server/src/routes` together.
- **The CLI holds no product logic.** `internal/core` calls endpoints and saves local state; everything that looks like behavior (agent runs, quotas) is faked in `internal/stub`. Keep it that way: logic belongs in the server.
- **`WIRE:` comments mark every seam** for connecting the real backend. `grep -rn "WIRE:" cli/` lists them; the wiring plan is in `cli/README.md`. Add a `WIRE:` marker when you stub something.
- **Slash commands** are one `commands.Register` call per command in `internal/commands/`. A command returns a `Result` (lines, `Ask`, `Pick`) and never draws anything. Any command that touches the network must set `Busy` so it runs as a cancellable job; commands without `Busy` run on the UI thread.
- **TUI:** finished output goes to scrollback through `m.print` (flushed once per update so order holds). The live area is `View()`. Async messages carry a job id, so check `m.current(id)` before acting on one. Config is written by running jobs, so `View` reads only the `snapshot`.
- The colors come from `web/tailwind.config.js` (`internal/theme`). The 3-dot pulse and the musical activity verbs are nsemble's own; keep them rather than copying Claude Code's.
- Go 1.21 is pinned: no range-over-int and no 1.22 `ServeMux` patterns. Keep dependency versions that support 1.21 (`GOTOOLCHAIN=local` catches a bump).

## Config

Root `.env` (copy `.env.example`): `JWT_SECRET`, `PORT` (4000), `WEB_ORIGIN` (comma-separated CORS origins), `HOST`. The DB path is `DATABASE_FILE` (default `<repo>/wam.db`). The `DATABASE_URL` in `.env.example` is not read by anything. Agent clients use `WAM_URL` + `WAM_AGENT_TOKEN`.

## Known MVP shortcuts (intentional, don't "fix" silently)

Agent tokens are stored in plaintext. WS auth passes the JWT as a query param. Anyone with a workspace id can join. Each workspace effectively has one doc (`notes`). Proposal actions are only `doc.append` / `doc.replace`.

The design doc (`docs/design-document/*.tex`) mentions FastAPI, Flask, Postgres, and DynamoDB. The code is the source of truth: Node/Express/SQLite.
