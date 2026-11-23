import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";

/**
 * Session tokens and password hashes. No database imports, so they can be unit
 * tested on their own (tokens.test.ts); auth.ts re-exports them.
 */

const SECRET = process.env.JWT_SECRET || "dev-secret-change-me";

export type SessionUser = { id: string; email: string; name: string };

export const hashPassword = (plain: string) => bcrypt.hash(plain, 10);
export const verifyPassword = (plain: string, hash: string) => bcrypt.compare(plain, hash);

export function signToken(user: SessionUser) {
  return jwt.sign({ sub: user.id, email: user.email, name: user.name }, SECRET, { expiresIn: "30d" });
}

/** The user a token names, or null if it is forged, expired, or malformed. */
export function readToken(token: string): SessionUser | null {
  try {
    const p = jwt.verify(token, SECRET) as jwt.JwtPayload;
    if (!p.sub) return null;
    return { id: String(p.sub), email: String(p.email), name: String(p.name) };
  } catch {
    return null;
  }
}
