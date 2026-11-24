import { Toaster, toast } from "sonner";
import type { WamEvent } from "../lib/api";
import { isUIPreview } from "../lib/preview-mode";

export function ProposalToaster({ workspaceId }: { workspaceId: string }) {
  const top = isUIPreview ? 116 : 76;
  return (
    <Toaster
      id={workspaceId}
      position="top-right"
      theme="dark"
      containerAriaLabel="Proposal notifications"
      offset={{ top, right: 20 }}
      mobileOffset={{ top, right: 12, left: 12 }}
      visibleToasts={2}
      gap={8}
      style={{ zIndex: 40 }}
    />
  );
}

export function dismissProposalToasts(workspaceId: string) {
  for (const notification of toast.getToasts()) {
    if ("toasterId" in notification && notification.toasterId === workspaceId) toast.dismiss(notification.id);
  }
}

export function showProposalToast(workspaceId: string, event: WamEvent, onReview: (id: string) => void) {
  const isNew = event.type === "proposal.created";
  const autoApproved = event.type === "proposal.auto_approved";
  const approved = event.type === "proposal.approved" || autoApproved;
  if (!isNew && !approved && event.type !== "proposal.rejected") return;

  const { proposalId, title, decidedBy } = event.payload;
  const pendingToastId = typeof proposalId === "string" ? `${workspaceId}:proposal:${proposalId}` : undefined;
  if (!isNew && pendingToastId) toast.dismiss(pendingToastId);

  const heading = isNew ? "New proposal" : autoApproved ? "Proposal auto-approved" : approved ? "Proposal approved" : "Proposal rejected";
  const author = isNew || autoApproved ? event.actor.name : typeof decidedBy === "string" ? decidedBy : "";
  const indicator = isNew ? "bg-amber-300" : approved ? "bg-app-accent" : "bg-app-muted";
  toast.custom((id) => (
    <div className="grid w-full min-w-0 grid-cols-[6px_minmax(0,1fr)_auto] items-start gap-x-3 rounded-xl border border-white/15 bg-app-raised p-3.5 font-display text-app-text shadow-xl shadow-black/30">
      <span aria-hidden="true" className={`mt-[7px] h-1.5 w-1.5 rounded-full ${indicator}`} />
      <div className="min-w-0">
        <p className="text-[13px] font-semibold leading-5">{heading}</p>
        {typeof title === "string" && <p className="mt-0.5 line-clamp-2 text-[13px] leading-snug [overflow-wrap:anywhere]">{title}</p>}
        {author && <p className="mt-1 truncate text-[12px] text-app-muted">{author}</p>}
        {isNew && typeof proposalId === "string" && (
          <button type="button" className="mt-2 text-[12px] font-medium text-app-text underline decoration-white/40 underline-offset-4 hover:decoration-app-text" onClick={() => {
            onReview(proposalId);
            toast.dismiss(id);
          }}>Review</button>
        )}
      </div>
      <button
        type="button"
        aria-label="Dismiss notification"
        className="-mr-1 -mt-1 flex h-8 w-8 items-center justify-center rounded-md text-lg leading-none text-app-muted hover:bg-white/[.07] hover:text-app-text"
        onClick={() => toast.dismiss(id)}
      >×</button>
    </div>
  ), {
    toasterId: workspaceId,
    id: isNew && pendingToastId ? pendingToastId : `${workspaceId}:${event.id}`,
    duration: isNew ? 9000 : 5000,
  });
}
