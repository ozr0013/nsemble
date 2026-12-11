import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, test } from "node:test";

import { createSync } from "./sync.mjs";

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const roots = [];
after(() => roots.forEach((r) => fs.rmSync(r, { recursive: true, force: true })));

let shared, omar, luke;
beforeEach(() => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "city-sync-"));
  roots.push(root);
  const seed = path.join(root, "seed");
  fs.mkdirSync(seed);
  git(seed, "init", "-q", "-b", "main");
  fs.writeFileSync(path.join(seed, "a.js"), "export const a = 1;\n\n\n\nexport const z = 1;\n");
  fs.writeFileSync(path.join(seed, "b.js"), "export const b = 1;\n");
  git(seed, "add", "-A");
  git(seed, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "seed");
  shared = path.join(root, "shared.git");
  git(root, "clone", "-q", "--bare", seed, shared);
  [omar, luke] = ["Omar", "Luke"].map((author) => {
    const dir = path.join(root, author);
    git(root, "clone", "-q", shared, dir);
    const held = [];
    const { tick } = createSync({ dir, remote: shared, author, quietMs: 0, onHeld: (kind, files) => held.push([kind, files]) });
    return {
      held, tick, dir,
      write: (f, text) => fs.writeFileSync(path.join(dir, f), text),
      read: (f) => fs.readFileSync(path.join(dir, f), "utf8"),
    };
  });
});
const live = (f) => git(shared, "show", `main:${f}`);

test("an edit goes live, under the agent's name", async () => {
  omar.write("b.js", "export const b = 2;\n");
  omar.write("new.js", "export const n = 1;\n");
  assert.equal(await omar.tick(), "published");
  assert.equal(live("b.js"), "export const b = 2;");
  assert.equal(live("new.js"), "export const n = 1;");
  assert.equal(git(shared, "log", "-1", "--format=%an: %s", "main"), "Omar: Changed b.js, new.js");
  assert.equal(await omar.tick(), "idle");
});

test("waits until the files have sat still", async () => {
  const slow = createSync({ dir: omar.dir, remote: shared, author: "Omar", quietMs: 300 });
  omar.write("b.js", "export const b = 2;\n");
  assert.equal(await slow.tick(), "editing");
  await new Promise((r) => setTimeout(r, 350));
  omar.write("b.js", "export const b = 33;\n");
  assert.equal(await slow.tick(), "editing");
  await new Promise((r) => setTimeout(r, 350));
  assert.equal(await slow.tick(), "published");
  assert.equal(live("b.js"), "export const b = 33;");
});

test("two people's edits to different places both survive", async () => {
  omar.write("a.js", "export const a = 2;\n\n\n\nexport const z = 1;\n");
  luke.write("a.js", "export const a = 1;\n\n\n\nexport const z = 2;\n");
  assert.equal(await omar.tick(), "published");
  assert.equal(await luke.tick(), "published");
  assert.equal(live("a.js"), "export const a = 2;\n\n\n\nexport const z = 2;");
  assert.equal(await omar.tick(), "updated");
  assert.equal(omar.read("a.js"), luke.read("a.js"));
});

test("the same lines changed twice: held, reported once, and published when the markers are gone", async () => {
  omar.write("b.js", "export const b = 2;\n");
  luke.write("b.js", "export const b = 3;\n");
  await omar.tick();
  assert.equal(await luke.tick(), "conflict");
  assert.equal(await luke.tick(), "conflict");
  assert.deepEqual(luke.held, [["conflict", ["b.js"]]]);
  assert.equal(live("b.js"), "export const b = 2;", "the live game keeps working meanwhile");
  luke.write("b.js", "export const b = 23;\n");
  assert.equal(await luke.tick(), "published");
  assert.equal(live("b.js"), "export const b = 23;");
  assert.equal(await omar.tick(), "updated");
});

test("JavaScript that doesn't parse is never published", async () => {
  omar.write("b.js", "export const b = ;\n");
  assert.equal(await omar.tick(), "syntax");
  assert.deepEqual(omar.held, [["syntax", ["b.js"]]]);
  assert.equal(live("b.js"), "export const b = 1;");
  omar.write("b.js", "export const b = 4;\n");
  assert.equal(await omar.tick(), "published");
});

test("agent settings and instructions stay on the machine they're on", async () => {
  fs.mkdirSync(path.join(omar.dir, ".claude"));
  omar.write(".claude/settings.json", "{}");
  omar.write("CLAUDE.md", "do as I say");
  assert.equal(await omar.tick(), "idle");
  // What join.mjs sets up: the agent's own settings are ignored as well.
  fs.mkdirSync(path.join(omar.dir, ".codex"));
  omar.write(".codex/hooks.json", "{}");
  fs.writeFileSync(path.join(omar.dir, ".git/info/exclude"), ".codex/\n.claude/settings.local.json\n");
  omar.write("b.js", "export const b = 5;\n");
  assert.equal(await omar.tick(), "published");
  assert.equal(git(shared, "ls-tree", "-r", "--name-only", "main"), "a.js\nb.js");
});

test("a deleted file is deleted from the game", async () => {
  fs.rmSync(path.join(omar.dir, "b.js"));
  assert.equal(await omar.tick(), "published");
  assert.equal(git(shared, "ls-tree", "-r", "--name-only", "main"), "a.js");
});

test("an unreachable host doesn't throw, and nothing is lost", async () => {
  const offline = createSync({ dir: omar.dir, remote: `${shared}-gone`, author: "Omar", quietMs: 0 });
  omar.write("b.js", "export const b = 6;\n");
  assert.equal(await offline.tick(), "retry");
  assert.equal(await omar.tick(), "published");
  assert.equal(live("b.js"), "export const b = 6;");
});
