import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

import { jwtSecret } from "./tokens.js";

/**
 * Encryption at rest for secrets the server has to hand back later, such as a
 * workspace's master-agent API key. Unlike agent tokens, which the server only
 * ever compares, these must be readable again, so they are sealed with
 * AES-256-GCM instead of hashed.
 *
 * The key is `SECRETS_KEY` (32 bytes as hex or base64) when set, else derived
 * from `JWT_SECRET` with HKDF, so a deployment needs no extra setting. Either
 * way a database leak alone hands out nothing. Changing the secret makes the
 * stored values unreadable: `open` then returns null and the workspace is told
 * to add its key again.
 *
 * No database imports, so it can be unit tested on its own (vault.test.ts).
 */

const VERSION = "v1";
const INFO = "nsemble vault v1";

function vaultKey(): Buffer {
  const explicit = process.env.SECRETS_KEY?.trim();
  if (explicit) {
    const key = /^[0-9a-f]{64}$/i.test(explicit) ? Buffer.from(explicit, "hex") : Buffer.from(explicit, "base64");
    if (key.length !== 32) throw new Error("SECRETS_KEY must be 32 bytes, as 64 hex characters or base64");
    return key;
  }
  return Buffer.from(hkdfSync("sha256", jwtSecret(), "nsemble", INFO, 32));
}

/**
 * Seals `plain`. `context` (such as the workspace id) is bound in as associated
 * data, so a sealed value copied into another row will not open there.
 */
export function seal(plain: string, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", vaultKey(), iv);
  cipher.setAAD(Buffer.from(context));
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [VERSION, iv.toString("base64"), cipher.getAuthTag().toString("base64"), body.toString("base64")].join(".");
}

/** The plaintext, or null if the value was tampered with, belongs elsewhere, or the key changed. */
export function open(sealed: string, context: string): string | null {
  const [version, iv, tag, body] = sealed.split(".");
  if (version !== VERSION || !iv || !tag || body === undefined) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", vaultKey(), Buffer.from(iv, "base64"));
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(body, "base64")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** The last four characters, for telling keys apart in the UI. Short keys show nothing. */
export const keyHint = (key: string) => (key.length >= 16 ? key.slice(-4) : "");
