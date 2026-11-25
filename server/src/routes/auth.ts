import { Router } from "express";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { db, users, id as newId, now } from "../db/index.js";
import { COOKIE, hashPassword, readToken, requireUser, signToken, verifyPassword } from "../lib/auth.js";
import { deleteAccount } from "../lib/deletion.js";
import { authByIp, failedLogins, rateLimit, tooMany } from "../lib/limits.js";
import { logActivity } from "../lib/sessions.js";

export const authRouter = Router();

const credentials = z.object({
  email: z.string().email().max(320),
  // bcrypt reads only the first 72 bytes, so a longer one is just work for us.
  password: z.string().min(8, "password must be at least 8 characters").max(200),
  name: z.string().min(1).max(100).optional(),
});

const byIp = rateLimit(authByIp, (req) => req.ip ?? "unknown");

authRouter.post("/register", byIp, async (req, res) => {
  const parsed = credentials.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { email, password, name } = parsed.data;

  const existing = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (existing.length) return res.status(409).json({ error: "that email is already registered" });

  const user = {
    id: newId(),
    email,
    name: name || email.split("@")[0],
    passwordHash: await hashPassword(password),
    createdAt: now(),
  };
  await db.insert(users).values(user);
  await logActivity("user.registered", req, { userId: user.id, email: user.email });

  const session = { id: user.id, email: user.email, name: user.name };
  const token = signToken(session);
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: "lax" });
  res.json({ user: session, token });
});

authRouter.post("/login", byIp, async (req, res) => {
  const parsed = credentials.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const account = parsed.data.email.toLowerCase();
  const wait = failedLogins.retryAfter(account);
  if (wait > 0) return tooMany(res, wait);

  const rows = await db.select().from(users).where(eq(users.email, parsed.data.email)).limit(1);
  const user = rows[0];
  if (!user || !(await verifyPassword(parsed.data.password, user.passwordHash))) {
    failedLogins.hit(account);
    await logActivity("user.login_failed", req, { userId: user?.id, email: parsed.data.email });
    return res.status(401).json({ error: "wrong email or password" });
  }
  await logActivity("user.login", req, { userId: user.id, email: user.email });

  const session = { id: user.id, email: user.email, name: user.name };
  const token = signToken(session);
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: "lax" });
  res.json({ user: session, token });
});

authRouter.post("/logout", async (req, res) => {
  const header = req.headers.authorization;
  const token = req.cookies?.[COOKIE] ?? (header?.startsWith("Bearer ") ? header.slice(7) : null);
  const user = token ? readToken(token) : null;
  if (user) await logActivity("user.logout", req, { userId: user.id, email: user.email });

  res.clearCookie(COOKIE);
  res.json({ ok: true });
});

authRouter.get("/me", requireUser, (req, res) => {
  res.json({ user: req.user });
});

/**
 * Deletes the signed-in account (see `deleteAccount` for what it leaves
 * behind). Asks for the password again, so a stolen session token alone
 * can't destroy an account. A wrong password is 403, not 401: clients read
 * 401 as "signed out".
 */
authRouter.delete("/me", requireUser, async (req, res, next) => {
  const parsed = z.object({ password: z.string().min(1) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "password is required" });

  try {
    const rows = await db.select().from(users).where(eq(users.id, req.user!.id)).limit(1);
    if (!rows[0] || !(await verifyPassword(parsed.data.password, rows[0].passwordHash))) {
      return res.status(403).json({ error: "wrong password" });
    }
    const outcome = await deleteAccount(req.user!.id);
    res.clearCookie(COOKIE);
    res.json({ ok: true, ...outcome });
  } catch (err) {
    next(err); // Express 4 doesn't catch async errors on its own
  }
});
