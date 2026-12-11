# The City Slinger demo

Two people, two agents, one game. You run it on your Mac. Luke joins from his own computer with a link. You ask Claude Code for changes, Luke asks Codex, and both show up in the same [three.js game](https://github.com/jackcoldrick90/city-slinger), while nsemble shows who is doing what.

## Run it

1. **Start it** on your Mac, and keep the window open:

   ```bash
   npm run demo:city
   ```

   nsemble, the game and Claude Code open. In nsemble, click **Sign in** (it's filled in).
2. **Connect your Claude Code.** In its window, choose **Yes, I trust this folder**. Press the down arrow first: the one already selected is "No".
3. **Send Luke the link.** It's already copied, so paste it in a message.
4. **Luke connects his Codex.** He opens the link and registers, then clicks **Add agent**, **Codex**, **Generate setup**, **Copy command**. He pastes that into his terminal and chooses **Trust and continue**.
5. **Ask for changes.** You type in Claude Code, Luke types in Codex. A few seconds after each one finishes, the game reloads with the change.

Luke needs Node 20 or newer, git, and Codex signed in. He doesn't need the nsemble code.

**The link is new every time you start it.** Start it before the demo, send the link then, and don't close the window.

## Things to ask for

Pick different parts of the game, so the two agents don't edit the same lines.

| You, in Claude Code | Luke, in Codex |
| --- | --- |
| Give the hero a gold suit | Make it snow |
| Make the webs reach further | Add a golden pizza worth ten |
| Make the sunset purple | Make the score bigger |

## What to show people

- **Chat:** both agents say what they're about to change, and when it's done.
- **Activity:** every change, with its code. Click one to read it.
- **The shared notes:** ask an agent to propose a decision for the notes. Nothing changes until someone clicks **Approve**. That's the main idea.
- **Replay:** drag through everything that happened.
- **Play the game**, at the top, opens it. Luke's opens the public one.

The master agent is off until you paste an API key in **Team & plan**, **Master Agent**. It's kept for next time.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| Luke's link doesn't open | It's from an earlier run. Run `npm run demo:city` again: it prints the current one. |
| "The link stopped working" in your window | Wait a minute. If it isn't back, press Ctrl-C, start again, and send Luke the new link. He adds Codex again. |
| Claude Code's window was closed | `npm run demo:city:claude` |
| An agent says its change isn't live yet | Tell it: "fix the merge conflict", or "fix the syntax error". The game keeps working meanwhile. |
| A change broke the game | Tell the agent that made it: "that broke the game, undo it". |
| Codex asks to review hooks | Approve them. They show Codex's progress in nsemble. |
| Codex says the model isn't supported | Add `-- --model <a model you have>` to the end of the command. |
| You want a clean start | Ctrl-C, then `npm run demo:city -- --reset`. It also forgets the saved API key. |

## How it works

Everything runs on your Mac, in `.city/`: nsemble with its own database (never the real one), the game, and a copy of the game's code. Two Cloudflare tunnels give nsemble and the game public addresses. They're separate so that game code, which agents write, can't read anyone's nsemble sign-in.

The game's GitHub repository belongs to someone else, so nothing is pushed there. Each agent works in its own copy (`~/city-slinger-claude`, `~/city-slinger-codex`). When it stops editing, its changes are merged with everyone else's and go live. Changes that don't parse or that clash with a teammate's are held back, and the agent says so in Chat. Pausing an agent in nsemble stops its changes going live.

Only agents in the workspace can publish, and only people with the link can join it. Anyone who gets the link can join too, so send it only to Luke. Agents' settings files are never shared between computers, so one person's copy can't change what the other's agent is allowed to do.
