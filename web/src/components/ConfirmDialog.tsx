import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * The app's confirm, in place of window.confirm: a frosted panel over a dimmed
 * screen. It renders into <body> because a panel's backdrop-filter traps
 * `position: fixed` inside it. Cancel takes focus, so a stray Enter does
 * nothing destructive. On success the caller closes it (or navigates away).
 */
export default function ConfirmDialog({
  label,
  title,
  children,
  confirmLabel,
  busyLabel = "Working…",
  onConfirm,
  onClose,
}: {
  label: string;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  busyLabel?: string;
  /** Runs the action. A thrown error is shown in the dialog. */
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const cancelRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const bodyId = useId();

  useEffect(() => cancelRef.current?.focus(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  async function confirm() {
    setBusy(true);
    setError("");
    try {
      await onConfirm();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return createPortal(
    // no-drag: in the desktop app the title strip drags the window and would
    // otherwise swallow clicks on the part of the dialog that covers it.
    // `app`: the portal sits outside the app's root, and the theme's panel,
    // button and text rules are scoped to `.app`; the overlay colour still wins.
    <div
      className="app no-drag fixed inset-0 z-50 grid place-items-center bg-black/55 px-4 font-display text-app-text backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={bodyId} className="panel w-full max-w-[26rem]">
        <div className="panel-head">
          <span className="label">{label}</span>
        </div>
        <div className="px-5 pb-5 pt-4">
          <h2 id={titleId} className="text-[18px] font-semibold leading-snug tracking-[-0.02em]">
            {title}
          </h2>
          <div id={bodyId} className="mt-2 text-[13px] leading-relaxed text-app-muted">
            {children}
          </div>
          {error && <p className="mt-3 text-[12.5px] text-app-danger">{error}</p>}
          <div className="mt-5 flex justify-end gap-2">
            <button ref={cancelRef} className="btn-quiet" disabled={busy} onClick={onClose}>
              Cancel
            </button>
            <button className="btn-danger" disabled={busy} onClick={() => void confirm()}>
              {busy ? busyLabel : confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

/** One wording for deleting a workspace, from Home or from inside it. */
export function DeleteWorkspaceDialog({
  name,
  members,
  onConfirm,
  onClose,
}: {
  name: string;
  /** Everyone in the workspace, the owner included. */
  members: number;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const others = members - 1;
  return (
    <ConfirmDialog
      label="Delete workspace"
      title={`Delete “${name}”?`}
      confirmLabel="Delete workspace"
      busyLabel="Deleting…"
      onConfirm={onConfirm}
      onClose={onClose}
    >
      {others > 0 && (
        <>
          {others} other {others === 1 ? "person" : "people"} will lose access.{" "}
        </>
      )}
      Its timeline, shared doc and proposals are deleted, and its agents are disconnected. This can't be undone.
    </ConfirmDialog>
  );
}
