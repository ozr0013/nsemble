import { test } from "node:test";
import assert from "node:assert/strict";

import { foldContext, parsePatch, type DiffLine } from "./diff";
import { fileOnHost } from "./repo-links";

// The shapes `git diff -M` writes, as the capture library sends them.
const PATCH = `diff --git a/src/app.ts b/src/app.ts
index 1111111..2222222 100644
--- a/src/app.ts
+++ b/src/app.ts
@@ -1,3 +1,4 @@
-export const app = 1;
+export const app = 2;
 export const name = 'app';
+export const extra = true;
 // end
@@ -10,2 +11,2 @@ function later() {
-  return 1;
+  return 2;
 }
diff --git a/docs/old.md b/docs/old.md
deleted file mode 100644
index 3333333..0000000
--- a/docs/old.md
+++ /dev/null
@@ -1 +0,0 @@
-# Old notes
diff --git a/src/new.ts b/src/new.ts
new file mode 100644
--- /dev/null
+++ b/src/new.ts
@@ -0,0 +1,2 @@
+export const brandNew = 1;
+export const two = 2;
\\ No newline at end of file
diff --git a/src/util.ts b/src/math.ts
similarity index 90%
rename from src/util.ts
rename to src/math.ts
index 4444444..5555555 100644
--- a/src/util.ts
+++ b/src/math.ts
@@ -1 +1 @@
-export const add = 1;
+export const add = 2;
diff --git a/assets/logo.png b/assets/logo.png
new file mode 100644
index 0000000..6666666
Binary files /dev/null and b/assets/logo.png differ
`;

const files = parsePatch(PATCH);
const file = (p: string) => files.find((f) => f.path === p)!;

test("one entry per file, under its current name", () => {
  assert.deepEqual(files.map((f) => f.path), ["src/app.ts", "docs/old.md", "src/new.ts", "src/math.ts", "assets/logo.png"]);
});

test("added, deleted, renamed and binary files say so", () => {
  assert.equal(file("src/app.ts").status, "modified");
  assert.equal(file("docs/old.md").status, "deleted");
  assert.equal(file("src/new.ts").status, "added");
  assert.equal(file("src/math.ts").status, "renamed");
  assert.equal(file("src/math.ts").oldPath, "src/util.ts");
  assert.equal(file("assets/logo.png").binary, true);
  assert.deepEqual(file("assets/logo.png").lines, []);
});

test("lines carry their numbers on each side", () => {
  const lines = file("src/app.ts").lines;
  assert.deepEqual(lines.slice(0, 6), [
    { kind: "hunk", text: "@@ -1,3 +1,4 @@" },
    { kind: "del", text: "export const app = 1;", oldNo: 1 },
    { kind: "add", text: "export const app = 2;", newNo: 1 },
    { kind: "ctx", text: "export const name = 'app';", oldNo: 2, newNo: 2 },
    { kind: "add", text: "export const extra = true;", newNo: 3 },
    { kind: "ctx", text: "// end", oldNo: 3, newNo: 4 },
  ]);
  assert.deepEqual(lines[7], { kind: "del", text: "  return 1;", oldNo: 10 });
  assert.deepEqual(lines[8], { kind: "add", text: "  return 2;", newNo: 11 });
});

test("a missing final newline is a note, not a line of code", () => {
  const last = file("src/new.ts").lines.at(-1);
  assert.deepEqual(last, { kind: "note", text: "No newline at end of file" });
});

test("a line that starts with --- inside a hunk is a removed line, not a header", () => {
  const [f] = parsePatch("diff --git a/x.md b/x.md\n--- a/x.md\n+++ b/x.md\n@@ -1,2 +1 @@\n---- a rule\n kept\n");
  assert.deepEqual(f.lines.slice(1), [
    { kind: "del", text: "--- a rule", oldNo: 1 },
    { kind: "ctx", text: "kept", oldNo: 2, newNo: 1 },
  ]);
});

test("quoted paths with non-ASCII names come back readable", () => {
  const [f] = parsePatch('diff --git "a/caf\\303\\251.ts" "b/caf\\303\\251.ts"\n--- "a/caf\\303\\251.ts"\n+++ "b/caf\\303\\251.ts"\n@@ -1 +1 @@\n-a\n+b\n');
  assert.equal(f.path, "café.ts");
});

test("an empty patch has no files", () => {
  assert.deepEqual(parsePatch(""), []);
});

/* A file shared whole: one change at line 20 of 40, every other line as context. */
const ctx = (n: number): DiffLine => ({ kind: "ctx", text: `line ${n}`, oldNo: n, newNo: n });
const whole: DiffLine[] = [
  ...Array.from({ length: 19 }, (_, i) => ctx(i + 1)),
  { kind: "del", text: "line 20", oldNo: 20 },
  { kind: "add", text: "line twenty", newNo: 20 },
  ...Array.from({ length: 20 }, (_, i) => ctx(i + 21)),
];
const shape = (rows: ReturnType<typeof foldContext>) => rows.map((r) => (r.kind === "fold" ? `fold:${r.lines.length}` : r.kind));

test("a whole file folds down to its changes with three lines around each", () => {
  const rows = foldContext(whole);
  assert.deepEqual(shape(rows), ["fold:16", "ctx", "ctx", "ctx", "del", "add", "ctx", "ctx", "ctx", "fold:17"]);
  const folded = rows.filter((r) => r.kind === "fold").flatMap((r) => (r.kind === "fold" ? r.lines : []));
  assert.equal(folded.length + rows.filter((r) => r.kind !== "fold").length, whole.length, "folding lost or duplicated lines");
});

test("unchanged lines between two changes fold only when it hides at least two of them", () => {
  const near = [{ kind: "add", text: "a", newNo: 1 }, ctx(2), ctx(3), ctx(4), ctx(5), ctx(6), ctx(7), ctx(8), { kind: "add", text: "b", newNo: 9 }] as DiffLine[];
  assert.deepEqual(shape(foldContext(near)), ["add", "ctx", "ctx", "ctx", "ctx", "ctx", "ctx", "ctx", "add"]);
  const far = [near[0], ...Array.from({ length: 10 }, (_, i) => ctx(i + 2)), { kind: "add", text: "b", newNo: 12 }] as DiffLine[];
  assert.deepEqual(shape(foldContext(far)), ["add", "ctx", "ctx", "ctx", "fold:4", "ctx", "ctx", "ctx", "add"]);
});

test("a diff of just the changed parts has nothing to fold", () => {
  const [file] = parsePatch(PATCH);
  assert.ok(foldContext(file.lines).every((r) => r.kind !== "fold"));
});

test("a file links to its version on main on GitLab, or on GitHub", () => {
  assert.deepEqual(fileOnHost("capstone.cs.utah.edu/ensemble/ensembleai", "fbea964", "src/app.ts"), {
    href: "https://capstone.cs.utah.edu/ensemble/ensembleai/-/blob/fbea964/src/app.ts",
    site: "GitLab",
  });
  assert.equal(fileOnHost("github.com/ozr0013/wam", "abc1234", "web/a b.ts")?.href, "https://github.com/ozr0013/wam/blob/abc1234/web/a%20b.ts");
});

test("no link without a real repo link and commit", () => {
  assert.equal(fileOnHost("", "fbea964", "a.ts"), null);
  assert.equal(fileOnHost("just-a-host", "fbea964", "a.ts"), null);
  assert.equal(fileOnHost("capstone.cs.utah.edu/ensemble/x", "", "a.ts"), null);
  assert.equal(fileOnHost("evil.example/a/b\"><script>", "fbea964", "a.ts")?.href.includes("<"), false);
  assert.equal(fileOnHost("javascript:alert(1)/a/b", "fbea964", "a.ts"), null);
});
