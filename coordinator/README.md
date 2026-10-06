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

## Run it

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

- `src/index.ts` the watch loop: cursor, batching, rate limit, state.
- `src/brain.ts` the two engines. `api` serves the MCP tools in-process over an
  in-memory transport and drives them with the desktop app's provider layer
  (`desktop/src/llm.ts`). `claude-code` runs `claude -p` once per wake with the
  stdio bridge (`mcp/src/index.ts`) attached and only the six nsemble tools
  allowed. Both see exactly the tool surface any other agent sees.
- `src/prompt.ts` the role, and how events are shown to it.
