import { randomUUID } from "node:crypto";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";

import * as schema from "./schema.js";
import { DDL } from "./schema.js";
export * from "./schema.js";

/**
 * Storage is Postgres (Neon). `DATABASE_URL` should be the pooled connection
 * string. The tables are created on boot if missing, so a fresh database needs
 * no separate migration step.
 */

const url = process.env.DATABASE_URL;
if (!url || !url.startsWith("postgres")) {
  throw new Error("DATABASE_URL must be a postgres:// connection string (see .env.example)");
}

export const pool = new pg.Pool({ connectionString: url, max: 10 });
pool.on("error", (err) => console.error("[wam] postgres pool error", err));

await pool.query(DDL);

export const db = drizzle(pool, { schema });

export const id = () => randomUUID();
export const now = () => new Date().toISOString();
