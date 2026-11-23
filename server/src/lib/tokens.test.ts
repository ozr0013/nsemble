import { test } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";

// tokens.ts reads the secret when it loads, so set it before importing.
process.env.JWT_SECRET = "unit-test-secret";
const { hashPassword, readToken, signToken, verifyPassword } = await import("./tokens.js");

const omar = { id: "u1", email: "omar@wam.test", name: "Omar" };

test("a signed token reads back as the same user", () => {
  assert.deepEqual(readToken(signToken(omar)), omar);
});

test("a token signed with another secret is rejected", () => {
  const forged = jwt.sign({ sub: "u1", email: omar.email, name: omar.name }, "someone-elses-secret");
  assert.equal(readToken(forged), null);
});

test("an expired token is rejected", () => {
  const expired = jwt.sign({ sub: "u1", email: omar.email, name: omar.name }, "unit-test-secret", { expiresIn: -10 });
  assert.equal(readToken(expired), null);
});

test("a token without a subject is rejected", () => {
  assert.equal(readToken(jwt.sign({ email: omar.email }, "unit-test-secret")), null);
});

test("garbage is rejected, not thrown", () => {
  assert.equal(readToken("not-a-jwt"), null);
  assert.equal(readToken(""), null);
});

test("passwords verify against their own hash only", async () => {
  const hash = await hashPassword("password123");
  assert.notEqual(hash, "password123");
  assert.equal(await verifyPassword("password123", hash), true);
  assert.equal(await verifyPassword("password124", hash), false);
});
