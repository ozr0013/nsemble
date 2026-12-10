/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      // Tailwind's own sizes, unless the app sets the variables: index.css makes
      // them a little larger where corners are drawn as squircles, which read
      // smaller than circular corners of the same radius.
      borderRadius: {
        sm: "var(--radius-sm, 0.125rem)",
        DEFAULT: "var(--radius, 0.25rem)",
        md: "var(--radius-md, 0.375rem)",
        lg: "var(--radius-lg, 0.5rem)",
        xl: "var(--radius-xl, 0.75rem)",
      },
      fontFamily: {
        sans: ["'IBM Plex Sans'", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["'IBM Plex Mono'", "ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
        // Landing-page display face: tight, geometric, set large.
        display: ["Inter", "'IBM Plex Sans'", "ui-sans-serif", "system-ui", "sans-serif"],
        // The wordmark: Outfit Bold is the closest match to the logo's lettering.
        brand: ["Outfit", "Inter", "ui-sans-serif", "system-ui", "sans-serif"],
        // The italic accent word in the landing headline.
        accent: ["'Instrument Serif'", "'New York'", "ui-serif", "Georgia", "serif"],
      },
      colors: {
        landing: {
          bg: "#f2f0e6",
          surface: "#ffffff",
          ink: "#17170f",
          ink2: "#57544a",
          ink3: "#8d8a7c",
          line: "#17170f",
          accent: "#f84623",
          "accent-deep": "#c7341a",
          "accent-soft": "#fde5dd",
          "accent-light": "#ff6b47",
          dark: "#111108",
        },
        // The app (workspace, home, sign-in, desktop shell): the landing page's
        // cream type and frosted panels on a neutral ground, with the logo's orange
        // as the one accent for "live" and "approved". Pending stays amber.
        app: {
          bg: "#0e0e10",
          surface: "#161618",
          raised: "#202023",
          text: "#f3f1ea",
          muted: "#a9a69e",
          faint: "#75726b",
          accent: "#ff6b47",
          "accent-strong": "#f84623",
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
