import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, API_BASE, type AgentInfo } from "../lib/api";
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

function terminalCommand(client: "codex" | "claude", serverName: string, token: string, serverURL: string) {
  const url = serverURL.replaceAll("'", "%27");
  const vars = `'WAM_AGENT_TOKEN=${token}'`;
  const endpoint = `'WAM_URL=${url}'`;
  const launch = '-- node "$PWD/mcp/dist/index.js"';
  return client === "codex"
    ? `codex mcp add ${serverName} --env ${vars} --env ${endpoint} ${launch}`
    : `claude mcp add --env ${vars} ${endpoint} --transport stdio --scope user ${serverName} ${launch}`;
}

function launchWithProgress(client: "codex" | "claude", token: string, serverURL: string) {
  return `WAM_URL='${serverURL.replaceAll("'", "%27")}' WAM_AGENT_TOKEN='${token}' ${client}`;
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
      <section aria-label="Connect agent" className="mb-3 space-y-3 rounded-xl border border-white/15 bg-white/[.045] p-3">
        {!issued && <div>
          <p id={`${id}-client`} className="mb-2 text-[12px] text-app-muted">Choose your agent</p>
          <div role="group" aria-labelledby={`${id}-client`} className="flex flex-wrap gap-2">
            {clients.map((option) => (
              <button
                key={option.id}
                type="button"
                aria-pressed={client?.id === option.id}
                disabled={busy}
                className="rounded-lg border border-white/[.16] px-3 py-1.5 text-[12px] font-medium text-app-text transition hover:bg-white/10 aria-pressed:border-app-accent/60 aria-pressed:bg-app-accent/10 aria-pressed:text-app-accent disabled:opacity-50"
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
            ) : (
              <>
                <p>From your nsemble checkout, run <code className="text-app-text">npm run build -w mcp</code>, then run this command in the same terminal.</p>
                <SetupCode
                  title="Terminal"
                  value={terminalCommand(client.id, serverName, issued.token, serverURL)}
                  preview={terminalCommand(client.id, serverName, "••••••••", serverURL)}
                  copyLabel="Copy command"
                  terminal
                />
                <details className="rounded-lg border border-white/10 px-3 py-2">
                  <summary className="cursor-pointer text-app-text">Enable live progress in Chat</summary>
                  <div className="mt-2 space-y-2">
                    <p>From your nsemble checkout, install hooks for {client.name}. Replace the example path with the project where your agent works.</p>
                    <SetupCode
                      title="Install hooks"
                      value={`npm run live-edits -w mcp -- setup --client ${client.id} --cwd "/path/to/agent-checkout"`}
                      copyLabel="Copy install command"
                      terminal
                    />
                    <p>Start {client.name} from the agent checkout. On Windows, set <code>WAM_URL</code> and <code>WAM_AGENT_TOKEN</code> in the shell before launching.</p>
                    <SetupCode
                      title="Launch in macOS or Linux"
                      value={launchWithProgress(client.id, issued.token, serverURL)}
                      preview={launchWithProgress(client.id, "••••••••", serverURL)}
                      copyLabel="Copy launch command"
                      terminal
                    />
                  </div>
                </details>
              </>
            )}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <p>Restart {client.name}, then paste the starter prompt.</p>
              <CopySetupText value={prompt} label="Copy starter prompt" onError={() => setShowPrompt(true)} />
              {showPrompt && <p className="w-full text-app-text">{prompt}</p>}
            </div>
            <details className="rounded-lg border border-white/10 px-3 py-2">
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
