import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

/**
 * npm workspaces run server scripts from `server/`, but `.env` lives at the
 * repo root. Load it by path so it is found no matter where the process starts.
 * Import this before anything that reads `process.env`.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, "../../.env") });
