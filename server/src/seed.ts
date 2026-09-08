import "dotenv/config";
import { randomBytes } from "node:crypto";
import { eq, inArray } from "drizzle-orm";

import {
  db,
  id as newId,
  now,
  agents,
  docs,
  events,
  memberships,
  proposals,
  users,
  workspaces,
} from "./db/index.js";
import { hashPassword } from "./lib/auth.js";
import { appendEvent } from "./lib/events.js";

/**
 * Creates a demo team, a workspace, and one attached agent so the product can
 * be exercised immediately. Safe to re-run: it clears the demo rows first.
 */
async function main() {
  const emails = ["omar@wam.dev", "hernan@wam.dev"];
  const WORKSPACE_NAME = "Fix the drawing-review defect";

  const stale = await db.select().from(workspaces).where(eq(workspaces.name, WORKSPACE_NAME));
  if (stale.length) {
    const ids = stale.map((w) => w.id);
    await db.delete(events).where(inArray(events.workspaceId, ids));
    await db.delete(proposals).where(inArray(proposals.workspaceId, ids));
    await db.delete(docs).where(inArray(docs.workspaceId, ids));
    await db.delete(agents).where(inArray(agents.workspaceId, ids));
    await db.delete(memberships).where(inArray(memberships.workspaceId, ids));
    await db.delete(workspaces).where(inArray(workspaces.id, ids));
  }
  await db.delete(users).where(inArray(users.email, emails));

  const passwordHash = await hashPassword("password123");
  const omar = { id: newId(), email: emails[0], name: "Omar", passwordHash, createdAt: now() };
  const hernan = { id: newId(), email: emails[1], name: "Hernan", passwordHash, createdAt: now() };
  await db.insert(users).values([omar, hernan]);

  const workspace = {
    id: newId(),
    name: WORKSPACE_NAME,
    goal: "Find why revision 3 drawings render blank and land a fix with a regression test.",
    createdAt: now(),
  };
  await db.insert(workspaces).values(workspace);
  await db.insert(memberships).values([
    { id: newId(), userId: omar.id, workspaceId: workspace.id, role: "owner", createdAt: now() },
    { id: newId(), userId: hernan.id, workspaceId: workspace.id, role: "member", createdAt: now() },
  ]);
  await db.insert(docs).values({
    id: newId(),
    workspaceId: workspace.id,
    key: "notes",
    text: "# Shared notes\n\nRepro: open any part with 3 revisions, the viewer shows a blank canvas.\n",
    updatedAt: now(),
  });

  const agent = {
    id: newId(),
    name: "Omar's Claude",
    token: `wam_${randomBytes(24).toString("hex")}`,
    ownerId: omar.id,
    workspaceId: workspace.id,
    scopes: "read,propose",
    lastSeenAt: null,
    revokedAt: null,
    createdAt: now(),
  };
  await db.insert(agents).values(agent);

  await appendEvent(workspace.id, "session.created", { name: workspace.name }, { userId: omar.id });
  await appendEvent(workspace.id, "goal.set", { goal: workspace.goal }, { userId: omar.id });
  await appendEvent(workspace.id, "member.joined", { name: hernan.name }, { userId: hernan.id });
  await appendEvent(
    workspace.id,
    "agent.attached",
    { agentName: agent.name, scopes: ["read", "propose"] },
    { userId: omar.id }
  );

  console.log("\nSeeded WAM\n");
  console.log("  sign in     omar@wam.dev / password123");
  console.log("              hernan@wam.dev / password123");
  console.log(`  workspace   ${workspace.id}`);
  console.log(`  agent token ${agent.token}\n`);
  console.log(`  Attach that agent:  WAM_AGENT_TOKEN=${agent.token} npm run start -w mcp\n`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
