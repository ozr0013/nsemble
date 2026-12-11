import { useEffect, useState } from "react";

/**
 * What `npm run demo:city` publishes about itself at /demo.json, beside the
 * app. Anywhere else that file doesn't exist, and none of this shows.
 */
type DemoFile = { game: { public: string; local: string }; join: string; public: string };
export type Demo = { gameUrl: string; joinUrl: string; publicUrl: string };

const onThisComputer = ["localhost", "127.0.0.1"].includes(location.hostname);

let loading: Promise<Demo | null> | undefined;
function load() {
  loading ??= fetch("/demo.json")
    // Without the file, the server answers with the app's own page.
    .then((res) => (res.headers.get("content-type")?.includes("json") ? (res.json() as Promise<DemoFile>) : null))
    .then((file) => {
      if (!file) return null;
      const gameUrl = onThisComputer ? file.game.local : file.game.public;
      return { gameUrl, joinUrl: `${gameUrl}/${file.join}`, publicUrl: file.public };
    })
    .catch(() => null);
  return loading;
}

export function useDemo() {
  const [demo, setDemo] = useState<Demo | null>(null);
  useEffect(() => { void load().then(setDemo); }, []);
  return demo;
}

/**
 * The host's sign-in, which the launcher puts after the # of the address it
 * opens. That part of an address is never sent to a server, and it's only
 * read on the computer running the demo, so the public link can't carry one.
 */
export function demoSignIn() {
  const hash = new URLSearchParams(location.hash.slice(1));
  if (!onThisComputer || !hash.has("demo-email")) return null;
  const to = hash.get("to") ?? "";
  return {
    email: hash.get("demo-email") ?? "",
    password: hash.get("demo-password") ?? "",
    to: /^\/w\/[\w-]+(\?[\w=&-]*)?$/.test(to) ? to : "/",
  };
}
