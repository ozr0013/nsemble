import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";

/**
 * Session tokens and password hashes. No database imports, so they can be unit
 * tested on their own (tokens.test.ts); auth.ts re-exports them.
 */

const DEV_SECRET = "dev-secret-change-me";
/** The value in `.env.example`: public, so no safer than having no secret at all. */
const PLACEHOLDER_SECRET = "change-me-in-production";

/**
 * Sessions are only as safe as this secret, so anything but an explicit
 * `NODE_ENV=development` must have a real one: a deploy that forgets it would
 * otherwise run with sessions anyone can forge. `npm run dev` sets that.
 * Called at startup, so a bad configuration stops the server instead of
 * surfacing on the first sign-in. Read lazily so the seed script, which signs
 * nothing, doesn't need a secret.
 */
export function jwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (process.env.NODE_ENV === "development") return secret || DEV_SECRET;
  if (!secret || secret === PLACEHOLDER_SECRET || secret === DEV_SECRET) {
    throw new Error("JWT_SECRET must be set to a random value outside development (see .env.example)");
  }
  return secret;
}

export type SessionUser = { id: string; email: string; name: string };

export const hashPassword = (plain: string) => bcrypt.hash(plain, 10);
export const verifyPassword = (plain: string, hash: string) => bcrypt.compare(plain, hash);

export function signToken(user: SessionUser) {
  return jwt.sign({ sub: user.id, email: user.email, name: user.name }, jwtSecret(), { expiresIn: "30d" });
}

/** The user a token names, or null if it is forged, expired, or malformed. */
export function readToken(token: string): SessionUser | null {
  try {
    const p = jwt.verify(token, jwtSecret()) as jwt.JwtPayload;
    if (!p.sub) return null;
    return { id: String(p.sub), email: String(p.email), name: String(p.name) };
  } catch {
    return null;
  }
}
