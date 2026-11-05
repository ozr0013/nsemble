# CLAUDE.md

nsemble: a shared, live workspace where a small team and the AI agents they already use (Claude Code, Codex, ChatGPT, OpenCode, anything that speaks MCP) work on one task together. Agents read and propose; humans approve. CS 4000 senior capstone, University of Utah, Fall 2026.

## Names

The product is **nsemble** (the README still says "Ensemble"). The codebase codename is **WAM**, and it is load-bearing: npm packages are `@wam/*`, agent tokens start with `wam_`, MCP tools are `wam_*`, env vars are `WAM_*`, the session cookie is `wam_session`. Do not rename `wam_` identifiers. Connected agents and the MCP config depend on them.

## Commands

Node 22.13+ and a Postgres database are required: put a `postgres://` connection string in the root `.env` as `DATABASE_URL` (on Neon, the pooled one). This is an npm workspaces monorepo, so run everything from the repo root.

```bash
npm install                 # all workspaces
npm run seed                # demo user omar@wam.dev / password123, a workspace, an agent token
npm run dev                 # server :4000 (tsx watch) + web :5173 (Vite, proxies /api and /ws)
npm run dev:preview         # UI only on :5174 with sample data from web/src/lib/preview.ts; no DB or server
npm run desktop:preview     # the same preview inside Electron, with its own profile
npm run build && npm start  # single process: server also serves web/dist on :4000
npm run coordinator         # resident coordinator agent (needs WAM_AGENT_TOKEN, see coordinator/README.md)
npm run typecheck           # all workspaces, or -w <server|web|mcp|coordinator|desktop>
```

The server tests are end-to-end scripts against a running server. Point them at a throwaway database: the smoke test registers users and deletes workspaces and an account.

```bash
npm run smoke            # API, approval gate, roles, limits, export, deletion. Set DATABASE_URL to the server's database for the checks that read it directly
npm run check:realtime   # crdt-check.mjs and mcp-check.mjs, with a user, workspace and agent set up for them
npm test -w desktop      # node:test unit tests for the Codex and ChatGPT sign-in code
```

The Go CLI (`cli/`, its own module, Go 1.21+) is outside the npm workspaces, and lives on the `cli-test` branch until it is merged into main. Run its commands from `cli/`:

```bash
go run ./cmd/nsemble-stub   # placeholder API on :4100 (or `npm run cli:stub` from the root)
go run ./cmd/nsemble        # interactive session (or `npm run cli`)
go test ./...               # contract, registry, and TUI tests; add -race on CI
go vet ./... && gofmt -l .
```

CI (`.gitlab-ci.yml`) runs all of the above except the Go tests on every merge request and on `main`, against a Postgres service.

Windows: `scripts/windows/start.ps1 [-Build] [-Seed]` runs the server for LAN demos. `npm run dev -w desktop` uses POSIX `VAR=x cmd` syntax and fails in PowerShell. Set `$env:NSEMBLE_DEV_URL` first and run `npm run build -w desktop; npx electron desktop`.

## Layout

| Path | What it is |
| --- | --- |
| `server/` | Express API, WebSockets, Yjs rooms, event log, Postgres via Drizzle (`node-postgres`). The only process that touches the DB. |
| `web/` | Vite + React + Tailwind client. `pages/Workspace.tsx` is the main screen; its sections live in the `?view=` query (`lib/workspace-navigation.ts`). `lib/preview.ts` fakes the API for `dev:preview`. |
| `mcp/` | The "bring your own agent" bridge. `tools.ts` defines the six `wam_*` tools; `index.ts` serves them over stdio and `http.ts` over Streamable HTTP (`/mcp/<token>`). |
| `coordinator/` | Long-running "master agent" that polls the event log and proposes plans. Engines: `api` (in-process MCP + `desktop/src/llm.ts`) or `claude-code` (`claude -p` with the stdio bridge). |
| `desktop/` | Electron shell around the web app: tray approvals, notifications, agent console. `llm.ts` is the multi-provider model client (OpenAI, xAI, Anthropic, Ollama); `codex.ts` runs the Codex CLI as a child process and `chatgpt-auth.ts` verifies the ChatGPT sign-in for it; `mcp-entry.ts` bundles the MCP bridge into the installed app. |
| `mac/` | Native SwiftUI Mac client (xcodegen `project.yml`). Talks to the same human and agent APIs as the web app. |
| `cli/` | (`cli-test` branch) Go + Cobra + Bubble Tea terminal client in the style of Claude Code: connect to a session, set up an agent, send prompts. A UI frontend over a placeholder API for now. See `cli/README.md`. |
| `scripts/` | Smoke, CRDT, and MCP check scripts; desktop preview launcher; Windows helpers. |
| `docs/` | Design document (LaTeX), `threat-model.md` and `WINDOWS_SERVER.md`. |

## Architecture

Two APIs on one server:

- **Human API** `/api/auth`, `/api/workspaces/*`. Session JWT in the `wam_session` cookie or `Authorization: Bearer`. Gated by `requireUser` + `requireMember`, `requireEditor` (not a viewer) or `requireOwner` (`server/src/lib/auth.ts`).
- **Agent API** `/api/agent/*`. Agent token as `Authorization: Bearer wam_...`, gated by `requireAgent` + `requireScope(read|propose|write)`. Every agent client (MCP bridge, coordinator, desktop console) goes through this surface and nothing else.

Realtime (`server/src/lib/realtime.ts`): `/ws/doc?workspace=&doc=` carries binary Yjs sync + awareness frames. `/ws/events?workspace=[&client=]` carries JSON: a `replay` of the last 100 events, then live `event` / `proposals` / `agents` / `presence` messages from the in-process bus (`lib/bus.ts`, the seam for Redis later). A human's open events socket is also their presence session (`lib/sessions.ts`). A socket is authenticated once, when it opens, so losing access reaches it over the bus: `workspace.deleted` is forwarded and then the socket closes with 4404; `access.revoked` is server-only and closes just that person's sockets with 4403; `role.changed` is server-only and makes their doc sockets reconnect with the new role.

Websocket credentials never go in the URL. Browsers send them as subprotocols, `new WebSocket(url, ["wam.auth", token])`; native clients send `Authorization: Bearer`. The session cookie is deliberately not accepted on sockets, because it would need origin checks against cross-site websocket hijacking. Viewers' and read-only agents' doc updates are dropped on the server, so `/ws/doc` can't be used to skip the approval gate.

Data model (`server/src/db/schema.ts`, created on boot from `DDL`): `users`, `workspaces` (goal, plan), `memberships` (role: owner | member | viewer), `invites` (token hash, role, expiry), `agents` (token hash and prefix, scopes, trust), `events`, `proposals`, `docs` (text projection + `ystate` bytea), `sessions` (who was present, from which client, when), `activity` (sign-ups, sign-ins including failed ones, sign-outs, with email, IP and user agent).

Privacy (`server/src/lib/deletion.ts`, `web/src/pages/Legal.tsx`): owners can delete a workspace; users can delete their account (solo workspaces go, shared ones keep their activity as "Deleted user" and pass to the earliest member); any member can export a workspace as JSON (`GET /api/workspaces/:id/export`). The privacy policy and terms are `/privacy` and `/terms`.

## Invariants

These are the product. Don't break them, and check `npm run smoke` after touching auth, proposals, events, or deletion.

1. **Approval gate.** Agents with the default `read,propose` scopes and `gated` trust cannot change shared state. `POST /api/agent/proposals` only queues. The doc changes only in `decide()` (`lib/proposals.ts`) when a member approves, through `POST /api/agent/doc` or `/ws/doc` for an agent explicitly granted `write`, or in `autoApprove()` for an append by an agent a member set to `auto-append`. Replacements always need a person or the `write` scope.
2. **Gapless event log.** Every meaningful action calls `appendEvent()` (`lib/events.ts`), which allocates `seq` in a transaction holding a per-workspace advisory lock (`pg_advisory_xact_lock(hashtext(workspaceId))`). Never insert into `events` directly. The one sanctioned write to an existing event is the redaction in `lib/deletion.ts`: deleting an account rewrites the names copied into payloads, in place. Rows are never removed from a living workspace, so the log stays gapless.
3. **Attribution.** Agent actions record both `agentId` and the owning `userId`. A human decision on an agent's proposal records both the decider and the proposing agent. After an account is deleted its ids stay on its events, pointing at nothing, and render as "Deleted user" / "Deleted agent". Never give `events.actor_*` a cascading foreign key: that would delete teammates' history.
4. **One write path for docs.** All doc mutations go through `applyAction()` (`lib/ydocs.ts`) on the shared server-side `Y.Doc`, so connected clients watch the change arrive. Pass it the author (`user:<id>` or `agent:<id>`), which provenance reads back. Don't write `docs.text` directly.
5. **Workspace content is untrusted input to an agent.** Agent reads carry a notice saying so, and unapproved proposal text stays out of `/context`, `/events` and the events socket (`forAgents` in `lib/events.ts`). Anything that sends workspace content to an agent keeps both. See `docs/threat-model.md`, and update it when trust boundaries change.
6. **No hidden LLM in the server.** The server never calls a model. Model calls live in agent clients (desktop main process, coordinator), and those clients use only the agent API.

## Conventions

- TypeScript, ESM (`"type": "module"`), strict. Server imports use `.js` suffixes on relative paths. Run with `tsx`; only `mcp` and `desktop` compile with `tsc`. `server/src/env.ts` loads the root `.env` and must be imported first.
- Validate request bodies with `zod` `safeParse`, then return `400 { error }`. Errors are `{ error: string }` JSON. Express 4 doesn't catch rejected promises, and an unhandled rejection ends the process, so async handlers that can throw wrap their body and call `next(err)`, or use `guarded()` from `lib/auth.ts`.
- IDs are `randomUUID()` (`db/index.ts` `id`), timestamps are ISO strings (`now`), kept as text so every client parses the same strings.
- The schema is applied with `CREATE TABLE IF NOT EXISTS`, which won't alter an existing table: a new column on an existing table also needs `ALTER TABLE … ADD COLUMN IF NOT EXISTS …` in `DDL`.
- New event types must be added to the `EventType` union in `lib/events.ts`, and to `LABELS` in `web/src/components/Timeline.tsx`.
- **Deletion.** All data removal goes through `lib/deletion.ts`. The schema has no foreign keys, so nothing cascades: a new table with a `workspace_id` column must be added to `WORKSPACE_TABLES`, or its rows outlive the workspace. A new event type that copies a person's or agent's name into its payload must be added to `NAME_COPYING_TYPES` with a rule in `scrubbed()`, or account deletion leaves the name behind.
- **Personal data.** Anything new that stores data about a person must be cleared by `deleteAccount()` and described in the privacy policy (`web/src/pages/Legal.tsx`). The policy states facts about the code; when the code changes, change the policy, and keep its `BACKUP_RETENTION_DAYS` / `HOSTING` constants true for the deployment.
- **Secrets stay out of responses.** Queries that feed an API response or the export name their columns instead of `select()`, so agent tokens and password hashes can't ride along when a table grows.
- `requireUser` looks the user up on every request, so a deleted account's still-valid JWT gets a 401.
- Comments explain *why* (see the existing doc comments); match that density.
- Agent tools are defined in three places that must stay in sync: `mcp/src/tools.ts` (canonical), `web/src/lib/agent.ts` (desktop console, hand-written JSON schemas), and the allowlist in `coordinator/src/brain.ts`. The provider table is duplicated between `desktop/src/llm.ts` and `web/src/lib/agent.ts`.
- The coordinator imports other workspaces by relative source path (`../../mcp/src/tools.js`, `../../desktop/src/llm.js`) rather than through package names.

## CLI (`cli/`, on the `cli-test` branch)

- **The contract is `cli/internal/api/types.go`.** The client, the placeholder server (`internal/stub`), and the tests all use it. Endpoints that exist on the Node server keep its paths and JSON field names. The usage and prompt endpoints are new: only the stub serves them. If you change a shape, change it there and in `server/src/routes` together.
- **The CLI holds no product logic.** `internal/core` calls endpoints and saves local state; everything that looks like behavior (agent runs, quotas) is faked in `internal/stub`. Keep it that way: logic belongs in the server.
- **`WIRE:` comments mark every seam** for connecting the real backend. `grep -rn "WIRE:" cli/` lists them; the wiring plan is in `cli/README.md`. Add a `WIRE:` marker when you stub something.
- **Slash commands** are one `commands.Register` call per command in `internal/commands/`. A command returns a `Result` (lines, `Ask`, `Pick`) and never draws anything. Any command that touches the network must set `Busy` so it runs as a cancellable job; commands without `Busy` run on the UI thread.
- **TUI:** finished output goes to scrollback through `m.print` (flushed once per update so order holds). The live area is `View()`. Async messages carry a job id, so check `m.current(id)` before acting on one. Config is written by running jobs, so `View` reads only the `snapshot`.
- The colors come from `web/tailwind.config.js` (`internal/theme`). The 3-dot pulse and the musical activity verbs are nsemble's own; keep them rather than copying Claude Code's.
- Go 1.21 is pinned: no range-over-int and no 1.22 `ServeMux` patterns. Keep dependency versions that support 1.21 (`GOTOOLCHAIN=local` catches a bump).

## Config

Root `.env` (copy `.env.example`): `DATABASE_URL` (required, `postgres://`), `JWT_SECRET` (required outside `NODE_ENV=development`, and the `.env.example` placeholder is refused), `PORT` (4000), `WEB_ORIGIN` (comma-separated CORS origins), `HOST`, `TRUST_PROXY` (proxy hops, for per-IP limits), `RATE_LIMIT_*` (see `lib/limits.ts`), and `NSEMBLE_API_TARGET` (where Vite proxies `/api` and `/ws`, default `http://localhost:4000`). Agent clients use `WAM_URL` + `WAM_AGENT_TOKEN`. Deployment: the server on Render (`render.yaml`), the database on Neon, the web build optionally on Vercel (`web/vercel.json`).

## Known MVP shortcuts (intentional, don't "fix" silently)

Each workspace effectively has one doc (`notes`). Proposal actions are only `doc.append` / `doc.replace`. Rate limit counters are per process, so a multi-node deployment needs them in Redis. Sign-in tokens live in `localStorage`, and the privacy policy discloses that; fixing it means updating the policy too.

The design doc (`docs/design-document/*.tex`) mentions FastAPI, Flask, and DynamoDB. The code is the source of truth: Node/Express/Postgres.
