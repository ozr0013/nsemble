import { useEffect, useState } from "react";

export type Theme = "dark" | "light";

const KEY = "nsemble.theme";

/**
 * Light/dark theme, applied as <html data-theme> and kept in localStorage.
 * index.html sets the attribute before first paint so light mode doesn't
 * flash dark; this hook only owns changes after that.
 */
export function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      return localStorage.getItem(KEY) === "light" ? "light" : "dark";
    } catch {
      return "dark";
    }
  });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem(KEY, theme);
    } catch {
      /* storage unavailable */
    }
  }, [theme]);
  return [theme, () => setTheme((t) => (t === "dark" ? "light" : "dark"))];
}
