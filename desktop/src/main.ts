import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, safeStorage, shell } from "electron";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { TrayController } from "./tray";
import { complete, listModels, PROVIDERS, type CompleteRequest, type Provider } from "./llm";

/**
 * nsemble desktop. The renderer is the web app in web/, loaded from the
 * nsemble server when it serves the UI (the single-process deployment), or
 * from a bundled copy served on localhost when the server is API-only. Either
 * way the shell adds what a browser tab cannot: a tray with approvals,
 * notifications, encrypted key storage, and model calls from the main process.
 */

const isMac = process.platform === "darwin";
const assetsDir = path.join(__dirname, "../assets");

app.setName("nsemble");
app.setPath("userData", path.join(app.getPath("appData"), "nsemble"));

/* ---------------------------------- storage --------------------------------- */

type Config = { serverURL: string; settings?: Record<string, string> };
const configPath = () => path.join(app.getPath("userData"), "config.json");
const secretsPath = () => path.join(app.getPath("userData"), "secrets.json");

function readJSON<T>(file: string): T | null {
  try { return JSON.parse(fs.readFileSync(file, "utf8")) as T; } catch { return null; }
}
function writeJSON(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
}
const readConfig = () => readJSON<Config>(configPath());
const writeConfig = (c: Config) => writeJSON(configPath(), c);

function getSetting(key: string): string | null {
  return readConfig()?.settings?.[key] ?? null;
}
function setSetting(key: string, value: string | null) {
  const c = readConfig() ?? { serverURL: "" };
  c.settings = { ...(c.settings ?? {}) };
  if (value === null || value === "") delete c.settings[key]; else c.settings[key] = value;
  writeConfig(c);
}

/** API keys and agent tokens, encrypted with the OS keychain-backed safeStorage. */
function getSecret(key: string): string | null {
  const store = readJSON<Record<string, string>>(secretsPath()) ?? {};
  const packed = store[key];
  if (!packed) return null;
  try {
    return safeStorage.isEncryptionAvailable()
      ? safeStorage.decryptString(Buffer.from(packed, "base64"))
      : Buffer.from(packed, "base64").toString("utf8");
  } catch { return null; }
}
function setSecret(key: string, value: string | null) {
  const store = readJSON<Record<string, string>>(secretsPath()) ?? {};
  if (value === null || value === "") delete store[key];
  else store[key] = (safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(value) : Buffer.from(value, "utf8")).toString("base64");
  writeJSON(secretsPath(), store);
}

/* --------------------------------- UI source -------------------------------- */

let apiBase = "";
let staticServer: http.Server | null = null;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".json": "application/json",
  ".woff2": "font/woff2", ".woff": "font/woff", ".map": "application/json", ".txt": "text/plain",
};

function bundledDist(): string {
  return app.isPackaged ? path.join(process.resourcesPath, "web") : path.join(__dirname, "../../web/dist");
}

/** Serves web/dist on a loopback port, index.html for every route, so the
 *  router and absolute asset paths work exactly as they do on the server. */
function serveBundled(dir: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://localhost");
      let file = path.join(dir, path.normalize(decodeURIComponent(url.pathname)));
      if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dir, "index.html");
      res.writeHead(200, { "content-type": MIME[path.extname(file)] ?? "application/octet-stream" });
      fs.createReadStream(file).pipe(res);
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") return reject(new Error("no port"));
      staticServer = server;
      resolve(`http://127.0.0.1:${addr.port}/`);
    });
  });
}

async function serverServesUI(serverURL: string): Promise<boolean> {
  try {
    const res = await fetch(`${serverURL}/`, { signal: AbortSignal.timeout(5000) });
    return res.ok && (res.headers.get("content-type") ?? "").includes("text/html");
  } catch { return false; }
}

async function resolveUIURL(serverURL: string): Promise<string> {
  if (process.env.NSEMBLE_DEV_URL) { apiBase = ""; return process.env.NSEMBLE_DEV_URL; }
  if (await serverServesUI(serverURL)) { apiBase = ""; return `${serverURL}/`; }
  const dir = bundledDist();
  if (!fs.existsSync(path.join(dir, "index.html"))) {
    throw new Error(`The server at ${serverURL} does not serve the UI and no bundled copy was found (${dir}). Run "npm run build -w web".`);
  }
  apiBase = serverURL;
  return serveBundled(dir);
}

/* ---------------------------------- windows --------------------------------- */

let mainWindow: BrowserWindow | null = null;
let connectWindow: BrowserWindow | null = null;
let tray: TrayController;
let serverURL = "";
const state = app as unknown as { quitting?: boolean };

function webPreferences(): Electron.WebPreferences {
  return { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true };
}

async function openMain() {
  const url = await resolveUIURL(serverURL);
  if (mainWindow && !mainWindow.isDestroyed()) {
    await mainWindow.loadURL(url);
    mainWindow.show();
    mainWindow.focus();
    return;
  }
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 960,
    minHeight: 600,
    title: "nsemble",
    titleBarStyle: isMac ? "hiddenInset" : "default",
    trafficLightPosition: { x: 14, y: 16 },
    backgroundColor: "#0d0d0f",
    icon: isMac ? undefined : nativeImage.createFromPath(path.join(assetsDir, "icon.png")),
    webPreferences: webPreferences(),
  });
  mainWindow.webContents.setWindowOpenHandler(({ url: target }) => {
    void shell.openExternal(target);
    return { action: "deny" };
  });
  mainWindow.on("close", (e) => {
    // On macOS the app lives on in the tray; closing the window hides it.
    if (isMac && !state.quitting) { e.preventDefault(); mainWindow?.hide(); }
  });
  mainWindow.on("closed", () => { mainWindow = null; });
  await mainWindow.loadURL(url);
}

function focusMain() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  } else {
    void openMain().catch(showError);
  }
  if (isMac) app.dock?.show();
}

function openConnect() {
  if (connectWindow && !connectWindow.isDestroyed()) { connectWindow.focus(); return; }
  connectWindow = new BrowserWindow({
    width: 480,
    height: 400,
    resizable: false,
    title: "Connect to nsemble",
    backgroundColor: "#0d0d0f",
    webPreferences: webPreferences(),
  });
  connectWindow.setMenuBarVisibility(false);
  void connectWindow.loadFile(path.join(assetsDir, "connect.html"));
  connectWindow.on("closed", () => { connectWindow = null; });
}

function showError(err: unknown) {
  dialog.showErrorBox("nsemble", err instanceof Error ? err.message : String(err));
  openConnect();
}

/* ------------------------------------ IPC ----------------------------------- */

ipcMain.on("nsemble:config", (e) => {
  e.returnValue = { version: app.getVersion(), platform: process.platform, serverURL, apiBase };
});

ipcMain.handle("connect:test", async (_e, url: string) => {
  const clean = String(url).trim().replace(/\/$/, "");
  try {
    const res = await fetch(`${clean}/api/health`, { signal: AbortSignal.timeout(6000) });
    const json = (await res.json()) as { ok?: boolean; service?: string; version?: string };
    return json.ok ? { ok: true, message: `Connected: ${json.service ?? "nsemble"} ${json.version ?? ""}`.trim() } : { ok: false, message: "Server answered but is not healthy" };
  } catch (err) {
    return { ok: false, message: `Could not reach ${clean}: ${(err as Error).message}` };
  }
});

ipcMain.handle("connect:save", async (_e, url: string) => {
  const clean = String(url).trim().replace(/\/$/, "");
  const prev = readConfig();
  writeConfig({ ...(prev ?? {}), serverURL: clean });
  serverURL = clean;
  staticServer?.close();
  staticServer = null;
  tray.update({ serverURL, token: null, workspaceId: null, workspaceName: null });
  connectWindow?.close();
  try { await openMain(); return { ok: true }; } catch (err) { return { ok: false, message: (err as Error).message }; }
});

ipcMain.on("session:update", (_e, s: { token?: string | null; workspaceId?: string | null; workspaceName?: string | null }) => {
  tray.update({ serverURL, ...s });
});

ipcMain.handle("secrets:get", (_e, key: string) => getSecret(String(key)));
ipcMain.handle("secrets:set", (_e, key: string, value: string | null) => setSecret(String(key), value));
ipcMain.handle("settings:get", (_e, key: string) => getSetting(String(key)));
ipcMain.handle("settings:set", (_e, key: string, value: string | null) => setSetting(String(key), value));

function credentialsFor(provider: Provider) {
  return {
    apiKey: PROVIDERS[provider].needsKey ? getSecret(`provider.${provider}.key`) ?? undefined : undefined,
    ollamaHost: getSetting("ollama.host") ?? defaultOllamaHost(),
  };
}

function defaultOllamaHost(): string {
  try { const u = new URL(serverURL); u.port = "11434"; u.pathname = ""; return u.toString().replace(/\/$/, ""); }
  catch { return "http://localhost:11434"; }
}

ipcMain.handle("llm:models", async (_e, provider: Provider) => {
  if (!PROVIDERS[provider]) throw new Error(`unknown provider ${provider}`);
  return listModels(provider, credentialsFor(provider));
});

ipcMain.handle("llm:complete", async (_e, req: CompleteRequest) => {
  if (!PROVIDERS[req.provider]) throw new Error(`unknown provider ${req.provider}`);
  return complete(req, credentialsFor(req.provider));
});

ipcMain.on("shell:open", (_e, url: string) => {
  if (/^https?:\/\//.test(url)) void shell.openExternal(url);
});

/* ------------------------------------ menu ---------------------------------- */

function installMenu() {
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: "appMenu" as const }] : []),
    {
      label: "File",
      submenu: [
        { label: "Change server…", click: () => openConnect() },
        { label: "Reload", accelerator: "CmdOrCtrl+R", click: () => mainWindow?.webContents.reload() },
        { type: "separator" },
        isMac ? { role: "close" } : { role: "quit" },
      ],
    },
    { role: "editMenu" },
    { role: "viewMenu" },
    { role: "windowMenu" },
    {
      role: "help",
      submenu: [
        { label: "nsemble on GitHub", click: () => void shell.openExternal("https://github.com/ozr0013/WAM") },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/* ---------------------------------- lifecycle ------------------------------- */

app.whenReady().then(async () => {
  // A packaged build gets its Dock icon from icon.icns; `electron .` needs telling.
  if (isMac && !app.isPackaged) app.dock?.setIcon(path.join(assetsDir, "app-icon.png"));
  installMenu();
  tray = new TrayController(assetsDir, focusMain, openConnect);
  tray.install();

  serverURL = readConfig()?.serverURL ?? "";
  if (process.env.NSEMBLE_SERVER_URL) serverURL = process.env.NSEMBLE_SERVER_URL.replace(/\/$/, "");
  if (!serverURL) { openConnect(); return; }
  tray.update({ serverURL });
  try { await openMain(); } catch (err) { showError(err); }
});

app.on("activate", () => focusMain());
app.on("before-quit", () => { state.quitting = true; });
app.on("window-all-closed", () => { if (!isMac) app.quit(); });
