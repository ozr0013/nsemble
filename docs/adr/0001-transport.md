# ADR 0001: Agent transport: MCP now, A2A as a later adapter

- **Status:** Proposed. Becomes Accepted when all four sign-offs below are filled in.
- **Date:** 2026-11-12
- **Issue:** #5. Affects #2 (CLI MVP), #4 (OpenCode MCP addon) and #19 (agent handoff).

## Context

nsemble lets a team's own agents (Claude Code, Codex, ChatGPT, OpenCode,
Cursor) work in one shared workspace. Agents read and propose; people approve.
The question is which protocol those agents use to reach the workspace.

The pitch framed nsemble around MCP for agents and Yjs for document sync.
Later exploration pointed at A2A (Agent2Agent), behind a vendor-neutral
adapter interface. Before we build more adapters (the CLI in #2, more console
engines like #4), we should pick one, so we don't build every integration twice.

What the code does today:

- The workspace is an **MCP server**. `mcp/src/tools.ts` defines six tools
  (`wam_context`, `wam_read_doc`, `wam_read_events`, `wam_post_message`,
  `wam_propose`, `wam_list_proposals`). `mcp/src/index.ts` serves them over
  stdio and `mcp/src/http.ts` over Streamable HTTP at `/mcp/wam_<token>`.
- The bridge is only a client of the agent API (`/api/agent/*`). The approval
  gate, scopes, rate limits and attribution all live in the server, not in
  the bridge.
- Every integration we've shipped is MCP: Claude Code and Cursor over stdio or
  HTTP, ChatGPT as a developer-mode connector, Codex and OpenCode in the
  desktop console, and the coordinator, which calls the same tools in
  process or through `claude -p`.
- Yjs runs only between our own clients (web, desktop, Mac) and the server.
  No agent speaks it, so it isn't part of this decision.

## Options

### A. MCP only

Keep the workspace as an MCP server, and add new agents as MCP clients.

- **For:** it's what's built and tested. It's also what the agents we target
  already speak: each of them can connect to an MCP server today, with no code
  from us on their side. The shape fits our model: the workspace is a set of
  tools and data that agents call, and a person decides what lands.
- **Against:** MCP is agent-to-tool. Agents can't address each other. A
  handoff from Codex to Claude (#19) can only happen through shared state
  (an event or a message that the other agent reads), not as a direct call.

### B. Replace MCP with A2A

Make the workspace an A2A agent, or make each member's agent an A2A peer, and
route work as A2A tasks.

- **For:** A2A is designed for agents talking to agents: discovery through
  agent cards, long-running tasks with states, streaming and push updates.
  It's an open standard under the Linux Foundation, alongside MCP, with
  enterprise and cloud-platform adoption.
- **Against:** the coding assistants our users bring connect to tools over
  MCP. We'd have to build and run an A2A wrapper around each of them, and
  each user would have to run it, which undoes "bring the agent you already
  use". We'd rebuild the bridge, the coordinator engines and the console
  integrations. Most importantly, A2A is about agents delegating work to each
  other, and our core rule is that nothing changes until a person approves.
  A task that one agent completes directly for another has no natural place
  for that gate.

### C. MCP for agents, A2A as a later adapter on top

Keep MCP as the way agents reach the workspace. If we need A2A, add it as a
second front door that maps onto the same agent API.

- **For:** nothing we've built changes. A2A can be added when a real need
  shows up. Because every adapter goes through `/api/agent`, an A2A request
  would get the same scopes, approval gate, limits and attribution as an MCP
  call, and there's still one place that enforces the rules.
- **Against:** two protocols to maintain once the adapter exists. Some A2A
  ideas (task states, streaming) would need mapping onto our event log and
  proposals rather than being used as-is.

## Decision

**Option C.** MCP is nsemble's agent transport. A2A is not a replacement. If
we add it, it's an adapter layered on the same agent API, the way the stdio
and HTTP MCP bridges are today.

Rules that follow from this:

1. **Every agent protocol is a client of `/api/agent`.** No adapter writes to
   the database or the doc directly. That keeps the approval gate, scopes,
   rate limits and attribution in one place (`server/src/routes/agent.ts`).
2. **New integrations use MCP.** The CLI (#2) attaches agents with an MCP
   config, as Claude Code does. Console engines like OpenCode (#4) get the
   workspace through the MCP bridge.
3. **Agent-to-agent work goes through the workspace.** A handoff (#19) is an
   event plus an MCP tool, visible in the timeline, and anything it would
   change is still a proposal. The workspace is the meeting point; agents
   don't call each other directly.
4. **We'd build the A2A adapter when** an outside A2A agent (for example a
   company's own agent on a cloud agent platform) needs to join a workspace,
   or a coding assistant we support gains A2A but not MCP. In that adapter,
   an incoming A2A task becomes a message or a proposal, and its task state
   follows the proposal's status.

## Consequences

- #2 and #4 build on the existing MCP bridge; no adapter interface is needed
  yet.
- #19 is designed as workspace events and tools, not A2A delegation.
- The six `wam_*` tools stay the agent contract. Changes to them keep
  `mcp/src/tools.ts`, `web/src/lib/agent.ts` and `coordinator/src/brain.ts`
  in sync, as `CLAUDE.md` describes.
- If A2A becomes worth adding, it gets its own ADR covering how A2A tasks map
  onto proposals and events.

## Sign-off

The issue asks for agreement from all four of us in a meeting. Fill this in
when that meeting happens, then change the status to Accepted.

| Name | Agrees | Date |
| --- | --- | --- |
| Omar Rizwan | | |
| Luke Skinner | | |
| Mason Buchanan | | |
| Archer Fox | | |

Meeting notes:
