import { useEffect, useRef, useState } from "react";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { wsBase, wsProtocols } from "../lib/api";
import Panel, { LiveDot } from "./Panel";
import { isUIPreview } from "../lib/preview-mode";
import DocumentContent from "./DocumentContent";

/**
 * The shared document, backed by a Yjs CRDT over the workspace websocket.
 *
 * Humans type here at human speed while agents' approved writes land through
 * the same doc at machine speed. Because both go through the CRDT, concurrent
 * edits merge instead of clobbering, which is the whole point.
 */
export default function SharedDoc({ workspaceId, me, meId, className = "", readOnly = false }: { workspaceId: string; me: string; meId: string; className?: string; readOnly?: boolean }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [status, setStatus] = useState("connecting");
  const [peers, setPeers] = useState(0);
  const [content, setContent] = useState("");
  const [editing, setEditing] = useState(false);

  useEffect(() => { if (editing) ref.current?.focus(); }, [editing]);
  useEffect(() => { setEditing(false); }, [workspaceId, readOnly]);

  useEffect(() => {
    if (isUIPreview) {
      let alive = true;
      let cleanup: (() => void) | undefined;
      void import("../lib/preview").then(({ previewSnapshot, setPreviewDoc, subscribePreview }) => {
        if (!alive) return;
        const el = ref.current!;
        const render = () => {
          const next = previewSnapshot(workspaceId).doc;
          if (el.value !== next) el.value = next;
          setContent(next);
        };
        render();
        setStatus("local preview");
        const onInput = () => setPreviewDoc(workspaceId, el.value);
        el.addEventListener("input", onInput);
        const unsubscribe = subscribePreview(render);
        cleanup = () => { el.removeEventListener("input", onInput); unsubscribe(); };
      });
      return () => { alive = false; cleanup?.(); };
    }
    const doc = new Y.Doc();
    const text = doc.getText("content");
    const provider = new WebsocketProvider(`${wsBase()}/ws`, "doc", doc, {
      params: { workspace: workspaceId, doc: "notes" },
      protocols: wsProtocols(),
    });

    provider.on("status", (e: { status: string }) => setStatus(e.status));
    provider.awareness.setLocalStateField("user", { name: me });
    provider.awareness.on("change", () => setPeers(provider.awareness.getStates().size));

    const el = ref.current!;
    let applyingRemote = false;

    const render = () => {
      applyingRemote = true;
      const next = text.toString();
      setContent(next);
      if (el.value !== next) {
        const start = el.selectionStart;
        const end = el.selectionEnd;
        const delta = next.length - el.value.length;
        el.value = next;
        // Keep the caret roughly where the author left it after a remote edit.
        el.setSelectionRange(Math.max(0, start + (start > 0 ? delta : 0)), Math.max(0, end + (end > 0 ? delta : 0)));
      }
      applyingRemote = false;
    };
    render();
    text.observe(render);

    const onInput = () => {
      if (applyingRemote) return;
      const current = text.toString();
      const next = el.value;
      if (current === next) return;

      // Minimal diff: replace only the span that actually changed, so two
      // people editing different paragraphs never collide.
      let start = 0;
      while (start < current.length && start < next.length && current[start] === next[start]) start++;
      let endOld = current.length;
      let endNew = next.length;
      while (endOld > start && endNew > start && current[endOld - 1] === next[endNew - 1]) {
        endOld--;
        endNew--;
      }
      doc.transact(() => {
        if (endOld > start) text.delete(start, endOld - start);
        // Marked as ours, or it would inherit the author of the text before it.
        if (endNew > start) text.insert(start, next.slice(start, endNew), { by: `user:${meId}` });
      });
    };
    el.addEventListener("input", onInput);

    return () => {
      el.removeEventListener("input", onInput);
      text.unobserve(render);
      provider.destroy();
      doc.destroy();
    };
  }, [workspaceId, me, meId]);

  return (
    <Panel
      label={<span className="font-display text-[13px] font-medium normal-case tracking-normal text-app-text">Shared document</span>}
      className={className}
      bodyClassName="flex flex-col"
      right={
        readOnly ? undefined : <div className="flex gap-1 rounded-lg border border-white/10 bg-black/15 p-0.5" aria-label="Document mode">
          <button aria-pressed={!editing} onClick={() => setEditing(false)} className={`rounded-md px-3 py-1.5 text-[12px] ${!editing ? "bg-white/[.1] text-app-text" : "text-app-muted hover:text-app-text"}`}>Read</button>
          <button aria-pressed={editing} onClick={() => setEditing(true)} className={`rounded-md px-3 py-1.5 text-[12px] ${editing ? "bg-white/[.1] text-app-text" : "text-app-muted hover:text-app-text"}`}>Edit</button>
        </div>
      }
    >
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/[.06] px-5 py-2.5 text-[11.5px] text-app-muted">
        <span>{editing ? "Editing · changes sync as you type" : "Shared notes for your team and agents"}</span>
        <span className="flex shrink-0 items-center gap-2"><LiveDot on={status === "connected"} />{isUIPreview ? "Preview" : status === "connected" ? "Live" : status}{peers > 1 && ` · ${peers} here`}</span>
      </div>
      <div className="scroll min-h-0 flex-1 overflow-y-auto bg-app-surface/50">
        {!editing && <article aria-label="Shared document content" className="workspace-document mx-auto w-full max-w-[72ch] px-8 py-8 lg:px-10">
          {content ? <DocumentContent text={content} /> : <div className="py-12 text-center"><h2>Make room for your team's ideas.</h2><p>Add shared notes, questions, or context for your agents.</p>{!readOnly && <button className="btn-quiet mt-3" onClick={() => setEditing(true)}>Start writing</button>}</div>}
        </article>}
      <textarea aria-label="Edit shared document"
        ref={ref}
        readOnly={readOnly}
        spellCheck={false}
        placeholder="Write shared notes, questions, and context here…"
        className={`scroll mx-auto h-full min-h-64 w-full max-w-[80ch] resize-none bg-transparent px-8 py-8 font-mono text-[13px] leading-[1.8] text-app-text outline-none placeholder:text-app-muted lg:px-10 ${editing ? "block" : "hidden"}`}
      />
      </div>
      <div className="flex shrink-0 items-center justify-between border-t border-white/[.06] px-5 py-2.5 text-[11px] text-app-muted">
        <span>{content.trim() ? content.trim().split(/\s+/).length : 0} words</span>
        {editing ? <button className="font-medium text-app-text hover:underline" onClick={() => setEditing(false)}>Done editing →</button> : <span>Agent changes are reviewed before they appear here.</span>}
      </div>
    </Panel>
  );
}
