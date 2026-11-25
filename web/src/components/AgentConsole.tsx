import { useEffect, useRef, useState } from "react";
import { useMessageBox } from "./Splitter";
import { api, type AgentInfo } from "../lib/api";
import { desktop, isDesktop } from "../lib/desktop";
import { PROVIDERS, runAgent, type ConsoleItem, type Provider } from "../lib/agent";
import CodexConsole from "./CodexConsole";
import OpenCodeConsole from "./OpenCodeConsole";

export default function AgentConsole(props: { workspaceId: string; meId: string; meName: string; agents: AgentInfo[]; onChanged: () => void }) {
  const [engine, setEngine] = useState("codex");
  useEffect(() => { void desktop?.settings.get("console.engine").then((value) => { if (value === "api" || value === "opencode") setEngine(value); }); }, []);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-white/[.06] px-3 py-2" role="tablist" aria-label="Agent connection">
        {[{ id: "codex", label: "Codex" }, { id: "opencode", label: "OpenCode" }, { id: "api", label: "Model API" }].map((option) => (
          <button key={option.id} role="tab" aria-selected={engine === option.id} className={engine === option.id ? "btn-quiet py-1 text-app-text" : "btn-link px-3 py-1"} onClick={() => { setEngine(option.id); void desktop?.settings.set("console.engine", option.id); }}>{option.label}</button>
        ))}
      </div>
      {engine === "codex" ? <CodexConsole workspaceId={props.workspaceId} onChanged={props.onChanged} /> : engine === "opencode" ? <OpenCodeConsole key={`${props.workspaceId}:${props.meId}`} {...props} /> : <ModelConsole {...props} />}
    </div>
  );
}

/**
 * Run a model as an nsemble agent from the desktop app. It attaches to the
 * workspace as its own agent (read + propose), so every tool call is
 * attributed and every write waits for a human.
 */
function ModelConsole({
  workspaceId,
  meId,
  meName,
  agents,
  onChanged,
}: {
  workspaceId: string;
  meId: string;
  meName: string;
  agents: AgentInfo[];
  onChanged: () => void;
}) {
  const [provider, setProvider] = useState<Provider>("openai");
  // The task box can be dragged taller by its top edge.
  const box = useMessageBox("wam.layout.console-box-height", "Resize the task box");
  const [model, setModel] = useState(PROVIDERS.openai.defaultModel);
  const [models, setModels] = useState<string[]>([]);
  const [apiKey, setApiKey] = useState("");
  const [ollamaHost, setOllamaHost] = useState("");
  const [agentToken, setAgentToken] = useState<string | null>(null);
  const [task, setTask] = useState("");
  const [items, setItems] = useState<ConsoleItem[]>([]);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("");
  const [showSetup, setShowSetup] = useState(true);
  const cancelled = useRef(false);
  // Skip saving the initial "openai" before the saved provider has been read.
  const providerLoaded = useRef(false);
  const nextId = useRef(1);
  const bottom = useRef<HTMLDivElement>(null);

  const agentName = `${meName}'s desktop console`;
  const tokenKey = `console.agent.${workspaceId}`;
  const attached = agentToken !== null && agents.some((a) => a.name === agentName);
  // Names aren't unique, but this console's agent is always mine.
  const mine = agents.find((a) => a.name === agentName && a.ownerId === meId);
  const held = mine?.control && mine.control.state !== "running" ? mine.control.state : null;

  useEffect(() => {
    if (!desktop) return;
    // A saved provider always wins. With none saved and no key, start on local Ollama (no key needed).
    void desktop.settings.get("console.provider").then(async (p) => {
      if (p && p in PROVIDERS) setProvider(p as Provider);
      else if (!(await desktop!.secrets.get("provider.openai.key"))) setProvider("ollama");
      providerLoaded.current = true;
    });
    void desktop.settings.get("ollama.host").then((h) => setOllamaHost(h ?? ""));
    void desktop.secrets.get(tokenKey).then(setAgentToken);
  }, [tokenKey]);

  useEffect(() => {
    if (!desktop) return;
    setModel(PROVIDERS[provider].defaultModel);
    setModels([]);
    void desktop.secrets.get(`provider.${provider}.key`).then((k) => setApiKey(k ?? ""));
    if (providerLoaded.current) void desktop.settings.set("console.provider", provider);
  }, [provider]);

  useEffect(() => { bottom.current?.scrollIntoView({ block: "end" }); }, [items.length]);

  if (!isDesktop) {
    return (
      <div className="p-4 text-[12.5px] leading-relaxed text-app-muted">
        Run OpenAI, Grok, Claude, or a local Ollama model as an agent in this workspace from the nsemble desktop app.
        In the browser, attach your assistant over MCP from the Agents panel instead.
      </div>
    );
  }

  async function saveKey(value: string) {
    setApiKey(value);
    await desktop!.secrets.set(`provider.${provider}.key`, value || null);
  }
  async function saveOllama(value: string) {
    setOllamaHost(value);
    await desktop!.settings.set("ollama.host", value || null);
  }
  async function loadModels() {
    try {
      const list = await desktop!.llm.models(provider);
      setModels(list);
      setStatus(`${list.length} models`);
      if (list.length && !list.includes(model)) setModel(list[0]);
    } catch (err) {
      setStatus((err as Error).message);
    }
  }
  async function attach() {
    try {
      const { token } = await api.createAgent(workspaceId, agentName, ["read", "propose"]);
      await desktop!.secrets.set(tokenKey, token);
      setAgentToken(token);
      setStatus("Attached with read + propose.");
      onChanged();
    } catch (err) {
      setStatus((err as Error).message);
    }
  }
  async function detach() {
    await desktop!.secrets.set(tokenKey, null);
    setAgentToken(null);
  }
  async function run() {
    const prompt = task.trim();
    if (!prompt || !agentToken) return;
    setTask("");
    setRunning(true);
    setShowSetup(false);
    cancelled.current = false;
    await runAgent({
      task: prompt,
      provider,
      model,
      agentToken,
      agentName,
      userName: meName,
      cancelled: () => cancelled.current,
      emit: (item) => setItems((prev) => [...prev, { ...item, id: nextId.current++ }]),
    });
    setRunning(false);
  }

  const ready = attached && Boolean(model) && (!PROVIDERS[provider].needsKey || Boolean(apiKey));
  const canRun = Boolean(task.trim()) && ready;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-white/[.06] px-3 py-2">
        <select className="field w-36 shrink-0 py-1 text-[12px]" value={provider} onChange={(e) => setProvider(e.target.value as Provider)}>
          {(Object.keys(PROVIDERS) as Provider[]).map((p) => <option key={p} value={p}>{PROVIDERS[p].label}</option>)}
        </select>
        <input className="field min-w-[7rem] flex-1 py-1 font-mono text-[12px]" value={model} onChange={(e) => setModel(e.target.value)} placeholder="model" list="nsemble-models" />
        <datalist id="nsemble-models">{models.map((m) => <option key={m} value={m} />)}</datalist>
        <button className="btn-link shrink-0" onClick={() => setShowSetup(!showSetup)}>{showSetup ? "hide" : "setup"}</button>
      </div>

      {showSetup && (
        <div className="space-y-2 border-b border-white/[.06] px-3 py-2">
          <div className="flex gap-2">
            {PROVIDERS[provider].needsKey ? (
              <input className="field py-1" type="password" placeholder={`${PROVIDERS[provider].label} API key · encrypted on this machine`} value={apiKey} onChange={(e) => void saveKey(e.target.value)} />
            ) : (
              <input className="field py-1" placeholder="Ollama host, e.g. http://192.168.1.20:11434" value={ollamaHost} onChange={(e) => void saveOllama(e.target.value)} />
            )}
            <button className="btn-quiet py-1" onClick={loadModels}>Load models</button>
          </div>
          <p className="text-[11px] leading-snug text-app-faint">
            This runs an agent inside nsemble. To connect Claude Code or Codex instead, use Team & plan → Agents → + attach.
          </p>
          <div className="flex items-center justify-between gap-2 text-[12px]">
            {attached ? (
              <span className="text-app-muted"><span className="agent-dot-dark" />attached as {agentName} · <button className="btn-link" onClick={detach}>detach</button></span>
            ) : (
              <button className="btn-quiet py-1" onClick={attach}>Attach this console as an agent</button>
            )}
            {status && <span className="truncate font-mono text-[10.5px] text-app-faint">{status}</span>}
          </div>
        </div>
      )}

      {held && mine && (
        <div role="status" className="flex items-center justify-between gap-2 border-b border-white/[.06] bg-amber-300/[.06] px-3 py-2 text-[12px]">
          <span className="text-amber-200">A teammate {held === "paused" ? "paused" : "stopped"} this agent. Runs stop at its first tool call until you resume it.</span>
          <button className="btn-link shrink-0" onClick={async () => { await api.controlAgent(workspaceId, mine.id, "resume"); onChanged(); }}>resume</button>
        </div>
      )}

      <div className="scroll min-h-0 flex-1 overflow-y-auto px-3 py-2 text-[12.5px]">
        {items.length === 0 && (
          <p className="text-app-muted">
            Give the agent a task. It orients itself with wam_context, says what it is about to do in the timeline, and queues any change as a proposal for the team to approve.
          </p>
        )}
        {items.map((it) => <Item key={it.id} item={it} />)}
        <div ref={bottom} />
      </div>

      {box.divider}
      <form className={`flex shrink-0 gap-2 p-2.5 ${box.sized ? "items-end" : ""}`} onSubmit={(e) => { e.preventDefault(); void run(); }}>
        <textarea
          ref={box.ref} style={box.style} className={`field flex-1 ${box.sized ? "" : "min-h-[2.4rem] max-h-32"}`}
          rows={1}
          placeholder={ready ? "What should the agent do? ⌘↵ to run" : "Finish setup above, then give the agent a task"}
          value={task}
          onChange={(e) => setTask(e.target.value)}
          onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); void run(); } }}
        />
        {running ? (
          <button type="button" className="btn-quiet" onClick={() => { cancelled.current = true; }}>Stop</button>
        ) : (
          <button className="btn-go" disabled={!canRun}>Run</button>
        )}
      </form>
    </div>
  );
}

function Item({ item }: { item: ConsoleItem }) {
  const [open, setOpen] = useState(false);
  switch (item.kind) {
    case "user":
      return (
        <div className="mb-2 rounded-lg bg-white/[.04] p-2">
          <div className="label">{item.title}</div>
          <div className="mt-0.5 whitespace-pre-wrap">{item.body}</div>
        </div>
      );
    case "assistant":
      return (
        <div className="mb-2">
          <div className="label"><span className="agent-dot-dark" />{item.title}</div>
          <div className="mt-0.5 whitespace-pre-wrap">{item.body}</div>
        </div>
      );
    case "toolCall":
      return (
        <div className="mb-1 truncate pl-2 font-mono text-[11px] text-amber-300">
          → {item.title} {item.body !== "{}" && <span className="text-app-faint">{item.body.slice(0, 160)}</span>}
        </div>
      );
    case "toolResult":
      return (
        <div className="mb-1.5 pl-2 font-mono text-[11px] text-app-faint">
          <button onClick={() => setOpen(!open)}>← {item.title} · {item.body.length} chars {open ? "▾" : "▸"}</button>
          {open && <pre className="mono-block scroll mt-1 max-h-56 overflow-auto whitespace-pre-wrap text-app-muted">{item.body}</pre>}
        </div>
      );
    case "error":
      return <div className="mb-2 text-red-400">{item.body}</div>;
    case "done":
      return <div className="mb-2 font-mono text-[11px] text-app-accent">✓ {item.body}</div>;
  }
}
