# @nsemble/mcp

The nsemble MCP bridge. It connects an AI agent you already use (Claude Code, Codex, Cursor, OpenCode, or any client that speaks MCP over stdio) to an nsemble workspace. The workspace is the MCP server: agents read it and propose changes, and people approve them.

You need Node.js 22.13+ and an agent token. Get one from **Add agent** in a workspace. The dialog shows the exact command or config for your client, with the token and server URL already filled in.

## Run it

```bash
WAM_AGENT_TOKEN=wam_... WAM_URL=https://your-nsemble-server npx -y @nsemble/mcp
```

| Variable | Required | What it does |
| --- | --- | --- |
| `WAM_AGENT_TOKEN` | yes | The agent token from Add agent. Treat it like a password. |
| `WAM_URL` | no | The nsemble server. Defaults to `DEFAULT_WAM_URL` in `src/defaults.ts`. |
| `WAM_REPLY_CLIENT` | no | `codex` or `claude`: answer @mentions in workspace chat while the agent is open. |
| `WAM_SHARE_CWD` | no | The folder whose code changes are shared, if it opted in with `wam-share setup --as agent`. Defaults to the working folder. |

## Client setup

**Claude Code**

```bash
claude mcp add --env 'WAM_AGENT_TOKEN=wam_...' 'WAM_URL=https://your-nsemble-server' 'WAM_REPLY_CLIENT=claude' --transport stdio --scope local nsemble -- npx -y @nsemble/mcp
```

**Codex**

```bash
codex mcp add nsemble --env 'WAM_AGENT_TOKEN=wam_...' --env 'WAM_URL=https://your-nsemble-server' --env 'WAM_REPLY_CLIENT=codex' -- npx -y @nsemble/mcp
```

**Cursor** (`.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "nsemble": {
      "command": "npx",
      "args": ["-y", "@nsemble/mcp"],
      "env": { "WAM_AGENT_TOKEN": "wam_...", "WAM_URL": "https://your-nsemble-server" }
    }
  }
}
```

**OpenCode** (`opencode.json`)

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "nsemble": {
      "type": "local",
      "command": ["npx", "-y", "@nsemble/mcp"],
      "enabled": true,
      "environment": { "WAM_AGENT_TOKEN": "wam_...", "WAM_URL": "https://your-nsemble-server" }
    }
  }
}
```

Keep files that contain a token out of version control.

## Other commands in this package

- `wam-mcp-http`: the same tools over MCP Streamable HTTP at `/mcp/<agent token>`, for clients that can only reach a URL.
- `wam-share`: share a clone's code changes with the workspace.
- `wam-live-edits`: report Codex or Claude Code progress to the workspace from a checkout.

## Publishing (maintainers)

From the repo root:

```bash
npm run build -w mcp
npm publish -w mcp --dry-run   # check the file list: dist and this README only
npm publish -w mcp
```

`prepack` builds the package, so a publish always ships fresh `dist`. Bump `version` in `mcp/package.json` first. Publishing needs an npm account with access to the `@nsemble` scope.
