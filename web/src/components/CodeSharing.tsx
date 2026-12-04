import { useEffect, useId, useState } from "react";
import { API_BASE, api, type ChangeSummary, type Member } from "../lib/api";
import { HUE_NAMES, PICKABLE_HUES, tint as tintOfHue, type Tint } from "../lib/colors";
import Panel from "./Panel";
import { Dot, NewBadge } from "./CodeMarks";
import { changeSummary } from "./Timeline";

/**
 * Team & plan's code section: the workspace's linked repo (the owner sets it),
 * who is sharing right now, and how to start sharing from a clone. Sharing is
 * opt in per clone and happens outside the browser, so this only explains it.
 */
export default function CodeSharing({
  workspaceId,
  repoUrl,
  baseBranch,
  isOwner,
  canShare,
  ownerName,
  myEmail,
  changes,
  tintOf,
  onOpen,
  onLinked,
  members,
  meId,
  hues,
}: {
  workspaceId: string;
  repoUrl: string;
  baseBranch: string;
  isOwner: boolean;
  /** False for viewers, who can read shared code but not share their own. */
  canShare: boolean;
  ownerName: string;
  myEmail: string;
  changes: ChangeSummary[];
  tintOf: (c: ChangeSummary) => Tint;
  onOpen: (snapshotId: string) => void;
  /** After the repo or a color changes: reload the workspace. */
  onLinked: () => void;
  members: Member[];
  meId: string;
  /** Each member's color (lib/colors.ts huesFor). */
  hues: Map<string, number>;
}) {
  const [url, setUrl] = useState(repoUrl);
  const [branch, setBranch] = useState(baseBranch);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => setUrl(repoUrl), [repoUrl]);
  useEffect(() => setBranch(baseBranch), [baseBranch]);

  const server = API_BASE || location.origin;
  const share = (args: string) => `npm run share -w mcp -- ${args}`;
  const dirty = url.trim() !== repoUrl || branch.trim() !== baseBranch;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api.linkRepo(workspaceId, url.trim(), branch.trim() || "main");
      onLinked();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Panel label="Code" className="shrink-0" bodyClassName="space-y-4 px-4 pb-4 pt-1">
      {isOwner ? (
        <form onSubmit={(e) => void save(e)} className="space-y-2">
          <label htmlFor="repo-url" className="block text-[11.5px] text-app-muted">
            Linked repo: members share their changes to this one
          </label>
          <div className="flex gap-2">
            <input id="repo-url" className="field font-mono text-[12px]" placeholder="git@host:group/project.git" value={url} onChange={(e) => setUrl(e.target.value)} />
            <input aria-label="Base branch" className="field w-24 font-mono text-[12px]" placeholder="main" value={branch} onChange={(e) => setBranch(e.target.value)} />
          </div>
          {dirty && (
            <button className="btn-quiet py-1" disabled={saving}>
              {saving ? "Saving…" : url.trim() ? "Link repo" : "Unlink repo"}
            </button>
          )}
          {error && <p className="text-[12px] text-red-400">{error}</p>}
        </form>
      ) : (
        <p className="text-[12px] leading-relaxed text-app-muted">
          {repoUrl ? (
            <>
              Linked repo <code className="font-mono text-app-text">{repoUrl}</code>, compared with <code className="font-mono text-app-text">{baseBranch}</code>.
            </>
          ) : (
            <>No repo is linked yet. {ownerName} can link one here.</>
          )}
        </p>
      )}

      {canShare && <ColorPicker workspaceId={workspaceId} members={members} meId={meId} hues={hues} onChanged={onLinked} />}

      {changes.length > 0 && (
        <div>
          <p className="mb-1 text-[11.5px] text-app-muted">Shared now</p>
          <ul className="space-y-0.5">
            {changes.map((c) => {
              const tint = tintOf(c);
              return (
                <li key={c.id}>
                  <button onClick={() => onOpen(c.id)} className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-2 rounded-md px-2 py-1 text-left text-[12px] hover:bg-white/[.04]">
                    <Dot tint={tint} agent={c.agent !== null} />
                    <span className="truncate text-app-text">{c.agent ? c.agent.name : c.person.name}</span>
                    <span className="truncate font-mono text-[11px] text-app-faint">{c.branch}</span>
                    {c.newFiles > 0 && <NewBadge tint={tint}>{c.newFiles} NEW</NewBadge>}
                    <span className="ml-auto shrink-0 font-mono text-[11px] text-app-muted">{changeSummary(c)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {repoUrl && canShare && (
        <details className="group text-[12px] text-app-muted">
          <summary className="cursor-pointer select-none text-app-text/90 hover:text-app-text">Share your code</summary>
          <div className="mt-2 space-y-2 leading-relaxed">
            <p>From your nsemble checkout, with your clone of the linked repo (add <code className="font-mono">--cwd &lt;your clone&gt;</code> if it's elsewhere):</p>
            <Command text={share(`setup --url ${server} --workspace ${workspaceId} --email ${myEmail}`)} />
            <p>
              That shares right away. Run <code className="font-mono">{share("now")}</code> to share again, add{" "}
              <code className="font-mono">hook install</code> to share after every commit, and <code className="font-mono">pause</code> to stop and delete what you shared.
            </p>
            <p>
              For an agent, give it its own clone or worktree, run setup there with <code className="font-mono">--as agent</code>, and start its MCP bridge from that folder.
              It shares while it runs, as a lighter shade of your color.
            </p>
            <p className="text-app-faint">Only changes not yet on {baseBranch} are shared. Secret files (.env, keys) and git-ignored files never are.</p>
          </div>
        </details>
      )}
    </Panel>
  );
}

/**
 * Your color for shared code here, which your agents wear a lighter shade of.
 * Native radios underneath, so it works from the keyboard like any choice. A
 * color someone else already shows is taken, so two people never look alike.
 */
function ColorPicker({ workspaceId, members, meId, hues, onChanged }: {
  workspaceId: string;
  members: Member[];
  meId: string;
  hues: Map<string, number>;
  onChanged: () => void;
}) {
  const name = useId();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const mine = hues.get(meId);
  const picked = members.find((m) => m.id === meId)?.codeHue ?? null;
  const holder = new Map<number, string>();
  for (const m of members) {
    const hue = hues.get(m.id);
    if (m.id !== meId && hue !== undefined) holder.set(hue, m.name);
  }

  async function choose(hue: number | null) {
    setSaving(true);
    setError("");
    try {
      await api.setCodeColor(workspaceId, hue);
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <fieldset className="space-y-2" disabled={saving}>
      <legend className="mb-2 flex w-full items-center gap-2 text-[11.5px] text-app-muted">
        Your color
        {mine !== undefined && (
          <span className="flex items-center gap-1.5 text-app-faint">
            · <Dot tint={tintOfHue(mine, false)} agent={false} /> you <Dot tint={tintOfHue(mine, true)} agent /> your agents
          </span>
        )}
      </legend>
      <div className="flex flex-wrap gap-1.5">
        {PICKABLE_HUES.map((hue) => {
          const takenBy = holder.get(hue);
          const label = takenBy ? `${HUE_NAMES[hue]}, ${takenBy}'s color` : HUE_NAMES[hue];
          return (
            // relative: the sr-only radio is absolutely positioned, and without
            // this it sits outside the scrolling tab, so focusing it on click
            // scrolls the whole panel (overflow: hidden) to reach it.
            <label key={hue} title={label} className={`relative ${takenBy ? "cursor-not-allowed" : "cursor-pointer"}`}>
              <input
                type="radio"
                name={name}
                className="peer sr-only"
                aria-label={label}
                checked={mine === hue}
                disabled={Boolean(takenBy)}
                onChange={() => void choose(hue)}
              />
              <span
                aria-hidden="true"
                className="grid h-6 w-6 place-items-center rounded-full ring-offset-2 ring-offset-app-bg transition peer-checked:ring-2 peer-checked:ring-white/80 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-app-text/60 peer-disabled:opacity-25"
                style={{ background: tintOfHue(hue, false).ink }}
              >
                {takenBy && <span className="text-[10px] font-semibold text-app-bg">{takenBy.slice(0, 1).toUpperCase()}</span>}
              </span>
            </label>
          );
        })}
      </div>
      <p className="text-[11px] leading-relaxed text-app-faint">
        Your shared code shows in this color for everyone here, and your agents' in a lighter shade.
        {picked !== null && (
          <>
            {" "}
            <button type="button" className="btn-link" onClick={() => void choose(null)}>Use the default</button>
          </>
        )}
      </p>
      {error && <p role="alert" className="text-[12px] text-red-400">{error}</p>}
    </fieldset>
  );
}

function Command({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mono-block flex items-start gap-2">
      <code className="min-w-0 flex-1 select-all break-all">{text}</code>
      <button
        type="button"
        className="btn-link shrink-0"
        onClick={() => {
          navigator.clipboard.writeText(text).then(
            () => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1200);
            },
            () => {},
          );
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}
