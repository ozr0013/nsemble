import { contextBridge, ipcRenderer } from "electron";

/**
 * What the web app can see when it runs inside the desktop shell. The web
 * app treats `window.nsemble` as optional, so the same bundle runs in a
 * browser tab with these features simply absent.
 */
const config = ipcRenderer.sendSync("nsemble:config") as {
  version: string;
  platform: string;
  serverURL: string;
  apiBase: string;
};

contextBridge.exposeInMainWorld("nsemble", {
  version: config.version,
  platform: config.platform,
  serverURL: config.serverURL,
  /** "" when the UI is served by the nsemble server itself, else the server URL. */
  apiBase: config.apiBase,
  session: (s: Record<string, unknown>) => ipcRenderer.send("session:update", s),
  secrets: {
    get: (key: string) => ipcRenderer.invoke("secrets:get", key) as Promise<string | null>,
    set: (key: string, value: string | null) => ipcRenderer.invoke("secrets:set", key, value) as Promise<void>,
  },
  settings: {
    get: (key: string) => ipcRenderer.invoke("settings:get", key) as Promise<string | null>,
    set: (key: string, value: string | null) => ipcRenderer.invoke("settings:set", key, value) as Promise<void>,
  },
  llm: {
    models: (provider: string) => ipcRenderer.invoke("llm:models", provider) as Promise<string[]>,
    complete: (req: unknown) => ipcRenderer.invoke("llm:complete", req),
  },
  codex: {
    status: () => ipcRenderer.invoke("codex:status"),
    login: (id?: string) => ipcRenderer.invoke("codex:login", id),
    cancelLogin: () => ipcRenderer.invoke("codex:cancelLogin"),
    selectAccount: (id: string) => ipcRenderer.invoke("codex:selectAccount", id),
    logout: () => ipcRenderer.invoke("codex:logout"),
    acknowledge: () => ipcRenderer.invoke("codex:acknowledge"),
    chooseExecutable: () => ipcRenderer.invoke("codex:chooseExecutable"),
    models: (workspaceId: string) => ipcRenderer.invoke("codex:models", workspaceId),
    snapshot: (workspaceId: string) => ipcRenderer.invoke("codex:snapshot", workspaceId),
    run: (workspaceId: string, task: string, model: string) => ipcRenderer.invoke("codex:run", workspaceId, task, model),
    stop: (workspaceId: string) => ipcRenderer.invoke("codex:stop", workspaceId),
    newThread: (workspaceId: string) => ipcRenderer.invoke("codex:newThread", workspaceId),
    onEvent: (callback: (event: unknown) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => callback(payload);
      ipcRenderer.on("codex:event", listener);
      return () => ipcRenderer.removeListener("codex:event", listener);
    },
  },
  connect: {
    test: (url: string) => ipcRenderer.invoke("connect:test", url),
    save: (url: string) => ipcRenderer.invoke("connect:save", url),
  },
  openExternal: (url: string) => ipcRenderer.send("shell:open", url),
});
