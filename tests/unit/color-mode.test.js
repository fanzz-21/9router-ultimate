import { describe, it, expect } from "vitest";
import vm from "node:vm";
import {
  COLOR_MODE_BOOT_SCRIPT,
  COLOR_MODE_STORAGE_KEY,
  COLOR_MODES,
  describeColorMode,
  nextColorMode,
  normalizeColorMode,
  readStoredColorMode,
  resolveColorMode,
  writeStoredColorMode,
} from "../../src/lib/theme/colorMode.js";

describe("colour mode helpers", () => {
  it("normalises unknown or unset values to light (the fresh-browser default), but keeps system when chosen", () => {
    expect(normalizeColorMode("dark")).toBe("dark");
    expect(normalizeColorMode("light")).toBe("light");
    expect(normalizeColorMode("system")).toBe("system");
    for (const bad of [undefined, null, "", "Dark", "glass", 3, {}]) {
      expect(normalizeColorMode(bad)).toBe("light");
    }
  });

  it("resolves system from the OS preference and ignores it for explicit choices", () => {
    expect(resolveColorMode("system", true)).toBe("dark");
    expect(resolveColorMode("system", false)).toBe("light");
    expect(resolveColorMode("dark", false)).toBe("dark");
    expect(resolveColorMode("light", true)).toBe("light");
    expect(resolveColorMode("garbage", true)).toBe("light");
  });

  it("cycles light -> dark -> system -> light", () => {
    expect(nextColorMode("light")).toBe("dark");
    expect(nextColorMode("dark")).toBe("system");
    expect(nextColorMode("system")).toBe("light");
    expect(nextColorMode(undefined)).toBe("dark"); // unset normalises to light, so next is dark
    // every mode is reachable and the cycle has no dead end
    let m = "light";
    const seen = new Set();
    for (let i = 0; i < COLOR_MODES.length; i++) { seen.add(m); m = nextColorMode(m); }
    expect(seen.size).toBe(COLOR_MODES.length);
  });

  it("describes what the next press does", () => {
    expect(describeColorMode("light")).toMatchObject({ label: "Dark mode", icon: "dark_mode" });
    expect(describeColorMode("dark")).toMatchObject({ label: "Match system theme", icon: "brightness_auto" });
    expect(describeColorMode("system")).toMatchObject({ label: "Light mode", icon: "light_mode" });
  });

  it("survives storage that throws", () => {
    const broken = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
    expect(readStoredColorMode(broken)).toBe("light");
    expect(writeStoredColorMode(broken, "dark")).toBe(false);
    expect(readStoredColorMode(undefined)).toBe("light");
  });

  it("round-trips through storage and never writes an invalid value", () => {
    const data = new Map();
    const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
    expect(writeStoredColorMode(storage, "dark")).toBe(true);
    expect(readStoredColorMode(storage)).toBe("dark");
    writeStoredColorMode(storage, "neon");
    expect(data.get(COLOR_MODE_STORAGE_KEY)).toBe("light");
  });
});

// The boot script is a string that runs in the browser before React. Run that exact string in a
// fake DOM and check it agrees with resolveColorMode for every combination, so the two cannot drift.
describe("boot script (runs before first paint)", () => {
  function run(stored, prefersDark, { storageThrows = false, hasMatchMedia = true } = {}) {
    const classes = new Set(["glass", "something-else"]);
    const root = {
      classList: {
        add: (c) => classes.add(c),
        remove: (...cs) => cs.forEach((c) => classes.delete(c)),
        toggle: (c, force) => { if (force) classes.add(c); else classes.delete(c); },
      },
      style: {},
    };
    const sandbox = {
      document: { documentElement: root },
      localStorage: {
        getItem: (k) => { if (storageThrows) throw new Error("blocked"); return k === COLOR_MODE_STORAGE_KEY ? stored : null; },
      },
      window: hasMatchMedia ? { matchMedia: () => ({ matches: prefersDark }) } : {},
    };
    vm.runInNewContext(COLOR_MODE_BOOT_SCRIPT, sandbox);
    return { dark: classes.has("dark"), neo: classes.has("neobrutalism"), glass: classes.has("glass"), keeps: classes.has("something-else"), scheme: root.style.colorScheme };
  }

  it("agrees with resolveColorMode for every stored value and OS preference", () => {
    for (const stored of ["dark", "light", "system", null, "garbage"]) {
      for (const prefersDark of [true, false]) {
        const expected = resolveColorMode(stored, prefersDark) === "dark";
        const out = run(stored, prefersDark);
        expect(out.dark, `stored=${stored} prefersDark=${prefersDark}`).toBe(expected);
        expect(out.scheme).toBe(expected ? "dark" : "light");
      }
    }
  });

  it("always keeps the neobrutalism palette and drops legacy theme classes", () => {
    const out = run("dark", false);
    expect(out.neo).toBe(true);
    expect(out.glass).toBe(false);
    expect(out.keeps).toBe(true);
  });

  it("does not throw when storage is blocked or matchMedia is missing", () => {
    expect(() => run(null, true, { storageThrows: true })).not.toThrow();
    // Blocked storage means no stored preference, so the default (light) applies, not the OS preference.
    expect(run(null, true, { storageThrows: true }).dark).toBe(false);
    expect(run(null, true, { hasMatchMedia: false }).dark).toBe(false);
  });

  it("is a single self-contained ES5 snippet", () => {
    expect(COLOR_MODE_BOOT_SCRIPT).not.toMatch(/=>|\blet\b|\bconst\b|`/);
  });
});
