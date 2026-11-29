import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import vm from "node:vm";
import {
  DEFAULT_VISUAL_THEME,
  THEME_STORAGE_KEY,
  VISUAL_THEMES,
  VISUAL_THEME_BOOT_SCRIPT,
  isForcedDark,
  normalizeVisualTheme,
  readStoredVisualTheme,
  visualThemeClass,
  writeStoredVisualTheme,
} from "../../src/lib/theme/visualTheme.js";
import { COLOR_MODE_BOOT_SCRIPT } from "../../src/lib/theme/colorMode.js";
import { ACCENT_BOOT_SCRIPT } from "../../src/lib/theme/accent.js";

describe("visual theme helpers", () => {
  it("lists neobrutalism (default) and unicorn", () => {
    expect(VISUAL_THEMES.map((t) => t.id)).toEqual(["neobrutalism", "unicorn"]);
    expect(DEFAULT_VISUAL_THEME).toBe("neobrutalism");
    expect(THEME_STORAGE_KEY).toBe("9r-theme");
  });

  it("normalises unknown values to the default", () => {
    for (const bad of ["", "teal", null, undefined, 5, {}, "UNICORN", "Unicorn "]) {
      expect(normalizeVisualTheme(bad)).toBe(DEFAULT_VISUAL_THEME);
    }
    for (const t of VISUAL_THEMES) expect(normalizeVisualTheme(t.id)).toBe(t.id);
  });

  it("maps a theme to its html class; the default carries none", () => {
    expect(visualThemeClass("neobrutalism")).toBe("");
    expect(visualThemeClass("unicorn")).toBe("theme-unicorn");
    expect(visualThemeClass("nonsense")).toBe("");
  });

  it("only unicorn forces dark", () => {
    expect(isForcedDark("unicorn")).toBe(true);
    expect(isForcedDark("neobrutalism")).toBe(false);
    expect(isForcedDark("nonsense")).toBe(false);
  });

  it("reads and writes storage, and survives throwing or missing storage", () => {
    const store = {};
    const s = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
    expect(readStoredVisualTheme(s)).toBe("neobrutalism");
    expect(writeStoredVisualTheme(s, "unicorn")).toBe(true);
    expect(store["9r-theme"]).toBe("unicorn");
    expect(readStoredVisualTheme(s)).toBe("unicorn");
    expect(writeStoredVisualTheme(s, "garbage")).toBe(true);
    expect(readStoredVisualTheme(s)).toBe("neobrutalism");
    const bad = { getItem: () => { throw new Error("x"); }, setItem: () => { throw new Error("x"); } };
    expect(readStoredVisualTheme(bad)).toBe("neobrutalism");
    expect(writeStoredVisualTheme(bad, "unicorn")).toBe(false);
    expect(readStoredVisualTheme(undefined)).toBe("neobrutalism");
    expect(writeStoredVisualTheme(undefined, "unicorn")).toBe(true);
  });
});

/** Run boot scripts (in layout order) against a fake <html> and a fake storage. */
function boot(stored = {}, { scripts = [COLOR_MODE_BOOT_SCRIPT, ACCENT_BOOT_SCRIPT, VISUAL_THEME_BOOT_SCRIPT], existing = [], storageThrows = false, systemDark = false } = {}) {
  const classes = new Set(existing);
  const classList = {
    get length() { return classes.size; },
    item: (i) => [...classes][i],
    add: (...cs) => cs.forEach((c) => classes.add(c)),
    remove: (...cs) => cs.forEach((c) => classes.delete(c)),
    toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)),
  };
  const proxied = new Proxy(classList, { get(t, p) { if (typeof p === "string" && /^\d+$/.test(p)) return [...classes][Number(p)]; return t[p]; } });
  const html = { classList: proxied, style: {} };
  const sandbox = {
    document: { documentElement: html },
    window: { matchMedia: () => ({ matches: systemDark }) },
    localStorage: { getItem: (k) => { if (storageThrows) throw new Error("blocked"); return k in stored ? stored[k] : null; } },
  };
  for (const s of scripts) vm.runInNewContext(s, sandbox);
  return { classes: [...classes].sort(), colorScheme: html.style.colorScheme };
}

describe("visual theme boot script (before first paint)", () => {
  it("a fresh browser gets exactly the classes it got before this feature", () => {
    const before = boot({}, { scripts: [COLOR_MODE_BOOT_SCRIPT, ACCENT_BOOT_SCRIPT] });
    const after = boot({});
    expect(after).toEqual(before);
    expect(after.classes).toEqual(["neobrutalism"]);
    expect(after.colorScheme).toBe("light");
  });

  it("the default theme changes nothing, including a stored dark mode", () => {
    for (const stored of [{ "9r-theme": "neobrutalism" }, { "9r-theme": "neobrutalism", "9r-color-mode": "dark" }, { "9r-color-mode": "light" }]) {
      const before = boot(stored, { scripts: [COLOR_MODE_BOOT_SCRIPT, ACCENT_BOOT_SCRIPT] });
      expect(boot(stored)).toEqual(before);
    }
  });

  it("stored unicorn yields neobrutalism theme-unicorn dark from the scripts alone", () => {
    const out = boot({ "9r-theme": "unicorn" });
    expect(out.classes).toEqual(["dark", "neobrutalism", "theme-unicorn"]);
    expect(out.colorScheme).toBe("dark");
  });

  it("unicorn forces dark even when the stored colour mode is light", () => {
    const out = boot({ "9r-theme": "unicorn", "9r-color-mode": "light" });
    expect(out.classes).toContain("dark");
    expect(out.colorScheme).toBe("dark");
  });

  it("unicorn forces dark when the colour mode is system and the OS is light", () => {
    const out = boot({ "9r-theme": "unicorn", "9r-color-mode": "system" }, { systemDark: false });
    expect(out.classes).toContain("dark");
    expect(out.colorScheme).toBe("dark");
  });

  it("an invalid stored value falls back to the default theme", () => {
    for (const bad of ["teal", "UNICORN", "", "constructor", "__proto__"]) {
      const out = boot({ "9r-theme": bad });
      expect(out.classes, bad).toEqual(["neobrutalism"]);
    }
  });

  it("removes a stale theme-* class and never stacks two", () => {
    expect(boot({ "9r-theme": "neobrutalism" }, { existing: ["theme-unicorn", "theme-old"] }).classes).toEqual(["neobrutalism"]);
    const out = boot({ "9r-theme": "unicorn" }, { existing: ["theme-old"] });
    expect(out.classes.filter((c) => c.startsWith("theme-"))).toEqual(["theme-unicorn"]);
  });

  it("is idempotent when run twice", () => {
    const once = boot({ "9r-theme": "unicorn" });
    const twice = boot({ "9r-theme": "unicorn" }, { scripts: [COLOR_MODE_BOOT_SCRIPT, ACCENT_BOOT_SCRIPT, VISUAL_THEME_BOOT_SCRIPT, VISUAL_THEME_BOOT_SCRIPT] });
    expect(twice).toEqual(once);
  });

  it("leaves accent classes alone and does not throw when storage is blocked", () => {
    expect(boot({ "9r-theme": "unicorn", "9r-accent": "pink" }).classes).toContain("accent-pink");
    expect(() => boot({}, { storageThrows: true })).not.toThrow();
    expect(boot({}, { storageThrows: true }).classes).toEqual(["neobrutalism"]);
  });
});

describe("visual theme in the store", () => {
  let classes;
  let mem;
  let store;

  function stubDom({ systemDark = false } = {}) {
    classes = new Set(["neobrutalism"]);
    mem = {};
    const classList = {
      add: (...cs) => cs.forEach((c) => classes.add(c)),
      remove: (...cs) => cs.forEach((c) => classes.delete(c)),
      toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)),
      contains: (c) => classes.has(c),
    };
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("matchMedia", () => ({ matches: systemDark }));
    vi.stubGlobal("document", { documentElement: { classList, style: {} } });
    vi.stubGlobal("localStorage", {
      getItem: (k) => (k in mem ? mem[k] : null),
      setItem: (k, v) => { mem[k] = String(v); },
      removeItem: (k) => { delete mem[k]; },
    });
  }

  beforeEach(async () => {
    vi.resetModules();
    stubDom();
    store = (await import("../../src/store/themeStore.js")).default;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("starts on the default theme", () => {
    expect(store.getState().visualTheme).toBe("neobrutalism");
  });

  it("setVisualTheme('unicorn') persists, adds the class and forces dark", () => {
    store.getState().setColorMode("light");
    expect(classes.has("dark")).toBe(false);

    store.getState().setVisualTheme("unicorn");
    expect(mem["9r-theme"]).toBe("unicorn");
    expect(classes.has("theme-unicorn")).toBe(true);
    expect(classes.has("neobrutalism")).toBe(true);
    expect(classes.has("dark")).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe("dark");
    expect(store.getState().resolvedMode).toBe("dark");
    // The stored mode is untouched.
    expect(mem["9r-color-mode"]).toBe("light");
    expect(store.getState().colorMode).toBe("light");
  });

  it("switching back removes the class and restores the stored light mode", () => {
    store.getState().setColorMode("light");
    store.getState().setVisualTheme("unicorn");
    store.getState().setVisualTheme("neobrutalism");
    expect(mem["9r-theme"]).toBe("neobrutalism");
    expect(classes.has("theme-unicorn")).toBe(false);
    expect(classes.has("dark")).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe("light");
    expect(store.getState().resolvedMode).toBe("light");
    expect(mem["9r-color-mode"]).toBe("light");
  });

  it("switching back keeps a stored dark mode dark", () => {
    store.getState().setColorMode("dark");
    store.getState().setVisualTheme("unicorn");
    store.getState().setVisualTheme("neobrutalism");
    expect(classes.has("dark")).toBe(true);
  });

  it("an unknown id falls back to the default theme", () => {
    store.getState().setVisualTheme("unicorn");
    store.getState().setVisualTheme("bogus");
    expect(store.getState().visualTheme).toBe("neobrutalism");
    expect(classes.has("theme-unicorn")).toBe(false);
    expect(mem["9r-theme"]).toBe("neobrutalism");
  });

  it("setServerTheme restores a stored unicorn, forced dark, without touching the stored mode or accent", () => {
    mem["9r-theme"] = "unicorn";
    mem["9r-color-mode"] = "light";
    mem["9r-accent"] = "pink";
    classes.clear();
    store.getState().setServerTheme();
    expect(store.getState().visualTheme).toBe("unicorn");
    expect(classes.has("theme-unicorn")).toBe(true);
    expect(classes.has("dark")).toBe(true);
    expect(classes.has("accent-pink")).toBe(true);
    expect(store.getState().colorMode).toBe("light");
    expect(mem["9r-color-mode"]).toBe("light");
    expect(mem["9r-accent"]).toBe("pink");
  });

  it("setServerTheme on an invalid or empty store stays on the default theme", () => {
    mem["9r-theme"] = "garbage";
    store.getState().setServerTheme();
    expect(store.getState().visualTheme).toBe("neobrutalism");
    expect(classes.has("theme-unicorn")).toBe(false);
    expect(classes.has("dark")).toBe(false);
  });

  it("a system-mode change event keeps unicorn dark", () => {
    store.getState().setVisualTheme("unicorn");
    store.getState().setColorMode("system", { persist: false });
    expect(classes.has("dark")).toBe(true);
    expect(store.getState().resolvedMode).toBe("dark");
  });
});
