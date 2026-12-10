# The safe demo

nsemble, the master agent, and one Claude Code, on one Mac. It uses its own local database, so nothing done here touches the real one.

## Once, the night before

1. Start it:

   ```bash
   npm run demo:safe
   ```

   nsemble opens in the browser, and Claude Code in a Terminal window.
2. In the browser, click **Sign in**. The form is already filled in.
3. Go to **Team & plan**, then **Master Agent**, then **Add an API key to start it**. Paste the key. Within a minute the panel says **Running** and the Coordinator says hello in Chat.
4. In the Terminal window, choose **Yes, I trust this folder**. Claude Code asks this only once.
5. Try the five steps below, then stop it with Ctrl-C.

To wipe the practice run, run `npm run demo:safe -- --reset`, then paste the key again.

## On the day

Run `npm run demo:safe`. The key is still saved. Put the browser and the Terminal window side by side.

## What the professor does

1. **Look around.** The shared notes are on the left and Chat is on the right. Claude Code and the Coordinator (the master agent) have both said hello.
2. **In Claude Code, type:** `Decide what version 1 should do and propose it for the notes.`
3. **In nsemble, click Approve** on the card under **Needs your review**. The notes change only now. This is the main idea: agents propose, people decide.
4. **In Claude Code, type:** `Add a button that shows only the quiet spots.` Chat shows it working. Then open `index.html` in the `nsemble-demo` folder to see the page.
5. **In Chat, type:** `@Coordinator what should we do next?` Then open **Replay** and drag through everything that happened.

They can also reject a card, edit the notes themselves, or type anything else they like.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| Claude Code's window was closed | `npm run demo:claude` |
| The browser says it can't connect | Run `npm run demo:safe` again. Nothing is lost. |
| Someone deleted the workspace or removed Claude Code | Ctrl-C, then `npm run demo:safe`. It comes back. |
| Master Agent says **Needs attention** | Read the line under it. A wrong key, or no credit: choose **replace key**. |
| Claude Code says it hit a usage limit | It runs on the plan you're signed in to. Use it lightly before the demo. |
| No internet | The app still works, but neither agent can answer. Use a phone hotspot. |

## What Claude Code can't do here

It runs on your Claude account, so it starts locked down: no shell, no web, no Gmail, Drive or other connectors, and no files outside `~/nsemble-demo`. It has the page in that folder and the nsemble tools, and that's all. The details are in `claudeArgs` in `scripts/demo-safe.mjs`.
