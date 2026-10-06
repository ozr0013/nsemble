import { useEffect, useRef, useState } from "react";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { getToken, wsBase } from "../lib/api";
import Panel, { LiveDot } from "./Panel";

/**
 * The shared document, backed by a Yjs CRDT over the workspace websocket.
 *
 * Humans type here at human speed while agents' approved writes land through
 * the same doc at machine speed. Because both go through the CRDT, concurrent
 * edits merge instead of clobbering, which is the whole point.
 */
export default function SharedDoc({ workspaceId, me, className = "" }: { workspaceId: string; me: string; className?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [status, setStatus] = useState("connecting");
  const [peers, setPeers] = useState(0);

  useEffect(() => {
    const doc = new Y.Doc();
    const text = doc.getText("content");
    const provider = new WebsocketProvider(`${wsBase()}/ws`, "doc", doc, {
      params: { workspace: workspaceId, token: getToken() ?? "", doc: "notes" },
    });

    provider.on("status", (e: { status: string }) => setStatus(e.status));
    provider.awareness.setLocalStateField("user", { name: me });
    provider.awareness.on("change", () => setPeers(provider.awareness.getStates().size));

    const el = ref.current!;
    let applyingRemote = false;

    const render = () => {
      applyingRemote = true;
      const next = text.toString();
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
        if (endNew > start) text.insert(start, next.slice(start, endNew));
      });
    };
    el.addEventListener("input", onInput);

    return () => {
      el.removeEventListener("input", onInput);
      text.unobserve(render);
      provider.destroy();
      doc.destroy();
    };
  }, [workspaceId, me]);

  return (
    <Panel
      label="Shared doc"
      className={className}
      bodyClassName="flex"
      right={
        <span className="flex items-center gap-1.5 font-mono text-[10.5px] text-app-faint">
          <LiveDot on={status === "connected"} />
          {status}
          {peers > 1 && ` · ${peers} here`}
        </span>
      }
    >
      <textarea
        ref={ref}
        spellCheck={false}
        placeholder="Everyone in this workspace edits this together. Approved agent writes land here too."
        // A readable measure in the middle of a wide panel; the padding (not a
        // max-width) centers it, so the scrollbar stays at the panel's edge.
        className="scroll min-h-0 flex-1 resize-none bg-transparent px-[max(1.5rem,calc((100%-44rem)/2))] py-6 font-sans text-[14.5px] leading-7 text-app-text/95 outline-none placeholder:text-app-faint"
      />
    </Panel>
  );
}
