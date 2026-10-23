import { Router } from "express";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { db, users, id as newId, now } from "../db/index.js";
import { COOKIE, hashPassword, readToken, requireUser, signToken, verifyPassword } from "../lib/auth.js";
import { logActivity } from "../lib/sessions.js";

export const authRouter = Router();

const credentials = z.object({
  email: z.string().email(),
  password: z.string().min(8, "password must be at least 8 characters"),
  name: z.string().min(1).optional(),
});

authRouter.post("/register", async (req, res) => {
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

authRouter.post("/login", async (req, res) => {
  const parsed = credentials.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const rows = await db.select().from(users).where(eq(users.email, parsed.data.email)).limit(1);
  const user = rows[0];
  if (!user || !(await verifyPassword(parsed.data.password, user.passwordHash))) {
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
