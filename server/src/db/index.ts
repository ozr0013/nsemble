import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/sqlite-proxy";

import { DDL } from "./schema.js";
export * from "./schema.js";

/**
 * Storage runs on Node's built-in SQLite driver, bridged into Drizzle through
 * its proxy dialect. That keeps the project free of native build steps while
 * still giving typed queries, and the same Drizzle calls port to Postgres by
 * swapping this file's driver.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const file = process.env.DATABASE_FILE ?? path.resolve(here, "../../../wam.db");
fs.mkdirSync(path.dirname(file), { recursive: true });

export const sqlite = new DatabaseSync(file);
sqlite.exec("PRAGMA journal_mode = WAL;");
sqlite.exec("PRAGMA foreign_keys = ON;");
sqlite.exec(DDL);

/**
 * `CREATE TABLE IF NOT EXISTS` above only shapes a brand-new database file. A
 * column added to the schema later needs an explicit, idempotent ALTER for a
 * database that already exists on disk.
 */
function ensureColumn(table: string, column: string, decl: string) {
  const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) {
    sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${decl}`);
  }
}
ensureColumn("workspaces", "plan", "TEXT NOT NULL DEFAULT ''");

export const db = drizzle(async (query, params, method) => {
  const stmt = sqlite.prepare(query);
  const args = params.map(normalize);

  if (method === "run") {
    stmt.run(...args);
    return { rows: [] };
  }

  // Drizzle's proxy dialect wants positional values, not named columns.
  const raw = stmt.all(...args) as Record<string, unknown>[];
  const rows = raw.map((r) => Object.values(r).map(denormalize));
  return method === "get" ? { rows: rows[0] ?? [] } : { rows };
});

function normalize(v: unknown) {
  if (v === undefined || v === null) return null;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v instanceof Date) return v.toISOString();
  if (v instanceof Uint8Array) return v;
  return v as string | number | bigint;
}

function denormalize(v: unknown) {
  return typeof v === "bigint" ? Number(v) : v;
}

/**
 * Runs `fn` inside an IMMEDIATE transaction. Only safe for synchronous work:
 * the driver is synchronous, so an await inside would let the event loop
 * interleave another transaction. `allocateSeq` is the one caller.
 */
export function transactSync<T>(fn: () => T): T {
  sqlite.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    sqlite.exec("COMMIT");
    return result;
  } catch (err) {
    sqlite.exec("ROLLBACK");
    throw err;
  }
}

export const id = () => randomUUID();
export const now = () => new Date().toISOString();
