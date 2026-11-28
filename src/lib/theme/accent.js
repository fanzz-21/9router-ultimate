// Accent colour for the neobrutalism theme.
//
// The theme is one fixed system; light vs dark is one axis (see colorMode.js) and the accent colour is a
// second, independent one. The accent is the bright primary used for the active sidebar item, primary
// buttons and brand marks. Like the colour mode, it is a per-browser preference in localStorage: no admin
// right, no schema change, applied before first paint.
//
// Each accent is only a name here. The actual colours live in neobrutalism.css under `html.accent-<name>`
// (and the dark file tones them for the dark canvas). "coral" is the default and sets nothing, so a
// browser with no preference renders exactly as before.
//
// Pure helpers, no DOM access at import time, so they unit-test in plain Node.

export const ACCENT_STORAGE_KEY = "9r-accent";
// Coral is the original accent; "blue" is the default a fresh browser gets (no stored preference).
export const ORIGINAL_ACCENT = "coral";
export const DEFAULT_ACCENT = "blue";

// Order is the order shown in the menu. Labels are plain colour names. Swatch is the light-mode primary,
// only for the menu dot; the real colours are in CSS.
export const ACCENTS = [
  { id: "blue", label: "Blue", swatch: "#5294ff" },
  { id: "coral", label: "Coral", swatch: "#ff7657" },
  { id: "green", label: "Green", swatch: "#05e17a" },
  { id: "orange", label: "Orange", swatch: "#ff7a05" },
  { id: "red", label: "Red", swatch: "#ff6164" },
  { id: "yellow", label: "Yellow", swatch: "#facc00" },
  { id: "pink", label: "Pink", swatch: "#fc64ab" },
  { id: "violet", label: "Violet", swatch: "#a985ff" },
];

const ACCENT_IDS = ACCENTS.map((a) => a.id);

/** Normalise anything stored or typed into a valid accent. Unknown values mean the default. */
export function normalizeAccent(value) {
  return ACCENT_IDS.includes(value) ? value : DEFAULT_ACCENT;
}

/** The class that carries the accent on <html>. The default accent carries no class (it is the base theme). */
export function accentClass(accent) {
  const a = normalizeAccent(accent);
  return a === DEFAULT_ACCENT ? "" : `accent-${a}`;
}

export function readStoredAccent(storage) {
  try {
    return normalizeAccent(storage?.getItem(ACCENT_STORAGE_KEY));
  } catch {
    return DEFAULT_ACCENT;
  }
}

export function writeStoredAccent(storage, accent) {
  try {
    storage?.setItem(ACCENT_STORAGE_KEY, normalizeAccent(accent));
    return true;
  } catch {
    return false;
  }
}

/**
 * Inline script for <head>, run before first paint so the accent never flashes. Plain ES5, and a unit test
 * executes this exact string. It removes any stale accent-* class (mode switches never touch it) and adds
 * the current one; the default accent adds nothing.
 */
export const ACCENT_BOOT_SCRIPT = `(function(){var r=document.documentElement;var a="${DEFAULT_ACCENT}";try{a=localStorage.getItem("${ACCENT_STORAGE_KEY}")||"${DEFAULT_ACCENT}"}catch(e){}var ok=${JSON.stringify(ACCENT_IDS)};if(ok.indexOf(a)<0)a="${DEFAULT_ACCENT}";for(var i=0;i<r.classList.length;i++){var c=r.classList[i];if(c.indexOf("accent-")===0){r.classList.remove(c);i--}}if(a!=="${DEFAULT_ACCENT}")r.classList.add("accent-"+a);})();`;
