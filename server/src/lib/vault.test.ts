import { test } from "node:test";
import assert from "node:assert/strict";

// The vault derives its key from JWT_SECRET unless SECRETS_KEY is set.
process.env.JWT_SECRET = "unit-test-secret";
delete process.env.SECRETS_KEY;
const { keyHint, open, seal } = await import("./vault.js");

const KEY = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789";

test("a sealed value opens in the same context", () => {
  assert.equal(open(seal(KEY, "ws-1"), "ws-1"), KEY);
});

test("the sealed value doesn't contain the plaintext", () => {
  const sealed = seal(KEY, "ws-1");
  assert.ok(!sealed.includes(KEY));
  assert.ok(!sealed.includes("abcdefghijklmnop"));
});

test("sealing twice gives different ciphertexts", () => {
  assert.notEqual(seal(KEY, "ws-1"), seal(KEY, "ws-1"));
});

test("a value copied to another workspace won't open there", () => {
  assert.equal(open(seal(KEY, "ws-1"), "ws-2"), null);
});

test("a tampered value won't open", () => {
  const [v, iv, tag, body] = seal(KEY, "ws-1").split(".");
  const flipped = Buffer.from(body, "base64");
  flipped[0] ^= 1;
  assert.equal(open([v, iv, tag, flipped.toString("base64")].join("."), "ws-1"), null);
  assert.equal(open("garbage", "ws-1"), null);
});

test("changing the server secret makes old values unreadable, not wrong", () => {
  const sealed = seal(KEY, "ws-1");
  process.env.JWT_SECRET = "a-different-secret";
  try {
    assert.equal(open(sealed, "ws-1"), null);
  } finally {
    process.env.JWT_SECRET = "unit-test-secret";
  }
});

test("SECRETS_KEY, when set, is used instead and must be 32 bytes", () => {
  process.env.SECRETS_KEY = "00".repeat(32);
  try {
    const sealed = seal(KEY, "ws-1");
    assert.equal(open(sealed, "ws-1"), KEY);
    process.env.SECRETS_KEY = "too-short";
    assert.throws(() => seal(KEY, "ws-1"), /32 bytes/);
  } finally {
    delete process.env.SECRETS_KEY;
  }
});

test("the hint is the last four characters, and nothing for short values", () => {
  assert.equal(keyHint(KEY), "6789");
  assert.equal(keyHint("short"), "");
});
