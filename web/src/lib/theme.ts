import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark";

const KEY = "theme";
const root = document.documentElement;
const listeners = new Set<() => void>();
const read = (): Theme => (root.dataset.theme === "dark" ? "dark" : "light"); // first set in index.html

function show(theme: Theme) {
  root.dataset.theme = theme;
  listeners.forEach((listener) => listener());
}

function chosen(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null; // storage can be blocked
  }
}

// Follow the device until the person picks a theme.
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", (event) => {
  if (!chosen()) show(event.matches ? "dark" : "light");
});

export function pickTheme(theme: Theme) {
  try {
    localStorage.setItem(KEY, theme);
  } catch { /* the choice then lasts until the page is reloaded */ }
  show(theme);
}

export const useTheme = () =>
  useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, read);
