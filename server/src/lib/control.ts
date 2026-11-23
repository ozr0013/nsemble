import type { NextFunction, Request, Response } from "express";
import { and, eq, isNull, lt, or } from "drizzle-orm";

import { db, agents } from "../db/index.js";
import { appendEvent } from "./events.js";
import { publish } from "./bus.js";

/**
 * Interrupting a running agent. A member pauses, cancels, resumes or redirects
 * it; the directive is logged as `agent.controlled` and stored on the agent.
 * The agent learns of it from a `control` field on the response to its next
 * call, whatever that call is, so it hears within one tool call without a new
 * tool to poll. The first call that carries a new directive logs
 * `agent.acknowledged`, which is how the team sees the agent got it.
 *
 * The server can't stop a model mid-thought, so a paused or cancelled agent is
 * also refused anything that changes shared state (`requireRunning`), and an
 * adapter that runs the model (the desktop Codex integration) stops the run
 * when it sees the field.
 */

export type ControlAction = "pause" | "resume" | "cancel" | "redirect";
export type ControlState = "running" | "paused" | "cancelled";

export const STATE_AFTER: Record<ControlAction, ControlState> = {
  pause: "paused",
  cancel: "cancelled",
  resume: "running",
  redirect: "running",
};

/** The stored columns, as a row or a SessionAgent carries them. */
type Controlled = { control: string; controlNote: string | null; controlSeq: number | null; controlAckSeq: number | null };

/** The action that put the agent where it is now, worked out from what is stored. */
export function lastAction(agent: Controlled): ControlAction {
  if (agent.control === "paused") return "pause";
  if (agent.control === "cancelled") return "cancel";
  return agent.controlNote ? "redirect" : "resume";
}

/** Whether a directive has been issued that the agent hasn't been shown yet. */
export const isUnacknowledged = (agent: Controlled) =>
  agent.controlSeq !== null && (agent.controlAckSeq ?? -1) < agent.controlSeq;

/** What the agent is told. Written to the model, which reads it in a tool result. */
export function directive(agent: Controlled) {
  const action = lastAction(agent);
  const message = {
    pause:
      "A member of this workspace paused you. Stop what you are doing now. Proposals and writes are refused " +
      "while you are paused. You may post one short message to say you have stopped. Call wam_context later " +
      "to see whether you have been resumed.",
    cancel:
      "A member of this workspace cancelled your current task. Stop now and do not pick it up again. " +
      "Proposals and writes are refused until you are resumed or given a new task.",
    resume: "You have been resumed. You may carry on with your task.",
    redirect:
      "The person who runs you changed your task. Drop what you were doing and work on the instruction below instead.",
  }[action];
  return {
    state: agent.control,
    action,
    ...(action === "redirect" && agent.controlNote ? { instruction: agent.controlNote } : {}),
    seq: agent.controlSeq,
    message,
  };
}

/**
 * Puts the agent's directive on every JSON response while it is held (paused
 * or cancelled) or new (not yet acknowledged), and logs the acknowledgment the
 * first time. The claim is conditional, so concurrent calls log it once.
 */
export async function deliverControl(req: Request, res: Response, next: NextFunction) {
  try {
    const agent = req.agent!;
    const unseen = isUnacknowledged(agent);
    if (agent.control === "running" && !unseen) return next();

    if (unseen) {
      const claimed = await db
        .update(agents)
        .set({ controlAckSeq: agent.controlSeq })
        .where(
          and(
            eq(agents.id, agent.id),
            eq(agents.controlSeq, agent.controlSeq!),
            or(isNull(agents.controlAckSeq), lt(agents.controlAckSeq, agent.controlSeq!))
          )
        )
        .returning({ id: agents.id });
      if (claimed.length) {
        await appendEvent(
          agent.workspaceId,
          "agent.acknowledged",
          { action: lastAction(agent), directiveSeq: agent.controlSeq },
          { agentId: agent.id, userId: agent.ownerId }
        );
        publish({ type: "agents", workspaceId: agent.workspaceId });
      }
    }

    const control = directive(agent);
    const json = res.json.bind(res);
    res.json = (body?: unknown) =>
      json(body && typeof body === "object" && !Array.isArray(body) ? { control, ...body } : body);
    next();
  } catch (err) {
    next(err);
  }
}

/** Refuses a change to shared state from an agent a member has paused or cancelled. */
export function requireRunning(req: Request, res: Response, next: NextFunction) {
  const state = req.agent!.control;
  if (state === "running") return next();
  res.status(409).json({
    error: `you are ${state}: a member stopped you, so this was not done. Read the control field.`,
  });
}
