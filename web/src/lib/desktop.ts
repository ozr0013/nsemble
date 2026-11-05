/**
 * The bridge the Electron shell exposes as `window.nsemble`. Absent in a
 * browser tab, so every use is optional-chained and the same bundle runs in
 * both places.
 */
import type { AuthStatus } from "../../../desktop/src/chatgpt-auth";
import type { CodexEvent, CodexSnapshot, CodexStatus } from "../../../desktop/src/codex";
import { isUIPreview } from "./preview-mode";

export type Desktop = {
  version: string;
  platform: string;
  serverURL: string;
  apiBase: string;
  session: (s: { token?: string | null; workspaceId?: string | null; workspaceName?: string | null }) => void;
  secrets: { get: (key: string) => Promise<string | null>; set: (key: string, value: string | null) => Promise<void> };
  settings: { get: (key: string) => Promise<string | null>; set: (key: string, value: string | null) => Promise<void> };
  llm: {
    models: (provider: string) => Promise<string[]>;
    complete: (req: unknown) => Promise<{ text: string | null; toolCalls: { id: string; name: string; argumentsJSON: string }[]; stopReason: string | null }>;
  };
  codex: {
    status: () => Promise<CodexStatus>;
    login: (id?: string) => Promise<CodexStatus>;
    cancelLogin: () => Promise<CodexStatus>;
    selectAccount: (id: string) => Promise<CodexStatus>;
    logout: () => Promise<CodexStatus>;
    acknowledge: () => Promise<CodexStatus>;
    chooseExecutable: () => Promise<CodexStatus>;
    models: (workspaceId: string) => Promise<{ id: string; label: string; isDefault: boolean }[]>;
    snapshot: (workspaceId: string) => Promise<CodexSnapshot>;
    run: (workspaceId: string, task: string, model: string) => Promise<CodexSnapshot>;
    stop: (workspaceId: string) => Promise<void>;
    newThread: (workspaceId: string) => Promise<CodexSnapshot>;
    onEvent: (callback: (event: CodexEvent) => void) => () => void;
  };
  openExternal: (url: string) => void;
};

export const desktop: Desktop | undefined = isUIPreview ? undefined : (globalThis as { nsemble?: Desktop }).nsemble;
export const isDesktop = desktop !== undefined;
export type { AuthStatus, CodexSnapshot, CodexStatus };
