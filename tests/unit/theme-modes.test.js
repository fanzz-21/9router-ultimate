/**
 * The entire UI is locked to ONE palette: the neobrutalism design system.
 * Only the colour mode varies (light / dark / follow the system) and it is a per-browser
 * preference; the legacy "glass" and "brutalist" markers are always removed and the palette
 * can never be switched to anything else.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

let classes;
let store;

function stubDom() {
  classes = new Set();
  const classList = {
    add: (...cs) => cs.forEach((c) => classes.add(c)),
    remove: (...cs) => cs.forEach((c) => classes.delete(c)),
    toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)),
    contains: (c) => classes.has(c),
    has: (c) => classes.has(c),
  };
  const mem = {};
  vi.stubGlobal("window", globalThis);
  // a real <html> element always has a style object; applyTheme sets style.colorScheme on it
  vi.stubGlobal("document", { documentElement: { classList, style: {} } });
  vi.stubGlobal("localStorage", {
    getItem: (k) => (k in mem ? mem[k] : null),
    setItem: (k, v) => { mem[k] = String(v); },
    removeItem: (k) => { delete mem[k]; },
  });
}

describe("theme mode contract", () => {
  beforeEach(async () => {
    vi.resetModules();
    stubDom();
    const mod = await import("../../src/store/themeStore.js");
    store = mod.default;
    globalThis.__THEME_IDS__ = mod.THEME_IDS;
    globalThis.__applyTheme__ = mod.applyTheme;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("only knows Neobrutalism as the active theme ID", () => {
    expect(globalThis.__THEME_IDS__).toEqual(["neobrutalism"]);
  });

  it("applies neobrutalism and removes the legacy glass/brutalist markers", () => {
    classes.add("glass");
    classes.add("brutalist");
    globalThis.__applyTheme__();
    expect(classes.has("neobrutalism")).toBe(true);
    expect(classes.has("brutalist")).toBe(false);
    expect(classes.has("glass")).toBe(false);
  });

  it("renders light by default and dark only when the resolved mode says so", () => {
    classes.add("dark");
    globalThis.__applyTheme__();
    expect(classes.has("dark")).toBe(false);
    globalThis.__applyTheme__("neobrutalism", "dark");
    expect(classes.has("dark")).toBe(true);
    expect(classes.has("neobrutalism")).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe("dark");
    globalThis.__applyTheme__("neobrutalism", "light");
    expect(classes.has("dark")).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe("light");
  });

  it("locks theme strictly to neobrutalism on setTheme", async () => {
    const setTheme = store.getState().setTheme;

    await setTheme("dark");
    expect(store.getState().theme).toBe("neobrutalism");
    expect(classes.has("neobrutalism")).toBe(true);
    expect(classes.has("glass")).toBe(false);

    await setTheme("glass");
    expect(store.getState().theme).toBe("neobrutalism");
    expect(classes.has("neobrutalism")).toBe(true);
    expect(classes.has("glass")).toBe(false);
  });

  it("setTheme does not change the colour mode: a palette id is not a mode", async () => {
    store.getState().setColorMode("light", { persist: false });
    await store.getState().setTheme("dark");
    expect(store.getState().colorMode).toBe("light");
    expect(classes.has("dark")).toBe(false);
  });

  it("toggleTheme cycles the colour mode but never changes the locked palette", () => {
    const { toggleTheme, setColorMode } = store.getState();
    setColorMode("light", { persist: false });
    expect(store.getState().theme).toBe("neobrutalism");

    expect(toggleTheme()).toBe("dark");
    expect(store.getState().theme).toBe("neobrutalism");
    expect(classes.has("dark")).toBe(true);
    expect(classes.has("neobrutalism")).toBe(true);

    expect(toggleTheme()).toBe("system");
    expect(store.getState().theme).toBe("neobrutalism");

    expect(toggleTheme()).toBe("light");
    expect(classes.has("dark")).toBe(false);
    expect(classes.has("neobrutalism")).toBe(true);
    expect(classes.has("glass")).toBe(false);
  });

  it("persists the chosen colour mode and restores it through setServerTheme", () => {
    store.getState().setColorMode("dark");
    expect(localStorage.getItem("9r-color-mode")).toBe("dark");

    classes.clear();
    store.getState().setServerTheme();
    expect(store.getState().colorMode).toBe("dark");
    expect(classes.has("dark")).toBe(true);
    expect(classes.has("neobrutalism")).toBe(true);
  });

  it("setServerTheme ensures neobrutalism is active and ignores any server-supplied palette", () => {
    classes.clear();
    store.getState().setServerTheme("glass");

    expect(store.getState().theme).toBe("neobrutalism");
    expect(classes.has("neobrutalism")).toBe(true);
    expect(classes.has("glass")).toBe(false);
  });

  it("with nothing stored and a light OS, setServerTheme renders light", () => {
    classes.clear();
    store.getState().setServerTheme();
    expect(classes.has("dark")).toBe(false);
    // Nothing stored means the fresh-browser default, which is "light", not "follow the system".
    expect(store.getState().colorMode).toBe("light");
  });
});
