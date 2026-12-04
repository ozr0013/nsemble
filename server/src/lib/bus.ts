import { EventEmitter } from "node:events";
import type { LiveEdit, LiveRun } from "./live-edits.js";

/**
 * In-process pub/sub used to push newly appended events and proposal changes
 * out to connected websocket clients. A multi-node deployment would swap this
 * for Redis pub/sub without touching callers.
 */
export const bus = new EventEmitter();
bus.setMaxListeners(0);

export type BusMessage =
  | { type: "event"; workspaceId: string; event: unknown }
  | { type: "proposals"; workspaceId: string }
  | { type: "agents"; workspaceId: string }
  /** A member's details changed (the color they picked for shared code): refetch the workspace. */
  | { type: "members"; workspaceId: string }
  | { type: "presence"; workspaceId: string; participants: unknown[] }
  /** Shared code changed (a session updated, started, or was removed): refetch the list. */
  | { type: "changes"; workspaceId: string }
  | { type: "live.edits"; workspaceId: string; edits: LiveEdit[]; runs: LiveRun[] }
  /** The last message a workspace's sockets get; the server hangs up after it. */
  | { type: "workspace.deleted"; workspaceId: string }
  /**
   * Server-side only, never sent to clients: hang up the sockets of a person
   * (and their agents) who no longer has access. A socket is authenticated
   * once, when it opens, so losing access has to reach it this way.
   */
  | { type: "access.revoked"; workspaceId: string; userId: string; agentIds: string[] }
  /**
   * Server-side only, never sent to clients: a person's role changed, so their
   * doc sockets reconnect and pick up what the new role may do.
   */
  | { type: "role.changed"; workspaceId: string; userId: string };

export function publish(msg: BusMessage) {
  bus.emit(`ws:${msg.workspaceId}`, msg);
}

export function subscribe(workspaceId: string, fn: (msg: BusMessage) => void) {
  bus.on(`ws:${workspaceId}`, fn);
  return () => bus.off(`ws:${workspaceId}`, fn);
}
