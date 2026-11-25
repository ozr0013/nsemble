/**
 * Captures a clone's code changes and shares them with an nsemble workspace.
 * One implementation for every way of sharing: the MCP bridge (agents), the
 * desktop app and the `wam-share` command (people), and its post-commit hook.
 *
 * This decides what leaves someone's machine, so it is deliberately strict:
 *   - nothing is shared unless the clone opted in (`nsemble.share` in the
 *     clone's own git config, which is never committed);
 *   - "changes" are everything not yet on main: the diff from where HEAD left
 *     origin/<base>, including commits, staged and unstaged edits, and new
 *     untracked files. Files git ignores are never included;
 *   - secret files (.env, keys, credential files) are never sent, binary and
 *     oversized files are listed but not sent, and lines that look like
 *     private keys or tokens are redacted from everything else;
 *   - a changed file small enough is sent whole (its diff with every line as
 *     context), so teammates can read a change in context. Only changed files:
 *     the rest of the repo never leaves the machine.
 */
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

/**
 * maxPatchBytes: one share, all files. maxFileBytes: one file's diff; past it
 * the file is listed but not shown. wholeFileBytes: a file's diff with every
 * line as context; past it only the changed parts (3 lines around each) go.
 */
export const LIMITS = { maxPatchBytes: 1024 * 1024, maxFileBytes: 200 * 1024, wholeFileBytes: 64 * 1024 };

/** Enough context lines to make any diff we'd send cover its whole file. */
const WHOLE_FILE_CONTEXT = "--unified=100000";

/**
 * One changed file, as the server stores it. `tooLarge` means listed but not
 * shown; `full` means its diff holds the whole file, not just the changed parts.
 */
export type FileEntry = { path: string; added: number; removed: number; hash: string; tooLarge?: boolean; full?: boolean };

export type Collected = {
  repoUrl: string;
  branch: string;
  baseCommit: string;
  headCommit: string;
  files: FileEntry[];
  patch: string;
  truncated: boolean;
  diffHash: string;
  /** Files left out entirely, and why; never sent anywhere. */
  skipped: { path: string; reason: "secret" }[];
};

/* --------------------------------- git ----------------------------------- */

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await run("git", ["-c", "core.quotepath=off", "-c", "color.ui=never", ...args], {
    cwd,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  return stdout;
}

async function gitOk(cwd: string, args: string[]): Promise<string | null> {
  try {
    return (await git(cwd, args)).trim();
  } catch {
    return null;
  }
}

/* ------------------------------- opting in -------------------------------- */

/** A clone's sharing settings, from its local git config. */
export type ShareConfig = {
  share: boolean;
  /** Who this clone shares as: the person, or the agent working in it. Never both. */
  as: "person" | "agent" | null;
  workspace: string | null;
  url: string | null;
  cloneId: string | null;
  /** The person's session token, for `wam-share` and its hook. */
  token: string | null;
};

const KEYS = { share: "share", as: "as", workspace: "workspace", url: "url", cloneId: "cloneid", token: "token" } as const;

/** The clone's settings, or null if `cwd` isn't inside a git repo. */
export async function readConfig(cwd: string): Promise<ShareConfig | null> {
  if ((await gitOk(cwd, ["rev-parse", "--is-inside-work-tree"])) !== "true") return null;
  const raw = (await gitOk(cwd, ["config", "--local", "--get-regexp", "^nsemble\\."])) ?? "";
  const values = new Map<string, string>();
  for (const line of raw.split("\n")) {
    const at = line.indexOf(" ");
    if (at > 0) values.set(line.slice("nsemble.".length, at).toLowerCase(), line.slice(at + 1));
  }
  const as = values.get(KEYS.as);
  return {
    share: values.get(KEYS.share) === "true",
    as: as === "person" || as === "agent" ? as : null,
    workspace: values.get(KEYS.workspace) ?? null,
    url: values.get(KEYS.url) ?? null,
    cloneId: values.get(KEYS.cloneId) ?? null,
    token: values.get(KEYS.token) ?? null,
  };
}

/** Writes settings into the clone's local git config; `null` removes a key. */
export async function writeConfig(cwd: string, values: Partial<Record<keyof ShareConfig, string | boolean | null>>) {
  for (const [key, value] of Object.entries(values)) {
    const name = `nsemble.${KEYS[key as keyof ShareConfig]}`;
    if (value === null) await gitOk(cwd, ["config", "--local", "--unset", name]);
    else await git(cwd, ["config", "--local", name, String(value)]);
  }
}

/** The clone's id, created on first use; sessions are kept per clone. */
export async function ensureCloneId(cwd: string): Promise<string> {
  const existing = (await readConfig(cwd))?.cloneId;
  if (existing) return existing;
  const id = randomUUID();
  await writeConfig(cwd, { cloneId: id });
  return id;
}

/* ------------------------------ what's sent ------------------------------- */

/** Files never shared, whatever git thinks of them. Templates like .env.example are fine. */
export function isSecretPath(file: string): boolean {
  const name = file.split("/").pop() ?? file;
  if (/^\.env\.(example|sample|template)$/i.test(name)) return false;
  return (
    /^\.env(\..+)?$/i.test(name) ||
    /\.(pem|key|p12|pfx|keystore|jks|ppk)$/i.test(name) ||
    /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i.test(name) ||
    /^\.(npmrc|netrc|pgpass)$/i.test(name) ||
    /^(credentials|secrets?)(\.(json|ya?ml|toml))?$/i.test(name)
  );
}

const TOKEN_PATTERNS: [RegExp, string][] = [
  [/wam_[0-9a-f]{48}/g, "wam_[redacted]"],
  [/AKIA[0-9A-Z]{16}/g, "AKIA[redacted]"],
];

/** Removes private-key blocks and token-looking strings from a patch chunk. */
export function redact(chunk: string): string {
  let inKey = false;
  return chunk
    .split("\n")
    .map((line) => {
      if (/-----BEGIN ([A-Z]+ )?PRIVATE KEY-----/.test(line)) inKey = true;
      if (inKey) {
        const done = /-----END ([A-Z]+ )?PRIVATE KEY-----/.test(line);
        if (done) inKey = false;
        return `${line.slice(0, 1)}[redacted private key]`;
      }
      return TOKEN_PATTERNS.reduce((l, [re, to]) => l.replace(re, to), line);
    })
    .join("\n");
}

const sha1 = (s: string) => createHash("sha1").update(s).digest("hex");

function countLines(chunk: string) {
  let added = 0;
  let removed = 0;
  for (const line of chunk.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) added++;
    else if (line.startsWith("-") && !line.startsWith("---")) removed++;
  }
  return { added, removed };
}

/** The path a `git diff` chunk is about (the new path, or the old one for a deletion). */
function chunkPath(chunk: string): string {
  const plus = chunk.match(/^\+\+\+ (?:b\/)?(.+)$/m)?.[1];
  if (plus && plus !== "/dev/null") return unquote(plus);
  const minus = chunk.match(/^--- (?:a\/)?(.+)$/m)?.[1];
  if (minus && minus !== "/dev/null") return unquote(minus);
  const header = chunk.match(/^diff --git a\/(.+) b\/(.+)$/m);
  return unquote(header?.[2] ?? "unknown");
}

function unquote(p: string) {
  return p.startsWith('"') && p.endsWith('"') ? p.slice(1, -1).replace(/\\(.)/g, "$1") : p;
}

/** Splits `git diff` output into one chunk per file. */
function splitChunks(patch: string): string[] {
  return patch.split(/^(?=diff --git )/m).filter((c) => c.startsWith("diff --git "));
}

/** A new, untracked file as a diff chunk, the way `git diff` would show it. */
async function untrackedChunk(
  root: string,
  file: string
): Promise<{ chunk: string | null; reason?: "binary" | "large"; fingerprint: string }> {
  const full = path.join(root, file);
  const stat = await fs.stat(full);
  const fingerprint = `${stat.size}:${stat.mtimeMs}`;
  if (!stat.isFile()) return { chunk: null, reason: "binary", fingerprint };
  if (stat.size > LIMITS.maxFileBytes) return { chunk: null, reason: "large", fingerprint };
  const data = await fs.readFile(full);
  if (data.subarray(0, 8000).includes(0)) return { chunk: null, reason: "binary", fingerprint };
  const lines = data.toString("utf8").replace(/\r\n/g, "\n").split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  const body = lines.map((l) => `+${l}`).join("\n");
  return {
    chunk: `diff --git a/${file} b/${file}\nnew file mode 100644\n--- /dev/null\n+++ b/${file}\n@@ -0,0 +1,${lines.length} @@\n${body}\n`,
    fingerprint,
  };
}

/**
 * Everything in this clone that isn't on `baseBranch` yet, filtered and
 * redacted, ready to share. Throws with a readable message when the clone
 * can't be compared (no origin remote, no commits, no base branch).
 */
export async function collectChanges(cwd: string, baseBranch: string): Promise<Collected> {
  const root = await gitOk(cwd, ["rev-parse", "--show-toplevel"]);
  if (!root) throw new Error("not inside a git repository");
  const repoUrl = await gitOk(root, ["remote", "get-url", "origin"]);
  if (!repoUrl) throw new Error('this clone has no "origin" remote');
  const headCommit = await gitOk(root, ["rev-parse", "HEAD"]);
  if (!headCommit) throw new Error("this clone has no commits yet");
  const branch = (await gitOk(root, ["rev-parse", "--abbrev-ref", "HEAD"])) ?? "HEAD";

  // Compare with origin's copy of the base branch when there is one, without
  // fetching (sharing must never touch the network on its own).
  const baseRef =
    (await gitOk(root, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${baseBranch}`])) ??
    (await gitOk(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${baseBranch}`]));
  if (!baseRef) throw new Error(`can't find ${baseBranch} or origin/${baseBranch} to compare with`);
  const baseCommit = await gitOk(root, ["merge-base", "HEAD", baseRef]);
  if (!baseCommit) throw new Error(`this branch shares no history with ${baseBranch}`);

  const files: FileEntry[] = [];
  /** `brief` is the changed parts only, for a whole-file chunk that has to shrink to fit. */
  const chunks: { path: string; chunk: string; brief?: string }[] = [];
  const skipped: Collected["skipped"] = [];

  /**
   * Adds one file. `fingerprint` identifies the content of a file that won't
   * be shown (binary or oversized), so a change to it still registers; for a
   * tracked file, the chunk's `index <old>..<new>` blob ids do that.
   */
  const take = (
    file: string,
    chunk: string | null,
    counts: { added: number; removed: number },
    notShown = false,
    fingerprint = "",
    whole: string | null = null
  ) => {
    if (isSecretPath(file)) {
      skipped.push({ path: file, reason: "secret" });
      return;
    }
    const clean = chunk ? redact(chunk) : null;
    const cleanWhole = whole ? redact(whole) : null;
    if (clean && !notShown && Buffer.byteLength(clean) <= LIMITS.maxFileBytes) {
      // Whole when it fits, or when the changed parts already are the whole
      // file (a new or deleted one). The hash follows what's sent, so NEW tracks it.
      const full = cleanWhole !== null && (cleanWhole === clean || Buffer.byteLength(cleanWhole) <= LIMITS.wholeFileBytes);
      const sent = full ? cleanWhole : clean;
      files.push({ path: file, ...counts, hash: sha1(sent), ...(full ? { full: true } : {}) });
      chunks.push({ path: file, chunk: sent, ...(full && cleanWhole !== clean ? { brief: clean } : {}) });
    } else {
      files.push({ path: file, ...counts, hash: sha1(`${file}\n${fingerprint}\n${clean ?? ""}`), tooLarge: true });
    }
  };

  // Tracked files: committed, staged and unstaged, all against the branch point.
  // Twice: just the changed parts, and each file whole for those small enough.
  const diff = (context: string[]) => git(root, ["diff", "--no-ext-diff", "--no-textconv", "-M", ...context, baseCommit]);
  const [tracked, trackedWhole] = await Promise.all([diff([]), diff([WHOLE_FILE_CONTEXT])]);
  const wholeOf = new Map(splitChunks(trackedWhole).map((c) => [chunkPath(c), c]));
  for (const chunk of splitChunks(tracked)) {
    const binary = /^(Binary files .* differ|GIT binary patch)$/m.test(chunk);
    const file = chunkPath(chunk);
    take(file, chunk, binary ? { added: 0, removed: 0 } : countLines(chunk), binary, "", binary ? null : (wholeOf.get(file) ?? null));
  }

  // New files git doesn't track yet, minus anything it ignores.
  const untracked = (await git(root, ["ls-files", "--others", "--exclude-standard", "-z"])).split("\0").filter(Boolean);
  for (const file of untracked) {
    if (isSecretPath(file)) {
      skipped.push({ path: file, reason: "secret" });
      continue;
    }
    const { chunk, reason, fingerprint } = await untrackedChunk(root, file);
    // A new file's diff is already the whole file.
    take(file, chunk, chunk ? countLines(chunk) : { added: 0, removed: 0 }, Boolean(reason), fingerprint, chunk);
  }

  // Keep the whole share under the server's limit. First send the biggest
  // whole files as just their changed parts, then drop the biggest bodies.
  let truncated = false;
  let total = chunks.reduce((n, c) => n + Buffer.byteLength(c.chunk), 0);
  const bySize = (list: typeof chunks) => [...list].sort((a, b) => Buffer.byteLength(b.chunk) - Buffer.byteLength(a.chunk));
  for (const c of bySize(chunks.filter((c) => c.brief))) {
    if (total <= LIMITS.maxPatchBytes) break;
    total -= Buffer.byteLength(c.chunk) - Buffer.byteLength(c.brief!);
    c.chunk = c.brief!;
    const entry = files.find((f) => f.path === c.path);
    if (entry) {
      delete entry.full;
      entry.hash = sha1(c.chunk);
    }
  }
  for (const c of bySize(chunks)) {
    if (total <= LIMITS.maxPatchBytes) break;
    total -= Buffer.byteLength(c.chunk);
    chunks.splice(chunks.indexOf(c), 1);
    const entry = files.find((f) => f.path === c.path);
    if (entry) {
      entry.tooLarge = true;
      delete entry.full;
    }
    truncated = true;
  }

  files.sort((a, b) => a.path.localeCompare(b.path));
  chunks.sort((a, b) => a.path.localeCompare(b.path));
  const patch = chunks.map((c) => (c.chunk.endsWith("\n") ? c.chunk : `${c.chunk}\n`)).join("");
  const diffHash = sha1(`${baseCommit}\n${JSON.stringify(files)}\n${patch}`);
  return { repoUrl, branch, baseCommit, headCommit, files, patch, truncated, diffHash, skipped };
}

/* -------------------------------- sharing --------------------------------- */

/** How a share authenticates: an agent token (bridge) or a person's session (desktop, command). */
export type Auth = { kind: "agent"; token: string } | { kind: "person"; token: string; workspaceId: string };

export type ShareResult =
  | { ok: true; status: "created" | "updated" | "unchanged"; snapshotId?: string; diffHash: string; summary: string }
  | { ok: false; status: number; error: string; diffHash?: string; retryAfterMs?: number };

const endpoint = (baseUrl: string, auth: Auth) =>
  auth.kind === "agent" ? `${baseUrl}/api/agent/changes` : `${baseUrl}/api/workspaces/${auth.workspaceId}/changes`;

const summarize = (files: FileEntry[]) => {
  const added = files.reduce((n, f) => n + f.added, 0);
  const removed = files.reduce((n, f) => n + f.removed, 0);
  return `${files.length} file${files.length === 1 ? "" : "s"} +${added} −${removed}`;
};

/**
 * Collects and shares this clone's changes, skipping the request entirely when
 * nothing changed since `lastHash` (the caller keeps it between calls).
 */
export async function shareChanges(opts: {
  cwd: string;
  baseUrl: string;
  auth: Auth;
  baseBranch: string;
  via: "mcp" | "desktop" | "cli" | "hook";
  lastHash?: string;
}): Promise<ShareResult> {
  const cloneId = await ensureCloneId(opts.cwd);
  const collected = await collectChanges(opts.cwd, opts.baseBranch);
  if (opts.lastHash && opts.lastHash === collected.diffHash) {
    return { ok: true, status: "unchanged", diffHash: collected.diffHash, summary: summarize(collected.files) };
  }
  const { skipped: _skipped, ...body } = collected; // what was left out never leaves the machine
  const res = await fetch(endpoint(opts.baseUrl, opts.auth), {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${opts.auth.token}` },
    body: JSON.stringify({ ...body, cloneId, via: opts.via }),
  });
  const json = (await res.json().catch(() => ({}))) as { status?: string; snapshotId?: string; error?: string; retryAfterMs?: number };
  if (!res.ok) return { ok: false, status: res.status, error: json.error ?? `nsemble returned ${res.status}`, diffHash: collected.diffHash, retryAfterMs: json.retryAfterMs };
  return {
    ok: true,
    status: (json.status as "created" | "updated" | "unchanged") ?? "updated",
    snapshotId: json.snapshotId,
    diffHash: collected.diffHash,
    summary: summarize(collected.files),
  };
}

/** Stops sharing from this clone: the server deletes what it shared, right away. */
export async function stopSharing(opts: { cwd: string; baseUrl: string; auth: Auth }) {
  const cloneId = (await readConfig(opts.cwd))?.cloneId;
  const url = `${endpoint(opts.baseUrl, opts.auth)}${cloneId ? `?clone=${encodeURIComponent(cloneId)}` : ""}`;
  const res = await fetch(url, { method: "DELETE", headers: { authorization: `Bearer ${opts.auth.token}` } });
  const json = (await res.json().catch(() => ({}))) as { removed?: number; error?: string };
  if (!res.ok) throw new Error(json.error ?? `nsemble returned ${res.status}`);
  return json.removed ?? 0;
}

/**
 * The same normalization the server uses (server/src/lib/code-sessions.ts),
 * so a clone can check it's the linked repo before sending anything.
 * coordinator/src/contracts.test.ts checks the two copies agree.
 */
export function normalizeRepoUrl(raw: string): string {
  let s = raw.trim();
  const scp = s.match(/^[^@/\s]+@([^:/\s]+):(?!\/)(.+)$/);
  if (scp) s = `${scp[1]}/${scp[2]}`;
  else s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/^[^@/]+@/, "");
  s = s.replace(/^([^/]+):\d+(?=\/)/, "$1");
  s = s.replace(/\.git\/?$/i, "").replace(/\/+$/, "");
  return s.toLowerCase();
}
