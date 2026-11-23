import * as Y from "yjs";
import { and, eq, sql } from "drizzle-orm";
import { db, docs, id as newId, now } from "../db/index.js";

/**
 * One live Y.Doc per (workspace, docKey), shared by every websocket client in
 * that room and by server-side writes from approved proposals.
 *
 * Persistence is write-behind: agents append at machine speed, so updates are
 * coalesced and the encoded CRDT state plus a plain-text projection are
 * flushed on a short timer.
 */

/** One websocket editing a room. `close` hangs it up from the server side. */
export type Conn = { send: (data: Uint8Array) => void; close: () => void };

export type Room = {
  key: string;
  doc: Y.Doc;
  conns: Set<Conn>;
  flushTimer?: NodeJS.Timeout;
};

const rooms = new Map<string, Room>();
const roomId = (workspaceId: string, key: string) => `${workspaceId}::${key}`;

async function findDoc(workspaceId: string, key: string) {
  const rows = await db
    .select()
    .from(docs)
    .where(and(eq(docs.workspaceId, workspaceId), eq(docs.key, key)))
    .limit(1);
  return rows[0] ?? null;
}

/** Rooms still loading from the database, so concurrent callers share one load. */
const loading = new Map<string, Promise<Room>>();

/**
 * The live room for a doc, loaded from the database on first use. Anyone who
 * asks while it is loading waits for that same load. Without this, two people
 * opening a cold doc at the same moment each got their own Y.Doc, and the
 * edits made in the one that lost the race to `rooms` were silently dropped
 * (scripts/crdt-check.mjs checks the server's copy for exactly this).
 */
export function getRoom(workspaceId: string, key = "notes"): Promise<Room> {
  const rid = roomId(workspaceId, key);
  const existing = rooms.get(rid);
  if (existing) return Promise.resolve(existing);

  let pending = loading.get(rid);
  if (!pending) {
    pending = loadRoom(workspaceId, key, rid).finally(() => loading.delete(rid));
    loading.set(rid, pending);
  }
  return pending;
}

async function loadRoom(workspaceId: string, key: string, rid: string): Promise<Room> {
  const doc = new Y.Doc();
  const record = await findDoc(workspaceId, key);

  if (record?.ystate && record.ystate.byteLength > 0) {
    Y.applyUpdate(doc, new Uint8Array(record.ystate));
  } else if (record?.text) {
    // First load of a doc that has only ever had plain text (e.g. from the seed).
    doc.getText("content").insert(0, record.text);
  }

  const room: Room = { key, doc, conns: new Set() };
  rooms.set(rid, room);
  doc.on("update", () => scheduleFlush(workspaceId, room));
  return room;
}

function scheduleFlush(workspaceId: string, room: Room) {
  if (room.flushTimer) return;
  room.flushTimer = setTimeout(() => {
    room.flushTimer = undefined;
    void flush(workspaceId, room).catch((e) => console.error("[wam] doc flush failed", e));
  }, 400);
}

export async function flush(workspaceId: string, room: Room) {
  const text = room.doc.getText("content").toString();
  const ystate = Buffer.from(Y.encodeStateAsUpdate(room.doc));
  const existing = await findDoc(workspaceId, room.key);

  if (existing) {
    await db.update(docs).set({ text, ystate, updatedAt: now() }).where(eq(docs.id, existing.id));
  } else {
    // Create the row only while the workspace exists. A room can outlive its
    // workspace for a moment (a save already in flight, a socket closing after
    // the delete), and a plain insert would bring the deleted doc back. The
    // check and the insert are one statement, and FOR KEY SHARE waits out a
    // deletion in progress (which locks the workspace row first) before
    // looking. The casts are needed because Postgres can't infer parameter
    // types in an INSERT ... SELECT.
    await db.execute(sql`
      INSERT INTO docs (id, workspace_id, key, text, ystate, updated_at)
      SELECT ${newId()}::text, ${workspaceId}::text, ${room.key}::text, ${text}::text, ${ystate}::bytea, ${now()}::text
      WHERE EXISTS (SELECT 1 FROM workspaces WHERE id = ${workspaceId} FOR KEY SHARE)
    `);
  }
}

/**
 * Forgets a workspace's live docs and hangs up everyone editing them, without
 * saving. Called right after the workspace's rows are deleted, so the server
 * stops holding its content in memory.
 */
export function dropRooms(workspaceId: string) {
  const prefix = roomId(workspaceId, "");
  for (const [rid, room] of rooms) {
    if (!rid.startsWith(prefix)) continue;
    clearTimeout(room.flushTimer);
    room.flushTimer = undefined;
    rooms.delete(rid);
    for (const conn of room.conns) conn.close();
  }
}

export type DocAction =
  | { kind: "doc.append"; docKey?: string; content: string }
  | { kind: "doc.replace"; docKey?: string; content: string };

/**
 * Applies an approved write to the shared doc. It goes through the same Y.Doc
 * every client is subscribed to, so connected humans watch the change land
 * rather than discovering it on refresh.
 */
export async function applyAction(workspaceId: string, action: DocAction) {
  const key = action.docKey || "notes";
  const room = await getRoom(workspaceId, key);
  const text = room.doc.getText("content");

  room.doc.transact(() => {
    if (action.kind === "doc.replace") {
      text.delete(0, text.length);
      text.insert(0, action.content);
    } else {
      text.insert(text.length, (text.length > 0 ? "\n" : "") + action.content);
    }
  }, "server");

  await flush(workspaceId, room);
  return text.toString();
}

export async function readDoc(workspaceId: string, key = "notes") {
  const room = await getRoom(workspaceId, key);
  return room.doc.getText("content").toString();
}
