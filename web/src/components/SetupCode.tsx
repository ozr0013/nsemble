import { useState } from "react";

export function CopySetupText({ value, label, onError }: { value: string; label: string; onError?: () => void }) {
  const [status, setStatus] = useState<"copied" | "error" | null>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setStatus("copied");
    } catch {
      setStatus("error");
      onError?.();
    }
  }

  return (
    <>
      <button type="button" className="btn-quiet px-3 py-1" onClick={() => void copy()}>
        <span aria-hidden="true" className="relative mr-0.5 h-2.5 w-2.5 rounded-[2px] border border-current before:absolute before:-right-1 before:-top-1 before:h-2.5 before:w-2.5 before:rounded-[2px] before:border-r before:border-t before:border-current" />
        {status === "copied" ? "Copied" : label}
      </button>
      <span role="status" className="sr-only">{status === "copied" ? "Copied to clipboard." : status === "error" ? "Could not copy. Select and copy the text." : ""}</span>
    </>
  );
}

export default function SetupCode({ title, value, preview, copyLabel, terminal = false }: {
  title: string;
  value: string;
  preview?: string;
  copyLabel: string;
  terminal?: boolean;
}) {
  const [showFullText, setShowFullText] = useState(false);

  return (
    <div className="overflow-hidden rounded-lg border border-white/15 bg-black/20">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-3 py-2">
        <span className="text-[12px] text-app-muted">{title}</span>
        <CopySetupText key={value} value={value} label={copyLabel} onError={() => setShowFullText(true)} />
      </div>
      <pre className="max-h-60 overflow-auto whitespace-pre-wrap px-3 py-2.5 font-mono text-[12px] leading-relaxed text-app-text [overflow-wrap:anywhere]">
        {terminal && <span aria-hidden="true" className="select-none text-app-faint">$ </span>}
        <code>{showFullText ? value : preview ?? value}</code>
      </pre>
      {showFullText && <p className="px-3 pb-2 text-[12px] text-app-muted">Select and copy the text above.</p>}
    </div>
  );
}
