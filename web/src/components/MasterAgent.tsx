import Panel from "./Panel";

export default function MasterAgent() {
  return (
    <Panel
      label="Master Agent"
      className="shrink-0"
      right={<span className="font-mono text-[10.5px] text-app-muted">Planned</span>}
      bodyClassName="px-4 pb-2"
    >
      <p className="text-[12.5px] text-app-muted">
        Will coordinate work across agents and track their progress in this workspace.
      </p>
    </Panel>
  );
}
