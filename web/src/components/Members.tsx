import type { AgentInfo, Member } from "../lib/api";
import Panel from "./Panel";

export default function Members({
  members,
  online,
  agents = [],
}: {
  members: Member[];
  online: { kind: string; id: string }[];
  agents?: AgentInfo[];
}) {
  const isOn = (id: string) => online.some((p) => p.kind === "user" && p.id === id);
  const onlineCount = members.filter((m) => isOn(m.id)).length;
  return (
    <Panel label={`People · ${members.length}${onlineCount > 0 ? ` · ${onlineCount} online` : ""}`} className="max-h-52 shrink-0" bodyClassName="px-4 py-2">
      <ul className="space-y-1 text-[13px]">
        {members.map((m) => {
          const owned = agents.filter((a) => a.ownerId === m.id);
          return (
            <li key={m.id}>
              <div className="flex items-center justify-between gap-3">
                <span className="flex items-center gap-2 truncate">
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${isOn(m.id) ? "bg-app-accent" : "bg-white/15"}`} />
                  <span className="truncate">{m.name}</span>
                </span>
                <span className="font-mono text-[10px] text-app-faint">{m.role}</span>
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
    </Panel>
  );
}
