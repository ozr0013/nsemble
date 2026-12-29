import { Link } from "react-router-dom";

/** Where mac.yml puts signed builds. GitHub sends /latest/ to the newest published release. */
export const MAC_DOWNLOAD_URL = "https://github.com/ozr0013/nsemble/releases/latest/download/nsemble.dmg";

const FEATURES = [
  ["Models on your Mac", "Run an agent with Apple Intelligence, or with your own Core AI model. No API key, and nothing sent to a model provider."],
  ["Decide from anywhere", "See what's waiting in the menu bar and in notifications. Short changes can be approved there; longer ones open for a full read."],
  ["Part of macOS", "Find workspaces in Spotlight, ask Siri to catch you up, and build nsemble into your shortcuts."],
];

/** The Mac app's download page. */
export default function Download() {
  return (
    <div className="scroll min-h-0 flex-1 overflow-y-auto px-6 pb-16 pt-[8vh]">
      <div className="mx-auto w-full max-w-2xl">
        <h1 className="text-[clamp(2.2rem,4.4vw,3.6rem)] font-semibold leading-[1] tracking-[-0.035em]">nsemble for Mac</h1>
        <p className="mt-4 max-w-lg text-[15px] leading-relaxed text-app-muted">
          Your team's workspace as a native app, with agents that can run entirely on your own machine.
        </p>
        <a href={MAC_DOWNLOAD_URL} className="btn-accent mt-6 inline-flex h-12 items-center rounded-full px-6 text-[15px] font-medium text-white">
          Download for Mac
        </a>
        <p className="mt-3 text-[13px] text-app-muted">Needs macOS 27 or later on a Mac with Apple silicon.</p>

        <dl className="panel mt-10 grid gap-6 p-6 sm:p-8">
          {FEATURES.map(([title, body]) => (
            <div key={title}>
              <dt className="text-[15px] font-medium text-app-text">{title}</dt>
              <dd className="mt-1 text-[14px] leading-relaxed text-app-muted">{body}</dd>
            </div>
          ))}
        </dl>

        <h2 className="mt-10 text-[17px] font-semibold">Install it</h2>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-[14px] leading-relaxed text-app-muted">
          <li>Open nsemble.dmg from your Downloads folder.</li>
          <li>Drag nsemble onto the Applications folder.</li>
          <li>Open nsemble from Applications and sign in with your nsemble account.</li>
        </ol>
        <p className="mt-6 text-[13px] text-app-muted">
          On another computer? <Link to="/" className="btn-link">Use nsemble in your browser</Link>.
        </p>
      </div>
    </div>
  );
}
