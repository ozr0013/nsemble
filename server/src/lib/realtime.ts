import type { IncomingMessage, Server } from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import * as awarenessProtocol from "y-protocols/awareness";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";

import { agentFromToken, canEdit, isMember, readToken } from "./auth.js";
import { getRoom, flush, type Room } from "./ydocs.js";
import { subscribe, publish, type BusMessage } from "./bus.js";
import { forAgents, recentEvents, type ShapedEvent } from "./events.js";
import { MAX_WS_FRAME } from "./limits.js";
import { liveFeedback } from "./live-edits.js";
import { clientFrom, closeUserSession, openUserSession, type Client } from "./sessions.js";

const MSG_SYNC = 0;
const MSG_AWARENESS = 1;

/**
 * Close code for "this workspace no longer exists". 4000-4999 are left to
 * applications by the websocket spec; 4404 reads as not-found. Clients can
 * stop reconnecting when they see it.
 */
export const CLOSE_WORKSPACE_DELETED = 4404;
/** Close code for "you no longer have access", e.g. the account was deleted. */
export const CLOSE_ACCESS_REVOKED = 4403;

/**
 * Browsers can't set headers on a websocket, so they carry the credential as a
 * subprotocol pair: `new WebSocket(url, ["wam.auth", token])`. It travels in
 * the Sec-WebSocket-Protocol header, not the URL, which proxies and access logs
 * record. Native clients send a normal Authorization header instead.
 *
 * Credentials are deliberately not read from the session cookie here: a cookie
 * is sent by the browser whichever page opened the socket, so it would need
 * origin checks to be safe against cross-site websocket hijacking.
 */
const WS_AUTH_PROTOCOL = "wam.auth";

function credentialFrom(req: IncomingMessage): string | null {
  const header = req.headers.authorization;
  if (header?.startsWith("Bearer ")) return header.slice(7);
  const offered = (req.headers["sec-websocket-protocol"] ?? "").split(",").map((p) => p.trim());
  const at = offered.indexOf(WS_AUTH_PROTOCOL);
  return at === -1 ? null : (offered[at + 1] ?? null);
}

/** A browser drops the connection unless the server picks one of its subprotocols. */
const handleProtocols = (protocols: Set<string>) =>
  protocols.has(WS_AUTH_PROTOCOL) ? WS_AUTH_PROTOCOL : false;

/** `canEdit` decides whether their doc updates are applied or dropped. */
type Who = { kind: "user" | "agent"; id: string; name: string; canEdit: boolean };

const revokes = (msg: BusMessage, who: Who) =>
  msg.type === "access.revoked" &&
  ((who.kind === "user" && who.id === msg.userId) || (who.kind === "agent" && msg.agentIds.includes(who.id)));

/** A close code clients reconnect from, so they rejoin with their new role. */
const CLOSE_ROLE_CHANGED = 1012;

const awarenessByRoom = new WeakMap<Room, awarenessProtocol.Awareness>();

function awarenessFor(room: Room) {
  let a = awarenessByRoom.get(room);
  if (!a) {
    a = new awarenessProtocol.Awareness(room.doc);
    a.setLocalState(null); // the server is not a participant
    awarenessByRoom.set(room, a);
  }
  return a;
}

/**
 * Resolves whoever is on the other end of a websocket: either a signed-in
 * human (session JWT) or an attached agent (agent token). Returns the
 * workspace they are allowed into, or null.
 */
async function authenticate(token: string | null, workspaceId: string) {
  if (!token) return null;

  const user = readToken(token);
  if (user) {
    const membership = await isMember(user.id, workspaceId);
    if (!membership) return null;
    return { kind: "user" as const, id: user.id, name: user.name, canEdit: canEdit(membership.role) };
  }

  const agent = await agentFromToken(token);
  if (!agent || agent.workspaceId !== workspaceId) return null;
  // This socket writes straight to the doc, so it is held to the same line as
  // POST /api/agent/doc: without the write scope, agents go through the gate.
  return { kind: "agent" as const, id: agent.id, name: agent.name, canEdit: agent.scopes.includes("write") };
}

export function attachRealtime(server: Server) {
  const docWss = new WebSocketServer({ noServer: true, handleProtocols, maxPayload: MAX_WS_FRAME });
  // Nothing is read from the events socket, so it needs no room for frames.
  const eventWss = new WebSocketServer({ noServer: true, handleProtocols, maxPayload: 4096 });

  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const workspaceId = url.searchParams.get("workspace") ?? "";

    void (async () => {
      const who = await authenticate(credentialFrom(req), workspaceId);
      if (!who) {
        socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
        socket.destroy();
        return;
      }

      if (url.pathname === "/ws/doc") {
        const docKey = url.searchParams.get("doc") || "notes";
        docWss.handleUpgrade(req, socket, head, (ws) => {
          void handleDoc(ws, workspaceId, docKey, who);
        });
      } else if (url.pathname === "/ws/events") {
        const client = clientFrom(req.headers["user-agent"], url.searchParams.get("client"));
        eventWss.handleUpgrade(req, socket, head, (ws) => {
          handleEvents(ws, workspaceId, who, client);
        });
      } else {
        socket.destroy();
      }
    })();
  });

  keepAlive(docWss);
  keepAlive(eventWss);
}

/**
 * Ping every socket so a quiet one isn't cut: proxies in front of the server
 * (a Cloudflare tunnel, a load balancer) close WebSockets after ~100 s with no
 * traffic, and the events channel can sit silent that long. A socket that
 * hasn't answered the previous ping is dead; terminate it so its presence
 * session ends and the client's reconnect takes over.
 */
const PING_MS = 25_000;
function keepAlive(wss: WebSocketServer) {
  const alive = new WeakMap<WebSocket, boolean>();
  const timer = setInterval(() => {
    // `wss.clients` tracks sockets from handleUpgrade, but with noServer no
    // "connection" event fires, so a socket is registered the first time we see it.
    for (const ws of wss.clients) {
      if (!alive.has(ws)) ws.on("pong", () => alive.set(ws, true));
      else if (alive.get(ws) === false) {
        ws.terminate();
        continue;
      }
      alive.set(ws, false);
      try {
        ws.ping();
      } catch {
        /* closing */
      }
    }
  }, PING_MS);
  timer.unref();
}

/* ------------------------------- doc channel ------------------------------ */

async function handleDoc(ws: WebSocket, workspaceId: string, docKey: string, who: Who) {
  const room = await getRoom(workspaceId, docKey);

  // Someone who loses access mid-session is hung up, not left editing.
  const unsubscribe = subscribe(workspaceId, (msg) => {
    if (revokes(msg, who)) ws.close(CLOSE_ACCESS_REVOKED, "access revoked");
    if (msg.type === "role.changed" && who.kind === "user" && who.id === msg.userId) {
      ws.close(CLOSE_ROLE_CHANGED, "role changed");
    }
  });
  const awareness = awarenessFor(room);
  const conn = {
    send: (data: Uint8Array) => safeSend(ws, data),
    close: () => ws.close(CLOSE_WORKSPACE_DELETED, "workspace deleted"),
  };
  room.conns.add(conn);

  // Step 1 of the Yjs sync protocol: tell the client our state vector.
  {
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MSG_SYNC);
    syncProtocol.writeSyncStep1(enc, room.doc);
    safeSend(ws, encoding.toUint8Array(enc));
  }

  // Seed the newcomer with everyone else's awareness state.
  const states = awareness.getStates();
  if (states.size > 0) {
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MSG_AWARENESS);
    encoding.writeVarUint8Array(
      enc,
      awarenessProtocol.encodeAwarenessUpdate(awareness, Array.from(states.keys()))
    );
    safeSend(ws, encoding.toUint8Array(enc));
  }

  const onDocUpdate = (update: Uint8Array, origin: unknown) => {
    if (origin === conn) return; // don't echo an update back to its author
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MSG_SYNC);
    syncProtocol.writeUpdate(enc, update);
    safeSend(ws, encoding.toUint8Array(enc));
  };
  room.doc.on("update", onDocUpdate);

  const onAwareness = ({ added, updated, removed }: Record<string, number[]>, origin: unknown) => {
    if (origin === conn) return;
    const changed = [...added, ...updated, ...removed];
    if (changed.length === 0) return;
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MSG_AWARENESS);
    encoding.writeVarUint8Array(enc, awarenessProtocol.encodeAwarenessUpdate(awareness, changed));
    safeSend(ws, encoding.toUint8Array(enc));
  };
  awareness.on("update", onAwareness);

  const controlled = new Set<number>();

  ws.on("message", (data: Buffer) => {
    try {
      const dec = decoding.createDecoder(new Uint8Array(data));
      const enc = encoding.createEncoder();
      const type = decoding.readVarUint(dec);

      if (type === MSG_SYNC) {
        // Read-only: they may ask for the doc (step 1), but anything that
        // carries changes is dropped here, not just hidden in their UI.
        if (!who.canEdit && decoding.peekVarUint(dec) !== syncProtocol.messageYjsSyncStep1) return;
        encoding.writeVarUint(enc, MSG_SYNC);
        syncProtocol.readSyncMessage(dec, enc, room.doc, conn);
        if (encoding.length(enc) > 1) safeSend(ws, encoding.toUint8Array(enc));
      } else if (type === MSG_AWARENESS) {
        const update = decoding.readVarUint8Array(dec);
        awarenessProtocol.applyAwarenessUpdate(awareness, update, conn);
        for (const client of awareness.getStates().keys()) controlled.add(client);
      }
    } catch (err) {
      console.error("[ws/doc] bad message", err);
    }
  });

  const cleanup = () => {
    unsubscribe();
    room.doc.off("update", onDocUpdate);
    awareness.off("update", onAwareness);
    room.conns.delete(conn);
    awarenessProtocol.removeAwarenessStates(awareness, Array.from(controlled), null);
    void flush(workspaceId, room).catch(() => {});
  };
  ws.on("close", cleanup);
  ws.on("error", cleanup);
}

/* ------------------------------ event channel ----------------------------- */

const presence = new Map<string, Map<string, { kind: string; id: string; name: string }>>();

function handleEvents(ws: WebSocket, workspaceId: string, who: Who, client: Client) {
  const connId = `${who.kind}:${who.id}:${Math.random().toString(36).slice(2, 8)}`;
  if (!presence.has(workspaceId)) presence.set(workspaceId, new Map());
  presence.get(workspaceId)!.set(connId, who);

  // A human's open events socket is their session. Agents are tracked per
  // HTTP call instead (see touchAgentSession).
  const sessionId =
    who.kind === "user" ? openUserSession(who.id, workspaceId, client) : Promise.resolve(null);

  const broadcastPresence = () =>
    publish({
      type: "presence",
      workspaceId,
      participants: dedupe(Array.from(presence.get(workspaceId)?.values() ?? [])),
    });

  const unsubscribe = subscribe(workspaceId, (msg) => {
    if (msg.type === "access.revoked") {
      if (revokes(msg, who)) ws.close(CLOSE_ACCESS_REVOKED, "access revoked");
      return; // server-side only; it names people, so it never goes out
    }
    if (msg.type === "role.changed") return; // server-side only, for the doc sockets
    if (msg.type === "live.edits" && who.kind !== "user") return;
    const forThem = msg.type === "event" && who.kind === "agent" ? { ...msg, event: forAgents(msg.event as ShapedEvent) } : msg;
    sendJson(ws, forThem);
    // The message just sent tells the client why; then hang up.
    if (msg.type === "workspace.deleted") ws.close(CLOSE_WORKSPACE_DELETED, "workspace deleted");
  });

  if (who.kind === "user") sendJson(ws, liveFeedback(workspaceId));

  // Replay the tail of the log so a joining client has immediate context.
  void recentEvents(workspaceId, 100).then((events) => {
    sendJson(ws, { type: "replay", workspaceId, events: who.kind === "agent" ? events.map(forAgents) : events });
    broadcastPresence();
  });

  let closed = false;
  const cleanup = () => {
    if (closed) return; // "error" is followed by "close"
    closed = true;
    unsubscribe();
    presence.get(workspaceId)?.delete(connId);
    broadcastPresence();
    void sessionId.then(closeUserSession);
  };
  ws.on("close", cleanup);
  ws.on("error", cleanup);
}

function dedupe(list: { kind: string; id: string; name: string }[]) {
  const seen = new Map<string, { kind: string; id: string; name: string }>();
  for (const p of list) seen.set(`${p.kind}:${p.id}`, p);
  return Array.from(seen.values());
}

/** The event channel is text, not binary: browsers hand binary frames back as
 *  Blobs, which JSON.parse cannot read. */
function sendJson(ws: WebSocket, value: unknown) {
  if (ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(value));
  } catch {
    /* client vanished mid-send */
  }
}

function safeSend(ws: WebSocket, data: Uint8Array | Buffer) {
  if (ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(data);
    } catch {
      /* client vanished mid-send */
    }
  }
}
