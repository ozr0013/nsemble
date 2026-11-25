import { test } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";

// tokens.ts reads the secret on each use; set one before anything signs.
process.env.JWT_SECRET = "unit-test-secret";
const { hashPassword, jwtSecret, readToken, signToken, verifyPassword } = await import("./tokens.js");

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

/** Runs `fn` with these env values, then puts the old ones back. */
function withEnv(values: Record<string, string | undefined>, fn: () => void) {
  const before = Object.fromEntries(Object.keys(values).map((k) => [k, process.env[k]]));
  const set = (vals: Record<string, string | undefined>) => {
    for (const [k, v] of Object.entries(vals)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  set(values);
  try {
    fn();
  } finally {
    set(before);
  }
}

test("outside development the server refuses to start without a real secret", () => {
  for (const secret of [undefined, "", "change-me-in-production", "dev-secret-change-me"]) {
    withEnv({ NODE_ENV: "production", JWT_SECRET: secret }, () => assert.throws(() => jwtSecret(), /JWT_SECRET must be set/, String(secret)));
  }
  withEnv({ NODE_ENV: undefined, JWT_SECRET: undefined }, () => assert.throws(() => jwtSecret()));
  withEnv({ NODE_ENV: "production", JWT_SECRET: "a-real-random-value" }, () => assert.equal(jwtSecret(), "a-real-random-value"));
});

test("in development a missing secret falls back, so npm run dev just works", () => {
  withEnv({ NODE_ENV: "development", JWT_SECRET: undefined }, () => assert.equal(jwtSecret(), "dev-secret-change-me"));
  withEnv({ NODE_ENV: "development", JWT_SECRET: "mine" }, () => assert.equal(jwtSecret(), "mine"));
});

test("passwords verify against their own hash only", async () => {
  const hash = await hashPassword("password123");
  assert.notEqual(hash, "password123");
  assert.equal(await verifyPassword("password123", hash), true);
  assert.equal(await verifyPassword("password124", hash), false);
});
