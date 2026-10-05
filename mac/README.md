# nsemble for Mac

The native client for a team and the agents they run. It talks to any nsemble
server (your laptop, the Windows box on the LAN, a hosted one) over the same
API and websocket the web app uses, and adds three things a browser tab cannot:

- **A menu bar extra.** Pending proposals with approve and reject, one click
  from the terminal where your agent is running.
- **Agent presence.** MCP agents never hold a socket, so the server now emits an
  `agent.connected` event when one calls in after a gap and a lightweight
  `agents` frame on every call. The app shows each agent as *active now*,
  *recent*, or *idle*, with its last action, and the timeline can be filtered
  to one agent.
- **An agent console.** Run a model as an nsemble agent from the Mac: OpenAI,
  xAI Grok, Anthropic Claude, or Ollama on a GPU machine. It gets the same six
  tools the MCP bridge exposes, is attached to the workspace as its own agent,
  and can only read and propose. Keys live in your Keychain.

Everything else matches the web app: workspaces, the live attributed timeline,
goal and plan, the shared document (edits land through the server's Y.Doc, so
browser clients see them live), proposals with conflict flags, attach and revoke
agents with the MCP config to copy.

## Build

Requires Xcode 16 or newer and [xcodegen](https://github.com/yonaskolb/XcodeGen)
(`brew install xcodegen`). The deployment target is macOS 14.

```sh
cd mac
xcodegen generate            # writes nsemble.xcodeproj from project.yml
open nsemble.xcodeproj       # then ⌘R
```

Or from the terminal:

```sh
xcodebuild -project nsemble.xcodeproj -scheme nsemble -configuration Debug \
  -derivedDataPath build -destination 'platform=macOS' build \
  CODE_SIGN_IDENTITY=- CODE_SIGNING_REQUIRED=NO
open build/Build/Products/Debug/nsemble.app
```

`project.yml` is the source of truth; the `.xcodeproj` is generated and can be
regenerated at any time. Add Swift files under `nsemble/Sources` and rerun
`xcodegen generate`.

## First run

1. Enter the server URL on the sign-in screen (for the Windows server, the
   address `scripts\windows\start.ps1` printed) and press **Test**.
2. Sign in, or create an account. A seeded server has `omar@wam.dev` /
   `password123`.
3. Pick a workspace. The timeline, doc, proposals, and presence are live.

## Attaching Claude Code, Cursor, or any MCP client

Context column → **Agents → Attach**. Name it, keep `read + propose`, create the
token, copy the MCP config or the `claude mcp add …` one-liner. The agent shows
up in the list as soon as it makes its first call, and the timeline records
`connected`.

## Running an agent from the Mac

Right column → **Agent console**.

1. Pick a provider. For OpenAI, xAI, and Anthropic add the API key once; for
   Ollama set the host of the GPU machine (defaults to the server's host on
   port 11434).
2. **Load** lists the provider's models; or type one.
3. **Attach this console as an agent** once per workspace. It creates an agent
   named after you with `read + propose`.
4. Type a task and **Run**. The transcript shows every tool call and result.
   Proposals it makes appear in the Proposals tab and the menu bar for a
   teammate to approve.

The console is model-agnostic on purpose: the workspace is the MCP server, the
model is just a client, and the approval gate does not care who is asking.

## Layout

```
mac/
  project.yml                 xcodegen spec (targets, Info.plist, entitlements)
  nsemble/Sources/
    App/        entry point, AppState (session, server, stores)
    Core/       models, APIClient, EventSocket, Keychain, conflicts
    Workspace/  WorkspaceStore: live per-workspace state
    Views/      sidebar, workspace, timeline, proposals, doc, agents, menu bar, settings, console
    Agent/      Provider + LLM clients (OpenAI-compatible, Anthropic), toolbox, runner
```

## Not sandboxed yet

The Debug build runs without the App Sandbox and with App Transport Security
relaxed so it can reach an `http://` server on your LAN. Before distributing
outside the team: enable the sandbox with the network client entitlement,
restrict ATS to the server's host, and sign with a Developer ID.
