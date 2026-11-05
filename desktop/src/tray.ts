import { app, Menu, nativeImage, Notification, Tray } from "electron";
import path from "node:path";
import WebSocket from "ws";

/**
 * The tray: pending approvals one click from wherever the agent is running,
 * and a notification when an agent proposes something or connects. It keeps
 * its own socket to the workspace the renderer reported, so it works while
 * the main window is hidden.
 */
export type Session = {
  serverURL: string;
  token: string | null;
  workspaceId: string | null;
  workspaceName: string | null;
};

type Proposal = {
  id: string;
  title: string;
  status: string;
  action: { kind: string; docKey?: string; content: string };
  agent: { name: string } | null;
};

type Frame =
  | { type: "replay"; events: WamEvent[] }
  | { type: "event"; event: WamEvent }
  | { type: "proposals" }
  | { type: "agents" }
  | { type: "presence" }
  | { type: "workspace.deleted" };

type WamEvent = { seq: number; type: string; payload: Record<string, unknown>; actor: { kind: string; name: string } };

export class TrayController {
  private tray: Tray | null = null;
  private session: Session = { serverURL: "", token: null, workspaceId: null, workspaceName: null };
  private pending: Proposal[] = [];
  private socket: WebSocket | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private lastSeq = -1;

  constructor(
    private readonly assetsDir: string,
    private readonly onOpen: () => void,
    private readonly onChangeServer: () => void
  ) {}

  install() {
    const mac = process.platform === "darwin";
    const file = mac ? "trayTemplate.png" : "tray.png";
    const image = nativeImage.createFromPath(path.join(this.assetsDir, file));
    if (mac) image.setTemplateImage(true);
    this.tray = new Tray(image);
    this.tray.setToolTip("nsemble");
    this.tray.on("click", () => { if (process.platform !== "darwin") this.onOpen(); });
    this.render();
  }

  update(next: Partial<Session>) {
    const prev = this.session;
    this.session = { ...prev, ...next };
    const changed =
      prev.serverURL !== this.session.serverURL ||
      prev.token !== this.session.token ||
      prev.workspaceId !== this.session.workspaceId;
    if (changed) {
      this.lastSeq = -1;
      this.pending = [];
      this.connect();
      void this.refreshPending();
    }
    this.render();
  }

  private api(path: string, init: RequestInit = {}) {
    return fetch(`${this.session.serverURL}${path}`, {
      ...init,
      headers: { "content-type": "application/json", authorization: `Bearer ${this.session.token}`, ...(init.headers ?? {}) },
    });
  }

  async refreshPending() {
    const { token, workspaceId } = this.session;
    if (!token || !workspaceId) { this.pending = []; this.render(); return; }
    try {
      const res = await this.api(`/api/workspaces/${workspaceId}/proposals`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { proposals } = (await res.json()) as { proposals: Proposal[] };
      this.pending = proposals.filter((p) => p.status === "pending");
    } catch {
      /* server unreachable; keep what we had */
    }
    this.render();
  }

  private async decide(id: string, decision: "approve" | "reject") {
    const { workspaceId } = this.session;
    if (!workspaceId) return;
    await this.api(`/api/workspaces/${workspaceId}/proposals/${id}/${decision}`, { method: "POST" }).catch(() => {});
    await this.refreshPending();
  }

  private connect() {
    this.disconnect();
    const { serverURL, token, workspaceId } = this.session;
    if (!serverURL || !token || !workspaceId) return;
    const ws = serverURL.replace(/^http/, "ws");
    const url = `${ws}/ws/events?workspace=${encodeURIComponent(workspaceId)}&client=desktop`;
    const socket = new WebSocket(url, { headers: { authorization: `Bearer ${token}` } });
    this.socket = socket;
    socket.on("message", (data) => {
      let frame: Frame;
      try { frame = JSON.parse(data.toString()) as Frame; } catch { return; }
      if (frame.type === "replay") {
        // Seed the sequence cursor so the replay does not re-notify old events.
        this.lastSeq = frame.events.reduce((m, e) => Math.max(m, e.seq), this.lastSeq);
      } else if (frame.type === "event") {
        if (frame.event.seq <= this.lastSeq) return;
        this.lastSeq = frame.event.seq;
        this.react(frame.event);
      } else if (frame.type === "proposals") {
        void this.refreshPending();
      } else if (frame.type === "workspace.deleted") {
        // Let go of it; reconnecting would only collect 401s every 5 seconds.
        this.update({ workspaceId: null, workspaceName: null });
      }
    });
    socket.on("close", () => this.scheduleReconnect());
    socket.on("error", () => { /* close follows */ });
  }

  private disconnect() {
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    if (this.socket) { this.socket.removeAllListeners(); this.socket.close(); this.socket = null; }
  }

  private scheduleReconnect() {
    if (this.reconnectTimer || !this.session.token) return;
    this.reconnectTimer = setTimeout(() => { this.reconnectTimer = null; this.connect(); }, 5000);
  }

  private react(e: WamEvent) {
    const p = e.payload;
    switch (e.type) {
      case "proposal.created":
        this.notify(`${e.actor.name} proposed a change`, String(p.title ?? ""));
        void this.refreshPending();
        break;
      case "proposal.approved":
      case "proposal.rejected":
        void this.refreshPending();
        break;
      case "agent.connected":
        this.notify(`${String(p.agentName ?? e.actor.name)} connected`, `Joined ${this.session.workspaceName ?? "the workspace"} over MCP`);
        break;
      default:
        break;
    }
  }

  private notify(title: string, body: string) {
    if (!Notification.isSupported()) return;
    const n = new Notification({ title, body: body.slice(0, 180) });
    n.on("click", () => this.onOpen());
    n.show();
  }

  private render() {
    if (!this.tray) return;
    const count = this.pending.length;
    if (process.platform === "darwin") this.tray.setTitle(count > 0 ? ` ${count}` : "");
    if (process.platform !== "win32") app.setBadgeCount(count);
    this.tray.setToolTip(count > 0 ? `nsemble: ${count} waiting for approval` : "nsemble");

    const items: Electron.MenuItemConstructorOptions[] = [];
    if (!this.session.token) {
      items.push({ label: "Not signed in", enabled: false });
    } else {
      items.push({ label: this.session.workspaceName ?? "No workspace open", enabled: false });
      if (count === 0) items.push({ label: "No proposals waiting", enabled: false });
      for (const p of this.pending.slice(0, 8)) {
        const kind = p.action.kind.replace("doc.", "");
        items.push({
          label: `${p.title}  ·  ${p.agent?.name ?? "agent"} · ${kind}`,
          submenu: [
            { label: p.action.content.slice(0, 120).replace(/\n/g, " "), enabled: false },
            { type: "separator" },
            { label: "Approve", click: () => void this.decide(p.id, "approve") },
            { label: "Reject", click: () => void this.decide(p.id, "reject") },
          ],
        });
      }
      if (count > 8) items.push({ label: `+${count - 8} more in the app`, enabled: false });
    }
    items.push({ type: "separator" });
    items.push({ label: "Open nsemble", click: this.onOpen });
    items.push({ label: "Change server…", click: this.onChangeServer });
    items.push({ type: "separator" });
    items.push({ label: "Quit nsemble", click: () => { (app as unknown as { quitting: boolean }).quitting = true; app.quit(); } });
    this.tray.setContextMenu(Menu.buildFromTemplate(items));
  }
}
