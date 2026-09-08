/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "sans-serif"],
        serif: ["'Instrument Serif'", "Georgia", "serif"],
        mono: ["'DM Mono'", "ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
      colors: {
        landing: {
          bg: "#e9e7de",
          surface: "#ffffff",
          ink: "#0b0f1a",
          ink2: "#68655c",
          ink3: "#9c988c",
          accent: "#ef4d23",
          "accent-soft": "#fce9e0",
          peach: "#f6c6a8",
          "peach-deep": "#ee9d76",
          dark: "#0b0d10",
        },
      },
      fontSize: {
        display: ["clamp(3rem, 6.4vw, 5.75rem)", { lineHeight: "1.02", letterSpacing: "-0.01em" }],
        h2: ["clamp(2rem, 4vw, 3.25rem)", { lineHeight: "1.06", letterSpacing: "-0.01em" }],
      },
    },
  },
  plugins: [],
};
