/**
 * The bridge the Electron shell exposes as `window.nsemble`. Absent in a
 * browser tab, so every use is optional-chained and the same bundle runs in
 * both places.
 */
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
  openExternal: (url: string) => void;
};

export const desktop: Desktop | undefined = (globalThis as { nsemble?: Desktop }).nsemble;
export const isDesktop = desktop !== undefined;
