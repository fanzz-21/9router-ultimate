// Colour mode (light / dark / follow the system) for the neobrutalism theme.
//
// The palette is one fixed system (neobrutalism); only light vs dark varies. The choice is a
// per-browser preference, so it lives in localStorage rather than in server settings: it needs
// no admin right, no schema change, and it applies before first paint.
//
// Pure helpers, no DOM access at import time, so they can be unit-tested in plain Node.

export const COLOR_MODE_STORAGE_KEY = "9r-color-mode";
export const COLOR_MODES = ["system", "light", "dark"];

/** Normalise anything stored or typed into a valid mode. Unknown or unset values mean "light"
 * (the default a fresh browser gets). "system" is still honoured when the user picks it. */
export function normalizeColorMode(value) {
  return COLOR_MODES.includes(value) ? value : "light";
}

/**
 * The mode that is actually rendered. `system` follows the OS preference.
 * @param {string} mode stored preference
 * @param {boolean} systemPrefersDark result of matchMedia("(prefers-color-scheme: dark)").matches
 * @returns {"light" | "dark"}
 */
export function resolveColorMode(mode, systemPrefersDark) {
  const normalized = normalizeColorMode(mode);
  if (normalized === "dark") return "dark";
  if (normalized === "light") return "light";
  return systemPrefersDark ? "dark" : "light";
}

/** Next mode when the user presses the toggle: light -> dark -> system -> light. */
export function nextColorMode(mode) {
  const normalized = normalizeColorMode(mode);
  return COLOR_MODES[(COLOR_MODES.indexOf(normalized) + 1) % COLOR_MODES.length];
}

/** Label and icon for the menu item, describing what pressing it does next. */
export function describeColorMode(mode) {
  switch (normalizeColorMode(mode)) {
    case "light":
      return { label: "Dark mode", icon: "dark_mode", hint: "Light" };
    case "dark":
      return { label: "Match system theme", icon: "brightness_auto", hint: "Dark" };
    default:
      return { label: "Light mode", icon: "light_mode", hint: "System" };
  }
}

/** Read the stored preference. Storage can throw (private mode, blocked cookies): treat as unset. */
export function readStoredColorMode(storage) {
  try {
    return normalizeColorMode(storage?.getItem(COLOR_MODE_STORAGE_KEY));
  } catch {
    return "light";
  }
}

export function writeStoredColorMode(storage, mode) {
  try {
    storage?.setItem(COLOR_MODE_STORAGE_KEY, normalizeColorMode(mode));
    return true;
  } catch {
    return false;
  }
}

/**
 * Inline script for <head>. It must run before first paint, otherwise a dark-mode user sees a
 * flash of the light theme on every load. It is plain ES5 on purpose and mirrors
 * resolveColorMode(); a unit test executes this exact string against both implementations.
 */
export const COLOR_MODE_BOOT_SCRIPT = `(function(){var r=document.documentElement;var m="light";try{m=localStorage.getItem("${COLOR_MODE_STORAGE_KEY}")||"light"}catch(e){}var d=m==="dark"||(m==="system"&&window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches);r.classList.remove("glass","brutalist");r.classList.add("neobrutalism");r.classList.toggle("dark",d);r.style.colorScheme=d?"dark":"light";})();`;
