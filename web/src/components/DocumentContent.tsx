import { createElement, type ReactNode } from "react";

// A text-only reading view. Source stays untouched in the collaborative editor;
// HTML is never injected into the document.
function inline(text: string): ReactNode {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("`") && part.endsWith("`") ? <code key={i}>{part.slice(1, -1)}</code> :
      part.startsWith("**") && part.endsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> : part
  );
}

export default function DocumentContent({ text }: { text: string }) {
  const lines = text.split("\n");
  const blocks: ReactNode[] = [];
  const listItem = (line: string) => line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.+)$/);
  const startsBlock = (line: string) => !line.trim() || /^#{1,6}\s|^```/.test(line) || Boolean(listItem(line));
  let i = 0;
  while (i < lines.length) {
    const key = i;
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (line.startsWith("```")) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) code.push(lines[i++]);
      i++;
      blocks.push(<pre key={key}><code>{code.join("\n")}</code></pre>);
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading) { blocks.push(createElement(`h${heading[1].length}`, { key }, inline(heading[2]))); i++; continue; }
    if (listItem(line)) {
      const ordered = /^\s*\d+[.)]\s/.test(line);
      const items: ReactNode[] = [];
      while (i < lines.length && listItem(lines[i]) && /^\s*\d+[.)]\s/.test(lines[i]) === ordered) {
        items.push(<li key={i}>{inline(listItem(lines[i])![1])}</li>);
        i++;
      }
      blocks.push(ordered ? <ol key={key} start={Number(line.trim().match(/^\d+/)?.[0] ?? 1)}>{items}</ol> : <ul key={key}>{items}</ul>);
      continue;
    }
    const paragraph = [line];
    i++;
    while (i < lines.length && !startsBlock(lines[i])) paragraph.push(lines[i++]);
    blocks.push(<p key={key}>{inline(paragraph.join("\n"))}</p>);
  }
  return <>{blocks}</>;
}
