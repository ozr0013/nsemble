import type { AgentInfo, ChangeDetail, LiveRun, Proposal, User, WamEvent, WorkspaceDetail } from "./api";

// This module is loaded only by the frontend preview. All edits live in memory.
export const previewUser: User = { id: "preview-luke", name: "Luke", email: "luke@example.test" };
const teammate: User = { id: "preview-omar", name: "Omar", email: "omar@example.test" };
type PreviewWorkspace = { detail: WorkspaceDetail; doc: string; events: WamEvent[]; proposals: Proposal[]; changes: ChangeDetail[]; runs: LiveRun[] };
const changes = new EventTarget();
const rooms = new Map<string, PreviewWorkspace>();
const now = () => new Date().toISOString();
const newId = () => crypto.randomUUID();

function addEvent(room: PreviewWorkspace, type: string, payload: WamEvent["payload"], actor: WamEvent["actor"] = { kind: "user", id: previewUser.id, name: previewUser.name }) {
  const event: WamEvent = { id: newId(), seq: room.events.length + 1, type, payload, actor, createdAt: now() };
  room.events.push(event);
  return event;
}

function createRoom(id: string, name: string, goal: string): PreviewWorkspace {
  const room: PreviewWorkspace = {
    detail: { id, name, goal, plan: "", members: [{ ...previewUser, role: "owner" }], agents: [] },
    doc: "", events: [], proposals: [], changes: [], runs: [],
  };
  addEvent(room, "session.created", { name });
  rooms.set(id, room);
  return room;
}

const example = createRoom("preview-workspace", "Frontpage redesign", "Make the first visit feel clear, useful, and welcoming.");
example.detail.members.push({ ...teammate, role: "member" });
example.detail.plan = "1. Review the landing page and workspace layout.\n2. Explore the team, activity, and console panels.\n3. Try a few edits and review the proposed copy.";
example.doc = "# A better first impression\n\nEnsemble is a shared workspace for your team and the agents you already use.\n\n## What should someone understand in ten seconds?\n\n• What the team is working toward\n• What each person and agent is doing\n• Which changes need a human decision\n\n## Ideas to explore\n\nMake the goal easier to scan. Give the shared document more room. Keep review controls within reach.\n\nYou can edit this document, send messages, and approve the sample proposal. Preview changes reset when you reload.\n";
const sampleAgent: AgentInfo = { id: "preview-opencode", name: "Luke's OpenCode", ownerId: previewUser.id, scopes: ["read", "propose"], lastSeenAt: now() };
example.detail.agents.push(sampleAgent);
addEvent(example, "member.joined", { name: teammate.name }, { kind: "user", id: teammate.id, name: teammate.name });
addEvent(example, "agent.attached", { agentName: sampleAgent.name });
addEvent(example, "message.posted", { text: "Let's make the workspace easier to scan before we adjust the landing page." }, { kind: "user", id: teammate.id, name: teammate.name });
addEvent(example, "message.posted", { text: "I've read the shared context. Here's a short introduction for the landing page." }, { kind: "agent", id: sampleAgent.id, name: sampleAgent.name });
const sampleCodex: AgentInfo = { ...sampleAgent, id: "preview-codex", name: "Codex" };
example.detail.agents.push(sampleCodex);
addEvent(example, "message.posted", {
  text: "@Codex update the note editor.", mentions: [{ kind: "agent", id: sampleCodex.id, name: sampleCodex.name }],
});
addEvent(example, "message.posted", {
  text: "I’ll update the editor using the existing workspace components.",
}, { kind: "agent", id: sampleCodex.id, name: sampleCodex.name });
example.runs.push({
  id: "preview-run",
  agent: { id: sampleCodex.id, name: sampleCodex.name },
  startedAt: Date.now() - 42_000,
  status: "working",
  steps: [
    { id: "preview-controls", phase: "applied", paths: ["src/components/EditorControls.tsx"] },
    { id: "preview-editor", phase: "editing", paths: ["src/components/NoteEditor.tsx"] },
  ],
});
example.proposals.push({
  id: "preview-proposal", title: "Add a clearer introduction", rationale: "Explain the shared workspace and approval flow in two sentences.",
  action: { kind: "doc.append", docKey: "notes", content: "\n## Suggested introduction\n\nOne workspace for your team and its AI agents. Share context, follow progress, and approve changes together.\n" },
  status: "pending", createdAt: now(), decidedAt: null, decidedBy: null,
  agent: { id: sampleAgent.id, name: sampleAgent.name, owner: { id: previewUser.id, name: previewUser.name } },
});
addEvent(example, "proposal.created", { proposalId: example.proposals[0].id, title: example.proposals[0].title, action: example.proposals[0].action }, { kind: "agent", id: sampleAgent.id, name: sampleAgent.name });

// Shared code: Omar's work session, and one from Luke's agent.
example.detail.repoUrl = "capstone.cs.utah.edu/ensemble/frontpage";
example.detail.baseBranch = "main";
function sampleChange(id: string, person: User, agent: AgentInfo | null, branch: string, patch: string, files: { path: string; added: number; removed: number; new: boolean }[]): ChangeDetail {
  const counts = { fileCount: files.length, added: files.reduce((n, f) => n + f.added, 0), removed: files.reduce((n, f) => n + f.removed, 0) };
  const event = addEvent(example, "code.changed", { snapshotId: id, ...counts }, agent ? { kind: "agent", id: agent.id, name: agent.name } : { kind: "user", id: person.id, name: person.name });
  return {
    id, person: { id: person.id, name: person.name }, agent: agent && { id: agent.id, name: agent.name }, cloneId: `${id}-clone`, via: agent ? "mcp" : "cli",
    branch, baseCommit: "3f61706a", headCommit: "9c1e2b4d", truncated: false, eventId: event.id, createdAt: now(), updatedAt: now(), seenAt: null,
    ...counts, newFiles: files.filter((f) => f.new).length, files, patch,
  };
}
example.changes.push(
  sampleChange("preview-change-omar", teammate, null, "omar/hero", `diff --git a/src/pages/Landing.tsx b/src/pages/Landing.tsx
--- a/src/pages/Landing.tsx
+++ b/src/pages/Landing.tsx
@@ -12,6 +12,8 @@ export default function Landing() {
   return (
     <main className="landing">
-      <h1>Work with agents</h1>
+      <h1>One workspace for your team and its agents</h1>
+      <p className="lede">Share context, follow progress, and approve changes together.</p>
       <Hero />
     </main>
   );
diff --git a/src/components/Hero.tsx b/src/components/Hero.tsx
new file mode 100644
--- /dev/null
+++ b/src/components/Hero.tsx
@@ -0,0 +1,5 @@
+export function Hero() {
+  return (
+    <section className="hero" aria-label="What nsemble does" />
+  );
+}
`, [
    { path: "src/components/Hero.tsx", added: 5, removed: 0, new: true },
    { path: "src/pages/Landing.tsx", added: 2, removed: 1, new: false },
  ]),
  sampleChange("preview-change-agent", previewUser, sampleAgent, "opencode/copy", `diff --git a/docs/copy.md b/docs/copy.md
--- a/docs/copy.md
+++ b/docs/copy.md
@@ -1,4 +1,4 @@
 # Landing copy
 
-Ensemble helps teams.
+Ensemble is a shared workspace for your team and the agents you already use.
 Every agent change is reviewed by a person first.
`, [{ path: "docs/copy.md", added: 1, removed: 1, new: true }]),
);

function roomFor(id: string) {
  const room = rooms.get(id);
  if (!room) throw new Error("Preview workspace not found. Open the sample workspace from the preview bar.");
  return room;
}

export function previewSnapshot(id: string) {
  return structuredClone(roomFor(id));
}

export function subscribePreview(callback: () => void) {
  changes.addEventListener("change", callback);
  return () => changes.removeEventListener("change", callback);
}

function changed() { changes.dispatchEvent(new Event("change")); }

export function setPreviewDoc(id: string, text: string) {
  roomFor(id).doc = text;
  changed();
}

/** Mirrors the small REST surface used by the UI, without network requests. */
/** Each preview workspace's fake master agent. The pasted key is never kept, only its last four characters. */
const previewCoordinators = new Map<string, { provider: string; providerLabel: string; model: string; keyHint: string; updatedAt: string }>();

export async function previewRequest(path: string, init: RequestInit = {}): Promise<unknown> {
  const method = init.method ?? "GET";
  const body = init.body ? JSON.parse(String(init.body)) : {};
  let result: unknown;
  if (path.startsWith("/api/auth/")) {
    result = path.endsWith("logout") ? { ok: true } : { user: previewUser, token: "preview-only-not-a-real-token" };
  } else if (path === "/api/workspaces") {
    if (method === "POST") {
      const room = createRoom(newId(), body.name, body.goal ?? "");
      result = { workspace: room.detail };
    } else {
      result = { workspaces: [...rooms.values()].map(({ detail, events }) => ({ ...detail, role: "owner", counts: { members: detail.members.length, agents: detail.agents.length, events: events.length } })) };
    }
  } else if (path === "/api/workspaces/join") {
    result = { ok: true, workspaceId: [...rooms.keys()][0] };
  } else {
    const [route, search = ""] = path.split("?");
    const query = new URLSearchParams(search);
    const [, id, resource, itemId, decision] = route.match(/^\/api\/workspaces\/([^/]+)(?:\/([^/]+))?(?:\/([^/]+))?(?:\/([^/]+))?$/) ?? [];
    const room = roomFor(id);
    if (!resource) {
      if (method === "PATCH") {
        if (typeof body.goal === "string") { room.detail.goal = body.goal; addEvent(room, "goal.set", { goal: body.goal }); }
        if (typeof body.plan === "string") { room.detail.plan = body.plan; addEvent(room, "plan.set", { plan: body.plan }); }
        if (typeof body.repoUrl === "string") {
          room.detail.repoUrl = body.repoUrl.trim();
          room.detail.baseBranch = body.baseBranch ?? room.detail.baseBranch ?? "main";
          addEvent(room, "repo.linked", { repoUrl: room.detail.repoUrl, baseBranch: room.detail.baseBranch });
        }
      }
      result = { workspace: room.detail, doc: room.doc };
    } else if (resource === "events") result = { events: room.events.filter((e) => e.seq > Number(query.get("since") ?? -1)) };
    else if (resource === "session-export") {
      const until = query.get("until");
      const actor = query.get("actor");
      const events = room.events.filter((e) => (until === null || e.seq <= Number(until)) && (!actor || `${e.actor.kind}:${e.actor.id}` === actor));
      result = { format: "nsemble.session", version: 1, exportedAt: now(), workspace: { id: room.detail.id, name: room.detail.name }, filter: { until, actor }, events };
    }
    else if (resource === "messages" && method === "POST") result = { event: addEvent(room, "message.posted", body) };
    else if (resource === "invites" && method === "GET") result = { invites: [] };
    else if (resource === "invites" && method === "POST") {
      result = { invite: { id: newId(), role: body.role, tokenPrefix: "inv_prev", expiresAt: now(), createdAt: now() }, token: "preview-only-not-a-real-token" };
    } else if (resource === "invites" && method === "DELETE") result = { ok: true };
    else if (resource === "members" && method === "DELETE") {
      room.detail.members = room.detail.members.filter((member) => member.id !== itemId);
      result = { ok: true };
    } else if (resource === "members" && method === "PATCH") {
      room.detail.members = room.detail.members.map((member) => member.id === itemId ? { ...member, role: body.role } : member);
      result = { ok: true };
    } else if (resource === "code-color" && method === "PUT") {
      if (body.hue !== null && room.detail.members.some((m) => m.id !== previewUser.id && m.codeHue === body.hue)) {
        throw new Error("someone in this workspace already uses that color");
      }
      room.detail.members = room.detail.members.map((member) => member.id === previewUser.id ? { ...member, codeHue: body.hue } : member);
      result = { ok: true };
    }
    else if (resource === "coordinator") {
      // The master agent, faked: it "starts" and runs, but no model is called and the key is dropped.
      const providers = [
        { id: "anthropic", label: "Anthropic Claude", defaultModel: "claude-sonnet-5", needsKey: true },
        { id: "openai", label: "OpenAI", defaultModel: "gpt-5", needsKey: true },
        { id: "xai", label: "xAI Grok", defaultModel: "grok-4", needsKey: true },
      ] as const;
      if (method === "PUT") {
        const p = providers.find((x) => x.id === body.provider) ?? providers[0];
        const prev = previewCoordinators.get(id);
        const key = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
        if (!key && !prev) throw new Error(`paste a ${p.label} API key`);
        previewCoordinators.set(id, {
          provider: p.id, providerLabel: p.label, model: body.model || p.defaultModel,
          keyHint: key ? key.slice(-4) : prev!.keyHint, updatedAt: now(),
        });
        addEvent(room, "coordinator.configured", { provider: p.id, providerLabel: p.label, model: body.model || p.defaultModel, newKey: Boolean(key) });
      } else if (method === "DELETE") {
        if (previewCoordinators.delete(id)) addEvent(room, "coordinator.removed", {});
      }
      const c = previewCoordinators.get(id);
      result = c
        ? { configured: true, providers, ...c, setBy: { id: previewUser.id, name: previewUser.name }, status: "running", statusMessage: "Preview: no model is called.", statusAt: now() }
        : { configured: false, providers };
    }
    else if (resource === "agents" && method === "POST") {
      const agent: AgentInfo = { id: newId(), name: body.name, ownerId: previewUser.id, scopes: body.scopes, lastSeenAt: null };
      room.detail.agents.push(agent);
      addEvent(room, "agent.attached", { agentName: agent.name });
      result = { agent, token: "preview-only-not-a-real-token" };
    } else if (resource === "agents" && method === "DELETE") {
      room.detail.agents = room.detail.agents.filter((agent) => agent.id !== itemId);
      result = { ok: true };
    } else if (resource === "agents" && method === "POST" && decision === "control") {
      const state = body.action === "pause" ? "paused" : body.action === "cancel" ? "cancelled" : "running";
      const agent = room.detail.agents.find((item) => item.id === itemId);
      if (!agent) throw new Error("No such preview agent.");
      agent.control = { state, action: body.action, instruction: body.instruction ?? null, acknowledged: false };
      addEvent(room, "agent.controlled", { agentId: agent.id, agentName: agent.name, action: body.action, ...(body.instruction ? { instruction: body.instruction } : {}) });
      result = { ok: true, state };
    } else if (resource === "agents" && method === "PATCH") {
      room.detail.agents = room.detail.agents.map((agent) => agent.id === itemId ? { ...agent, trust: body.trust } : agent);
      result = { ok: true };
    } else if (resource === "changes" && method === "GET" && !itemId) {
      result = { changes: room.changes.map(({ files: _files, patch: _patch, ...summary }) => summary) };
    } else if (resource === "changes" && method === "GET") {
      const change = room.changes.find((c) => c.id === itemId);
      if (!change) throw new Error("those changes are no longer shared");
      result = { change };
    } else if (resource === "changes" && method === "POST" && decision === "seen") {
      const change = room.changes.find((c) => c.id === itemId);
      if (change) {
        change.seenAt = now();
        change.files = change.files.map((f) => ({ ...f, new: false }));
        change.newFiles = 0;
      }
      result = { ok: true };
    } else if (resource === "changes" && method === "DELETE") {
      const before = room.changes.length;
      room.changes = room.changes.filter((c) => !(c.cloneId === query.get("clone") || (c.agent && c.agent.id === query.get("agent"))));
      result = { ok: true, removed: before - room.changes.length };
    } else if (resource === "proposals" && method === "GET") result = { proposals: room.proposals };
    else if (resource === "proposals" && itemId === "decide") {
      const status = body.decision === "approve" ? "approved" : "rejected";
      const decided = room.proposals.filter((item) => body.ids.includes(item.id) && item.status === "pending");
      for (const proposal of decided) {
        proposal.status = status;
        proposal.decidedAt = now();
        proposal.decidedBy = { id: previewUser.id, name: previewUser.name };
        if (status === "approved") room.doc = proposal.action.kind === "doc.replace" ? proposal.action.content : room.doc + proposal.action.content;
        addEvent(room, `proposal.${status}`, { proposalId: proposal.id, title: proposal.title });
      }
      result = { results: decided.map((proposal) => ({ id: proposal.id, ok: true })) };
    }
    else if (resource === "proposals" && method === "POST" && (decision === "approve" || decision === "reject")) {
      const proposal = room.proposals.find((item) => item.id === itemId);
      if (!proposal || proposal.status !== "pending") throw new Error("This preview proposal has already been decided.");
      proposal.status = decision === "approve" ? "approved" : "rejected";
      proposal.decidedAt = now();
      proposal.decidedBy = { id: previewUser.id, name: previewUser.name };
      if (decision === "approve") room.doc = proposal.action.kind === "doc.replace" ? proposal.action.content : room.doc + proposal.action.content;
      addEvent(room, `proposal.${proposal.status}`, { proposalId: proposal.id, title: proposal.title });
      result = { ok: true };
    } else throw new Error(`Unsupported preview action: ${method} ${path}`);
  }
  if (method !== "GET") changed();
  return structuredClone(result);
}
