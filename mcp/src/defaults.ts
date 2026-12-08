/**
 * Where the bridges connect when `WAM_URL` isn't set. The setup snippets in
 * Add agent always pass `WAM_URL`, so this only matters for someone running
 * `npx @nsemble/mcp` by hand. Point it at production once the hosted domain
 * exists (AWS: domain, DNS and TLS), so the published package works with just
 * a token.
 */
export const DEFAULT_WAM_URL = "http://localhost:4000";

/** The server URL from the environment, without a trailing slash. */
export function wamUrl(env: NodeJS.ProcessEnv = process.env): string {
  return (env.WAM_URL || DEFAULT_WAM_URL).replace(/\/+$/, "");
}
