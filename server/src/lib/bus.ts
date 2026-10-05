import { EventEmitter } from "node:events";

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
  | { type: "presence"; workspaceId: string; participants: unknown[] };

export function publish(msg: BusMessage) {
  bus.emit(`ws:${msg.workspaceId}`, msg);
}

export function subscribe(workspaceId: string, fn: (msg: BusMessage) => void) {
  bus.on(`ws:${workspaceId}`, fn);
  return () => bus.off(`ws:${workspaceId}`, fn);
}
