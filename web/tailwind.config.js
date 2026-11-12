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
        // The wordmark: Outfit Bold is the closest match to the logo's lettering.
        brand: ["Outfit", "Inter", "ui-sans-serif", "system-ui", "sans-serif"],
        // The italic accent word in a headline.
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
          // CSS variables (rgb channels) so a light theme can override them in
          // index.css; dark values are the defaults on :root.
          bg: "rgb(var(--app-bg) / <alpha-value>)",
          surface: "rgb(var(--app-surface) / <alpha-value>)",
          raised: "rgb(var(--app-raised) / <alpha-value>)",
          text: "rgb(var(--app-text) / <alpha-value>)",
          muted: "rgb(var(--app-muted) / <alpha-value>)",
          faint: "rgb(var(--app-faint) / <alpha-value>)",
          accent: "rgb(var(--app-accent) / <alpha-value>)",
          "accent-strong": "rgb(var(--app-accent-strong) / <alpha-value>)",
          // Hairlines and hover tints: white on dark, ink on light. Always used
          // with a low alpha, e.g. border-app-line/10.
          line: "rgb(var(--app-line) / <alpha-value>)",
          danger: "rgb(var(--app-danger) / <alpha-value>)",
        },
        // The landing page palette: warm near-black and cream type by default,
        // cream paper and ink in light mode. CSS variables (rgb channels, set in
        // index.css) so the theme switch reaches it the same way as `app`.
        night: {
          bg: "rgb(var(--night-bg) / <alpha-value>)",
          surface: "rgb(var(--night-surface) / <alpha-value>)",
          raised: "rgb(var(--night-raised) / <alpha-value>)",
          text: "rgb(var(--night-text) / <alpha-value>)",
          muted: "rgb(var(--night-muted) / <alpha-value>)",
          faint: "rgb(var(--night-faint) / <alpha-value>)",
          // Hairlines and tints: white on dark, ink on light; always low alpha.
          line: "rgb(var(--night-line) / <alpha-value>)",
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
