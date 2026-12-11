import { useCallback, useEffect, useRef, useState } from "react";
import { api, type AgentInfo, type Invite, type Member } from "../lib/api";
import { useDemo } from "../lib/demo";
import { desktop } from "../lib/desktop";
import { firstFocusable, reveal } from "../lib/reveal";
import Panel from "./Panel";

const EXPIRIES: [number, string][] = [[24, "1 day"], [24 * 7, "7 days"], [24 * 30, "30 days"]];

/** Who's here. The owner also invites people and manages their roles from this panel. */
export default function Members({
  workspaceId,
  members,
  online,
  agents = [],
  meId,
  isOwner,
  onChanged,
  inviteRequest,
}: {
  workspaceId: string;
  members: Member[];
  online: { kind: string; id: string }[];
  agents?: AgentInfo[];
  meId: string;
  isOwner: boolean;
  onChanged: () => void;
  /** Changes each time someone asks to invite from elsewhere (the header, Get started): goes to the invite form. */
  inviteRequest?: number;
}) {
  const inviteArea = useRef<HTMLDivElement>(null);
  // Only the owner can invite; anyone else who asks is told who can.
  const [askedToInvite, setAskedToInvite] = useState(false);
  const pendingReveal = useRef(false);
  useEffect(() => {
    if (!inviteRequest) return;
    pendingReveal.current = true;
    if (!isOwner) setAskedToInvite(true);
  }, [inviteRequest, isOwner]);
  // Runs in the same commit when the invite area is already there, otherwise once the note appears.
  useEffect(() => {
    if (!pendingReveal.current || !inviteArea.current) return;
    pendingReveal.current = false;
    reveal(inviteArea.current, isOwner ? firstFocusable(inviteArea.current) : inviteArea.current);
  }, [inviteRequest, askedToInvite, isOwner]);
  const ownerName = members.find((m) => m.role === "owner")?.name ?? "the owner";
  const [invites, setInvites] = useState<Invite[]>([]);
  const [role, setRole] = useState("member");
  const [hours, setHours] = useState(24 * 7);
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // The demo's owner is on localhost, which is no use to anyone they invite.
  const demo = useDemo();
  const [error, setError] = useState("");

  const loadInvites = useCallback(async () => {
    if (isOwner) setInvites((await api.invites(workspaceId)).invites);
  }, [workspaceId, isOwner]);
  useEffect(() => { void loadInvites().catch((err: Error) => setError(err.message)); }, [loadInvites]);

  /** Runs an owner action, surfacing a failure instead of dropping it. */
  async function attempt(action: () => Promise<unknown>) {
    setError("");
    try { await action(); } catch (err) { setError((err as Error).message); }
  }

  const createInvite = () => attempt(async () => {
    const { token } = await api.createInvite(workspaceId, role, hours);
    // The token can't be read back later, so this is the one chance to copy it.
    setLink(`${desktop?.serverURL ?? demo?.publicUrl ?? location.origin}/invite/${token}`);
    setCopied(false);
    await loadInvites();
  });

  async function copyLink() {
    await navigator.clipboard?.writeText(link ?? "").then(() => setCopied(true), () => {});
  }

  const isOn = (id: string) => online.some((p) => p.kind === "user" && p.id === id);
  const onlineCount = members.filter((m) => isOn(m.id)).length;
  return (
    <Panel label={`People · ${members.length}${onlineCount > 0 ? ` · ${onlineCount} online` : ""}`} className="shrink-0" bodyClassName="px-4 py-2">
      <ul className="space-y-1 text-[13px]">
        {members.map((m) => {
          const owned = agents.filter((a) => a.ownerId === m.id);
          const manageable = isOwner && m.id !== meId && m.role !== "owner";
          return (
            <li key={m.id} className="group">
              <div className="flex items-center justify-between gap-3">
                <span className="flex items-center gap-2 truncate">
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${isOn(m.id) ? "bg-app-accent" : "bg-white/15"}`} />
                  <span className="truncate">{m.name}</span>
                </span>
                {manageable ? (
                  <span className="flex shrink-0 items-center gap-2">
                    <button
                      className="btn-link opacity-0 transition focus:opacity-100 group-hover:opacity-100"
                      onClick={() => void attempt(async () => { await api.removeMember(workspaceId, m.id); onChanged(); })}
                    >
                      remove
                    </button>
                    <select
                      aria-label={`Role for ${m.name}`}
                      className="rounded bg-white/[.06] px-1 py-0.5 font-mono text-[10px] text-app-muted"
                      value={m.role}
                      onChange={(e) => void attempt(async () => { await api.setMemberRole(workspaceId, m.id, e.target.value); onChanged(); })}
                    >
                      <option value="member">member</option>
                      <option value="viewer">viewer</option>
                    </select>
                  </span>
                ) : (
                  <span className="font-mono text-[10px] text-app-faint">{m.role}</span>
                )}
              </div>
              {/* Agents this member owns, indented under their name. */}
              {owned.map((a) => (
                <div key={a.id} className="flex items-center gap-1.5 truncate pl-3.5 text-[11px] text-app-faint">
                  <span className="h-1 w-1 shrink-0 rounded-full bg-white/15" />
                  <span className="truncate">↳ {a.name}</span>
                </div>
              ))}
            </li>
          );
        })}
      </ul>

      {!isOwner && askedToInvite && (
        <div ref={inviteArea} tabIndex={-1} className="mt-3 border-t border-white/[.06] pt-3 text-[12px] leading-relaxed text-app-muted outline-none">
          Only {ownerName}, who owns this workspace, can create invite links. Ask them to invite your teammate.
        </div>
      )}

      {isOwner && (
        <div ref={inviteArea} className="mt-3 space-y-2 border-t border-white/[.06] pt-3">
          <div className="label">Invite someone</div>
          <div className="flex items-center gap-2">
            <select aria-label="Role for the invited person" className="field py-1 text-[12px]" value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="member">Member</option>
              <option value="viewer">Viewer (read only)</option>
            </select>
            <select aria-label="Invite expires after" className="field py-1 text-[12px]" value={hours} onChange={(e) => setHours(Number(e.target.value))}>
              {EXPIRIES.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
            </select>
            <button className="btn-quiet shrink-0 py-1" onClick={() => void createInvite()}>Create link</button>
          </div>

          {link && (
            <div className="rounded bg-app-accent/10 p-2.5 ring-1 ring-app-accent/30">
              <p className="label text-app-accent">Invite link · shown once</p>
              <code className="mt-1 block break-all font-mono text-[11px] text-app-text">{link}</code>
              <div className="mt-2 flex gap-1.5">
                <button className="btn-quiet py-1" onClick={() => void copyLink()}>{copied ? "Copied" : "Copy link"}</button>
                <button className="btn-link" onClick={() => setLink(null)}>dismiss</button>
              </div>
            </div>
          )}

          {invites.length > 0 && (
            <ul className="space-y-1">
              {invites.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-3 font-mono text-[10.5px] text-app-faint">
                  <span className="truncate">{i.tokenPrefix}… · {i.role} · until {new Date(i.expiresAt).toLocaleDateString()}</span>
                  <button className="btn-link shrink-0" onClick={() => void attempt(async () => { await api.revokeInvite(workspaceId, i.id); await loadInvites(); })}>revoke</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {error && <p role="alert" className="mt-2 text-[12px] text-red-300">{error}</p>}
    </Panel>
  );
}
