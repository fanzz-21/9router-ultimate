import { describe, it, expect } from "vitest";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  ACCENTS,
  ACCENT_BOOT_SCRIPT,
  ACCENT_STORAGE_KEY,
  DEFAULT_ACCENT,
  accentClass,
  normalizeAccent,
  readStoredAccent,
  writeStoredAccent,
} from "../../src/lib/theme/accent.js";

const root = resolve(__dirname, "../..");
const light = readFileSync(resolve(root, "src/shared/styles/neobrutalism.css"), "utf8");
const dark = readFileSync(resolve(root, "src/shared/styles/neobrutalism-dark.css"), "utf8");

const INK = [25, 24, 23];
function lum([r, g, b]) {
  const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const hexToRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const variants = ACCENTS.filter((a) => a.id !== DEFAULT_ACCENT).map((a) => a.id);

describe("accent helpers", () => {
  it("normalises unknown values to the default", () => {
    for (const bad of ["", "teal", null, undefined, 5, {}, "CORAL"]) expect(normalizeAccent(bad)).toBe(DEFAULT_ACCENT);
    for (const a of ACCENTS) expect(normalizeAccent(a.id)).toBe(a.id);
  });

  it("the default accent carries no class; every other one carries accent-<id>", () => {
    expect(accentClass("blue")).toBe("");
    expect(accentClass("coral")).toBe("accent-coral");
    expect(accentClass("nonsense")).toBe("");
  });

  it("reads and writes storage, and survives a throwing storage", () => {
    const store = {}; const s = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
    expect(writeStoredAccent(s, "green")).toBe(true);
    expect(readStoredAccent(s)).toBe("green");
    expect(writeStoredAccent(s, "garbage")).toBe(true);
    expect(readStoredAccent(s)).toBe(DEFAULT_ACCENT);
    const bad = { getItem: () => { throw new Error("x"); }, setItem: () => { throw new Error("x"); } };
    expect(readStoredAccent(bad)).toBe(DEFAULT_ACCENT);
    expect(writeStoredAccent(bad, "blue")).toBe(false);
  });
});

describe("accent boot script (before first paint)", () => {
  function run(stored, { storageThrows = false, existing = [] } = {}) {
    const classes = new Set(["neobrutalism", "dark", ...existing]);
    const root = {
      classList: {
        _c: classes,
        get length() { return [...classes].length; },
        item(i) { return [...classes][i]; },
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
      },
    };
    // classList indexing (r.classList[i]) in the script needs integer access; back it with a proxy.
    const proxied = new Proxy(root.classList, { get(t, p) { if (typeof p === "string" && /^\d+$/.test(p)) return [...classes][Number(p)]; return t[p]; } });
    root.classList = proxied;
    const sandbox = {
      document: { documentElement: root },
      localStorage: { getItem: (k) => { if (storageThrows) throw new Error("blocked"); return k === ACCENT_STORAGE_KEY ? stored : null; } },
    };
    vm.runInNewContext(ACCENT_BOOT_SCRIPT, sandbox);
    return [...classes];
  }

  it("adds accent-<id> for a stored variant and nothing for the default", () => {
    for (const id of variants) expect(run(id)).toContain(`accent-${id}`);
    expect(run("blue").some((c) => c.startsWith("accent-"))).toBe(false);
    expect(run(null).some((c) => c.startsWith("accent-"))).toBe(false);
    expect(run("garbage").some((c) => c.startsWith("accent-"))).toBe(false);
  });

  it("keeps neobrutalism and dark, and never stacks two accent classes", () => {
    const out = run("coral", { existing: ["accent-green"] });
    expect(out).toContain("neobrutalism");
    expect(out).toContain("dark");
    expect(out.filter((c) => c.startsWith("accent-"))).toEqual(["accent-coral"]);
  });

  it("switching to the default removes a previous accent class", () => {
    expect(run("blue", { existing: ["accent-red"] }).some((c) => c.startsWith("accent-"))).toBe(false);
  });

  it("does not throw when storage is blocked", () => {
    expect(() => run("blue", { storageThrows: true })).not.toThrow();
  });
});

describe("accent CSS: every variant exists and keeps contrast", () => {
  const readVar = (css, selector, name) => {
    const block = css.slice(css.indexOf(selector));
    const body = block.slice(0, block.indexOf("}"));
    const m = body.match(new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, "i"));
    return m ? m[1] : null;
  };

  it("declares a light and a dark block for each variant", () => {
    for (const id of variants) {
      expect(light.includes(`html.neobrutalism.accent-${id} {`), `light ${id}`).toBe(true);
      expect(dark.includes(`html.neobrutalism.dark.accent-${id} {`), `dark ${id}`).toBe(true);
    }
  });

  it("the primary colour carries dark on-accent text at WCAG AA, light and dark", () => {
    for (const id of variants) {
      const lightMain = readVar(light, `html.neobrutalism.accent-${id} {`, "--neo-coral");
      const darkMain = readVar(dark, `html.neobrutalism.dark.accent-${id} {`, "--neo-coral");
      expect(lightMain, `light main ${id}`).toBeTruthy();
      expect(darkMain, `dark main ${id}`).toBeTruthy();
      expect(ratio(INK, hexToRgb(lightMain)), `light ${id}`).toBeGreaterThanOrEqual(4.5);
      expect(ratio(INK, hexToRgb(darkMain)), `dark ${id}`).toBeGreaterThanOrEqual(4.5);
      // On the dark canvas the accent must not be so bright it glares: cap its luminance.
      expect(lum(hexToRgb(darkMain)), `dark ${id} not blinding`).toBeLessThan(0.7);
    }
  });

  it("each light variant also re-points the page tint, so the whole page follows the accent", () => {
    for (const id of variants) {
      expect(readVar(light, `html.neobrutalism.accent-${id} {`, "--neo-paper"), `paper ${id}`).toBeTruthy();
    }
  });

  it("the menu swatch matches the light primary it previews", () => {
    for (const a of ACCENTS) {
      if (a.id === DEFAULT_ACCENT) continue;
      const main = readVar(light, `html.neobrutalism.accent-${a.id} {`, "--neo-coral");
      expect(a.swatch.toLowerCase(), a.id).toBe(main.toLowerCase());
    }
  });
});
