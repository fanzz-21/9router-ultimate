"use client";

import { create } from "zustand";
import {
  nextColorMode,
  readStoredColorMode,
  resolveColorMode,
  writeStoredColorMode,
} from "@/lib/theme/colorMode";
import {
  DEFAULT_ACCENT,
  normalizeAccent,
  readStoredAccent,
  writeStoredAccent,
} from "@/lib/theme/accent";

// One palette (neobrutalism) is locked site-wide; only light / dark / system varies, and that
// is a per-browser preference kept in localStorage (see src/lib/theme/colorMode.js).
const THEME_ID = "neobrutalism";
export const THEME_IDS = [THEME_ID];

function systemPrefersDark() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

const useThemeStore = create((set, get) => ({
  theme: THEME_ID,
  canChangeTheme: false,
  hydrated: true,
  /** "light" | "dark" | "system": what the user chose. */
  colorMode: "system",
  /** "light" | "dark": what is actually rendered. */
  resolvedMode: "light",
  /** The accent colour id (see src/lib/theme/accent.js). */
  accent: DEFAULT_ACCENT,

  /** Called by ThemeProvider / shell; the palette is locked, the colour mode is read from storage. */
  setServerTheme: () => {
    const colorMode = typeof window === "undefined" ? "system" : readStoredColorMode(window.localStorage);
    set({ theme: THEME_ID, canChangeTheme: false, hydrated: true });
    get().setColorMode(colorMode, { persist: false });
    const accent = typeof window === "undefined" ? DEFAULT_ACCENT : readStoredAccent(window.localStorage);
    get().setAccent(accent, { persist: false });
  },

  /** The palette is fixed. Kept so existing callers keep working. */
  setTheme: async () => {
    set({ theme: THEME_ID });
    applyTheme(THEME_ID, get().resolvedMode);
    return true;
  },

  setColorMode: (mode, { persist = true } = {}) => {
    if (persist && typeof window !== "undefined") writeStoredColorMode(window.localStorage, mode);
    const resolvedMode = resolveColorMode(mode, systemPrefersDark());
    set({ colorMode: mode, resolvedMode });
    applyTheme(THEME_ID, resolvedMode);
    return resolvedMode;
  },

  /** Set the accent colour. Applies the html class and (by default) stores the choice. */
  setAccent: (accent, { persist = true } = {}) => {
    const next = normalizeAccent(accent);
    if (persist && typeof window !== "undefined") writeStoredAccent(window.localStorage, next);
    if (typeof document !== "undefined" && document.documentElement) {
      const list = document.documentElement.classList;
      // Collect first (removing while iterating a live DOMTokenList skips entries), and read by index so
      // a minimal classList mock without a Symbol.iterator still works.
      const stale = [];
      for (let i = 0; i < list.length; i++) { const c = list.item ? list.item(i) : list[i]; if (c && c.indexOf("accent-") === 0) stale.push(c); }
      for (const c of stale) list.remove(c);
      if (next !== DEFAULT_ACCENT) list.add(`accent-${next}`);
    }
    set({ accent: next });
    return next;
  },

  /** light -> dark -> system -> light */
  toggleTheme: () => {
    const next = nextColorMode(get().colorMode);
    get().setColorMode(next);
    return next;
  },
}));

export function applyTheme(_theme = THEME_ID, resolvedMode = "light") {
  if (typeof window === "undefined") return;
  const root = document.documentElement;
  root.classList.remove("glass", "brutalist");
  root.classList.add(THEME_ID);
  const dark = resolvedMode === "dark";
  root.classList.toggle("dark", dark);
  root.style.colorScheme = dark ? "dark" : "light";
}

export default useThemeStore;
