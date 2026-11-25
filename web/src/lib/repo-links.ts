/**
 * Links from shared code changes to the linked repo's own website (GitLab, or
 * GitHub), for the version of a file on the base branch: the commit a session
 * is compared with is on origin, so it's always there, while the author's
 * unpushed commits and uncommitted edits never are.
 */

/** `repoUrl` is the workspace's normalized link ("host/group/project"); null when no link can be made. */
export function fileOnHost(repoUrl: string, commit: string, file: string): { href: string; site: string } | null {
  const [host, ...project] = repoUrl.split("/");
  if (!host || !/^[a-z0-9.-]+$/i.test(host) || project.length < 2 || project.some((p) => !p)) return null;
  if (!/^[0-9a-f]{7,64}$/i.test(commit) || !file) return null;
  const github = /(^|\.)github\.com$/i.test(host);
  const encode = (parts: string[]) => parts.map(encodeURIComponent).join("/");
  // GitLab puts its routes behind "/-/"; GitHub doesn't.
  const href = `https://${host}/${encode(project)}${github ? "" : "/-"}/blob/${commit}/${encode(file.split("/"))}`;
  return { href, site: github ? "GitHub" : "GitLab" };
}
