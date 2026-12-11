import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, API_BASE, type AgentInfo } from "../lib/api";
import { useDemo } from "../lib/demo";
import { desktop } from "../lib/desktop";
import OpenCodeSetup, { starterPrompt } from "./OpenCodeSetup";
import SetupCode, { CopySetupText } from "./SetupCode";

const clients = [
  { id: "codex", name: "Codex" },
  { id: "claude", name: "Claude Code" },
  { id: "opencode", name: "OpenCode" },
] as const;

type Client = typeof clients[number];
type IssuedAgent = { id: string; token: string };

function terminalCommand(client: "codex" | "claude", workspaceId: string, serverName: string, token: string, serverURL: string) {
  const url = serverURL.replaceAll("'", "%27");
  return `npm run --silent live-edits -w mcp -- connect --client ${client} --workspace '${workspaceId}' --name '${serverName}' --url '${url}' --token '${token}'`;
}

/** In `npm run demo:city`: one line that needs no nsemble checkout (scripts/demo-city/join.mjs). */
function demoCommand(client: "codex" | "claude", joinUrl: string, token: string) {
  return `npx -y ${joinUrl} ${client} --server ${location.origin} --token ${token}`;
}

export default function AgentSetup({ id, open, workspaceId, agents, onChanged, onClose }: {
  id: string;
  open: boolean;
  workspaceId: string;
  agents: AgentInfo[];
  onChanged: () => void;
  onClose: () => void;
}) {
  const [client, setClient] = useState<Client | null>(null);
  const [name, setName] = useState("");
  const [canWrite, setCanWrite] = useState(false);
  const [issued, setIssued] = useState<IssuedAgent | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const creating = useRef(false);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const [showPrompt, setShowPrompt] = useState(false);
  const serverURL = desktop?.serverURL ?? (API_BASE || location.origin);
  const firstCall = agents.find((agent) => agent.id === issued?.id)?.lastSeenAt;
  const serverName = issued ? `nsemble-${issued.id.slice(0, 8)}` : "nsemble";
  const prompt = starterPrompt(serverName);
  const demo = useDemo();

  useEffect(() => {
    if (issued) resultHeading.current?.focus();
  }, [issued]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!client || creating.current || issued) return;
    creating.current = true;
    setBusy(true);
    setError("");
    try {
      const { agent, token } = await api.createAgent(workspaceId, name.trim() || client.name, canWrite ? ["read", "propose", "write"] : ["read", "propose"]);
      setIssued({ id: agent.id, token });
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      creating.current = false;
      setBusy(false);
    }
  }

  function done() {
    setIssued(null);
    setClient(null);
    setName("");
    setCanWrite(false);
    setShowPrompt(false);
    onClose();
  }

  return (
    <div id={id} hidden={!open}>
      <section aria-label="Add agent" className="mb-3 space-y-3 rounded border border-white/15 bg-white/[.045] p-3">
        {!issued && <div>
          <p id={`${id}-client`} className="mb-2 text-[12px] text-app-muted">Choose your agent</p>
          <div role="group" aria-labelledby={`${id}-client`} className="flex flex-wrap gap-2">
            {clients.map((option) => (
              <button
                key={option.id}
                type="button"
                aria-pressed={client?.id === option.id}
                disabled={busy}
                className="rounded border border-white/[.16] px-3 py-1.5 text-[12px] font-medium text-app-text transition hover:bg-white/10 aria-pressed:border-app-accent/60 aria-pressed:bg-app-accent/10 aria-pressed:text-app-accent disabled:opacity-50"
                onClick={() => { setClient(option); setError(""); }}
              >
                {option.name}
              </button>
            ))}
          </div>
        </div>}

        {client && !issued && (
          <form className="space-y-2.5 border-t border-white/10 pt-3" onSubmit={create}>
            <label className="block space-y-1.5 text-[12px] text-app-muted">
              <span>Agent name (optional)</span>
              <input className="field" placeholder={client.name} value={name} disabled={busy} onChange={(event) => setName(event.target.value)} />
            </label>
            <label className="flex items-start gap-2 text-[12px] text-app-muted">
              <input type="checkbox" checked={canWrite} disabled={busy} onChange={(event) => setCanWrite(event.target.checked)} className="mt-0.5 accent-[#ff6b47]" />
              <span>Allow direct writes without approval</span>
            </label>
            <button className="btn-go" disabled={busy}>{busy ? "Creating…" : "Generate setup"}</button>
            {error && <p role="alert" className="text-[12px] text-red-300">Couldn’t create the agent. {error}</p>}
          </form>
        )}

        {client && issued && (
          <div className="space-y-3 text-[12px] text-app-muted">
            <h3 ref={resultHeading} tabIndex={-1} className="font-medium text-app-text">{client.name} setup</h3>
            {client.id === "opencode" ? (
              <OpenCodeSetup token={issued.token} serverURL={serverURL} serverName={serverName} inline />
            ) : demo ? (
              <>
                <p>Paste this into a terminal. It downloads the game, opens {client.name} in it with nsemble connected, and puts its changes in the game everyone sees.</p>
                <SetupCode
                  title="Terminal"
                  value={demoCommand(client.id, demo.joinUrl, issued.token)}
                  preview={demoCommand(client.id, demo.joinUrl, "••••••••")}
                  copyLabel="Copy command"
                  terminal
                />
              </>
            ) : (
              <>
                <p>Run this from your nsemble checkout. It connects {client.name}, shares progress, and lets it answer your @mentions while it’s open.</p>
                <SetupCode
                  title="Terminal"
                  value={terminalCommand(client.id, workspaceId, serverName, issued.token, serverURL)}
                  preview={terminalCommand(client.id, workspaceId, serverName, "••••••••", serverURL)}
                  copyLabel="Copy setup command"
                  terminal
                />
                <p>Working in a different checkout? Append <code className="text-app-text">--cwd "/path/to/project"</code> to the command.</p>
              </>
            )}
            {!(demo && client.id !== "opencode") && <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <p>{client.id === "opencode" ? `Restart ${client.name}` : `Open ${client.name} in your project`}, then paste the starter prompt.</p>
              <CopySetupText value={prompt} label="Copy starter prompt" onError={() => setShowPrompt(true)} />
              {showPrompt && <p className="w-full text-app-text">{prompt}</p>}
            </div>}
            <details className="rounded border border-white/10 px-3 py-2">
              <summary className="cursor-pointer text-app-muted">Show one-time token</summary>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <code className="min-w-0 flex-1 break-all text-app-text">{issued.token}</code>
                <CopySetupText value={issued.token} label="Copy token" />
              </div>
            </details>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p role="status" className={firstCall ? "text-app-accent" : undefined}>{firstCall ? "Connected" : "Waiting for first connection…"}</p>
              <button type="button" className="btn-quiet px-3 py-1" onClick={done}>Done</button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
