import { useEffect, useState } from "react";
import { api, type CoordinatorInfo, type CoordinatorProviderId } from "../lib/api";
import ConfirmDialog from "./ConfirmDialog";
import Panel, { clock } from "./Panel";

const STATUS: Record<NonNullable<CoordinatorInfo["status"]>, { label: string; dot: string }> = {
  starting: { label: "Starting…", dot: "bg-amber-300" },
  running: { label: "Running", dot: "bg-app-accent shadow-[0_0_0_3px_rgba(255,107,71,.22)]" },
  paused: { label: "Paused", dot: "bg-amber-300" },
  error: { label: "Needs attention", dot: "bg-red-400" },
};

/**
 * The workspace's master agent: a resident agent that keeps the team and its
 * agents on one plan. Any member who can edit turns it on by choosing a model
 * and pasting an API key. The key is encrypted on the server and never shown
 * again, to anyone. Like every agent, it only proposes; people approve.
 */
export default function MasterAgent({
  workspaceId,
  readOnly = false,
  refreshKey,
}: {
  workspaceId: string;
  readOnly?: boolean;
  /** Changes when the workspace's agents do, which is when this may have changed too. */
  refreshKey?: unknown;
}) {
  const [info, setInfo] = useState<CoordinatorInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // "add" a first key, "key" to replace it, "model" to change only the model.
  const [editing, setEditing] = useState<null | "add" | "key" | "model">(null);
  const [provider, setProvider] = useState<CoordinatorProviderId>("anthropic");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmOff, setConfirmOff] = useState(false);

  async function load() {
    try {
      setInfo(await api.coordinator(workspaceId));
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  }

  useEffect(() => {
    void load();
  }, [workspaceId, refreshKey]);

  // While it starts up, check back until it says how it went.
  useEffect(() => {
    if (info?.status !== "starting") return;
    const t = setInterval(() => void load(), 4000);
    return () => clearInterval(t);
  }, [info?.status, workspaceId]);

  const providers = info?.providers ?? [];
  const chosen = providers.find((p) => p.id === provider);

  function open(mode: "add" | "key" | "model") {
    setEditing(mode);
    setError(null);
    setApiKey("");
    const start = info?.provider ?? providers[0]?.id ?? "anthropic";
    setProvider(start);
    setModel(mode === "model" || mode === "key" ? info?.model ?? "" : "");
  }

  function close() {
    setEditing(null);
    setApiKey("");
    setError(null);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const keepKey = editing === "model" && provider === info?.provider;
      const next = await api.setCoordinator(workspaceId, {
        provider,
        model: model.trim() || undefined,
        ...(keepKey || !chosen?.needsKey ? {} : { apiKey }),
      });
      setInfo(next);
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
      setApiKey(""); // never keep a key around in the page longer than needed
    }
  }

  const needsKey = Boolean(chosen?.needsKey) && !(editing === "model" && provider === info?.provider);
  const canSave = !saving && Boolean(chosen) && (!needsKey || apiKey.trim().length > 0);

  const form = editing && (
    <form onSubmit={save} className="mt-2 space-y-2 rounded-lg bg-white/[.04] p-2.5" autoComplete="off">
      <label className="block text-[12px] text-app-muted">
        Model provider
        <select
          className="field mt-1"
          value={provider}
          onChange={(e) => { setProvider(e.target.value as CoordinatorProviderId); setModel(""); }}
        >
          {providers.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
      </label>
      {needsKey && (
        <label className="block text-[12px] text-app-muted">
          {chosen?.label} API key
          <input
            className="field mt-1 font-mono"
            type="password"
            autoFocus
            autoComplete="off"
            spellCheck={false}
            placeholder={provider === "anthropic" ? "sk-ant-…" : provider === "xai" ? "xai-…" : "sk-…"}
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
          />
        </label>
      )}
      <label className="block text-[12px] text-app-muted">
        Model <span className="text-app-faint">(optional)</span>
        <input
          className="field mt-1 font-mono"
          placeholder={chosen?.defaultModel ?? ""}
          value={model}
          spellCheck={false}
          onChange={(e) => setModel(e.target.value)}
        />
      </label>
      <p className="text-[11.5px] leading-snug text-app-faint">
        {needsKey
          ? "The key is encrypted on the server and never shown again, to you or anyone else. It's used only to run this workspace's master agent, and it's deleted when the master agent is turned off or you leave the workspace."
          : "Runs on this server's own GPU, so there's no key to add."}
      </p>
      <div className="flex items-center gap-2">
        <button className="btn-go py-1" disabled={!canSave}>
          {saving ? "Saving…" : editing === "add" ? "Start master agent" : "Save"}
        </button>
        <button type="button" className="btn-link" onClick={close}>cancel</button>
      </div>
      {error && <p role="alert" className="text-[12px] text-red-300">{error}</p>}
    </form>
  );

  const status = info?.status ? STATUS[info.status] : null;

  return (
    <Panel
      label="Master Agent"
      className="shrink-0"
      right={
        info?.configured && status ? (
          <span className="flex items-center gap-1.5 font-mono text-[10.5px] text-app-muted">
            <span className={`h-1.5 w-1.5 rounded-full ${status.dot}`} />
            {status.label}
          </span>
        ) : undefined
      }
      bodyClassName="px-4 pb-2"
    >
      {loadError && <p className="text-[12px] text-red-300">Couldn't load the master agent: {loadError}</p>}

      {info && !info.configured && (
        <>
          <p className="text-[12.5px] text-app-muted">
            Keeps the team and its agents on one plan: welcomes agents, flags proposals that collide, and suggests the next
            step. It only proposes; people approve.
          </p>
          {readOnly ? (
            <p className="mt-1 text-[12px] text-app-faint">Not set up. A member can turn it on with an API key.</p>
          ) : (
            !editing && (
              <button className="btn-quiet mt-2 py-1" onClick={() => open("add")} disabled={!providers.length}>
                Add an API key to start it
              </button>
            )
          )}
          {!providers.length && <p className="mt-1 text-[12px] text-app-faint">No model providers are available on this server.</p>}
        </>
      )}

      {info?.configured && (
        <>
          <p className="text-[12.5px] text-app-text">
            {info.providerLabel} <span className="font-mono text-app-muted">{info.model}</span>
          </p>
          <p className="mt-0.5 font-mono text-[10.5px] text-app-faint">
            {info.keyHint ? `key …${info.keyHint} · ` : ""}added by {info.setBy?.name ?? "a member"}
            {info.updatedAt ? ` · ${clock(info.updatedAt)}` : ""}
          </p>
          {info.statusMessage && (
            <p className={`mt-1 text-[12px] ${info.status === "error" ? "text-red-300" : "text-app-muted"}`}>{info.statusMessage}</p>
          )}
          {info.status === "starting" && !info.statusMessage && (
            <p className="mt-1 text-[12px] text-app-muted">It will introduce itself in the chat once it's up.</p>
          )}
          {!readOnly && !editing && (
            <div className="mt-1.5 flex flex-wrap gap-x-3 text-[11.5px]">
              <button className="btn-link" onClick={() => open("key")}>replace key</button>
              <button className="btn-link" onClick={() => open("model")}>change model</button>
              <button className="btn-link" onClick={() => setConfirmOff(true)}>turn off</button>
            </div>
          )}
        </>
      )}

      {form}

      {confirmOff && (
        <ConfirmDialog
          label="Master agent"
          title="Turn off the master agent?"
          confirmLabel="Turn off"
          busyLabel="Turning off…"
          onClose={() => setConfirmOff(false)}
          onConfirm={async () => {
            setInfo(await api.removeCoordinator(workspaceId));
            setConfirmOff(false);
          }}
        >
          It stops right away and its API key is deleted from the server. Anyone who can edit can turn it on again with a key.
        </ConfirmDialog>
      )}
    </Panel>
  );
}
