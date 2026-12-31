import type { ReactNode } from "react";
import { Link } from "react-router-dom";

/**
 * The privacy policy and the terms. Every claim here describes what the code
 * does today; when the code changes, this has to change with it. The facts
 * below change with the deployment rather than the code, so keep them true:
 * BACKUP_RETENTION_DAYS must cover the database's restore window (Neon's
 * history retention, or RDS's backup retention period after a move to AWS),
 * and HOSTING must name who runs it.
 */
const UPDATED = "November 5, 2026";
const BACKUP_RETENTION_DAYS = 7;
const HOSTING = "Render for the server, Neon for the database, and Vercel for the web app";
/** Replace with a team email address before real users sign up. */
const CONTACT = { href: "https://github.com/ozr0013/WAM", label: "the nsemble repository on GitHub" };

function LegalPage({ eyebrow, title, children }: { eyebrow: string; title: string; children: ReactNode }) {
  return (
    <div className="scroll min-h-0 flex-1 overflow-y-auto px-6 pb-16 pt-[8vh]">
      <article className="mx-auto w-full max-w-2xl">
        <p className="font-mono text-[12px] uppercase tracking-[0.18em] text-app-muted">{eyebrow}</p>
        <h1 className="mt-3 text-[clamp(2.2rem,4.4vw,3.6rem)] font-semibold leading-[1] tracking-[-0.035em]">{title}</h1>
        <p className="mt-4 font-mono text-[11px] uppercase tracking-wide text-app-faint">Last updated {UPDATED}</p>
        <div className="panel legal mt-8 p-6 sm:p-8">{children}</div>
      </article>
    </div>
  );
}

const Contact = () => (
  <a href={CONTACT.href} target="_blank" rel="noopener noreferrer">
    {CONTACT.label}
  </a>
);

export function Privacy() {
  return (
    <LegalPage eyebrow="Privacy policy" title="How nsemble handles your data.">
      <p>
        nsemble is a student project, built for CS 4000, the senior capstone at the University of Utah. This page explains
        what nsemble stores when you use it, who can see it, and how to remove it. It covers the nsemble service our team
        runs. If you run your own copy of nsemble, the data is on your server and you are the one holding it.
      </p>

      <h2>What we store</h2>
      <ul>
        <li>
          <strong>Your account:</strong> your name, your email address, and when you signed up. Your password is stored
          only as a one-way hash (bcrypt); we never store or see the password itself.
        </li>
        <li>
          <strong>Workspaces:</strong> each workspace's name, goal and plan, who its members are, who owns it, and the
          color each member picked for their shared code there, if they picked one.
        </li>
        <li>
          <strong>Activity:</strong> every workspace keeps a timeline of what happened in it: messages, proposals and the
          decisions on them, edits to the shared document, members joining and leaving, agents being attached and
          connecting, and copies being downloaded. Each entry records who did it (a person, or an agent and the person who
          attached it) and when.
        </li>
        <li>
          <strong>Shared documents:</strong> the text of each workspace's shared document, which member or agent wrote each
          passage, and the edit history the live editor needs to merge everyone's changes.
        </li>
        <li>
          <strong>Agents:</strong> for each agent you attach, the name you give it, what it is allowed to do, and when it
          last connected. We keep only a one-way hash of its access token (SHA-256) and the token's first few characters,
          so that you can tell tokens apart; the token itself can't be read back.
        </li>
        <li>
          <strong>Master agent keys:</strong> if you add an AI provider API key to run a workspace's master agent, we keep
          it encrypted (AES-256-GCM) so the master agent can use it, with which provider and model you chose and that you
          added it. Nobody can read the key back through the app, you included; members see only its last four characters.
          It is sent only to the provider you chose, and it is deleted when the master agent is turned off, when you leave or
          are removed from the workspace, or when you delete your account.
        </li>
        <li>
          <strong>Invite links:</strong> who made each link, the role it grants, and when it expires. As with agent tokens,
          we keep only a one-way hash of the link.
        </li>
        <li>
          <strong>Sign-in records:</strong> when you sign up, sign in, or sign out, and when someone tries to sign in with
          your email address and fails, we record the time, the IP address, and the browser or app that was used. These
          help us spot attempts to get into your account. To slow down password guessing we also count recent attempts by
          IP address and by email address. Those counts stay in the server's memory for at most 15 minutes and aren't saved.
        </li>
        <li>
          <strong>Presence:</strong> when you had a workspace open and from which app (web, desktop or Mac), and when your
          agents were connected to it.
        </li>
      </ul>

      <h2>What stays on your device</h2>
      <ul>
        <li>
          Your sign-in token, in a cookie and in your browser's local storage. It lasts 30 days, or until you sign out.
        </li>
        <li>
          How you arranged the workspace screen: the sizes you dragged its panels to, where you moved each one, and the cards you closed,
          in your browser's local storage. It never leaves your device.
        </li>
        <li>
          In the desktop app: the server address and your settings, plus any AI provider API keys and agent tokens you
          enter, encrypted with your operating system's keychain where one is available.
        </li>
        <li>
          In the Mac app, only if you turn on the offline copy: the goal, plan, shared document and recent timeline of your
          workspaces, including members' names. It stays on that Mac and is erased when you turn it off or sign out.
        </li>
      </ul>

      <h2>Who can see what</h2>
      <ul>
        <li>
          <strong>Members of a workspace</strong> see everything in it: the timeline, the shared document, proposals, the
          plan, and the name and email address of every member.
        </li>
        <li>
          <strong>Agents attached to a workspace</strong> can read its goal, plan, timeline (including members' names) and
          shared document, and can post messages and proposals. An agent's proposed edits change the document only after a
          member approves them, unless a member gave that agent permission to write directly or set its additions to be
          approved automatically.
        </li>
        <li>
          <strong>Anyone who has a valid invite link can join.</strong> A link works until it expires or the workspace owner
          revokes it, so share one only with people you would trust with everything in that workspace. A viewer can read
          everything in it but change nothing.
        </li>
        <li>We don't sell your data, show ads, or use analytics or tracking.</li>
      </ul>

      <h2>AI agents and model providers</h2>
      <p>
        nsemble itself never sends your content to an AI model. Agents do: when you or a teammate connects Claude, ChatGPT
        or another assistant, or runs an agent from the desktop app, that assistant reads workspace content and sends it to
        the company that runs its model. What happens to it there is governed by that company's terms and privacy policy,
        not this one. Attach only agents you are comfortable sharing the workspace with.
      </p>

      <h2>Other services that see your requests</h2>
      <ul>
        <li>
          Our hosting providers (currently {HOSTING}) handle every request and keep standard server logs, such as IP
          addresses. An invite link can appear in those logs when someone opens it.
        </li>
        <li>Fonts load from Google Fonts, which sees your IP address and browser.</li>
      </ul>

      <h2>Deleting your data</h2>
      <p>
        <strong>Your account.</strong> You can delete it at any time from the <Link to="/account">Account page</Link>{" "}
        (click your name at the top of the app). Deleting it:
      </p>
      <ul>
        <li>
          deletes your name, email address, password hash, agents, the invite links you made, sign-in records and presence
          history, and signs you out everywhere;
        </li>
        <li>deletes every workspace where you are the only member, with everything in it;</li>
        <li>
          in workspaces shared with other people, keeps your messages and activity for the team, shown as “Deleted user”,
          and removes your name from the timeline's records, including @mentions of you and your agents. Other messages keep
          their text as written, even if they use your name, and text you typed into a shared document stays part of that
          document;
        </li>
        <li>passes any shared workspace you own to the member who joined it earliest.</li>
      </ul>
      <p>
        <strong>A workspace.</strong> Its owner can delete it from the workspace list or from its Team &amp; plan tab. That
        removes it for every member, along with its timeline, shared document, proposals and agents.
      </p>
      <p>
        <strong>Failed sign-ins without an account.</strong> Records of failed attempts to sign in with an email address
        that has no account are kept, since there is no account to delete them with.
      </p>
      <p>
        <strong>Backups.</strong> Deleted data can remain in database backups for up to {BACKUP_RETENTION_DAYS} days, after
        which the backups that contain it expire.
      </p>

      <h2>Getting a copy of your data</h2>
      <p>
        Any member of a workspace can download everything in it as a JSON file from its Team &amp; plan tab: the timeline,
        the shared document, proposals, members, and agents (without their access tokens). Each download is recorded in the
        workspace's timeline, so the team can see who took a copy.
      </p>

      <h2 id="limitations">Known limitations</h2>
      <p>This is a student project, and some protections a production service should have are not built yet:</p>
      <ul>
        <li>An invite link works for anyone who has it until it expires or is revoked, not just the person you sent it to.</li>
        <li>Sign-in tokens are kept in your browser's local storage, where a script running on the page could read them.</li>
      </ul>
      <p>
        Please don't put passwords, keys, or sensitive personal, health or financial information in nsemble.
      </p>

      <h2>Children</h2>
      <p>nsemble is not meant for children under 13, and we don't knowingly collect their information.</p>

      <h2>Changes</h2>
      <p>If this policy changes, we will update this page and the date at the top.</p>

      <h2>Contact</h2>
      <p>
        Questions about your data: reach the team through <Contact />. See also the <Link to="/terms">terms of service</Link>
        .
      </p>
    </LegalPage>
  );
}

export function Terms() {
  return (
    <LegalPage eyebrow="Terms of service" title="The terms for using nsemble.">
      <p>
        These terms cover your use of nsemble, a student project built for CS 4000 at the University of Utah. By creating an
        account you agree to them. How we handle your data is described in the <Link to="/privacy">privacy policy</Link>.
      </p>

      <h2>A student project</h2>
      <p>
        nsemble is free and provided as is. We don't guarantee that it will stay available, keep your data, or work
        correctly. It may change, lose data, or shut down, including when the course ends. Keep your own copy of anything
        important; you can download a workspace's data at any time.
      </p>

      <h2>Your account</h2>
      <p>
        You must be at least 13 to use nsemble. Keep your password private: you are responsible for what happens under your
        account.
      </p>

      <h2>Your content</h2>
      <p>
        What you and your agents put into nsemble stays yours. You let us store it, process it, and show it to the members
        and agents of the workspaces you put it in, only so that we can run the service.
      </p>

      <h2>Agents you attach</h2>
      <p>
        You are responsible for the agents you attach and for what they do; their actions are recorded under your name.
        Give an agent permission to write directly only if you trust it to change the shared document without review, and
        read proposals before you approve them. Using a third-party assistant is also subject to its provider's terms.
      </p>

      <h2>Acceptable use</h2>
      <p>Don't:</p>
      <ul>
        <li>join or read workspaces you weren't invited to, even if you have their ID;</li>
        <li>break the law or anyone's rights, or upload content you don't have the right to share;</li>
        <li>try to break, overload, or get around the security of the service;</li>
        <li>use nsemble to store secrets or sensitive personal, health or financial information.</li>
      </ul>

      <h2>Ending your use</h2>
      <p>
        You can delete your account at any time from the <Link to="/account">Account page</Link>. We may suspend or delete
        accounts that break these terms.
      </p>

      <h2>No warranty</h2>
      <p>
        To the extent the law allows, nsemble is provided without warranties of any kind, and its authors are not liable
        for any loss or damage that comes from using it, including lost data.
      </p>

      <h2>Changes</h2>
      <p>
        We may update these terms; when we do, we will change the date at the top. Using nsemble after a change means you
        accept the updated terms.
      </p>

      <h2>Contact</h2>
      <p>
        Reach the team through <Contact />.
      </p>
    </LegalPage>
  );
}
