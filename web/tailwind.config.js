/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["'IBM Plex Sans'", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["'IBM Plex Mono'", "ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
        // Landing-page display face: tight, geometric, set large.
        display: ["Inter", "'IBM Plex Sans'", "ui-sans-serif", "system-ui", "sans-serif"],
      },
      colors: {
        landing: {
          bg: "#f2f0e6",
          surface: "#ffffff",
          ink: "#17170f",
          ink2: "#57544a",
          ink3: "#8d8a7c",
          line: "#17170f",
          accent: "#1f5a38",
          "accent-deep": "#163f28",
          "accent-soft": "#e6efe8",
          "accent-light": "#5aa87c",
          dark: "#111108",
        },
        // The app (workspace, home, sign-in, desktop shell): the landing page's
        // cream type and frosted panels on a neutral ground, with one cool
        // accent for "live" and "approved". Pending stays amber, rejected red.
        app: {
          bg: "#0e0e10",
          surface: "#161618",
          raised: "#202023",
          text: "#f3f1ea",
          muted: "#a9a69e",
          faint: "#75726b",
          accent: "#8b93ff",
          "accent-strong": "#6b74f5",
        },
        // Dark palette for the landing page: warm near-black, cream type.
        night: {
          bg: "#121412",
          surface: "#1a1d1a",
          raised: "#222622",
          text: "#f3f1ea",
          muted: "#a3a79f",
          faint: "#6f746d",
        },
      },
      fontSize: {
        display: ["clamp(2.5rem, 4.6vw, 4.1rem)", { lineHeight: "1.06", letterSpacing: "-0.015em" }],
        h2: ["clamp(1.9rem, 3.4vw, 2.9rem)", { lineHeight: "1.08", letterSpacing: "-0.01em" }],
      },
      backgroundImage: {
        dotted: "radial-gradient(currentColor 1px, transparent 0)",
      },
      backgroundSize: {
        dotted: "18px 18px",
      },
    },
  },
  plugins: [],
};
