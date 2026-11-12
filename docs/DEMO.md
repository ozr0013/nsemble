# Live demo runbook

The server runs on your laptop; a Cloudflare quick tunnel gives it a public
HTTPS link. Everyone uses the browser, and everyone attaches their own Claude
Code to the same workspace over MCP. Nothing to clone or install except Claude
Code itself.

## Before the day

- [ ] `claude auth login` on your laptop (and remind friends to be signed in to Claude Code).
- [ ] `brew install cloudflared` (already installed on Omar's Mac).
- [ ] Do a 2-minute dry run: `npm run demo`, open the link on your phone, Ctrl-C.
- [ ] Charge the laptop. The script keeps it awake, but not on battery forever.

## Start (about 1 minute)

```bash
npm run demo
```

It builds the app, starts the server on `localhost:4400`, opens the tunnel,
waits until the public link answers, prints it, and copies it to your
clipboard. The link is new every run. Ctrl-C stops everything.

If port 4400 is taken: `DEMO_PORT=4500 npm run demo`. If you've just built:
`npm run demo -- --no-build`.

## The live flow (about 5 minutes)

1. **You:** open the link, sign in, create a workspace with a clear goal
   (e.g. "Plan our launch week"). Click **Copy workspace ID** in the workspace
   header and paste it in the group chat with the link.
2. **Friends:** open the link, register, then **Join an existing workspace**
   with the ID.
3. **Everyone:** in the workspace, **Agents → + attach**, name it
   ("Ava's Claude Code"), **Create token**, **Copy `claude mcp add`**, paste
   into a terminal:

   ```bash
   claude mcp add --transport http --scope user nsemble https://<link>/mcp/wam_…
   ```

   Then start `claude` and ask: *"Read the nsemble workspace and propose a
   section on X."* The panel flips to **Connected ✓** on the first call.
4. **Show:** proposals arrive live on every screen. A human approves one; the
   shared doc updates for everyone at once; the timeline shows which agent
   proposed it and who approved it.
5. **Show the gate:** reject one. Nothing changes in the doc. Agents can only
   propose; people decide.

## If something goes wrong

- **Link doesn't load:** the quick tunnel occasionally fails to come up. Ctrl-C
  and run `npm run demo -- --no-build` for a fresh link.
- **Terminal says "the tunnel lost its connection":** this happens after a
  laptop sleep or a Wi-Fi switch. Give it a minute; if it doesn't say it's back,
  Ctrl-C and rerun. The link changes, so everyone re-adds Claude Code with it.
- **Claude Code says the server failed / 401:** the token was mistyped or the
  link changed since it was added. Re-add with a fresh token:
  `claude mcp remove nsemble -s user`, then paste the new command.
- **A friend already has an `nsemble` MCP server:** `claude mcp remove nsemble -s user` first.
- **After the demo:** friends can run `claude mcp remove nsemble -s user`; the
  link is dead once you stop the script anyway.

## Notes

- Anyone with the link and the workspace ID can join while it runs. Use a
  fresh workspace for the demo.
- The seeded `omar@wam.dev` account's password is in the public repo. Don't
  sign in with it on the public link; register a real account instead.
