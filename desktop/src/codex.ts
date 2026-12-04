import { spawn, type ChildProcessByStdio, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import type { Writable } from "node:stream";
import type { ChatGPTAuth, AuthStatus } from "./chatgpt-auth";

type Json = Record<string, any>;

export type CodexItem = {
  id: string;
  kind: "user" | "assistant" | "toolCall" | "toolResult" | "error" | "done";
  title: string;
  body: string;
};

export type CodexSnapshot = {
  items: CodexItem[];
  running: boolean;
  model: string;
  threadId?: string;
  agentName: string;
};

export type CodexStatus = {
  auth: AuthStatus;
  available: boolean;
  error?: string;
};

export type CodexEvent = {
  type: "auth";
  status: AuthStatus;
} | {
  type: "session";
  workspaceId: string;
  snapshot: CodexSnapshot;
};

type TomlValue = string | number | boolean | TomlValue[] | { [key: string]: TomlValue };

// JSON strings are valid TOML quoted strings, while object tables need a
// real inline-table encoding. No command ever passes through a shell.
function encodeToml(value: TomlValue): string {
  if (Array.isArray(value)) {
    return `[${value.map(encodeToml).join(",")}]`;
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value).map(([key, entry]) => `${JSON.stringify(key)}=${encodeToml(entry)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

// A small stdio client: replies, notifications, and server requests are distinct.
// Keep this independent of Electron so the actual wire protocol is testable.
export class CodexRpc extends EventEmitter {
  private child?: ChildProcessWithoutNullStreams;
  private sequence = 0;
  private pending = new Map<number, {
    resolve: (value: any) => void;
    reject: (error: Error) => void;
    timer: NodeJS.Timeout;
  }>();
  private closed = false;

  constructor(
    private executable: string,
    private args: string[],
    private env: NodeJS.ProcessEnv,
    private cwd: string,
  ) {
    super();
  }

  async start() {
    this.child = spawn(this.executable, this.args, { cwd: this.cwd, env: this.env, stdio: "pipe", windowsHide: true });
    const child = this.child;
    child.stdin.on("error", () => this.fail(new Error("Codex connection closed. Please reconnect.")));
    // Drain stderr, but never forward raw process diagnostics (may contain credentials).
    child.stderr.resume();
    child.on("error", () => {
      this.fail(new Error("Could not start Codex. Install the Codex CLI or choose its executable in setup."));
    });
    child.on("exit", () => this.fail(new Error("Codex stopped. Please reconnect and retry.")));
    readline.createInterface({ input: child.stdout }).on("line", (line) => this.handleLine(line));
    await this.call("initialize", {
      clientInfo: { name: "ensemble", title: "Ensemble", version: "0.1.0" },
    });
    this.send({ method: "initialized", params: {} });
  }

  private handleLine(line: string) {
    if (this.closed) {
      return;
    }
    let message: Json;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (message.method && message.id !== undefined) {
      // Workspace changes use MCP proposals. Arbitrary local actions and
      // interactive tool requests are not authorized by this console.
      if (
        message.method === "item/commandExecution/requestApproval" ||
        message.method === "item/fileChange/requestApproval"
      ) {
        this.send({ id: message.id, result: { decision: "decline" } });
      } else {
        this.send({
          id: message.id,
          error: {
            code: -32601,
            message: "Use the Ensemble workspace tools; this request is unavailable.",
          },
        });
      }
    } else if (message.id !== undefined) {
      const pending = this.pending.get(message.id);
      if (!pending) {
        return;
      }
      clearTimeout(pending.timer);
      this.pending.delete(message.id);
      if (message.error) {
        pending.reject(new Error(String(message.error.message ?? "Codex request failed")));
      } else {
        pending.resolve(message.result);
      }
    } else if (message.method) {
      this.emit("notification", message.method, message.params ?? {});
    }
  }

  private send(message: Json) {
    if (!this.child || this.closed) {
      throw new Error("Codex is disconnected.");
    }
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  call<T = Json>(method: string, params: Json = {}, timeout = 30_000): Promise<T> {
    return new Promise((resolve, reject) => {
      const id = ++this.sequence;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Codex ${method} timed out. Please retry.`));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.send({ id, method, params });
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  private fail(error: Error) {
    if (this.closed) {
      return;
    }
    this.close();
    this.emit("disconnected", error);
  }

  close() {
    if (this.closed) {
      return;
    }
    this.closed = true;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error("Codex disconnected."));
    }
    this.pending.clear();
    if (this.child) {
      const child = this.child;
      child.stdin.end();
      // EOF gives Codex time to stop its MCP subprocesses and flush history.
      const forceKillTimer = setTimeout(() => child.kill("SIGKILL"), 1_500);
      forceKillTimer.unref();
      child.once("exit", () => clearTimeout(forceKillTimer));
    }
  }
}

type Session = {
  key: string;
  workspaceId: string;
  serverURL: string;
  token: string;
  accountId: string;
  accessToken: string;
  executable: string;
  rpc: CodexRpc;
  snapshot: CodexSnapshot;
  replyWorker?: ChildProcessByStdio<Writable, null, null>;
  turnId?: string;
  cancelled?: boolean;
  /** The last directive acted on, so a held pause (repeated on every call) stops the run once. */
  controlSeq?: number;
  /** A redirect's instruction, run as a new turn once the interrupted one ends. */
  redirect?: string;
};

/** A member's directive, as the server attaches it to an agent's responses (server/src/lib/control.ts). */
export type Control = { state: string; action: string; instruction?: string; seq?: number; message?: string };

/**
 * The directive in a workspace tool's result, if a member has paused,
 * cancelled or redirected this agent. The bridge returns the server's JSON as
 * a text part, so it is read from there.
 */
export function controlIn(result: unknown): Control | null {
  const content = (result as { content?: unknown } | null | undefined)?.content;
  for (const part of Array.isArray(content) ? content : []) {
    if (part?.type !== "text" || typeof part.text !== "string") {
      continue;
    }
    try {
      const control = (JSON.parse(part.text) as { control?: Control }).control;
      if (control && typeof control.action === "string") {
        return control;
      }
    } catch {
      // Not JSON: an ordinary tool result.
    }
  }
  return null;
}

type Options = {
  dataDir: string;
  bridgePath: string;
  nodeExecutable: string;
  executable: () => string;
  auth: ChatGPTAuth;
  context: () => {
    serverURL: string;
    token: string | null;
  };
  getSecret: (key: string) => string | null;
  setSecret: (key: string, value: string) => void;
  event: (event: CodexEvent) => void;
  mentionReplies?: boolean;
  createRpc?: (executable: string, args: string[], env: NodeJS.ProcessEnv, cwd: string) => CodexRpc;
};

export const WORKSPACE_TOOLS = [
  "wam_context",
  "wam_read_doc",
  "wam_read_events",
  "wam_post_message",
  "wam_propose",
  "wam_list_proposals",
];

export class CodexService {
  private sessions = new Map<string, Session>();
  private opening = new Map<string, Promise<Session>>();
  private replyWorkspace: string | null = null;
  private epoch = 0;

  constructor(private options: Options) {}

  private async api(route: string, init?: RequestInit) {
    const context = this.options.context();
    if (!context.token) {
      throw new Error("Sign in to Ensemble first.");
    }
    const response = await fetch(`${context.serverURL}${route}`, {
      ...init,
      headers: { "content-type": "application/json", authorization: `Bearer ${context.token}` },
      signal: AbortSignal.timeout(15_000),
    });
    const body = await response.json() as Json;
    if (!response.ok) {
      throw new Error(body.error ?? `Ensemble returned HTTP ${response.status}`);
    }
    return body;
  }

  private file(key: string) {
    return path.join(this.options.dataDir, "threads", `${key}.json`);
  }

  private publish(session: Session) {
    session.snapshot.items = session.snapshot.items.slice(-200);
    this.options.event({ type: "session", workspaceId: session.workspaceId, snapshot: session.snapshot });
  }

  private persist(session: Session) {
    const file = this.file(session.key);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ ...session.snapshot, running: false }), { mode: 0o600 });
  }

  private async session(workspaceId: string, existingOnly = false): Promise<Session> {
    if (!workspaceId || workspaceId.length > 200) {
      throw new Error("Invalid workspace.");
    }
    const epoch = this.epoch;
    const { serverURL } = this.options.context();
    // Verify membership even when a thread is cached. Identity never comes from renderer input.
    const [me, detail, credentials] = await Promise.all([
      this.api("/api/auth/me"),
      this.api(`/api/workspaces/${encodeURIComponent(workspaceId)}`),
      this.options.auth.credentials(),
    ]);
    if (epoch !== this.epoch) {
      throw new Error("Ensemble connection changed. Please retry.");
    }
    const key = createHash("sha256")
      .update(JSON.stringify([serverURL, me.user.id, workspaceId, credentials.id]))
      .digest("hex");
    let session = this.sessions.get(key);
    if (session && session.accessToken !== credentials.token) {
      if (session.snapshot.running) {
        throw new Error("Wait for the current Codex response before renewing the connection.");
      }
      this.stopReplies(session);
      session.rpc.close();
      this.sessions.delete(key);
      session = undefined;
    }
    if (session) {
      return session;
    }
    if (existingOnly && !this.options.getSecret(`codex.agent.${key}`)) throw new Error("Connect Codex in this workspace first.");
    const pendingSession = this.opening.get(key);
    if (pendingSession) {
      return pendingSession;
    }
    const opening = this.openSession(key, workspaceId, me.user, detail, credentials, serverURL, epoch, existingOnly);
    this.opening.set(key, opening);
    try {
      return await opening;
    } finally {
      if (this.opening.get(key) === opening) {
        this.opening.delete(key);
      }
    }
  }

  private appServerArgs(): string[] {
    const config: Record<string, TomlValue> = {
      model_provider: "openai_chatgpt_plan",
      "model_providers.openai_chatgpt_plan": {
        name: "ChatGPT plan",
        base_url: "https://api.openai.com/v1",
        env_key: "ACCESS_TOKEN",
        wire_api: "responses",
        requires_openai_auth: false,
        supports_websockets: false,
      },
      web_search: "disabled",
      "features.shell_tool": false,
      "features.apps": false,
      "features.multi_agent": false,
      "features.remote_plugin": false,
      "features.hooks": false,
      "features.goals": false,
      "features.shell_snapshot": false,
      "mcp_servers.nsemble": {
        command: this.options.nodeExecutable,
        args: [this.options.bridgePath],
        env: { ELECTRON_RUN_AS_NODE: "1" },
        env_vars: ["WAM_AGENT_TOKEN", "WAM_URL"],
        enabled_tools: WORKSPACE_TOOLS,
        required: true,
      },
    };
    const args = ["app-server", "--listen", "stdio://"];
    for (const [key, value] of Object.entries(config)) {
      args.push("-c", `${key}=${encodeToml(value)}`);
    }
    return args;
  }

  private async openSession(
    key: string,
    workspaceId: string,
    user: Json,
    detail: Json,
    credentials: { id: string; token: string },
    serverURL: string,
    epoch: number,
    existingOnly: boolean,
  ) {
    let binding: { id: string; token: string } | undefined;
    try {
      binding = JSON.parse(this.options.getSecret(`codex.agent.${key}`) ?? "null") ?? undefined;
    } catch {
      // Missing or unreadable credentials are replaced below.
    }
    if (binding && !(detail.agents as Json[]).some((agent) =>
      agent.id === binding!.id && agent.ownerId === user.id && !agent.scopes.includes("write")
    )) {
      binding = undefined;
    }
    const agentName = `${user.name}'s Codex`;
    if (!binding) {
      if (existingOnly) throw new Error("Connect Codex in this workspace first.");
      const created = await this.api(`/api/workspaces/${encodeURIComponent(workspaceId)}/agents`, {
        method: "POST",
        body: JSON.stringify({ name: agentName, scopes: ["read", "propose"] }),
      });
      binding = { id: created.agent.id, token: created.token };
      this.options.setSecret(`codex.agent.${key}`, JSON.stringify(binding));
    }
    const workDir = path.join(this.options.dataDir, "workspaces", key);
    const codexHome = path.join(this.options.dataDir, "runtimes", key);
    fs.mkdirSync(workDir, { recursive: true });
    fs.mkdirSync(codexHome, { recursive: true, mode: 0o700 });
    const args = this.appServerArgs();
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      CODEX_HOME: codexHome,
      ACCESS_TOKEN: credentials.token,
      WAM_AGENT_TOKEN: binding.token,
      WAM_URL: serverURL,
    };
    // Codex has its own isolated provider and auth lifecycle; don't inherit a
    // parent coding client's provider credentials or execution flags.
    for (const name of ["OPENAI_API_KEY", "CODEX_API_KEY", "ELECTRON_RUN_AS_NODE", "NODE_OPTIONS"]) {
      delete env[name];
    }
    const executable = this.options.executable();
    const rpc = this.options.createRpc?.(executable, args, env, workDir)
      ?? new CodexRpc(executable, args, env, workDir);
    let snapshot: CodexSnapshot = { items: [], running: false, model: "", agentName };
    try {
      snapshot = {
        ...snapshot,
        ...JSON.parse(fs.readFileSync(this.file(key), "utf8")),
        running: false,
      };
    } catch {
      // Missing or unreadable history starts a new thread.
    }
    const session: Session = {
      key,
      workspaceId,
      serverURL,
      token: binding.token,
      accountId: credentials.id,
      accessToken: credentials.token,
      executable,
      rpc,
      snapshot,
    };
    rpc.on("notification", (method, params) => this.notification(session, method, params));
    rpc.on("disconnected", (error: Error) => {
      this.stopReplies(session);
      if (session.snapshot.running) {
        session.snapshot.running = false;
        this.add(session, "error", "Codex disconnected", error.message);
      }
      this.sessions.delete(key);
    });
    try {
      await rpc.start();
      if (epoch !== this.epoch) {
        throw new Error("Connection changed. Please reconnect.");
      }
      this.sessions.set(key, session);
      this.startReplies(session);
      return session;
    } catch (error) {
      rpc.close();
      throw error;
    }
  }

  /** The desktop can follow a saved agent even while the Console tab is hidden. */
  watchWorkspace(workspaceId: string | null) {
    if (!this.options.mentionReplies || this.replyWorkspace === workspaceId) return;
    this.replyWorkspace = workspaceId;
    for (const session of this.sessions.values()) {
      if (session.workspaceId === workspaceId) this.startReplies(session);
      else this.stopReplies(session);
    }
    if (workspaceId) void this.session(workspaceId, true).catch(() => {});
  }

  private startReplies(session: Session) {
    if (!this.options.mentionReplies || session.workspaceId !== this.replyWorkspace || session.replyWorker) return;
    const child = spawn(this.options.nodeExecutable, [this.options.bridgePath, "--chat-replies"], {
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: "1",
        WAM_URL: session.serverURL,
        WAM_AGENT_TOKEN: session.token,
        ACCESS_TOKEN: session.accessToken,
        NSEMBLE_REPLY_CODEX_BIN: session.executable,
      },
      stdio: ["pipe", "ignore", "ignore"],
      windowsHide: true,
    });
    session.replyWorker = child;
    child.stdin.on("error", () => {});
    const forget = () => { if (session.replyWorker === child) session.replyWorker = undefined; };
    child.once("error", forget);
    child.once("exit", forget);
  }

  private stopReplies(session: Session) {
    const child = session.replyWorker;
    if (!child) return;
    session.replyWorker = undefined;
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 1500).unref();
    child.once("exit", () => clearTimeout(timer));
  }

  async models(workspaceId: string) {
    const session = await this.session(workspaceId);
    const models: {
      id: string;
      label: string;
      isDefault: boolean;
    }[] = [];
    let cursor: string | undefined;
    do {
      const result = await session.rpc.call("model/list", { cursor, limit: 100 });
      for (const model of result.data ?? []) {
        if (!model.hidden) {
          models.push({ id: model.model, label: model.displayName, isDefault: Boolean(model.isDefault) });
        }
      }
      cursor = result.nextCursor ?? undefined;
    } while (cursor);
    return models;
  }

  async snapshot(workspaceId: string) {
    return (await this.session(workspaceId)).snapshot;
  }

  private add(
    session: Session,
    kind: CodexItem["kind"],
    title: string,
    body: string,
    id = `local-${Date.now()}-${session.snapshot.items.length}`,
  ) {
    const existing = session.snapshot.items.find((item) => item.id === id);
    if (existing) {
      Object.assign(existing, { kind, title, body });
    } else {
      session.snapshot.items.push({ id, kind, title, body });
    }
    this.persist(session);
    this.publish(session);
  }

  private notification(session: Session, method: string, params: Json) {
    if (params.threadId && params.threadId !== session.snapshot.threadId) {
      return;
    }
    if (method === "item/agentMessage/delta") {
      const id = params.itemId as string;
      const item = session.snapshot.items.find((item) => item.id === id);
      if (item) {
        item.body += String(params.delta ?? "");
      } else {
        session.snapshot.items.push({
          id,
          kind: "assistant",
          title: session.snapshot.agentName,
          body: String(params.delta ?? ""),
        });
      }
      this.publish(session);
    } else if (method === "item/started" || method === "item/completed") {
      const item = params.item ?? {};
      if (item.type === "agentMessage" && method === "item/completed") {
        this.add(session, "assistant", session.snapshot.agentName, item.text ?? "", item.id);
      }
      if (item.type === "mcpToolCall") {
        const done = method === "item/completed";
        const payload = done ? item.error ?? item.result : item.arguments;
        this.add(
          session,
          done ? "toolResult" : "toolCall",
          item.tool ?? "Workspace tool",
          JSON.stringify(payload ?? {}, null, 2).slice(0, 16_000),
          `${item.id}-${done ? "result" : "call"}`,
        );
        const control = done ? controlIn(item.result) : null;
        if (control) {
          this.obey(session, control);
        }
      }
    } else if (method === "turn/started") {
      session.turnId = params.turn.id;
      if (session.cancelled) {
        void this.stop(session.workspaceId).catch(() => { });
      }
    } else if (method === "turn/completed") {
      session.snapshot.running = false;
      session.turnId = undefined;
      const turn = params.turn ?? {};
      const redirect = session.redirect;
      session.redirect = undefined;
      if (turn.status === "completed") {
        this.add(session, "done", "Done", "Ready for a follow-up. Document proposals await human approval.");
      } else if (!redirect) {
        this.add(
          session,
          "error",
          "Run stopped",
          turn.error?.message ?? (turn.status === "interrupted" ? "Stopped." : "Codex could not complete this request."),
        );
      }
      if (redirect && session.snapshot.model) {
        void this.run(session.workspaceId, redirect, session.snapshot.model, "New task from you").catch(() => { });
      }
    } else if (method === "error" && !params.willRetry) {
      this.add(session, "error", "Codex error", params.error?.message ?? "Codex request failed.");
    }
  }

  /**
   * Acts on a member's directive seen in a tool result. The server already
   * refuses a stopped agent's proposals; this ends the model's turn too, so it
   * stops spending the user's plan on work nobody wants. A redirect ends the
   * turn and starts the new task in the same conversation.
   */
  private obey(session: Session, control: Control) {
    if (control.seq !== undefined && control.seq === session.controlSeq) {
      return;
    }
    session.controlSeq = control.seq;
    if (control.action === "resume" || !session.snapshot.running) {
      return;
    }
    const notice = ({
      pause: ["Paused by a teammate", "A member paused this agent. Codex stopped; send a task once it is resumed."],
      cancel: ["Cancelled by a teammate", "A member cancelled this task. Codex stopped."],
      redirect: ["Redirected", "You gave Codex a new task from the workspace. Switching to it."],
    } as Record<string, [string, string]>)[control.action];
    if (!notice) {
      return;
    }
    if (control.action === "redirect" && control.instruction) {
      session.redirect = control.instruction;
    }
    this.add(session, control.action === "redirect" ? "done" : "error", notice[0], notice[1]);
    void this.stop(session.workspaceId).catch(() => { });
  }

  async run(workspaceId: string, task: string, model: string, from = "You") {
    if (!task.trim() || task.length > 100_000 || !model || model.length > 200) {
      throw new Error("Choose a model and enter a task.");
    }
    const session = await this.session(workspaceId);
    if (session.snapshot.running) {
      throw new Error("Codex is already responding in this workspace.");
    }
    session.snapshot.running = true;
    session.cancelled = false;
    this.add(session, "user", from, task.trim());
    try {
      const params = {
        model,
        cwd: path.join(this.options.dataDir, "workspaces", session.key),
        approvalPolicy: "never",
        sandbox: "read-only",
        developerInstructions: `You are ${session.snapshot.agentName} in Ensemble. Use the nsemble MCP tools for all workspace actions. Start by calling wam_context. Read notes before proposing changes. Post a brief explanation with wam_post_message before submitting a proposal. Use wam_propose for document changes; humans approve them. Never claim a proposal has landed. If a tool result has a control field, a teammate has paused, cancelled or redirected you: stop and follow its message. Do not edit local files, run commands, or access unrelated services.`,
      };
      if (session.snapshot.threadId) {
        await session.rpc.call("thread/resume", { ...params, threadId: session.snapshot.threadId });
      } else {
        const result = await session.rpc.call("thread/start", params);
        session.snapshot.threadId = result.thread.id;
      }
      session.snapshot.model = model;
      this.persist(session);
      if (session.cancelled) {
        session.snapshot.running = false;
        this.add(session, "error", "Stopped", "Run cancelled.");
        return session.snapshot;
      }
      const result = await session.rpc.call("turn/start", {
        threadId: session.snapshot.threadId,
        model,
        input: [{ type: "text", text: task.trim(), text_elements: [] }],
      });
      if (session.snapshot.running) {
        session.turnId = result.turn.id;
      }
      if (session.cancelled && session.snapshot.running) {
        await this.stop(workspaceId);
      }
      return session.snapshot;
    } catch (error) {
      session.snapshot.running = false;
      this.add(session, "error", "Could not run Codex", (error as Error).message);
      throw error;
    }
  }

  async stop(workspaceId: string) {
    for (const session of this.sessions.values()) {
      if (session.workspaceId === workspaceId && session.snapshot.running) {
        session.cancelled = true;
        if (session.turnId) {
          await session.rpc.call("turn/interrupt", { threadId: session.snapshot.threadId, turnId: session.turnId });
        }
      }
    }
  }

  async newThread(workspaceId: string) {
    const session = await this.session(workspaceId);
    if (session.snapshot.running) {
      throw new Error("Stop Codex before starting a new conversation.");
    }
    if (session.snapshot.threadId) {
      await session.rpc.call("thread/unsubscribe", { threadId: session.snapshot.threadId });
    }
    session.snapshot = {
      items: [],
      running: false,
      model: session.snapshot.model,
      agentName: session.snapshot.agentName,
    };
    this.persist(session);
    this.publish(session);
    return session.snapshot;
  }

  close() {
    this.epoch++;
    for (const session of this.sessions.values()) {
      this.stopReplies(session);
      if (session.snapshot.running) {
        session.snapshot.running = false;
        this.add(session, "error", "Disconnected", "Connection closed. Reconnect to continue this conversation.");
      }
      session.rpc.close();
    }
    this.sessions.clear();
    this.opening.clear();
    this.replyWorkspace = null;
  }
}
