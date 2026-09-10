/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["'IBM Plex Sans'", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["'IBM Plex Mono'", "ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
        pixel: ["'Press Start 2P'", "'IBM Plex Mono'", "monospace"],
      },
      colors: {
        landing: {
          bg: "#f2f0e6",
          surface: "#ffffff",
          ink: "#17170f",
          ink2: "#57544a",
          ink3: "#8d8a7c",
          line: "#17170f",
          accent: "#eef22a",
          "accent-deep": "#c7cb1a",
          dark: "#111108",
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
