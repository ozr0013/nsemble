# Running the nsemble server on a Windows machine

The whole backend (API, websockets, CRDT documents, event log, the built web
UI, and the MCP bridge) is one Node process with a SQLite file. A Windows
laptop with a decent GPU also makes a good home for local models that the Mac
app's agent console can drive through Ollama.

## 1. Install

```powershell
winget install OpenJS.NodeJS.LTS      # Node 22.13 or newer
winget install Git.Git
git clone https://github.com/ozr0013/WAM.git
cd WAM
```

## 2. Start

```powershell
powershell -ExecutionPolicy Bypass -File scripts\windows\start.ps1
```

The first run creates `.env` with a fresh `JWT_SECRET`, installs dependencies,
seeds a demo team (`omar@wam.dev` / `password123`), builds the web UI, and
starts the server. It prints the LAN address, for example
`http://192.168.1.20:4000`. That address is:

- the web UI, served by the same process
- the **server URL** to enter in the Mac app
- `WAM_URL` for any MCP client attaching an agent

Open the firewall once, from an Administrator PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\windows\firewall.ps1
```

## 3. Keep it running

Start at logon with Task Scheduler:

```powershell
$cmd = "powershell -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PWD\scripts\windows\start.ps1`""
schtasks /Create /TN nsemble /TR $cmd /SC ONLOGON /RL LIMITED /F
```

Stop with `schtasks /End /TN nsemble`, remove with `schtasks /Delete /TN nsemble /F`.

## 4. Local models on the GPU (optional)

The Mac app's agent console can run an agent on a model served by Ollama on
this machine, so the team's agents use the GPU instead of an API bill.

```powershell
winget install Ollama.Ollama
setx OLLAMA_HOST 0.0.0.0            # listen on the LAN, not only localhost
# sign out and back in, or restart the Ollama app, for OLLAMA_HOST to apply
ollama pull qwen3:8b                # tool-calling model that fits an 8 GB RTX 4060
ollama pull llama3.1:8b             # alternative
```

Check from the Mac: `http://<windows-ip>:11434/v1/models` should list the
models. In the Mac app pick **Ollama (local GPU)** as the provider and set the
host to `http://<windows-ip>:11434`. Tool calling needs a model that supports
it; `qwen3`, `llama3.1`, `mistral-nemo`, and `gpt-oss` do.

## 5. The desktop app on this machine (optional)

The same Electron app teammates run on their Macs runs here too:

```powershell
npm run build -w web
npm run start -w desktop            # enter http://localhost:4000 when asked
npm run dist:win -w desktop         # installer in desktop\release
```

## 6. ChatGPT and other URL-only agents (optional)

The stdio MCP bridge is for assistants that run on a teammate's machine. For
ChatGPT connectors or hosted agents, run the HTTP bridge next to the server and
expose it over HTTPS:

```powershell
$env:WAM_URL = "http://localhost:4000"; $env:MCP_PORT = "4010"; npm run http -w mcp
winget install Cloudflare.cloudflared
cloudflared tunnel --url http://localhost:4010      # prints https://<random>.trycloudflare.com
```

Connector URL: `https://<random>.trycloudflare.com/mcp/<agent token>`. A quick
tunnel URL changes every run; for something permanent use a named Cloudflare
tunnel or Tailscale Funnel.

## 7. The resident coordinator (optional)

A coordinator agent keeps a workspace's people and agents on one plan, from
this machine, without anyone keeping a terminal open. Attach an agent named
**Coordinator** in the workspace, then:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\windows\coordinator.ps1 -Token wam_...
```

With no API key set it thinks with Ollama on the GPU (section 4), so it costs
nothing to leave running. `-Engine claude-code` uses Claude Code on this
machine instead. Add it to Task Scheduler the same way as the server; it waits
for the server if it starts first. See [`coordinator/README.md`](../coordinator/README.md).

## 8. Settings

`.env`:

| Key | Default | Notes |
| --- | --- | --- |
| `PORT` | `4000` | API, websockets, and web UI |
| `HOST` | all interfaces | set to `127.0.0.1` to keep it local only |
| `JWT_SECRET` | generated | session signing; change it and everyone signs in again. The server refuses to start without a real one |
| `TRUST_PROXY` | `0` | proxies in front of the server; per-IP rate limits read the client address through this many hops |
| `WEB_ORIGIN` | `http://localhost:5173` | comma-separated browser origins allowed to call the API, for example `http://192.168.1.20:4000,https://web-ten-rho-95.vercel.app` |
| `DATABASE_URL` | none, required | Postgres connection string, for example the pooled one from Neon |

The web UI served from this process needs no `WEB_ORIGIN` entry; it is the same
origin. Add the Vercel URL only if you want that hosted UI to talk to this
server, and rebuild it with `VITE_API_URL=http://<windows-ip>:4000`.

## 9. Security

This is an MVP. Anyone with a live invite link can join its workspace. Keep the
server on your private network and use [Tailscale](https://tailscale.com) for
teammates who are not on it. Do not forward port 4000 from your router.
