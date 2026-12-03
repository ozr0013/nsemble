/**
 * What a member may set for a workspace's master agent (the coordinator), and
 * how it is checked. No database imports, so it can be unit tested on its own
 * (coordinator-config.test.ts).
 *
 * The provider list mirrors `desktop/src/llm.ts`, which is what actually calls
 * the model; coordinator/src/contracts.test.ts checks the two agree.
 */

export const COORDINATOR_PROVIDERS = {
  anthropic: { label: "Anthropic Claude", defaultModel: "claude-sonnet-5", needsKey: true },
  openai: { label: "OpenAI", defaultModel: "gpt-5", needsKey: true },
  xai: { label: "xAI Grok", defaultModel: "grok-4", needsKey: true },
  ollama: { label: "Ollama (this server's GPU)", defaultModel: "qwen3:8b", needsKey: false },
} as const;

export type CoordinatorProvider = keyof typeof COORDINATOR_PROVIDERS;
export const PROVIDER_IDS = Object.keys(COORDINATOR_PROVIDERS) as CoordinatorProvider[];

/**
 * Ollama runs on the server's own machine, at the address the operator set.
 * Members pick it; they never give an address, so the server can't be pointed
 * at an arbitrary host.
 */
export const ollamaAvailable = () => Boolean(process.env.OLLAMA_HOST?.trim());

/** Providers a member may choose on this server. */
export const availableProviders = () => PROVIDER_IDS.filter((p) => p !== "ollama" || ollamaAvailable());

const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:\/-]{0,99}$/;

/**
 * A pasted key, cleaned of what copying tends to add (spaces, quotes, a
 * trailing newline, an `ANTHROPIC_API_KEY=` prefix), or an error that says
 * what to do. Catches the common mistake of choosing one provider and pasting
 * another's key.
 */
export function cleanKey(provider: CoordinatorProvider, raw: string): { key: string } | { error: string } {
  const key = raw.trim().replace(/^[A-Z_]+_API_KEY\s*=\s*/, "").replace(/^["'`]|["'`]$/g, "").trim();
  if (!key) return { error: "paste the API key" };
  if (/\s/.test(key)) return { error: "an API key has no spaces in it; check you copied just the key" };
  if (!/^[\x21-\x7e]+$/.test(key)) return { error: "that doesn't look like an API key" };
  if (key.length < 20 || key.length > 512) return { error: "that doesn't look like an API key (wrong length)" };

  const owner = providerOfKey(key);
  if (owner && owner !== provider) {
    const theirs = COORDINATOR_PROVIDERS[owner].label;
    return { error: `that looks like a ${theirs} key; choose ${theirs} or paste a ${COORDINATOR_PROVIDERS[provider].label} key` };
  }
  return { key };
}

/** Which provider a key's prefix says it is from, if any. sk-ant- also starts with sk-, so it goes first. */
function providerOfKey(key: string): CoordinatorProvider | null {
  if (key.startsWith("sk-ant-")) return "anthropic";
  if (key.startsWith("xai-")) return "xai";
  if (key.startsWith("sk-")) return "openai";
  return null;
}

export function cleanModel(provider: CoordinatorProvider, raw: string | undefined): { model: string } | { error: string } {
  const model = raw?.trim() || COORDINATOR_PROVIDERS[provider].defaultModel;
  if (!MODEL.test(model)) return { error: "model names use letters, numbers, and . _ : / - only" };
  return { model };
}

/**
 * A status line from the runner, made safe to show to every member: capped,
 * single-line, and with anything key-shaped masked, since provider error
 * messages sometimes quote part of the key they rejected.
 */
export function cleanStatusMessage(message: string): string {
  return message
    .replace(/\b(sk-ant-|sk-|xai-)[A-Za-z0-9_\-*.]{4,}/g, "$1…")
    .replace(/[A-Za-z0-9_\-]{32,}/g, "…")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}
