# CLAUDE.md

nsemble: a shared, live workspace where a small team and the AI agents they already use (Claude Code, Codex, ChatGPT, OpenCode, anything that speaks MCP) work on one task together. Agents read and propose; humans approve. CS 4000 senior capstone, University of Utah, Fall 2026.

## Names

The product is **nsemble** (some older text still says "Ensemble"). The codebase codename is **WAM**, and it is load-bearing: npm packages are `@wam/*`, agent tokens start with `wam_`, MCP tools are `wam_*`, env vars are `WAM_*`, the session cookie is `wam_session`. Do not rename `wam_` identifiers. Connected agents and the MCP config depend on them.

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
                            # or add an API key in a workspace's Team tab: the server starts the runner itself
npm run typecheck           # all workspaces, or -w <server|web|mcp|coordinator|desktop>
npm run test:ui             # the code-changes UI with a simulated team, in your browser (throwaway DB + server; Ctrl-C deletes it)
npm run share -w mcp -- <setup|now|pause|hook install|status>   # wam-share: share a clone's code changes (see "Shared code changes")
```

Checks. `npm run check` (`scripts/check.mjs`) runs everything CI runs, in the same stages, so run it before pushing. It needs no database setup.

```bash
npm run check                          # hygiene, typecheck, unit, build, e2e (a few minutes)
npm run check -- --only unit,e2e       # some stages
npm test                               # every workspace's unit tests (or -w <name>)
npm run test:changes                   # just the code-sharing tests: capture unit tests, changes-check, changes-sim
npm run smoke                          # against a running server: API, approval gate, roles, limits, export, deletion. Set DATABASE_URL to the server's database for the checks that read it directly
npm run check:realtime                 # against a running server: crdt-check.mjs and mcp-check.mjs, with a user, workspace and agent set up for them
```

- **hygiene:** no merge-conflict markers, `wam_` agent tokens or private keys in tracked or new files.
- **unit:** `node:test` through `tsx`, in `*.test.ts` files next to the code (`desktop/tests/*.test.cjs` for desktop, which needs `npm run build -w desktop` first; its `npm test` does that).
- **e2e:** starts the server on a throwaway Postgres and runs `scripts/smoke.mjs` (API, approval gate, roles, limits, export, deletion), `crdt-check.mjs` (concurrent Yjs editing, the server's own copy, persistence), `mcp-check.mjs` (the stdio bridge), `deletion-check.mjs` (database-level: nothing of a deleted account is left in any text column), `changes-check.mjs` (code sharing over HTTP: sessions, limits, NEW markers, deletion) `changes-sim.mjs` (a simulated team sharing real git changes through `wam-share`, the hook and the MCP bridge; it runs with tsx loaded) and `coordinator-check.mjs` (a workspace's master agent: key storage and who may set it, then the runner running it on a fake model served as Ollama, so no real key or network is needed). e2e shortens the code-sharing timings (`FAST_CODE_SHARING` in `check.mjs`); `--e2e a,b` picks scripts. The database is `CHECK_DATABASE_URL` if set (CI sets it), otherwise an embedded Postgres 17 (the `embedded-postgres` dev dependency) in a temp folder, deleted afterwards. It never reads `DATABASE_URL`, which may be a real database: these checks register users and delete workspaces and an account. The server's log is `.check/server.log`.

The e2e scripts also run on their own against a running server (`WAM_URL`, default `http://localhost:4000`): `npm run smoke`, `node scripts/crdt-check.mjs <userToken> <workspaceId> <agentToken>`, `node scripts/mcp-check.mjs <agentToken>`, and `deletion-check.mjs` (also needs `DATABASE_URL` and the server's `JWT_SECRET`). Point them at a throwaway database.

CI (`.gitlab-ci.yml`) runs the same stages as jobs on merge requests and branch pushes, with a `postgres:17-alpine` service for e2e. There is no deploy (CD) stage yet; it comes with the AWS work.

The Go CLI (`cli/`, its own module, Go 1.21+) is outside the npm workspaces, and lives on the `cli-test` branch until it is merged into main. Run its commands from `cli/`:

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
| `server/` | Express API, WebSockets, Yjs rooms, event log, Postgres via Drizzle (`node-postgres`). The only process that touches the DB. |
| `web/` | Vite + React + Tailwind client. `pages/Workspace.tsx` is the main screen; its sections live in the `?view=` query (`lib/workspace-navigation.ts`). `lib/preview.ts` fakes the API for `dev:preview`. Panes resize by dragging `components/Splitter.tsx` dividers (math in `lib/resize.ts`): side by side with `Splitter`, stacked panels with `SizedPane`, message boxes with `useMessageBox`. Every panel moves, as in VS Code: the document and the sections (Chat, Activity, Replay, Team & plan, Console) are tabs, and the Get started and Review cards are pinned at the top of their dock; any of them goes to any of four docks (left, middle, right, bottom) by dragging a tab or a card's ⠿ grip, or from a ⋯ menu, and a dock's whole panel of tabs moves together by the ⠿ grip on its tab bar (`components/Dock.tsx`; Replay grouped with the document shows the replayed document in its own tab; Get started can be closed, per workspace, until Reset layout; the rules, unit tested, in `lib/dock.ts`; the panels and where they start, `PANELS` in `pages/Workspace.tsx`). `?view=` shows a section wherever it is docked. Chosen sizes and the layout stay in this browser's `localStorage` under `wam.layout.*`. |
| `mcp/` | The "bring your own agent" bridge. `tools.ts` defines the six `wam_*` tools; `index.ts` serves them over stdio and `http.ts` over Streamable HTTP (`/mcp/<token>`). Code sharing: `changes.ts` (capture library: git diff, secret filtering, redaction), `share.ts` (the `wam-share` command), `autoshare.ts` (the stdio bridge's sharing). |
| `coordinator/` | Long-running "master agent" that polls the event log and proposes plans (`loop.ts`). Engines: `api` (in-process MCP + `desktop/src/llm.ts`) or `claude-code` (`claude -p` with the stdio bridge). `runner.ts` runs one per workspace whose members added an API key in the app (`server/src/lib/coordinators.ts`, keys sealed by `lib/vault.ts`); the server spawns it (`lib/runner-process.ts`). |
| `desktop/` | Electron shell around the web app: tray approvals, notifications, agent console. `llm.ts` is the multi-provider model client (OpenAI, xAI, Anthropic, Ollama); `codex.ts` runs the Codex CLI as a child process and `chatgpt-auth.ts` verifies the ChatGPT sign-in for it; `mcp-entry.ts` bundles the MCP bridge into the installed app. |
| `mac/` | Native SwiftUI Mac client (xcodegen `project.yml`, macOS 27). Talks to the same human and agent APIs as the web app, and can run an agent on device (Foundation Models, Core AI). `nsembled/` is its launch agent, the only process that opens the Core Data offline copy; the app reaches it over XPC. Both link `NsembleKit/`. Policy from MDM or DDM is `NsembleKit/ManagedPolicy.swift`: a new restriction goes there, where it is enforced, and in `mac/managed/`. Built and packaged by `.github/workflows/mac.yml`, since GitLab CI has no macOS runners. |
| `cli/` | (`cli-test` branch) Go + Cobra + Bubble Tea terminal client in the style of Claude Code: connect to a session, set up an agent, send prompts. A UI frontend over a placeholder API for now. See `cli/README.md`. |
| `scripts/` | `check.mjs` (every check, as CI runs them); the smoke, CRDT, MCP, deletion and code-changes check scripts, `realtime-checks.mjs` (`npm run check:realtime`) and `wait-for-server.mjs`; `changes-sim.mjs` (simulated team) and `ui-demo.mjs` (`npm run test:ui`); desktop preview launcher; Windows helpers. |
| `.gitlab-ci.yml` | CI: the `check.mjs` stages as jobs, with a Postgres service for e2e. |
| `docs/` | Design document (LaTeX), `threat-model.md` and `WINDOWS_SERVER.md`. |

## Architecture

Two APIs on one server:

- **Human API** `/api/auth`, `/api/workspaces/*`. Session JWT in the `wam_session` cookie or `Authorization: Bearer`. Gated by `requireUser` + `requireMember`, `requireEditor` (not a viewer) or `requireOwner` (`server/src/lib/auth.ts`).
- **Agent API** `/api/agent/*`. Agent token as `Authorization: Bearer wam_...`, gated by `requireAgent` + `requireScope(read|propose|write)`. Every agent client (MCP bridge, coordinator, desktop console) goes through this surface and nothing else.

Realtime (`server/src/lib/realtime.ts`): `/ws/doc?workspace=&doc=` carries binary Yjs sync + awareness frames. `/ws/events?workspace=[&client=]` carries JSON: a `replay` of the last 100 events, then live `event` / `proposals` / `agents` / `presence` / `changes` messages from the in-process bus (`lib/bus.ts`, the seam for Redis later). A human's open events socket is also their presence session (`lib/sessions.ts`). A socket is authenticated once, when it opens, so losing access reaches it over the bus: `workspace.deleted` is forwarded and then the socket closes with 4404; `access.revoked` is server-only and closes just that person's sockets with 4403; `role.changed` is server-only and makes their doc sockets reconnect with the new role.

Websocket credentials never go in the URL. Browsers send them as subprotocols, `new WebSocket(url, ["wam.auth", token])`; native clients send `Authorization: Bearer`. The session cookie is deliberately not accepted on sockets, because it would need origin checks against cross-site websocket hijacking. Viewers' and read-only agents' doc updates are dropped on the server, so `/ws/doc` can't be used to skip the approval gate.

Data model (`server/src/db/schema.ts`, created on boot from `DDL`): `users`, `workspaces` (goal, plan, linked `repo_url` + `base_branch`), `memberships` (role: owner | member | viewer; `code_hue`, the color a member picked for their shared code, unique per workspace), `invites` (token hash, role, expiry), `agents` (token hash and prefix, scopes, trust), `events`, `proposals`, `docs` (text projection + `ystate` bytea), `sessions` (who was present, from which client, when), `activity` (sign-ups, sign-ins including failed ones, sign-outs, with email, IP and user agent), `code_snapshots` (one row per shared work session: file list, gzip patch) and `code_views` (when each member last opened a session, for NEW markers).

Shared code changes: members and agents opt in per clone to share what their clone of the workspace's one linked repo has that isn't on its base branch yet (the diff from the merge base with `origin/<base>`, plus uncommitted and untracked files). Four paths share it through one library (`mcp/src/changes.ts`): the stdio MCP bridge (agents, every 30 s while it runs), `wam-share` (people), its post-commit hook, and later the desktop app. Opt-in lives in the clone's local git config (`nsemble.share`, `nsemble.as`, `nsemble.workspace`, `nsemble.url`, `nsemble.cloneid`, `nsemble.token`), never committed. Each clone shares as exactly one identity (`nsemble.as` = person | agent), so the same edits never appear twice; agents need their own clone or worktree. The server keeps it light (`lib/code-sessions.ts`, pure and unit tested; `lib/code-changes.ts`): a share within 10 minutes of the last updates that session's row in place, a new session inserts a row and logs one `code.changed` event (counts only, never paths or code), each sharer is rate limited to one update per 20 s, a share is capped at 1 MB (its routes get a 2 MB body limit, `MAX_SHARE_BODY`), and every insert prunes that sharer's sessions past 30 days or the newest 20. Viewers can read shared code but not share. Pausing deletes immediately, and so do revoking an agent, removing a member and deleting an account. The web app shows sessions in Activity, colored per person (`web/src/lib/colors.ts`; agents a lighter shade): the color each member picked in Team & plan → Code (`PUT /api/workspaces/:id/code-color`, which publishes `members` so everyone refetches), otherwise one by join order that skips colors others picked, and opens one file by file in place of the doc (`components/ChangesView.tsx`, `lib/diff.ts`). A changed file whose whole-file diff is up to 64 KB is sent whole (every line as context, `full: true` on its entry), so the page can fold it to the changes and expand it; bigger ones, or whole files that would push a share past 1 MB, send just the changed parts. Only changed files are ever sent, never the rest of the repo. Each file also links to its version at the base commit on GitLab or GitHub (`web/src/lib/repo-links.ts`), which is on origin, unlike the author's unpushed work.

Privacy (`server/src/lib/deletion.ts`, `web/src/pages/Legal.tsx`): owners can delete a workspace; users can delete their account (solo workspaces go, shared ones keep their activity as "Deleted user" and pass to the earliest member); any member can export a workspace as JSON (`GET /api/workspaces/:id/export`). The privacy policy and terms are `/privacy` and `/terms`.

## Invariants

These are the product. Don't break them, and run `npm run check` after touching auth, proposals, events, docs, or deletion.

1. **Approval gate.** Agents with the default `read,propose` scopes and `gated` trust cannot change shared state. `POST /api/agent/proposals` only queues. The doc changes only in `decide()` (`lib/proposals.ts`) when a member approves, through `POST /api/agent/doc` or `/ws/doc` for an agent explicitly granted `write`, or in `autoApprove()` for an append by an agent a member set to `auto-append`. Replacements always need a person or the `write` scope.
2. **Gapless event log.** Every meaningful action calls `appendEvent()` (`lib/events.ts`), which allocates `seq` in a transaction holding a per-workspace advisory lock (`pg_advisory_xact_lock(hashtext(workspaceId))`). Never insert into `events` directly. The one sanctioned write to an existing event is the redaction in `lib/deletion.ts`: deleting an account rewrites the names copied into payloads, in place. Rows are never removed from a living workspace, so the log stays gapless.
3. **Attribution.** Agent actions record both `agentId` and the owning `userId`. A human decision on an agent's proposal records both the decider and the proposing agent. After an account is deleted its ids stay on its events, pointing at nothing, and render as "Deleted user" / "Deleted agent". Never give `events.actor_*` a cascading foreign key: that would delete teammates' history.
4. **One write path for docs.** All doc mutations go through `applyAction()` (`lib/ydocs.ts`) on the shared server-side `Y.Doc`, so connected clients watch the change arrive. Pass it the author (`user:<id>` or `agent:<id>`), which provenance reads back. Don't write `docs.text` directly. Get a doc's room only through `getRoom()`, which makes callers that arrive while a doc is loading share that one load: two `Y.Doc`s for one doc means one of them's edits are silently lost (`crdt-check.mjs` checks the server's copy).
5. **Workspace content is untrusted input to an agent.** Agent reads carry a notice saying so, and unapproved proposal text stays out of `/context`, `/events` and the events socket (`forAgents` in `lib/events.ts`). Anything that sends workspace content to an agent keeps both. See `docs/threat-model.md`, and update it when trust boundaries change.
6. **No hidden LLM in the server.** The server never calls a model. Model calls live in agent clients (desktop main process, coordinator), and those clients use only the agent API. The one addition: the coordinator runner, a separate process the server spawns, also reads `/api/runner` (gated by `WAM_RUNNER_SECRET`) to learn which master agents to run and with which key.
7. **Master-agent keys never come back out.** A workspace's API key is sealed at rest (`lib/vault.ts`) and returned only to the runner: never to a browser, the event log, or an export. Show `keyHint` (its last four characters) instead. `scripts/coordinator-check.mjs` checks this.

## Conventions

- TypeScript, ESM (`"type": "module"`), strict. Server imports use `.js` suffixes on relative paths. Run with `tsx`; only `mcp` and `desktop` compile with `tsc`. `server/src/env.ts` loads the root `.env` and must be imported first.
- Validate request bodies with `zod` `safeParse`, then return `400 { error }`. Errors are `{ error: string }` JSON. Express 4 doesn't catch rejected promises, and an unhandled rejection ends the process, so async handlers that can throw wrap their body and call `next(err)`, or use `guarded()` from `lib/auth.ts`.
- IDs are `randomUUID()` (`db/index.ts` `id`), timestamps are ISO strings (`now`), kept as text so every client parses the same strings.
- The schema is applied with `CREATE TABLE IF NOT EXISTS`, which won't alter an existing table: a new column on an existing table also needs `ALTER TABLE … ADD COLUMN IF NOT EXISTS …` in `DDL`.
- New event types must be added to the `EventType` union in `lib/events.ts`, and to `LABELS` in `web/src/components/Timeline.tsx`.
- **Deletion.** All data removal goes through `lib/deletion.ts`. The schema has no foreign keys, so nothing cascades: a new table with a `workspace_id` column must be added to `WORKSPACE_TABLES`, or its rows outlive the workspace. A new event type that copies a person's or agent's name into its payload must be added to `NAME_COPYING_TYPES` with a rule in `scrubbed()` (both in `lib/anonymize.ts`, with tests in `anonymize.test.ts`), or account deletion leaves the name behind.
- **Testable code stays off the database.** Importing `db/index.ts` connects to Postgres, so pure logic lives in modules that don't import it, and can be unit tested: `lib/anonymize.ts` (deleted-account rules), `lib/tokens.ts` (JWT, password hashing and the `JWT_SECRET` rule, re-exported by `auth.ts`), `lib/bus.ts`. Keep new pure logic the same way.
- **Personal data.** Anything new that stores data about a person must be cleared by `deleteAccount()` and described in the privacy policy (`web/src/pages/Legal.tsx`). The policy states facts about the code; when the code changes, change the policy, and keep its `BACKUP_RETENTION_DAYS` / `HOSTING` constants true for the deployment.
- **Secrets stay out of responses.** Queries that feed an API response or the export name their columns instead of `select()`, so agent tokens and password hashes can't ride along when a table grows.
- `requireUser` looks the user up on every request, so a deleted account's still-valid JWT gets a 401.
- Comments explain *why* (see the existing doc comments); match that density.
- Agent tools are defined in three places that must stay in sync: `mcp/src/tools.ts` (canonical), `web/src/lib/agent-tools.ts` (desktop console, hand-written JSON schemas, re-exported by `agent.ts`), and `COORDINATOR_TOOLS` in `coordinator/src/brain.ts`. The provider table is duplicated between `desktop/src/llm.ts` and `web/src/lib/agent-tools.ts`. `coordinator/src/contracts.test.ts` fails when a copy drifts (tool names, argument names, required arguments, `wam_propose` kinds, providers).
- The model provider list exists in `desktop/src/llm.ts` and, for the master agent, `server/src/lib/coordinator-config.ts`; `coordinator/src/contracts.test.ts` fails if they disagree.
- `normalizeRepoUrl` exists twice, in `server/src/lib/code-sessions.ts` and `mcp/src/changes.ts` (the bridge can't import the server); `coordinator/src/contracts.test.ts` fails if they disagree.
- Corners are small and continuous (Apple's squircle): use Tailwind's `rounded-sm`/`rounded`/`rounded-md`, never large or arbitrary radii, and `rounded-full` only for real circles. The sizes come from `--radius*` variables (`tailwind.config.js`), which `index.css` raises and pairs with `corner-shape: squircle` where the browser supports it (Chromium 139+; elsewhere they stay circular). In the Mac app, `RoundedRectangle(cornerRadius:style: .continuous)`.
- Per-person colors are for shared code only. Elsewhere agents are marked by the dot (`.agent-dot` in `index.css`), not by color-coding names, and color is never the only signal.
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

Root `.env` (copy `.env.example`): `DATABASE_URL` (required, `postgres://`), `JWT_SECRET` (required outside `NODE_ENV=development`, and the `.env.example` placeholder is refused), `PORT` (4000), `WEB_ORIGIN` (comma-separated CORS origins), `HOST`, `TRUST_PROXY` (proxy hops, for per-IP limits), `RATE_LIMIT_*` (see `lib/limits.ts`), and `NSEMBLE_API_TARGET` (where Vite proxies `/api` and `/ws`, default `http://localhost:4000`). Agent clients use `WAM_URL` + `WAM_AGENT_TOKEN`; the stdio bridge also reads `WAM_SHARE_CWD` (the folder whose code it shares, default its working folder) and `WAM_SHARE_INTERVAL_MS`. The server reads `CODE_SHARE_MIN_INTERVAL_MS` and `CODE_SESSION_GAP_MS` (tests shorten them). Deployment: the server on Render (`render.yaml`), the database on Neon, the web build optionally on Vercel (`web/vercel.json`).

## Known MVP shortcuts (intentional, don't "fix" silently)

Each workspace effectively has one doc (`notes`). Proposal actions are only `doc.append` / `doc.replace`. Rate limit counters are per process, so a multi-node deployment needs them in Redis. Sign-in tokens live in `localStorage`, and the privacy policy discloses that; fixing it means updating the policy too.

The design doc (`docs/design-document/*.tex`) mentions FastAPI, Flask, and DynamoDB. The code is the source of truth: Node/Express/Postgres.
