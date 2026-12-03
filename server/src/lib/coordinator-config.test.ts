import { test } from "node:test";
import assert from "node:assert/strict";

import { availableProviders, cleanKey, cleanModel, cleanStatusMessage } from "./coordinator-config.js";

const ANTHROPIC = "sk-ant-api03-" + "a".repeat(40);
const OPENAI = "sk-proj-" + "b".repeat(40);
const XAI = "xai-" + "c".repeat(40);

test("a pasted key is cleaned of what copying adds", () => {
  for (const pasted of [` ${ANTHROPIC}\n`, `"${ANTHROPIC}"`, `ANTHROPIC_API_KEY=${ANTHROPIC}`, `ANTHROPIC_API_KEY="${ANTHROPIC}"`]) {
    assert.deepEqual(cleanKey("anthropic", pasted), { key: ANTHROPIC }, pasted);
  }
});

test("each provider takes its own key", () => {
  assert.deepEqual(cleanKey("anthropic", ANTHROPIC), { key: ANTHROPIC });
  assert.deepEqual(cleanKey("openai", OPENAI), { key: OPENAI });
  assert.deepEqual(cleanKey("xai", XAI), { key: XAI });
});

test("another provider's key is caught, with the fix", () => {
  const wrong = cleanKey("openai", ANTHROPIC);
  assert.ok("error" in wrong && /Anthropic/.test(wrong.error), JSON.stringify(wrong));
  const wrong2 = cleanKey("anthropic", OPENAI);
  assert.ok("error" in wrong2 && /OpenAI/.test(wrong2.error), JSON.stringify(wrong2));
  const wrong3 = cleanKey("anthropic", XAI);
  assert.ok("error" in wrong3 && /xAI/.test(wrong3.error), JSON.stringify(wrong3));
});

test("things that aren't keys are refused", () => {
  for (const bad of ["", "   ", "abc", "sk-ant-has a space in it 1234567890", "x".repeat(600), "ключ-ключ-ключ-ключ-ключ"]) {
    assert.ok("error" in cleanKey("anthropic", bad), JSON.stringify(bad));
  }
});

test("models default per provider and are restricted to plain names", () => {
  assert.deepEqual(cleanModel("anthropic", undefined), { model: "claude-sonnet-5" });
  assert.deepEqual(cleanModel("ollama", " qwen3:8b "), { model: "qwen3:8b" });
  assert.deepEqual(cleanModel("openai", "gpt-5"), { model: "gpt-5" });
  assert.ok("error" in cleanModel("openai", "gpt-5; rm -rf /"));
  assert.ok("error" in cleanModel("openai", "../../etc"));
});

test("Ollama is offered only when the server has one", () => {
  delete process.env.OLLAMA_HOST;
  assert.ok(!availableProviders().includes("ollama"));
  process.env.OLLAMA_HOST = "http://localhost:11434";
  assert.ok(availableProviders().includes("ollama"));
  delete process.env.OLLAMA_HOST;
});

test("status messages never show a key, even part of one", () => {
  const msg = cleanStatusMessage(`Incorrect API key provided: ${OPENAI.slice(0, 20)}****${OPENAI.slice(-4)}. (HTTP 401)`);
  assert.ok(!msg.includes(OPENAI.slice(8, 20)), msg);
  assert.ok(!cleanStatusMessage(`bad key ${ANTHROPIC}`).includes(ANTHROPIC.slice(13)));
  assert.ok(!cleanStatusMessage(`token ${"z".repeat(40)}`).includes("z".repeat(32)));
  assert.equal(cleanStatusMessage("line one\nline two"), "line one line two");
});
