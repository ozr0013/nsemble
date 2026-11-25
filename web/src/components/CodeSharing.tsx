import { useEffect, useState } from "react";
import { API_BASE, api, type ChangeSummary } from "../lib/api";
import type { Tint } from "../lib/colors";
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
  onLinked: () => void;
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
