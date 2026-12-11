/** Packs join.mjs and the nsemble bridge into one download with nothing to install. Returns its file name. */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");

export async function packJoin(outDir) {
  const pkg = `${outDir}-package`; // beside it, since everything in outDir is served
  for (const d of [outDir, pkg]) {
    fs.rmSync(d, { recursive: true, force: true });
    fs.mkdirSync(d, { recursive: true });
  }
  await build({
    entryPoints: { join: path.join(HERE, "join.mjs"), index: path.join(ROOT, "mcp/src/index.ts"), "live-edits": path.join(ROOT, "mcp/src/live-edits.ts") },
    outdir: pkg, bundle: true, platform: "node", format: "esm", target: "node20", logLevel: "error",
    // Some of the bridge's dependencies are CommonJS and expect a require().
    banner: { js: "import { createRequire as nsembleRequire } from 'node:module'; const require = nsembleRequire(import.meta.url);" },
  });
  const hash = createHash("sha256");
  for (const f of fs.readdirSync(pkg).sort()) hash.update(fs.readFileSync(path.join(pkg, f)));
  // npx keeps what it downloads, by address: a new build needs a new one.
  const id = hash.digest("hex").slice(0, 10);
  fs.writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ name: "nsemble-join", version: `1.0.0-${id}`, type: "module", bin: { "nsemble-join": "join.js" }, engines: { node: ">=20" } }));
  fs.chmodSync(path.join(pkg, "join.js"), 0o755);
  const packed = spawnSync("npm", ["pack", "--silent", "--pack-destination", outDir], { cwd: pkg, encoding: "utf8" });
  if (packed.status !== 0) throw new Error(`npm pack failed: ${packed.stderr}`);
  const name = `nsemble-join-${id}.tgz`;
  fs.renameSync(path.join(outDir, packed.stdout.trim().split("\n").pop()), path.join(outDir, name));
  return name;
}
