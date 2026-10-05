import type { Member } from "../lib/api";
import Panel from "./Panel";

export default function Members({ members, online }: { members: Member[]; online: { kind: string; id: string }[] }) {
  const isOn = (id: string) => online.some((p) => p.kind === "user" && p.id === id);
  return (
    <Panel label={`People · ${members.length}`} className="max-h-40 shrink-0" bodyClassName="px-4 py-2">
      <ul className="space-y-1 text-[13px]">
        {members.map((m) => (
          <li key={m.id} className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2 truncate">
              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${isOn(m.id) ? "bg-landing-accent-light" : "bg-white/15"}`} />
              <span className="truncate">{m.name}</span>
            </span>
            <span className="font-mono text-[10px] text-night-faint">{m.role}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
