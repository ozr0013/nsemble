/**
 * Model providers the agent console can drive, called from the main process so
 * API keys never reach the renderer and CORS never gets in the way. The
 * workspace does not care which model runs: every write still goes through
 * the approval gate.
 */
export type Provider = "openai" | "xai" | "anthropic" | "ollama";

export const PROVIDERS: Record<Provider, { label: string; defaultModel: string; needsKey: boolean }> = {
  openai: { label: "OpenAI", defaultModel: "gpt-5", needsKey: true },
  xai: { label: "xAI Grok", defaultModel: "grok-4", needsKey: true },
  anthropic: { label: "Anthropic Claude", defaultModel: "claude-sonnet-5", needsKey: true },
  ollama: { label: "Ollama (local GPU)", defaultModel: "qwen3:8b", needsKey: false },
};

export type ToolSpec = { name: string; description: string; parameters: Record<string, unknown> };
export type ToolCall = { id: string; name: string; argumentsJSON: string };
export type Turn =
  | { role: "system"; text: string }
  | { role: "user"; text: string }
  | { role: "assistant"; text: string | null; toolCalls: ToolCall[] }
  | { role: "tool"; callId: string; name: string; content: string };
export type AssistantReply = { text: string | null; toolCalls: ToolCall[]; stopReason: string | null };

export type Credentials = { apiKey?: string; ollamaHost?: string };

function baseURL(provider: Provider, creds: Credentials): string {
  switch (provider) {
    case "openai": return "https://api.openai.com/v1";
    case "xai": return "https://api.x.ai/v1";
    case "anthropic": return "https://api.anthropic.com/v1";
    case "ollama": return (creds.ollamaHost || "http://localhost:11434").replace(/\/$/, "") + "/v1";
  }
}

/** Overloaded, rate limited, or a gateway hiccup: the same request usually works a moment later. */
const TRANSIENT = new Set([408, 429, 500, 502, 503, 504, 529]);

async function fetchWithRetry(url: string, init: RequestInit, waits: number[]): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const last = attempt >= waits.length;
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(240_000) });
      if (last || !TRANSIENT.has(res.status)) return res;
      await res.body?.cancel();
    } catch (e) {
      // A dropped connection is worth another try. A four-minute timeout isn't.
      if (last || (e as Error).name === "TimeoutError") throw e;
    }
    await new Promise((r) => setTimeout(r, waits[attempt]));
  }
}

let retryWaits = [1500, 5000];
/** For tests, which shouldn't sit through the real waits. */
export function setRetryWaits(ms: number[]) { retryWaits = ms; }

async function send(url: string, method: string, headers: Record<string, string>, body?: unknown) {
  const res = await fetchWithRetry(url, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, retryWaits);
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text); } catch { /* not json */ }
  if (!res.ok) {
    const err = json.error as { message?: string } | string | undefined;
    const message = typeof err === "string" ? err : err?.message ?? text.slice(0, 300) ?? "request failed";
    throw new Error(`${message} (HTTP ${res.status})`);
  }
  return json;
}

function parseArgs(s: string): Record<string, unknown> {
  try { return JSON.parse(s) as Record<string, unknown>; } catch { return {}; }
}

/* ------------------------------ OpenAI-compatible ------------------------------ */

async function completeOpenAI(provider: Provider, model: string, turns: Turn[], tools: ToolSpec[], creds: Credentials): Promise<AssistantReply> {
  if (PROVIDERS[provider].needsKey && !creds.apiKey) throw new Error(`${PROVIDERS[provider].label} needs an API key.`);
  const messages = turns.map((t) => {
    switch (t.role) {
      case "system": return { role: "system", content: t.text };
      case "user": return { role: "user", content: t.text };
      case "assistant": {
        const m: Record<string, unknown> = { role: "assistant", content: t.text ?? "" };
        if (t.toolCalls.length) {
          m.tool_calls = t.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.argumentsJSON } }));
        }
        return m;
      }
      case "tool": return { role: "tool", tool_call_id: t.callId, name: t.name, content: t.content };
    }
  });
  const body: Record<string, unknown> = { model, messages };
  if (tools.length) body.tools = tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));
  const headers: Record<string, string> = creds.apiKey ? { authorization: `Bearer ${creds.apiKey}` } : {};
  const json = await send(`${baseURL(provider, creds)}/chat/completions`, "POST", headers, body);
  const first = (json.choices as Array<Record<string, unknown>> | undefined)?.[0];
  const message = first?.message as Record<string, unknown> | undefined;
  if (!message) throw new Error("no choices in response");
  const text = typeof message.content === "string" && message.content ? message.content : null;
  const toolCalls: ToolCall[] = ((message.tool_calls as Array<Record<string, unknown>> | undefined) ?? []).map((tc, i) => {
    const fn = (tc.function as Record<string, unknown>) ?? {};
    const args = typeof fn.arguments === "string" ? fn.arguments : JSON.stringify(fn.arguments ?? {});
    return { id: (tc.id as string) ?? `call_${Date.now()}_${i}`, name: (fn.name as string) ?? "", argumentsJSON: args };
  });
  return { text, toolCalls, stopReason: (first?.finish_reason as string) ?? null };
}

async function listOpenAI(provider: Provider, creds: Credentials): Promise<string[]> {
  if (PROVIDERS[provider].needsKey && !creds.apiKey) throw new Error(`${PROVIDERS[provider].label} needs an API key.`);
  const headers: Record<string, string> = creds.apiKey ? { authorization: `Bearer ${creds.apiKey}` } : {};
  const json = await send(`${baseURL(provider, creds)}/models`, "GET", headers);
  return ((json.data as Array<{ id: string }> | undefined) ?? []).map((m) => m.id).sort();
}

/* ---------------------------------- Anthropic ---------------------------------- */

async function completeAnthropic(model: string, turns: Turn[], tools: ToolSpec[], creds: Credentials): Promise<AssistantReply> {
  if (!creds.apiKey) throw new Error("Anthropic needs an API key.");
  let system = "";
  const messages: Array<Record<string, unknown>> = [];
  let pendingResults: Array<Record<string, unknown>> = [];
  const flush = () => {
    if (pendingResults.length) { messages.push({ role: "user", content: pendingResults }); pendingResults = []; }
  };
  for (const t of turns) {
    switch (t.role) {
      case "system": system += (system ? "\n" : "") + t.text; break;
      case "user": flush(); messages.push({ role: "user", content: t.text }); break;
      case "assistant": {
        flush();
        const content: Array<Record<string, unknown>> = [];
        if (t.text) content.push({ type: "text", text: t.text });
        for (const c of t.toolCalls) content.push({ type: "tool_use", id: c.id, name: c.name, input: parseArgs(c.argumentsJSON) });
        if (!content.length) content.push({ type: "text", text: "(no output)" });
        messages.push({ role: "assistant", content });
        break;
      }
      case "tool": pendingResults.push({ type: "tool_result", tool_use_id: t.callId, content: t.content }); break;
    }
  }
  flush();
  // Current Claude models think before they answer, and that counts against
  // this limit too: a low one can cut a reply off partway through a tool call.
  const body: Record<string, unknown> = { model, max_tokens: 16_000, messages };
  if (system) body.system = system;
  if (tools.length) body.tools = tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
  const headers = { "x-api-key": creds.apiKey, "anthropic-version": "2023-06-01" };
  const json = await send("https://api.anthropic.com/v1/messages", "POST", headers, body);
  let text = "";
  const toolCalls: ToolCall[] = [];
  for (const block of (json.content as Array<Record<string, unknown>> | undefined) ?? []) {
    if (block.type === "text") text += (block.text as string) ?? "";
    if (block.type === "tool_use") {
      toolCalls.push({ id: (block.id as string) ?? `toolu_${Date.now()}`, name: (block.name as string) ?? "", argumentsJSON: JSON.stringify(block.input ?? {}) });
    }
  }
  return { text: text || null, toolCalls, stopReason: (json.stop_reason as string) ?? null };
}

async function listAnthropic(creds: Credentials): Promise<string[]> {
  if (!creds.apiKey) throw new Error("Anthropic needs an API key.");
  const json = await send("https://api.anthropic.com/v1/models", "GET", { "x-api-key": creds.apiKey, "anthropic-version": "2023-06-01" });
  return ((json.data as Array<{ id: string }> | undefined) ?? []).map((m) => m.id).sort();
}

/* ------------------------------------ public ----------------------------------- */

export type CompleteRequest = { provider: Provider; model: string; turns: Turn[]; tools: ToolSpec[] };

export function complete(req: CompleteRequest, creds: Credentials): Promise<AssistantReply> {
  return req.provider === "anthropic"
    ? completeAnthropic(req.model, req.turns, req.tools, creds)
    : completeOpenAI(req.provider, req.model, req.turns, req.tools, creds);
}

export function listModels(provider: Provider, creds: Credentials): Promise<string[]> {
  return provider === "anthropic" ? listAnthropic(creds) : listOpenAI(provider, creds);
}
