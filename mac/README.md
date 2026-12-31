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

It also uses what the Mac already has:

- **On-device models.** The console can run Apple's on-device foundation model,
  or a language model you exported with Apple's
  [coreai-models](https://github.com/apple/coreai-models), through the Foundation
  Models framework with the same six tools. The same Apple model explains a
  proposal before you decide it, and summarizes the timeline ("Catch me up").
- **Notifications** when an agent proposes something. Approve and Reject appear
  only when the banner shows the whole change; rewrites, long changes and
  anything that looks like a credential open for review instead.
- **Shortcuts, Siri and Spotlight.** Open a workspace, post to the timeline, list
  what's waiting, catch up. No shortcut approves a proposal: a shortcut can run
  with nobody looking.
- **Links.** `nsemble://workspace/<id>` and `nsemble://invite/<token>`. An invite
  asks before joining, and a link can't change which server the app uses.
- **An offline copy.** Turn it on in Settings and a small background agent keeps
  the goal, plan, document and recent timeline of your workspaces on this Mac, so
  you can read them when the server is out of reach. Off by default, read-only,
  and erased when you sign out.
- **Managed settings.** A school or company can fix the server, keep agents on
  device, and turn features off, through MDM or declarative device management.
  See [managed/README.md](managed/README.md).

## Build

Requires Xcode 27 and [xcodegen](https://github.com/yonaskolb/XcodeGen)
(`brew install xcodegen`). The deployment target is macOS 27 on Apple silicon,
because that is where Core AI starts. On anything older, use the web app or the
Electron app in `desktop/`.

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

Right panel → **Console**.

1. Pick a provider. The two on-device ones need no key. For OpenAI, xAI, and
   Anthropic add the API key once; for Ollama set the host of the GPU machine (defaults to the server's host on
   port 11434).
2. **Load** lists the provider's models; or type one.
3. **Attach as agent** once per workspace. It creates an agent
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
    Agent/      on-device models, LLM clients (OpenAI-compatible, Anthropic), toolbox, runner
    System/     notifications, App Intents, Spotlight
    Managed/    reads the policy an administrator set
    Offline/    the app's side of the offline copy
    (LaunchAgents/ holds the background agent's launchd plist)
  NsembleKit/   framework the app and the agent share: policy, Core Data store,
                scheduler, lock, and the XPC contract
  nsembled/     the background agent
  managed/      sample profile and declaration for administrators
  nsembleTests/ unit tests for Core/ and NsembleKit
```

## The background agent

`nsembled` is a per-user launch agent inside the app bundle, registered with
`SMAppService` when someone turns on the offline copy. It is a separate process so
that the copy stays fresh while the app is closed.

- **One owner for the data.** Only the agent opens the Core Data store. The app
  asks it for snapshots over XPC, so two processes never write one database.
- **Both ends check who is calling.** The app and the agent each set a code signing
  requirement on the connection. In a signed build it pins the identifier and the
  team. An unsigned build has no team, so it can only check the identifier, which
  another program could copy.
- **The session token is only in memory.** The app hands it over on each launch. If
  the agent restarts while the app is closed, it stops syncing until the app opens.
- **Syncs don't overlap.** A `DispatchSource` timer fires every minute. A request
  that arrives during a sync gets one more run after it, however many arrive.
- **It polls instead of holding the events socket**, because an open events socket
  shows the person as present.

## Core AI models

Export one with Apple's tools, then pick the folder in **Console → Core AI
model → Choose model folder**:

```sh
git clone https://github.com/apple/coreai-models && cd coreai-models
uv run coreai.llm.export Qwen/Qwen3-4B --output-dir ~/Models
```

The model has to support tool calling; the app checks when you choose it.

## Security

The app is sandboxed, with the hardened runtime on. It can make network
connections, read the one model folder you pick, and talk to its own background
agent, which is sandboxed too. Plain `http://`
works only for this Mac and private networks; anything else needs HTTPS. The
session token goes only to the server that issued it, even if you edit the server
address while signed in.

## Release it

`.github/workflows/mac.yml` builds, tests and packages the app on GitHub's
`xcode-27` runner. Pushes keep a DMG on the workflow run. A tag makes a draft
release:

```sh
git tag mac-v0.3.0 && git push <github remote> mac-v0.3.0
```

The website's `/download` page links to the newest published release.

macOS blocks downloaded apps that aren't signed and notarized, so a tag only
makes a release when these repository secrets exist. They need a paid Apple
Developer Program membership.

| Secret | What it is |
| --- | --- |
| `MAC_CERTIFICATE_P12` | "Developer ID Application" certificate and key, exported as .p12, base64-encoded |
| `MAC_CERTIFICATE_PASSWORD` | The password you gave that .p12 |
| `NOTARY_KEY_P8` | App Store Connect API key, the text of the .p8 file |
| `NOTARY_KEY_ID`, `NOTARY_ISSUER_ID` | Shown beside that key in App Store Connect |

Set the repository *variable* `NSEMBLE_SERVER_URL` to the hosted server, so a
fresh install knows where to sign in.
