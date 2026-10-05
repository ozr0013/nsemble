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
