/**
 * Spots credentials in text agents want to put in shared state. An agent can
 * pick one up from a file or a tool result, and once approved it's readable by
 * every member and agent in the workspace, and sent on to their model providers.
 * Only warns: these patterns can't be exhaustive, and a human still decides.
 */
const PATTERNS: [string, RegExp][] = [
  ["a private key", /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/],
  ["an AWS access key", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["a GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,})\b/],
  ["a GitLab token", /\bglpat-[A-Za-z0-9_.-]{20,}/],
  ["a Slack token", /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ["a Stripe key", /\b[sr]k_live_[A-Za-z0-9]{16,}\b/],
  ["an Anthropic key", /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ["an OpenAI key", /\bsk-(?!ant-)(?:proj-)?[A-Za-z0-9_-]{20,}/],
  ["a Google API key", /\bAIza[0-9A-Za-z_-]{35}/],
  ["an nsemble agent token", /\bwam_[0-9a-f]{48}\b/],
  ["a database URL with a password", /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s:@/]+:[^\s@/]+@/],
  ["a password or key in an assignment", /\b(?:password|passwd|secret|api[_-]?key|access[_-]?token)\b["']?\s*[:=]\s*["']?[^\s"']{8,}/i],
];

/** What kinds of secret `text` seems to contain. Never the matched text, so a warning can't leak one. */
export const findSecrets = (text: string) => PATTERNS.filter(([, pattern]) => pattern.test(text)).map(([label]) => label);
