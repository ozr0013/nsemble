/** Waits for the server to answer, so CI doesn't race its startup. */
const BASE = process.env.WAM_URL ?? "http://localhost:4000";
const deadline = Date.now() + 60_000;

while (Date.now() < deadline) {
  const up = await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false);
  if (up) process.exit(0);
  await new Promise((r) => setTimeout(r, 500));
}
console.error(`server at ${BASE} did not come up within 60s`);
process.exit(1);
