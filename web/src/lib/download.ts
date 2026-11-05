/**
 * Saves a value as a pretty-printed .json file through the browser's normal
 * download. The data is fetched with the session token first, because a plain
 * link to the API can't carry the Authorization header.
 */
export function downloadJson(value: unknown, filename: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  // Give the download a moment to start before the URL is released.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** "Q3 Launch Plan!" → "q3-launch-plan", for file names. */
export const slug = (name: string) =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "workspace";
