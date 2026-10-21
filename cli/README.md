# nsemble CLI

A Claude Code style terminal for nsemble: connect to a team session, set up your agent, and send prompts through it. Written in Go with Cobra (commands) and Bubble Tea, Bubbles, and Lip Gloss (the interactive screen).

**This is a UI frontend with no real logic yet.** Every action calls an HTTP endpoint, and today those endpoints are served by a placeholder API (`cmd/nsemble-stub`) that signs anyone in, seeds two sessions, and fakes an agent run. Wiring it to the real server is described [below](#wiring-it-to-the-real-server).

## Try it

You need Go 1.21+. Use two terminals, both in `cli/`:

```bash
go run ./cmd/nsemble-stub        # terminal 1: placeholder API on :4100
go run ./cmd/nsemble             # terminal 2: the interactive session
```

From the repo root, `npm run cli:stub` and `npm run cli` do the same.

In the session:

1. `/login`: any email, and any password of 8 or more characters
2. `/connect`: pick a session
3. `/agent`: pick a provider, accept the defaults
4. Type a prompt and press enter

To see the edge cases:

| Do this | To see |
| --- | --- |
| put `#slow` in a prompt | a longer run, with the activity animation |
| put `#fail` in a prompt | a failed run |
| type while a prompt runs | prompts queue below the activity line |
| press `esc` during a run | interrupt; queued prompts come back into the input |
| `go run ./cmd/nsemble-stub -prompts-per-hour 3` | the quota running out, then `/usage` |
| stop the stub and restart the CLI | the offline loading screen |

Stub flags: `-addr`, `-prompts-per-hour`, `-rps`, `-step-delay`, `-max-prompt-chars`.

Your config and prompt history live in `%AppData%\nsemble` (Windows), `~/Library/Application Support/nsemble` (macOS), or `~/.config/nsemble` (Linux). Set `NSEMBLE_CONFIG` to use another file.

Build a binary with `go build -o bin/nsemble ./cmd/nsemble` (`bin/` is ignored).

## Using it

| In the session | From a shell | |
| --- | --- | --- |
| type a prompt | `nsemble -p "query"` | send it through your agent (`--output-format json`, or pipe text in) |
| | `nsemble "query"` | open the session with a first prompt |
| `/login` | `nsemble login` | sign in (`--email`, `--password-stdin`) |
| `/logout` | `nsemble logout` | sign out and forget the session and agent |
| `/sessions` | `nsemble sessions` | list sessions |
| `/connect [id]` | `nsemble connect [id]` | join a session (with no id, pick one) |
| `/disconnect` | `nsemble disconnect` | leave it |
| `/agent [setup]` | `nsemble agent [setup]` | show or attach your agent (`--provider`, `--model`, `--name`) |
| `/status` | `nsemble status` | server, account, session, agent, limits |
| `/usage` | `nsemble usage` | prompt quota |
| `/help`, `/clear`, `/exit` | `nsemble config server <url>` | |

Keys: `enter` sends; `\` then `enter` (or `ctrl+j`) adds a line; `↑`/`↓` move through history; `tab` completes a slash command; `esc` interrupts; `ctrl+c` clears the input, and pressing it twice exits.

## How it's built

```
cmd/nsemble/          main: calls internal/cmd
cmd/nsemble-stub/     main: serves internal/stub
internal/api/         the contract (types.go) and the HTTP client (client.go)
internal/stub/        placeholder server for that contract, all in memory
internal/config/      config file: server, tokens, session, agent
internal/core/        what the CLI can do, used by both front ends
internal/commands/    slash command registry and the built-in commands
internal/theme/       palette, glyphs, pulse and shimmer animations
internal/tui/         the interactive session (Bubble Tea)
internal/cmd/         the Cobra subcommands and -p mode
```

Dependencies only point down: `cmd` and `tui` use `commands` and `core`, `core` uses `api` and `config`, and nothing imports `stub` except its own `main` and the tests.

**The interactive session** prints finished output into the terminal's scrollback, as Claude Code does. Only the live area (activity line, input box, menus) is redrawn. One job runs at a time, either a command or a prompt. Every async message carries the job's id, so a reply that arrives after an interrupt is dropped. Startup is a loading screen that checks the server, your sign-in, the session, the agent, and your limits. Each check is held for at least 220ms so nothing flickers, and a failed check never blocks the session from opening.

**Limits.** The client sends GETs again with jittered backoff on network errors and 502/503/504. It sends writes once, so a retry can never queue a prompt twice. On a 429, the session shows a countdown and tries again up to 3 times; waits longer than 90s are reported instead. It reads `X-RateLimit-*` headers on every response and shows the quota in the status line. It checks prompt length before sending, against the server's limit from `/api/usage`.

### Adding a slash command

Create one file in `internal/commands/` and register the command in `init`. The menu, `/help`, and tab completion pick it up.

```go
func init() {
	Register(Command{
		Name:        "proposals",
		Description: "List proposals waiting for review",
		Busy:        "Loading proposals", // set this for anything that touches the network
		Run: func(ctx context.Context, env *Env, args []string) Result {
			list, err := env.Core.Proposals(ctx) // add the call to core, and the endpoint to api
			if err != nil {
				return env.Fail(err)
			}
			// return Lines(...) to print, or Ask / Pick to ask the person something first
		},
	})
}
```

To make it a shell subcommand as well, add a Cobra command in `internal/cmd/` that calls `a.runSlash(ctx, "proposals", args)`.

## Wiring it to the real server

Every place that changes is marked with a `WIRE:` comment. `grep -rn "WIRE:" cli/` lists them.

### What works against the Node server today

These endpoints already exist in `server/src/routes` with the same paths and fields: health, login, me, list sessions, join, attach an agent, and agent context. `nsemble --server http://localhost:4000` can sign in, connect, and set up an agent now. The usage and prompt calls get Express's 404. The CLI recognizes that and says "This server doesn't have the prompt pipeline yet" instead of failing obscurely; `TestOlderServer` covers it.

### What the server needs

1. **Endpoints**, in the shapes in `internal/api/types.go`. `internal/stub/server.go` is a working reference for each status code and header:
   - `GET /api/usage`
   - `POST /api/workspaces/:id/prompts`, `GET .../prompts/:pid`, `POST .../prompts/:pid/cancel`
2. **A `prompts` table** (id, workspace, agent, owner, text, status, steps JSON, output, error, timestamps), and events in the log when a prompt is created and when it finishes, so the timeline shows them.
3. **Rate limits**: a per-member prompt quota and a per-token request rate, sent back as `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, and `Retry-After` on 429.

### Who runs the agent

This is the one real design decision left. Something has to take a queued prompt, run the model with the `wam_*` tools, and write back steps and output. Two options:

- **On the member's machine (recommended).** A runner that holds the agent token claims that agent's queued prompts, runs them through the engines `coordinator/src/brain.ts` already has (a model API, or `claude -p` with the MCP bridge), and posts steps and output back. This keeps the product's promise that members bring and pay for their own agents. It needs three agent-token endpoints: claim the next prompt, append a step, finish. The runner can be `nsemble agent run`, or part of the interactive session.
- **On the server.** A runner process per agent, like the coordinator. This is simpler to operate but puts model keys and cost on the server.

Either way, the CLI's front end does not change. It submits prompts and follows them, and who runs them is the server's business. The provider and model chosen in `/agent` are saved locally and not sent today (see the `WIRE:` note in `core/providers.go`).

### After that

- Replace polling with push (`/ws/events` or SSE). The poll loop is in `core/pipeline.go` (for `-p`) and `tui/model.go` (`poll`/`polled`); `advance` stays as it is.
- Add step kinds for proposals and timeline messages (`tui/format.go`, `stepBlock`).
- Move tokens to the OS keychain (`config/config.go`).
- Change `config.DefaultServer` to the real server.

## Tests

```bash
go test ./...          # add -race to check for data races
```

- `core`: the whole contract over real HTTP against the stub, covering the setup flow, the prompt pipeline, failure, interrupt, quota, request rate, prompt size, expired sign-in, an unreachable server, and an older server.
- `commands`: parsing, menu ranking, and aliases. It also checks that commands which call the server declare a `Busy` label.
- `tui`: runs the actual Bubble Tea program against the stub with scripted keystrokes, from the loading screen through a prompt to exit, plus an offline start.
