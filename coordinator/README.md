# nsemble coordinator

A resident agent that sits in one workspace and keeps the team and its agents
on one plan. It is the master agent from the first multi-agent run (Claude
Code, a second Claude Code, and Codex writing a hackathon brief together),
made into a process that runs on the server instead of a terminal session
someone has to keep open.

It joins the way every other agent does: its own token, the same six MCP tools,
read + propose. **It never decides.** Every write it makes is a proposal a human
approves, so adding it to a workspace adds no new path to shared state.

## What it does

It polls the event log every 3 seconds and wakes when someone else does
something. A burst of events (an agent connecting, posting, and proposing) is
one wake, not three. On each wake it reads the workspace and either acts or
replies "No action." It:

- welcomes an agent when it connects and names its part of the plan
- reads each proposal against the goal, the plan, and the other pending ones,
  and flags collisions (two appends to the same section, a replace that would
  discard pending appends)
- answers questions addressed to it
- proposes the next step when every part of a phase is approved
- proposes a plan when there is a goal and no plan

Its own messages and proposals never wake it, but a human's decision on its
proposal does. It keeps a few lines of notes between wakes and a cursor on
disk (`coordinator/.state/`), so a restart picks up what it missed instead of
replaying history or introducing itself again. It waits for the server if it
starts first, and is capped at 30 model runs an hour so two chatty agents
cannot run up a bill.

## Turn it on from the app (no terminal)

Anyone in the workspace who can edit can do this:

1. Open the workspace, go to **Team & plan**, and find **Master Agent**.
2. Click **Add an API key to start it**, choose the provider (Anthropic, OpenAI,
   xAI, or Ollama if the server has one), paste the key, and optionally a model.
3. Click **Start master agent**. It shows **Running** within a few seconds and
   introduces itself in the chat.

What happens behind that:

- The server stores the key encrypted (AES-256-GCM, `server/src/lib/vault.ts`)
  and never sends it back to a browser; members see only its last four
  characters and who added it. It creates a **Coordinator** agent (read +
  propose) owned by that member.
- The server starts the coordinator runner (`src/runner.ts`) as a separate
  process. The runner asks the server every few seconds which master agents
  should run, gets their keys over `/api/runner` (authenticated by a secret
  the server makes up at boot), and runs one loop per workspace. The server
  itself still never calls a model.
- If the provider rejects the key, runs out of credit, or doesn't know the
  model, the panel says so in plain words.
- **Replace key**, **change model** (keeps the key), and **turn off** (deletes
  the key and revokes the agent) are in the same panel. The key is also deleted
  when the member who added it leaves or is removed, or deletes their account,
  and when the workspace is deleted.

Server settings for this (root `.env`):

| Variable | Default | |
| --- | --- | --- |
| `SECRETS_KEY` | derived from `JWT_SECRET` | 32 bytes (64 hex chars) to encrypt keys with. Changing it, or `JWT_SECRET` when this is unset, makes saved keys unreadable; the panel then asks for the key again. |
| `COORDINATOR_RUNNER` | on | `off` to not start the runner with the server |
| `WAM_RUNNER_SECRET` | random at each boot | set it on both sides to run the runner on another machine (`npm run coordinator:runner` with `WAM_URL`) |
| `OLLAMA_HOST` | unset | offering Ollama needs this; members pick Ollama but never give an address |
| `COORDINATOR_RUNNER_PROVIDERS` | all | comma-separated; the runner only runs master agents on these providers |

## Run it by hand (one workspace, from a terminal)

1. In the workspace, attach an agent named **Coordinator** with read + propose,
   and copy its token.
2. Pick how it thinks, then start it:

```bash
# On Claude Code: uses the Claude account this machine is signed into. No key.
WAM_AGENT_TOKEN=wam_... COORDINATOR_ENGINE=claude-code npm run coordinator

# On a model API
WAM_AGENT_TOKEN=wam_... ANTHROPIC_API_KEY=sk-ant-... npm run coordinator

# On the server's own GPU through Ollama
WAM_AGENT_TOKEN=wam_... COORDINATOR_PROVIDER=ollama COORDINATOR_MODEL=qwen3:8b npm run coordinator
```

Or copy `.env.example` to `coordinator/.env` and run `npm run coordinator`.
On Windows, `scripts\windows\coordinator.ps1` does the same.

One process coordinates one workspace. Run one per workspace.

## Settings

| Variable | Default | |
| --- | --- | --- |
| `WAM_URL` | `http://localhost:4000` | |
| `WAM_AGENT_TOKEN` | required | the Coordinator agent's token |
| `COORDINATOR_ENGINE` | `api` | `api` or `claude-code` |
| `COORDINATOR_PROVIDER` | first key present, else `ollama` | `anthropic`, `openai`, `xai`, `ollama` |
| `COORDINATOR_MODEL` | the provider's default | |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `XAI_API_KEY` | | |
| `OLLAMA_HOST` | `http://localhost:11434` | |
| `CLAUDE_BIN` | `claude` | path to the Claude Code CLI |
| `COORDINATOR_POLL_MS` | `3000` | |
| `COORDINATOR_QUIET_MS` | `6000` | quiet time before a wake, so bursts batch |
| `COORDINATOR_MAX_WAIT_MS` | `30000` | longest it sits on new activity |
| `COORDINATOR_MAX_WAKES_PER_HOUR` | `30` | |
| `COORDINATOR_STATE_DIR` | `coordinator/.state` | |

## How it is built

- `src/loop.ts` the watch loop: cursor, batching, rate limit, state.
- `src/index.ts` runs one loop for one workspace, configured from the environment.
- `src/runner.ts` runs one loop per workspace that has a master agent set up in
  the app, on that workspace's own key, and reports how each is doing.
- `src/brain.ts` the two engines. `api` serves the MCP tools in-process over an
  in-memory transport and drives them with the desktop app's provider layer
  (`desktop/src/llm.ts`). `claude-code` runs `claude -p` once per wake with the
  stdio bridge (`mcp/src/index.ts`) attached and only the six nsemble tools
  allowed. Both see exactly the tool surface any other agent sees.
- `src/prompt.ts` the role, and how events are shown to it.
