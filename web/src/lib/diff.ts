/**
 * A small parser for the unified diffs that shared code changes carry (git
 * diff output), split into one entry per file with line numbers. Ours rather
 * than a dependency: we only read what `git diff -M` writes.
 */

export type DiffLine =
  | { kind: "add"; text: string; newNo: number }
  | { kind: "del"; text: string; oldNo: number }
  | { kind: "ctx"; text: string; oldNo: number; newNo: number }
  | { kind: "hunk"; text: string }
  | { kind: "note"; text: string };

export type DiffFile = {
  path: string;
  /** Set when the file was renamed. */
  oldPath?: string;
  status: "added" | "deleted" | "renamed" | "modified";
  binary: boolean;
  lines: DiffLine[];
};

/** A run of unchanged lines collapsed out of view, which can be expanded. */
export type Fold = { kind: "fold"; id: number; lines: DiffLine[] };
export type Row = DiffLine | Fold;

/**
 * Collapses long runs of unchanged lines, keeping `keep` lines of context next
 * to each change. A file shared whole then reads like an ordinary diff until
 * you expand it; a diff that only has the changed parts has nothing to fold.
 */
export function foldContext(lines: DiffLine[], keep = 3): Row[] {
  const rows: Row[] = [];
  let id = 0;
  for (let i = 0; i < lines.length; ) {
    if (lines[i].kind !== "ctx") {
      rows.push(lines[i++]);
      continue;
    }
    let j = i;
    while (j < lines.length && lines[j].kind === "ctx") j++;
    const run = lines.slice(i, j);
    // No change above (start of file or hunk) or below (end of it): no context to keep on that side.
    const head = i === 0 || lines[i - 1].kind === "hunk" ? 0 : keep;
    const tail = j === lines.length || lines[j].kind === "hunk" ? 0 : keep;
    // Only fold when that hides at least two lines; a one-line fold saves nothing.
    if (run.length - head - tail >= 2) {
      rows.push(...run.slice(0, head), { kind: "fold", id: id++, lines: run.slice(head, run.length - tail) }, ...run.slice(run.length - tail));
    } else rows.push(...run);
    i = j;
  }
  return rows;
}

/** git quotes paths with unusual characters: "a/caf\303\251.ts". */
function unquote(p: string): string {
  if (!p.startsWith('"')) return p;
  const bytes: number[] = [];
  const body = p.slice(1, -1);
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c !== "\\") {
      bytes.push(...new TextEncoder().encode(c));
      continue;
    }
    const next = body[++i];
    if (/[0-7]/.test(next)) {
      bytes.push(parseInt(body.slice(i, i + 3), 8));
      i += 2;
    } else bytes.push(({ n: 10, t: 9, '"': 34, "\\": 92 } as Record<string, number>)[next] ?? next.charCodeAt(0));
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

const strip = (p: string, prefix: string) => {
  const u = unquote(p.trim());
  return u.startsWith(prefix) ? u.slice(prefix.length) : u;
};

export function parsePatch(patch: string): DiffFile[] {
  const files: DiffFile[] = [];
  for (const chunk of patch.split(/^(?=diff --git )/m)) {
    if (!chunk.startsWith("diff --git ")) continue;
    const rows = chunk.replace(/\n$/, "").split("\n");
    const header = rows[0].slice("diff --git ".length);
    // "a/x b/y": the new path is after the last " b/" (good enough when the paths have no " b/" inside).
    const split = header.lastIndexOf(" b/");
    let oldPath = split > 0 ? strip(header.slice(0, split), "a/") : "";
    let path = split > 0 ? strip(header.slice(split + 1), "b/") : header;
    let status: DiffFile["status"] = "modified";
    let binary = false;
    const lines: DiffLine[] = [];
    let oldNo = 0;
    let newNo = 0;
    let inHunk = false;

    for (const row of rows.slice(1)) {
      if (!inHunk) {
        if (row.startsWith("new file mode")) status = "added";
        else if (row.startsWith("deleted file mode")) status = "deleted";
        else if (row.startsWith("rename from ")) { oldPath = unquote(row.slice(12)); status = "renamed"; }
        else if (row.startsWith("rename to ")) path = unquote(row.slice(10));
        else if (row.startsWith("--- ") && !row.startsWith("--- /dev/null")) oldPath = strip(row.slice(4), "a/");
        else if (row.startsWith("+++ ") && !row.startsWith("+++ /dev/null")) path = strip(row.slice(4), "b/");
        else if (row.startsWith("Binary files ")) binary = true;
      }
      const hunk = row.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/);
      if (hunk) {
        inHunk = true;
        oldNo = Number(hunk[1]);
        newNo = Number(hunk[2]);
        lines.push({ kind: "hunk", text: row });
        continue;
      }
      if (!inHunk) continue;
      if (row.startsWith("+")) lines.push({ kind: "add", text: row.slice(1), newNo: newNo++ });
      else if (row.startsWith("-")) lines.push({ kind: "del", text: row.slice(1), oldNo: oldNo++ });
      else if (row.startsWith("\\")) lines.push({ kind: "note", text: row.slice(1).trim() });
      else lines.push({ kind: "ctx", text: row.slice(1), oldNo: oldNo++, newNo: newNo++ });
    }
    if (status === "deleted") path = oldPath || path;
    files.push({ path, ...(status === "renamed" ? { oldPath } : {}), status, binary, lines });
  }
  return files;
}
