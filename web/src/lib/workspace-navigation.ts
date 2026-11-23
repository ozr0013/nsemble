import { createContext } from "react";

export const WorkspaceLocation = createContext<(workspace: { id: string; name: string }) => void>(() => {});
export const workspaceSections = { chat: "Chat", activity: "Activity", replay: "Replay", team: "Team & plan", console: "Console" } as const;
export type WorkspaceSection = keyof typeof workspaceSections;

export function workspaceSection(value: string | null): WorkspaceSection {
  return value && Object.hasOwn(workspaceSections, value) ? value as WorkspaceSection : "chat";
}
