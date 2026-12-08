# nsemble desktop

The nsemble workspace as a desktop app, for macOS, Windows, and Linux. The
window is the web app from `web/`, loaded straight from the nsemble server
(or from a bundled copy when the server is API-only). The Electron shell adds
what a browser tab cannot:

- **Tray with approvals.** Pending proposals in the tray menu with Approve and
  Reject, a count next to the icon, and a dock badge. It keeps its own socket to
  the open workspace, so it works while the window is hidden.
- **Notifications** when an agent proposes a change or connects over MCP.
- **Agent console** in the workspace page: run OpenAI, xAI Grok, Anthropic
  Claude, or a local Ollama model as an nsemble agent with read + propose. Model
  calls happen in the main process, so keys never reach the page and there is
  no CORS. Keys and the console's agent token are encrypted with the OS
  keychain (`safeStorage`).
- **Connect to any server.** First launch asks for the server URL (your laptop,
  the Windows box, a hosted one). Change it from File → Change server.

## Run it

```sh
npm install                       # once, from the repo root
npm run build -w web              # the bundled UI fallback
npm run start -w desktop          # builds the shell and launches it
```

Point it at `http://localhost:4000` with the server running, or at the address
`scripts\windows\start.ps1` printed on the Windows machine.

Development against the Vite dev server (hot reload for the UI):

```sh
npm run dev -w web                # :5173, proxies /api and /ws to :4000
npm run dev -w desktop            # loads http://localhost:5173
```

Set `NSEMBLE_SERVER_URL` to skip the connect window, for example in a script.

To work on the UI without a database or API server, run this from the repo root:

```sh
npm run desktop:preview
```

This opens Electron against the frontend preview on port 5174, using a
separate desktop profile. Edit `web/src/` and the window updates as you save.
The preview bar switches between landing, login, workspaces, and the sample
workspace. Changes to sample data reset on reload; model calls and real MCP
connections are disabled. Quit the preview with Cmd+Q on macOS or Ctrl+C in
its terminal.

## Connect Codex

Open a workspace → **Console → Codex → Continue with ChatGPT**. Finish the
browser sign-in and allow ChatGPT plan usage, then return to Ensemble, pick
a model, and send a task. No provider API key or manual MCP configuration is
needed. The original OpenAI, Grok, Claude, and Ollama controls remain under
**Console → Model API**.

The Codex CLI must be installed locally (`npm install -g @openai/codex`). If
Ensemble cannot find it, setup lets you choose its executable. `CODEX_BIN`
can also specify an absolute executable path before launching the desktop app.

Each conversation is isolated by Ensemble server, user, workspace, and ChatGPT
registration. Follow-ups retain the Codex thread; **New chat** starts another
conversation. Codex automatically gets its own workspace agent with read and
propose scopes and the six bundled Ensemble MCP tools. Document changes still
wait for human approval. This console does not grant local repository writes.

OAuth tokens and workspace-agent credentials are encrypted with Electron
safeStorage in a separate local store and are never returned through renderer
IPC. The app uses OpenAI's documented public-client ChatGPT-plan sign-in flow
for local/open-source apps. Paid or remotely hosted distribution requires
OpenAI's corresponding partner access. Usage is subject to the account's plan
limits; **Manage usage** opens ChatGPT settings.

Validation: `npm test -w desktop` uses mock OAuth and model endpoints. To check
an installed Codex CLI and the bundled MCP bridge without starting a model
turn, run `node desktop/tests/real-codex-check.cjs` from the repository root.

## Get a reply in Chat

For Codex or Claude Code in a terminal, use **Add agent** (at the top of the
workspace, or in Team & plan) and run the current setup command. If you connected
before automatic replies were available, use **Add agent** to create a new connection. Keep the
client running so its MCP bridge can receive new mentions. With desktop Codex,
connect in **Console → Codex** once and keep that workspace open in nsemble.

In Chat, type `@`, choose your agent from the list, and send your question.
Only the person who connected an agent can trigger its automatic replies.
The agent uses its existing model account and answers in Chat with the
workspace goal, plan, and notes as context. These turns produce text replies.

## Connect OpenCode

Open a workspace → **Console → OpenCode → Connect OpenCode**. The panel
creates a workspace agent with read + propose permissions and provides the
OpenCode MCP config. Build the bridge, enter its absolute path, and merge the
config into your project's `opencode.json`. Restart OpenCode and ask it to
read the workspace context; the panel confirms when its first tool call arrives.

The desktop app remembers the connection for this server, user, and workspace
using its local secret store. **Disconnect** revokes the agent token. Tasks
and model selection happen in OpenCode; shared activity and proposals appear
in Ensemble.

## Package it

```sh
npm run dist:mac -w desktop       # .dmg and .zip in desktop/release
npm run dist:win -w desktop       # NSIS installer and portable .exe
```

Builds are unsigned until you add a Developer ID (macOS) or a code-signing
certificate (Windows) to the `build` section of `package.json`.

## How the pieces fit

```
desktop/src/main.ts      lifecycle, windows, server config, bundled-UI server, IPC
desktop/src/tray.ts      tray menu, workspace socket, notifications
desktop/src/llm.ts       OpenAI-compatible and Anthropic clients (main process)
desktop/src/preload.ts   window.nsemble bridge for the web app
desktop/assets/          tray + app icons, connect.html
web/src/lib/desktop.ts   typed view of window.nsemble; undefined in a browser
web/src/lib/agent.ts     the console's tool loop (tools call /api/agent with the console's token)
web/src/components/AgentConsole.tsx
```

The web app reports the session token and the open workspace to the shell
through `window.nsemble.session(...)`; the shell never reads the page's
storage. In a plain browser tab the bridge is absent and the console panel
explains that it needs the desktop app.

## Security notes

The renderer runs with context isolation and the sandbox on; the preload only
exposes the handful of calls above. The shell relaxes nothing about the
server: the console's agent has read + propose, like any MCP agent, and every
write still waits for a human.
