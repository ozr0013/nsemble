import type { NextFunction, Request, RequestHandler, Response } from "express";

/**
 * Size and rate limits. Agents write at machine speed, so without these a
 * runaway loop fills the event log, and auth routes are open to guessing.
 */

export const MAX_BODY = "1mb";
/** A shared code session: up to 1 MB of patch (lib/code-changes.ts), plus its file list and JSON escaping. */
export const MAX_SHARE_BODY = "2mb";
export const MAX_TITLE = 300;
export const MAX_RATIONALE = 5_000;
export const MAX_MESSAGE = 10_000;
export const MAX_PROPOSAL_CONTENT = 200_000;
/** A shared doc, in characters. Checked before a server-side write lands. */
export const MAX_DOC = 1_000_000;
/** One websocket frame. Larger than MAX_DOC, since a Yjs sync carries edit history. */
export const MAX_WS_FRAME = 5 * 1024 * 1024;

const MINUTE = 60_000;
const envLimit = (name: string, fallback: number) => {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
};

/**
 * A fixed-window counter per key. In memory, so each server process counts on
 * its own: a multi-node deployment would move this to Redis, next to the bus.
 */
export class Limiter {
  private windows = new Map<string, { count: number; resetAt: number }>();

  constructor(readonly limit: number, readonly windowMs: number) {
    // Without this, every key ever seen would stay in memory.
    setInterval(() => this.sweep(), windowMs).unref();
  }

  private sweep() {
    const time = Date.now();
    for (const [key, w] of this.windows) if (w.resetAt <= time) this.windows.delete(key);
  }

  private current(key: string) {
    const w = this.windows.get(key);
    return w && w.resetAt > Date.now() ? w : null;
  }

  /** Seconds until `key` may try again, or 0 if it is under the limit. */
  retryAfter(key: string) {
    const w = this.current(key);
    return w && w.count >= this.limit ? Math.ceil((w.resetAt - Date.now()) / 1000) : 0;
  }

  hit(key: string) {
    const w = this.current(key);
    if (w) w.count++;
    else this.windows.set(key, { count: 1, resetAt: Date.now() + this.windowMs });
  }
}

export function tooMany(res: Response, seconds: number) {
  res.setHeader("Retry-After", String(seconds));
  return res.status(429).json({ error: "too many requests, try again shortly" });
}

/** Counts every request against `keyOf(req)`, refusing those over the limit. */
export function rateLimit(limiter: Limiter, keyOf: (req: Request) => string): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = keyOf(req);
    const wait = limiter.retryAfter(key);
    if (wait > 0) return tooMany(res, wait);
    limiter.hit(key);
    next();
  };
}

/** Per IP across sign-in and sign-up. Generous, since a campus or office shares one address. */
export const authByIp = new Limiter(envLimit("RATE_LIMIT_AUTH_IP", 60), MINUTE);

/**
 * Failed sign-ins per email address. Only failures count, so someone spamming
 * a person's address can't stop them signing in with the right password.
 */
export const failedLogins = new Limiter(envLimit("RATE_LIMIT_LOGIN_FAILURES", 10), 15 * MINUTE);

/** Everything one agent token does. */
export const agentCalls = new Limiter(envLimit("RATE_LIMIT_AGENT_CALLS", 600), MINUTE);

/** What one agent token adds to the log: messages, proposals and direct writes. */
export const agentWrites = new Limiter(envLimit("RATE_LIMIT_AGENT_WRITES", 60), MINUTE);
