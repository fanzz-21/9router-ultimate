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
import {
  DEFAULT_VISUAL_THEME,
  VISUAL_THEMES,
  isForcedDark,
  normalizeVisualTheme,
  readStoredVisualTheme,
  visualThemeClass,
  writeStoredVisualTheme,
} from "@/lib/theme/visualTheme";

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
  /** The visual theme id (see src/lib/theme/visualTheme.js). A dark-only theme forces resolvedMode to dark. */
  visualTheme: DEFAULT_VISUAL_THEME,

  /** Called by ThemeProvider / shell; the palette is locked, the colour mode is read from storage. */
  setServerTheme: () => {
    const colorMode = typeof window === "undefined" ? "system" : readStoredColorMode(window.localStorage);
    set({ theme: THEME_ID, canChangeTheme: false, hydrated: true });
    const visualTheme = typeof window === "undefined" ? DEFAULT_VISUAL_THEME : readStoredVisualTheme(window.localStorage);
    // Seed the mode, then let setVisualTheme apply both: it re-resolves the mode against the theme, so the
    // page never renders the theme with a mode that has not been read yet.
    set({ colorMode });
    get().setVisualTheme(visualTheme, { persist: false });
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
    // A dark-only visual theme wins over the mode, but the stored mode stays as the user chose it.
    const resolvedMode = isForcedDark(get().visualTheme) ? "dark" : resolveColorMode(mode, systemPrefersDark());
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

  /**
   * Set the visual theme. Applies the html class, re-resolves the colour mode (a dark-only theme forces
   * dark; switching back restores the stored mode) and (by default) stores the choice.
   */
  setVisualTheme: (theme, { persist = true } = {}) => {
    const next = normalizeVisualTheme(theme);
    if (persist && typeof window !== "undefined") writeStoredVisualTheme(window.localStorage, next);
    if (typeof document !== "undefined" && document.documentElement) {
      const list = document.documentElement.classList;
      for (const t of VISUAL_THEMES) if (t.className) list.remove(t.className);
      const cls = visualThemeClass(next);
      if (cls) list.add(cls);
    }
    set({ visualTheme: next });
    get().setColorMode(get().colorMode, { persist: false });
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
