/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["'JetBrains Mono'", "ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
      colors: {
        landing: {
          bg: "#f8f7f2",
          surface: "#ffffff",
          surface2: "#efece1",
          line: "#e6e1d2",
          line2: "#d7d0ba",
          ink: "#18160f",
          ink2: "#66604e",
          ink3: "#9a927a",
          accent: "#3f3aed",
          "accent-soft": "#edecfd",
          dark: "#0e0d09",
          "dark-line": "rgba(255,255,255,0.1)",
        },
      },
      fontSize: {
        display: ["clamp(2.75rem, 5vw, 4.25rem)", { lineHeight: "1.04", letterSpacing: "-0.02em" }],
        h2: ["clamp(1.85rem, 3.2vw, 2.6rem)", { lineHeight: "1.12", letterSpacing: "-0.01em" }],
      },
    },
  },
  plugins: [],
};
