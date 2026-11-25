import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { collectChanges, ensureCloneId, isSecretPath, LIMITS, normalizeRepoUrl, readConfig, redact, writeConfig } from "./changes.js";

/**
 * Each test builds a real git repo in a temp folder, with a fake "origin" so
 * nothing touches the network, then checks what would be shared.
 */

const exec = promisify(execFile);
const git = (cwd: string, ...args: string[]) => exec("git", args, { cwd, windowsHide: true });
const made: string[] = [];
after(async () => {
  for (const dir of made) await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

async function write(dir: string, file: string, content: string | Buffer) {
  await fs.mkdir(path.dirname(path.join(dir, file)), { recursive: true });
  await fs.writeFile(path.join(dir, file), content);
}

const TOKEN = `wam_${"ab".repeat(24)}`;

/** A repo whose main has a few files, with origin/main pointing at it. */
async function repo(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nsemble-changes-test-"));
  made.push(dir);
  await git(dir, "init", "-q", "-b", "main");
  await git(dir, "config", "user.email", "test@wam.test");
  await git(dir, "config", "user.name", "Test");
  await git(dir, "config", "core.autocrlf", "false");
  await git(dir, "remote", "add", "origin", "git@capstone.cs.utah.edu:ensemble/ensembleai.git");
  await write(dir, "src/app.ts", "export const app = 1;\nexport const name = 'app';\n");
  await write(dir, "src/util.ts", "export const add = (a: number, b: number) => a + b;\n");
  await write(dir, "docs/old.md", "# Old notes\n");
  await write(dir, "README.md", "# Project\n");
  await write(dir, ".gitignore", "dist/\n");
  await git(dir, "add", "-A");
  await git(dir, "commit", "-q", "-m", "base");
  await git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
  return dir;
}

const paths = (c: { files: { path: string }[] }) => c.files.map((f) => f.path);
const fileOf = (c: { files: { path: string; added: number; removed: number; tooLarge?: boolean; full?: boolean }[] }, p: string) =>
  c.files.find((f) => f.path === p);

// Each of these builds its own repo, so they run side by side; git is slow to
// start on Windows, and one after another they take half a minute.
describe("capturing from simulated repos", { concurrency: true }, () => {
  test("a clone on main with nothing new shares nothing", async () => {
    const c = await collectChanges(await repo(), "main");
    assert.deepEqual(c.files, []);
    assert.equal(c.patch, "");
    assert.equal(c.branch, "main");
  });

  test("a branch's commits, staged, unstaged, deleted and new files are all its changes", async () => {
    const dir = await repo();
    const { stdout: base } = await git(dir, "rev-parse", "HEAD");
    await git(dir, "checkout", "-q", "-b", "feature/parser");
    await write(dir, "src/app.ts", "export const app = 2;\nexport const name = 'app';\nexport const extra = true;\n");
    await git(dir, "rm", "-q", "docs/old.md");
    await git(dir, "commit", "-q", "-am", "committed work");
    await write(dir, "src/util.ts", "export const add = (a: number, b: number) => a + b;\nexport const sub = (a: number, b: number) => a - b;\n");
    await git(dir, "add", "src/util.ts"); // staged
    await write(dir, "README.md", "# Project\n\nNow with a parser.\n"); // unstaged
    await write(dir, "src/new.ts", "export const brandNew = 1;\nexport const two = 2;\n"); // untracked

    const c = await collectChanges(dir, "main");
    assert.deepEqual(paths(c), ["docs/old.md", "README.md", "src/app.ts", "src/new.ts", "src/util.ts"].sort((a, b) => a.localeCompare(b)));
    assert.deepEqual(fileOf(c, "src/app.ts"), { ...fileOf(c, "src/app.ts"), added: 2, removed: 1 });
    assert.deepEqual([fileOf(c, "docs/old.md")?.added, fileOf(c, "docs/old.md")?.removed], [0, 1]);
    assert.deepEqual([fileOf(c, "src/new.ts")?.added, fileOf(c, "src/new.ts")?.removed], [2, 0]);
    assert.equal(c.branch, "feature/parser");
    assert.equal(c.baseCommit, base.trim());
    assert.match(c.patch, /\+export const sub/);
    assert.match(c.patch, /\+Now with a parser\./);
    assert.match(c.patch, /new file mode 100644\n--- \/dev\/null\n\+\+\+ b\/src\/new\.ts/);
  });

  test("work that landed on main after the branch was cut isn't counted as the branch's", async () => {
    const dir = await repo();
    await git(dir, "checkout", "-q", "-b", "feature");
    await write(dir, "src/app.ts", "export const app = 3;\nexport const name = 'app';\n");
    await git(dir, "commit", "-q", "-am", "feature work");
    await git(dir, "checkout", "-q", "main");
    await write(dir, "src/teammate.ts", "export const theirs = 1;\n");
    await git(dir, "add", "-A");
    await git(dir, "commit", "-q", "-m", "a teammate's merged work");
    await git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
    await git(dir, "checkout", "-q", "feature");

    assert.deepEqual(paths(await collectChanges(dir, "main")), ["src/app.ts"]);
  });

  test("ignored and secret files are never included; templates like .env.example are", async () => {
    const dir = await repo();
    await write(dir, "dist/bundle.js", "built output\n");
    await write(dir, ".env", "DATABASE_URL=postgres://user:hunter2@db/prod\n");
    await write(dir, "config/.env.local", "SECRET=1\n");
    await write(dir, "keys/id_rsa", "not really a key\n");
    await write(dir, "deploy/server.pem", "cert\n");
    await write(dir, "credentials.json", "{}\n");
    await write(dir, ".env.example", "DATABASE_URL=\n");

    const c = await collectChanges(dir, "main");
    assert.deepEqual(paths(c), [".env.example"]);
    assert.deepEqual(
      c.skipped.map((s) => s.path).sort(),
      [".env", "config/.env.local", "credentials.json", "deploy/server.pem", "keys/id_rsa"].sort()
    );
    assert.ok(!c.patch.includes("hunter2"));
  });

  test("binary and oversized files are listed but their contents aren't sent", async () => {
    const dir = await repo();
    await write(dir, "assets/logo.png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1, 2, 3]));
    await write(dir, "data/huge.txt", "x".repeat(LIMITS.maxFileBytes + 10));

    const c = await collectChanges(dir, "main");
    assert.equal(fileOf(c, "assets/logo.png")?.tooLarge, true);
    assert.equal(fileOf(c, "data/huge.txt")?.tooLarge, true);
    assert.equal(c.patch, "");
  });

  test("tokens and private keys are redacted from what is sent", async () => {
    const dir = await repo();
    // Built at runtime so no key header sits in the source (npm run check's hygiene stage looks for them).
    const fence = (edge: string) => `-----${edge} OPENSSH PRIVATE KEY-----`;
    const key = [fence("BEGIN"), "b3BlbnNzaC1rZXktdjEAAAAA", fence("END")].join("\n");
    await write(dir, "src/config.ts", `export const token = "${TOKEN}";\nexport const aws = "AKIAABCDEFGHIJKLMNOP";\n${key}\n`);

    const { patch } = await collectChanges(dir, "main");
    assert.ok(!patch.includes(TOKEN) && patch.includes("wam_[redacted]"));
    assert.ok(!patch.includes("AKIAABCDEFGHIJKLMNOP"));
    assert.ok(!patch.includes("b3BlbnNzaC1rZXktdjEAAAAA") && patch.includes("[redacted private key]"));
  });

  test("the diff hash changes only when the shared diff does", async () => {
    const dir = await repo();
    await write(dir, "src/app.ts", "export const app = 9;\n");
    const first = await collectChanges(dir, "main");
    assert.equal((await collectChanges(dir, "main")).diffHash, first.diffHash);
    await write(dir, "dist/ignored.js", "noise\n");
    assert.equal((await collectChanges(dir, "main")).diffHash, first.diffHash, "an ignored file changed the hash");
    await write(dir, "src/app.ts", "export const app = 10;\n");
    assert.notEqual((await collectChanges(dir, "main")).diffHash, first.diffHash);
  });

  test("a renamed file shows up once, under its new name", async () => {
    const dir = await repo();
    await git(dir, "mv", "src/util.ts", "src/math.ts");
    await git(dir, "commit", "-q", "-m", "rename");
    assert.deepEqual(paths(await collectChanges(dir, "main")), ["src/math.ts"]);
  });

  /** Commits `files` onto main and makes that origin/main, so changes are measured from there. */
  async function onMain(dir: string, files: Record<string, string>) {
    for (const [file, content] of Object.entries(files)) await write(dir, file, content);
    await git(dir, "add", "-A");
    await git(dir, "commit", "-q", "-m", "more base");
    await git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
  }
  const numbered = (n: number, width = 0) => Array.from({ length: n }, (_, i) => `line ${i + 1}`.padEnd(width, ".")).join("\n") + "\n";

  test("a small changed file is shared whole, so the change can be read in context", async () => {
    const dir = await repo();
    await onMain(dir, { "src/long.ts": numbered(40) });
    await write(dir, "src/long.ts", numbered(40).replace("line 20\n", "line twenty\n"));
    await write(dir, "src/brand-new.ts", "export const x = 1;\n");

    const c = await collectChanges(dir, "main");
    assert.equal(fileOf(c, "src/long.ts")?.full, true);
    assert.equal(fileOf(c, "src/brand-new.ts")?.full, true, "a new file's diff is already the whole file");
    assert.deepEqual([fileOf(c, "src/long.ts")?.added, fileOf(c, "src/long.ts")?.removed], [1, 1], "context lines aren't counted as changes");
    assert.match(c.patch, /^ line 1$/m);
    assert.match(c.patch, /^ line 40$/m);
    assert.match(c.patch, /^@@ -1,40 \+1,40 @@/m);
  });

  test("a file too big to send whole sends just its changed parts", async () => {
    const dir = await repo();
    const big = numbered(2000, 40); // about 80 KB: past the whole-file limit, under the per-file one
    await onMain(dir, { "src/big.ts": big });
    await write(dir, "src/big.ts", big.replace(`${"line 1000".padEnd(40, ".")}\n`, "changed\n"));

    const c = await collectChanges(dir, "main");
    assert.equal(fileOf(c, "src/big.ts")?.full, undefined);
    assert.equal(fileOf(c, "src/big.ts")?.tooLarge, undefined);
    assert.match(c.patch, /^\+changed$/m);
    assert.doesNotMatch(c.patch, /^ line 1\.+$/m);
  });

  test("whole files that would pass the share limit shrink to their changed parts first", async () => {
    const dir = await repo();
    // 20 files of about 60 KB: each fits whole, all of them together don't.
    const body = numbered(1400, 42);
    const names = Array.from({ length: 20 }, (_, i) => `src/part${String(i).padStart(2, "0")}.ts`);
    await onMain(dir, Object.fromEntries(names.map((n) => [n, body])));
    for (const n of names) await write(dir, n, body.replace(`${"line 700".padEnd(42, ".")}\n`, `changed in ${n}\n`));

    const c = await collectChanges(dir, "main");
    assert.equal(c.truncated, false, "no file should lose its diff");
    assert.ok(c.files.every((f) => !f.tooLarge));
    assert.ok(Buffer.byteLength(c.patch) <= LIMITS.maxPatchBytes);
    const whole = c.files.filter((f) => f.full).length;
    assert.ok(whole > 0 && whole < names.length, `${whole} of ${names.length} files sent whole`);
    for (const n of names) assert.ok(c.patch.includes(`+changed in ${n}`), n);
  });

  test("clones that can't be compared say why", async () => {
    const dir = await repo();
    await assert.rejects(collectChanges(dir, "trunk"), /can't find trunk or origin\/trunk/);
    await git(dir, "remote", "remove", "origin");
    await assert.rejects(collectChanges(dir, "main"), /no "origin" remote/);
    await assert.rejects(collectChanges(os.tmpdir(), "main"), /not inside a git repository/);
  });

  test("sharing settings live in the clone's own git config, and its id is stable", async () => {
    const dir = await repo();
    assert.equal(await readConfig(os.tmpdir()), null);
    assert.deepEqual(await readConfig(dir), { share: false, as: null, workspace: null, url: null, cloneId: null, token: null });
    await writeConfig(dir, { share: true, as: "agent", workspace: "ws-1", url: "http://localhost:4000" });
    const id = await ensureCloneId(dir);
    assert.equal(await ensureCloneId(dir), id);
    assert.deepEqual(await readConfig(dir), { share: true, as: "agent", workspace: "ws-1", url: "http://localhost:4000", cloneId: id, token: null });
    await writeConfig(dir, { share: false, as: null });
    assert.equal((await readConfig(dir))?.share, false);
    assert.equal((await readConfig(dir))?.as, null);
  });
});

test("secret paths are recognised wherever they sit", () => {
  for (const p of [".env", "a/b/.env.production", "id_ed25519", "x/server.key", "k.p12", ".npmrc", "secrets.yaml", "credentials"]) {
    assert.equal(isSecretPath(p), true, p);
  }
  for (const p of [".env.example", "src/environment.ts", "keyboard.ts", "docs/secrets-policy.md", "README.md"]) {
    assert.equal(isSecretPath(p), false, p);
  }
});

test("redaction leaves ordinary lines alone", () => {
  assert.equal(redact("+const x = 1;\n-old"), "+const x = 1;\n-old");
});

test("the bridge recognises the linked repo however it was cloned", () => {
  assert.equal(normalizeRepoUrl("git@capstone.cs.utah.edu:ensemble/ensembleai.git"), "capstone.cs.utah.edu/ensemble/ensembleai");
  assert.equal(normalizeRepoUrl("https://tok@capstone.cs.utah.edu/ensemble/ensembleai"), "capstone.cs.utah.edu/ensemble/ensembleai");
});
