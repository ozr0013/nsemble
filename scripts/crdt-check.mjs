/**
 * Realtime check: two independent Yjs clients join the same workspace doc and
 * type concurrently, then a server-side (approved) write lands on top. All
 * three edits must survive on both clients — that is the CRDT claim.
 *
 *   node scripts/crdt-check.mjs <workspaceUserToken> <workspaceId> <agentToken>
 */
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import WS from "ws";

const [, , userToken, workspaceId, agentToken] = process.argv;
const BASE = process.env.WAM_URL ?? "http://localhost:4000";
const WSBASE = BASE.replace("http", "ws");

let failures = 0;
const check = (label, ok, detail = "") => {
  console.log(`${ok ? "  ok  " : " FAIL "} ${label}${!ok && detail ? `\n        ${detail}` : ""}`);
  if (!ok) failures++;
};

function client(name) {
  const doc = new Y.Doc();
  const provider = new WebsocketProvider(`${WSBASE}/ws`, "doc", doc, {
    params: { workspace: workspaceId, doc: "notes" },
    protocols: ["wam.auth", userToken],
    WebSocketPolyfill: WS,
    connect: true,
  });
  provider.awareness.setLocalStateField("user", { name });
  return { doc, provider, text: doc.getText("content") };
}

const settle = (ms = 900) => new Promise((r) => setTimeout(r, ms));

console.log("\nWAM realtime / CRDT check\n");

const a = client("Client A");
const b = client("Client B");
await settle(1200);

check("both clients connected", a.provider.wsconnected && b.provider.wsconnected);

// Concurrent edits at different offsets, applied without waiting for each other.
a.text.insert(a.text.length, "\nA: checked the viewport init path.");
b.text.insert(0, "HEADER\n");
await settle();

const aText = a.text.toString();
const bText = b.text.toString();
check("clients converged to identical text", aText === bText, `A=${JSON.stringify(aText)}\n        B=${JSON.stringify(bText)}`);
check("client A's concurrent edit survived", aText.includes("A: checked the viewport init path."));
check("client B's concurrent edit survived", aText.includes("HEADER"));

// Two providers in one process also sync with each other directly (y-websocket's
// BroadcastChannel), so converging above doesn't prove the server got both
// edits. Ask the server: two clients opening a cold doc at the same moment
// must land in one shared room, not one room each.
const serverText = await fetch(`${BASE}/api/workspaces/${workspaceId}/doc`, {
  headers: { authorization: `Bearer ${userToken}` },
})
  .then((r) => r.json())
  .then((j) => j.text ?? "");
check(
  "the server's copy holds both clients' edits",
  serverText.includes("HEADER") && serverText.includes("A: checked the viewport init path."),
  JSON.stringify(serverText)
);

// Now a server-side write, the path an approved proposal takes.
if (agentToken) {
  const proposal = await fetch(`${BASE}/api/agent/proposals`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${agentToken}` },
    body: JSON.stringify({
      title: "Realtime check write",
      action: { kind: "doc.append", docKey: "notes", content: "AGENT LINE" },
    }),
  }).then((r) => r.json());

  await fetch(`${BASE}/api/workspaces/${workspaceId}/proposals/${proposal.proposal.id}/approve`, {
    method: "POST",
    headers: { authorization: `Bearer ${userToken}` },
  });
  await settle(1200);

  check("approved agent write pushed live to client A", a.text.toString().includes("AGENT LINE"));
  check("approved agent write pushed live to client B", b.text.toString().includes("AGENT LINE"));
  check("human edits were not clobbered by the agent write", a.text.toString().includes("HEADER"));
}

// Reconnect: a fresh client must load persisted CRDT state, not a blank doc.
a.provider.destroy();
b.provider.destroy();
await settle(600);
const c = client("Client C");
await settle(1400);
check("a reconnecting client resumes the persisted doc", c.text.toString().includes("HEADER"), c.text.toString());
c.provider.destroy();

console.log(`\n${failures === 0 ? "All realtime checks passed." : `${failures} check(s) FAILED.`}\n`);
process.exit(failures === 0 ? 0 : 1);
