"use client";

import { create } from "zustand";
import {
  nextColorMode,
  readStoredColorMode,
  resolveColorMode,
  writeStoredColorMode,
} from "@/lib/theme/colorMode";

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

  /** Called by ThemeProvider / shell; the palette is locked, the colour mode is read from storage. */
  setServerTheme: () => {
    const colorMode = typeof window === "undefined" ? "system" : readStoredColorMode(window.localStorage);
    set({ theme: THEME_ID, canChangeTheme: false, hydrated: true });
    get().setColorMode(colorMode, { persist: false });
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
