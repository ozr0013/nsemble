import { useEffect, useRef, useState } from "react";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { getToken } from "../lib/api";

/**
 * The shared document, backed by a Yjs CRDT over the workspace websocket.
 *
 * Humans type here at human speed while agents' approved writes land through
 * the same doc at machine speed. Because both go through the CRDT, concurrent
 * edits merge instead of clobbering, which is the whole point.
 */
export default function SharedDoc({ workspaceId, me }: { workspaceId: string; me: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [status, setStatus] = useState("connecting");
  const [peers, setPeers] = useState(0);

  useEffect(() => {
    const doc = new Y.Doc();
    const text = doc.getText("content");
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const provider = new WebsocketProvider(`${proto}//${location.host}/ws`, "doc", doc, {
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
    <div className="card flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-landing-ink/12 px-4 py-2.5">
        <h2 className="eyebrow">Shared doc</h2>
        <span className="font-mono text-xs text-landing-ink3">
          <span className={status === "connected" ? "text-emerald-600" : "text-amber-600"}>●</span> {status}
          {peers > 0 && ` · ${peers} here`}
        </span>
      </div>
      <textarea
        ref={ref}
        spellCheck={false}
        placeholder="Everyone in this workspace edits this together. Approved agent writes land here too."
        className="min-h-[22rem] flex-1 resize-none bg-transparent p-4 font-mono text-sm leading-relaxed
          text-landing-ink outline-none placeholder:text-landing-ink3"
      />
    </div>
  );
}
