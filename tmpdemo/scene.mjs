// Sets up the demo session over the real API. Prints JSON with tokens.
const B = process.env.WAM_URL ?? "http://localhost:4000";
export const call = async (path, { m = "GET", t, b } = {}) => {
  const r = await fetch(B + path, { method: m, headers: { "content-type": "application/json", ...(t ? { authorization: `Bearer ${t}` } : {}) }, body: b ? JSON.stringify(b) : undefined });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`${m} ${path} ${r.status} ${JSON.stringify(j)}`); return j;
};
export async function setup() {
  const people = {};
  for (const n of ["Omar", "Luke", "Archer", "Mason"]) { const e = `${n.toLowerCase()}@demo.test`; const r = await call("/api/auth/register", { m: "POST", b: { email: e, password: "password123", name: n } }); people[n] = r.token; }
  const goal = "Ship the public beta on Friday with a rollback plan everyone has read.";
  const ws = (await call("/api/workspaces", { m: "POST", t: people.Omar, b: { name: "Launch week", goal } })).workspace.id;
  const W = `/api/workspaces/${ws}`;
  for (const n of ["Luke", "Archer", "Mason"]) { const { token } = await call(`${W}/invites`, { m: "POST", t: people.Omar, b: { role: "member" } }); await call("/api/workspaces/join", { m: "POST", t: people[n], b: { token } }); }
  await call(W, { m: "PATCH", t: people.Omar, b: { plan: "1. Freeze features Wednesday\n2. Load test Thursday\n3. Ship Friday, 10 AM" } });
  await call(`${W}/doc`, { m: "POST", t: people.Omar, b: { kind: "doc.replace", content: "# Launch plan\n\n## Before we ship\n\n- Feature freeze on Wednesday night\n- Load test at 5x normal traffic\n- Support has the FAQ\n\n## Ship day\n\n- 10:00 deploy to 10% of users\n- 11:00 everyone, if errors stay under 0.5%\n" } });
  const agents = {};
  for (const [k, who, name] of [["claude", "Omar", "Omar's Claude Code"], ["codex", "Luke", "Luke's Codex"]]) agents[k] = (await call(`${W}/agents`, { m: "POST", t: people[who], b: { name, scopes: ["read", "propose"] } })).token;
  await call(`${W}/messages`, { m: "POST", t: people.Archer, b: { text: "Load test is booked for Thursday, 2 PM." } });
  await call(`${W}/messages`, { m: "POST", t: people.Omar, b: { text: "We still need a rollback plan. Can the agents each take a pass?" } });
  for (const k of ["claude", "codex"]) await call("/api/agent/context", { t: agents[k] });
  return { ws, people, agents };
}
export const act = {
  claudeSays: (s) => call("/api/agent/messages", { m: "POST", t: s.agents.claude, b: { text: "I read the launch plan. Proposing rollback steps that match your 0.5% error limit." } }),
  claudeProposes: (s) => call("/api/agent/proposals", { m: "POST", t: s.agents.claude, b: { title: "Add a rollback plan", rationale: "The plan says when to go wider, but not how to go back.", action: { kind: "doc.append", docKey: "notes", content: "\n## If it goes wrong\n\n- Errors above 0.5% for 5 minutes: roll back\n- Redeploy the last good tag\n- Archer posts in the status channel\n" } } }),
  codexSays: (s) => call("/api/agent/messages", { m: "POST", t: s.agents.codex, b: { text: "I have an owner list ready for ship day." } }),
  codexProposes: (s) => call("/api/agent/proposals", { m: "POST", t: s.agents.codex, b: { title: "Name an owner for each step", rationale: "Every step should have one person watching it.", action: { kind: "doc.append", docKey: "notes", content: "\n## Owners\n\n- Deploy: Omar\n- Error rate: Luke\n- Support: Mason\n" } } }),
};
if (process.argv[2] === "full") { const s = await setup(); await act.claudeSays(s); await act.claudeProposes(s); await act.codexSays(s); await act.codexProposes(s); console.log(JSON.stringify(s)); }
