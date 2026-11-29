// Visual theme (the overall look) for the dashboard.
//
// Colour mode (colorMode.js) and accent (accent.js) are two axes inside one look. This is a third axis:
// which look. "neobrutalism" is the default and sets nothing, so a browser with no preference renders
// exactly as before. "unicorn" is a dark-only look: selecting it forces the dark mode and hides the colour
// mode toggle and the accent swatches. The stored 9r-color-mode and 9r-accent values are never touched, so
// going back to the default look restores the user's earlier light / dark / system and accent choices.
//
// Like the other two, it is a per-browser preference in localStorage, applied before first paint. The
// `neobrutalism` class stays on <html> in every theme (the token rules in neobrutalism.css depend on it);
// a visual theme only adds a `theme-<id>` class on top. Colours live in CSS under `html.theme-<id>`.
//
// Pure helpers, no DOM access at import time, so they unit-test in plain Node.

export const THEME_STORAGE_KEY = "9r-theme";
export const DEFAULT_VISUAL_THEME = "neobrutalism";

// Order is the order shown in the menu. `className` is what the theme adds to <html> (the default adds none).
// `forcesDark` themes render dark whatever the colour mode says.
export const VISUAL_THEMES = [
  { id: "neobrutalism", label: "Neobrutalism", className: "", forcesDark: false },
  { id: "unicorn", label: "Unicorn", className: "theme-unicorn", forcesDark: true },
];

const VISUAL_THEME_IDS = VISUAL_THEMES.map((t) => t.id);

/** Normalise anything stored or typed into a valid theme id. Unknown values mean the default. */
export function normalizeVisualTheme(value) {
  return VISUAL_THEME_IDS.includes(value) ? value : DEFAULT_VISUAL_THEME;
}

/** The class that carries the theme on <html>. The default theme carries no class. */
export function visualThemeClass(theme) {
  return VISUAL_THEMES.find((t) => t.id === normalizeVisualTheme(theme)).className;
}

/** True when the theme renders dark regardless of the stored colour mode. */
export function isForcedDark(theme) {
  return VISUAL_THEMES.find((t) => t.id === normalizeVisualTheme(theme)).forcesDark;
}

export function readStoredVisualTheme(storage) {
  try {
    return normalizeVisualTheme(storage?.getItem(THEME_STORAGE_KEY));
  } catch {
    return DEFAULT_VISUAL_THEME;
  }
}

export function writeStoredVisualTheme(storage, theme) {
  try {
    storage?.setItem(THEME_STORAGE_KEY, normalizeVisualTheme(theme));
    return true;
  } catch {
    return false;
  }
}

const BOOT_TABLE = JSON.stringify(
  Object.fromEntries(VISUAL_THEMES.map((t) => [t.id, { c: t.className, d: t.forcesDark }]))
);

/**
 * Inline script for <head>, run after the colour-mode and accent scripts and before first paint. Plain ES5,
 * and a unit test executes this exact string. It removes any stale theme-* class, adds the stored theme's
 * class, and for a dark-only theme also adds `dark` and sets colorScheme, so a stored light mode never
 * flashes. For the default theme it changes nothing.
 */
export const VISUAL_THEME_BOOT_SCRIPT = `(function(){var r=document.documentElement;var t="${DEFAULT_VISUAL_THEME}";try{t=localStorage.getItem("${THEME_STORAGE_KEY}")||"${DEFAULT_VISUAL_THEME}"}catch(e){}var T=${BOOT_TABLE};if(!Object.prototype.hasOwnProperty.call(T,t))t="${DEFAULT_VISUAL_THEME}";for(var i=0;i<r.classList.length;i++){var c=r.classList[i];if(c.indexOf("theme-")===0){r.classList.remove(c);i--}}if(T[t].c)r.classList.add(T[t].c);if(T[t].d){r.classList.add("dark");r.style.colorScheme="dark"}})();`;
