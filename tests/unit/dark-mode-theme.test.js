import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { resolve, join } from "node:path";

const root = resolve(__dirname, "../..");
const read = (p) => readFileSync(resolve(root, p), "utf8");
const dark = read("src/shared/styles/neobrutalism-dark.css");
const light = read("src/shared/styles/neobrutalism.css");
const globals = read("src/app/globals.css");

// Parse "#rrggbb" and the declared custom properties of the dark block.
function declaredVars(css) {
  const block = css.slice(css.indexOf("html.neobrutalism.dark {"), css.indexOf("}", css.indexOf("html.neobrutalism.dark {")));
  const out = {};
  for (const m of block.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/gi)) out[m[1]] = m[2].trim();
  return out;
}
const vars = declaredVars(dark);

function luminance(hex) {
  const n = parseInt(hex.replace("#", ""), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe("dark mode: wiring", () => {
  it("is loaded after the light theme so its values win", () => {
    const light_i = globals.indexOf("neobrutalism.css");
    const dark_i = globals.indexOf("neobrutalism-dark.css");
    expect(light_i).toBeGreaterThan(-1);
    expect(dark_i).toBeGreaterThan(light_i);
  });

  it("only applies when both neobrutalism and dark are set", () => {
    expect(dark).toContain("html.neobrutalism.dark {");
    // no bare .dark selector that could leak onto the legacy token block
    expect(dark).not.toMatch(/^\s*\.dark\b/m);
  });

  it("keeps the light theme unchanged: it still sets color-scheme light and its original palette", () => {
    expect(light).toContain("--neo-ink: #191817;");
    expect(light).toContain("--neo-paper: #f7f1e4;");
    expect(light).toMatch(/html\.neobrutalism \{\s*color-scheme: light;/);
  });
});

describe("dark mode: contrast contract", () => {
  const ink = vars["--neo-ink"];
  const paper = vars["--neo-paper"];
  const white = vars["--neo-white"];
  const onAccent = vars["--neo-on-accent"];

  it("body text on the page and on cards is at least WCAG AA (4.5:1)", () => {
    expect(contrast(ink, paper)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(ink, white)).toBeGreaterThanOrEqual(4.5);
  });

  it("muted and subtle text on cards stay readable (muted 4.5:1, subtle 3:1)", () => {
    expect(contrast(vars["--color-text-muted"], white)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(vars["--color-text-subtle"], white)).toBeGreaterThanOrEqual(3);
    expect(contrast(vars["--color-text-muted"], paper)).toBeGreaterThanOrEqual(4.5);
  });

  it("text on accent blocks (lime heading, coral active item, sun table head) stays dark and readable", () => {
    for (const accent of ["--neo-coral", "--neo-lime", "--neo-sun", "--neo-lilac", "--neo-cyan", "--neo-rose"]) {
      expect(contrast(onAccent, vars[accent]), `${accent} under on-accent text`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("the page is actually dark and the outline colour is light", () => {
    expect(luminance(paper)).toBeLessThan(0.05);
    expect(luminance(white)).toBeLessThan(0.05);
    expect(luminance(ink)).toBeGreaterThan(0.6);
  });

  it("semantic status text is readable on its tinted background", () => {
    const tints = [
      ["text-danger", "#ff9aa2", "#4a1d22"],
      ["text-success", "#c4e77a", "#2a3a14"],
      ["text-info", "#8fd9e8", "#16393f"],
    ];
    for (const [name, fg, bg] of tints) {
      expect(dark, `${name} colour present`).toContain(fg);
      expect(dark, `${name} tint present`).toContain(bg);
      expect(contrast(fg, bg), name).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("dark mode: accent blocks keep their text colour", () => {
  it("restates the active and hovered sidebar item so a semantic tint cannot hijack them", () => {
    expect(dark).toMatch(/\.neo-sidebar nav a\[aria-current="page"\][\s\S]*?background: var\(--neo-coral\) !important;/);
    expect(dark).toMatch(/\.neo-sidebar nav a:not\(\[aria-current="page"\]\):hover[\s\S]*?background: var\(--neo-sun\) !important;/);
  });

  it("splits the two roles of --neo-ink so accent text never turns light", () => {
    expect(dark).toContain("--neo-on-accent");
    for (const sel of ['main h1', '.neo-sidebar [aria-current="page"]', "::selection"]) {
      expect(dark).toContain(sel);
    }
  });
});

describe("dark mode: hard-coded values in the light theme are accounted for", () => {
  it("every class override that sets a LITERAL colour in the light theme has a dark counterpart", () => {
    // Rules that point at a variable (var(--neo-white), var(--color-surface-2), ...) flip with the
    // palette by themselves. Only rules that hard-code a hex value stay light unless restated.
    const literal = [];
    for (const m of light.matchAll(/((?:html\.neobrutalism \[class\*="[^"]+"\],?\s*)+)\{\s*(?:background-color|color):\s*(#[0-9a-fA-F]{3,8})\s*!important;/g)) {
      for (const sel of m[1].matchAll(/\[class\*="([^"]+)"\]/g)) literal.push(sel[1]);
    }
    expect(literal.length).toBeGreaterThan(8);
    for (const needle of new Set(literal)) {
      expect(dark, `light theme hard-codes a colour for [class*="${needle}"] but dark mode does not restate it`).toContain(`[class*="${needle}"]`);
    }
  });
});

describe("dark mode: UI and boot", () => {
  it("the menu exposes the toggle through the store", () => {
    const menu = read("src/shared/components/HeaderMenu.js");
    expect(menu).toContain("describeColorMode");
    expect(menu).toContain("toggleTheme");
  });

  it("the head script is the shared boot script, not a hard-coded light lock", () => {
    const layout = read("src/app/layout.js");
    expect(layout).toContain("COLOR_MODE_BOOT_SCRIPT");
    expect(layout).not.toContain("r.classList.remove('dark','glass','brutalist')");
  });

  it("the store no longer strips the dark class", () => {
    const store = read("src/store/themeStore.js");
    expect(store).not.toMatch(/classList\.remove\([^)]*"dark"/);
    expect(store).toContain('classList.toggle("dark"');
  });

  it("the palette lock and the theme API stay as they were", () => {
    expect(read("src/app/api/theme/route.js")).toContain('{ theme: "neobrutalism" }');
    expect(read("src/store/themeStore.js")).toContain('const THEME_ID = "neobrutalism";');
  });
});

describe("dark mode: ink is split into text, line and shadow", () => {
  const lightRoot = light.slice(light.indexOf("html.neobrutalism {"), light.indexOf("html.neobrutalism body"));

  it("the light theme aliases line, shadow and on-accent to ink, so light mode renders exactly as before", () => {
    expect(lightRoot).toContain("--neo-line: var(--neo-ink);");
    expect(lightRoot).toContain("--neo-shadow: var(--neo-ink);");
    expect(lightRoot).toContain("--neo-on-accent: var(--neo-ink);");
  });

  it("no outline or offset shadow in the light theme reads --neo-ink directly (it would turn cream in dark mode)", () => {
    const offenders = light.split("\n").filter((l) => l.includes("var(--neo-ink)") && /border|shadow/i.test(l) && !/^\s*\/?\*|--neo-(line|shadow):/.test(l));
    expect(offenders).toEqual([]);
  });

  it("no component hard-codes ink inside a shadow or border utility", () => {
    const comps = ["src/shared/components/Card.js", "src/shared/components/ChangelogModal.js", "src/shared/components/WelcomeModal.js"];
    for (const f of comps) expect(read(f), f).not.toMatch(/shadow-\[[^\]]*var\(--neo-ink\)/);
  });

  it("dark mode gives line and shadow their own values, neither equal to the text colour", () => {
    expect(vars["--neo-line"]).toBeTruthy();
    expect(vars["--neo-shadow"]).toBeTruthy();
    expect(vars["--neo-line"]).not.toBe(vars["--neo-ink"]);
    expect(vars["--neo-shadow"]).not.toBe(vars["--neo-ink"]);
  });

  it("outlines are visible on cards and on the page (non-text contrast 3:1) but quieter than the text", () => {
    const line = vars["--neo-line"];
    expect(contrast(line, vars["--neo-white"])).toBeGreaterThanOrEqual(3);
    expect(contrast(line, vars["--neo-paper"])).toBeGreaterThanOrEqual(3);
    expect(contrast(line, vars["--neo-white"])).toBeLessThan(contrast(vars["--neo-ink"], vars["--neo-white"]));
  });

  it("the hard shadow is visible against the page yet quieter than the outline", () => {
    const shadow = vars["--neo-shadow"];
    expect(contrast(shadow, vars["--neo-paper"])).toBeGreaterThanOrEqual(1.15);
    expect(contrast(shadow, vars["--neo-paper"])).toBeLessThan(contrast(vars["--neo-line"], vars["--neo-paper"]));
    expect(luminance(shadow)).toBeLessThan(luminance(vars["--neo-line"]));
  });

  it("canvas, sidebar, card and inset are four distinguishable surfaces", () => {
    const surfaces = [vars["--neo-paper"], vars["--color-sidebar"], vars["--neo-white"], vars["--color-surface-2"]];
    const sorted = [...surfaces].sort((a, b) => luminance(a) - luminance(b));
    for (let i = 1; i < sorted.length; i++) expect(contrast(sorted[i], sorted[i - 1]), `${sorted[i - 1]} vs ${sorted[i]}`).toBeGreaterThanOrEqual(1.05);
  });

  it("every accent block carries dark text at WCAG AA contrast (4.5:1)", () => {
    for (const k of ["coral", "lime", "lilac", "cyan", "sun", "rose"]) {
      expect(contrast(vars["--neo-on-accent"], vars[`--neo-${k}`]), k).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("Tailwind's border-text-main takes the outline colour, not the text colour", () => {
    expect(dark).toMatch(/\[class\*="border-text-main"\]\s*\{\s*border-color:\s*var\(--neo-line\)\s*!important/);
  });
});

describe("dark mode: components do not hard-code the light palette", () => {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (full.endsWith(".js")) files.push(full);
    }
  };
  walk(resolve(root, "src/app/(dashboard)"));
  walk(resolve(root, "src/shared"));
  const rel = (f) => f.slice(root.length + 1);

  // Surfaces, outlines, shadows and focus rings written as hex stay light in dark mode.
  const surfaceOrLine = /(?:bg|border|outline|ring|divide)-\[#(?:fffdf8|fff1bf|f7f1e4|eee4d2|efe4d1|191817|c8ee68|ff7657|ffd45c|c6b5ff|83d8e8|ff8867)\]|shadow-\[[0-9a-z_]+_#[0-9a-f]{3,8}\]/gi;
  // Text written as hex does not flip. It is only right on an accent block that is dark in both modes.
  const textHex = /text-\[#[0-9a-f]{3,8}\]/gi;
  const textAllowed = new Set(["src/app/(dashboard)/dashboard/endpoint/EndpointPageClient.js", "src/shared/components/Button.js"]);

  it("no surface, outline, shadow or focus ring is a literal light-theme hex", () => {
    const offenders = [];
    for (const f of files) for (const m of read(rel(f)).matchAll(surfaceOrLine)) offenders.push(`${rel(f)}: ${m[0]}`);
    expect(offenders).toEqual([]);
  });

  it("literal text colours only appear where the block behind them is an accent that stays bright", () => {
    const offenders = [];
    for (const f of files) {
      if (textAllowed.has(rel(f))) continue;
      for (const m of read(rel(f)).matchAll(textHex)) offenders.push(`${rel(f)}: ${m[0]}`);
    }
    expect(offenders).toEqual([]);
  });

  it("accent blocks use the themed accent variables, so they follow the dark palette", () => {
    const modal = read("src/shared/components/ModelSelectModal.js");
    expect(modal).toContain("bg-[color:var(--neo-lime)]");
    expect(modal).not.toMatch(/bg-\[#(c8ee68|ff7657|ffd45c|c6b5ff)\]/i);
    expect(read("src/app/(dashboard)/dashboard/endpoint/EndpointPageClient.js")).toContain("bg-[color:var(--neo-lilac)]");
  });

  it("text on an accent block uses the on-accent colour, not the text colour", () => {
    for (const f of ["src/shared/components/ModelSelectModal.js", "src/shared/components/ChangelogModal.js", "src/shared/components/WelcomeModal.js"]) {
      for (const line of read(f).split("\n")) {
        const hasAccentBg = /(?<!hover:)bg-\[color:var\(--neo-(lime|coral|sun|lilac)\)\]/.test(line);
        if (hasAccentBg) expect(line, `${f}: ${line.trim().slice(0, 90)}`).not.toMatch(/text-\[color:var\(--neo-ink\)\]|text-text-main/);
      }
    }
  });
});

describe("dark mode: tinted danger and success buttons keep readable text", () => {
  const rule = (needle) => {
    const m = dark.match(new RegExp(`html\\.neobrutalism\\.dark \\[class\\*="${needle}"\\]\\[class\\*="text-\\[#13120f\\]"\\]\\s*\\{\\s*color:\\s*(#[0-9a-f]{6})\\s*!important`, "i"));
    return m ? m[1] : null;
  };
  const tint = (needle) => {
    const m = dark.match(new RegExp(`\\[class\\*="${needle}"\\]\\s*\\{\\s*background-color:\\s*(#[0-9a-f]{6})\\s*!important`, "i"));
    return m ? m[1] : null;
  };

  it("Button's variants really do write dark hex text and a bg-red-/bg-green- hover class (the premise of the fix)", () => {
    const button = read("src/shared/components/Button.js");
    expect(button).toMatch(/danger:\s*"[^"]*hover:bg-red-600[^"]*text-\[#13120f\]/);
    expect(button).toMatch(/success:\s*"[^"]*hover:bg-green-400[^"]*text-\[#13120f\]/);
  });

  it.each([["bg-red-"], ["bg-green-"]])("text on a %s tinted button is light enough (AA 4.5:1)", (needle) => {
    const text = rule(needle);
    const bg = tint(needle);
    expect(text, `no text rule for ${needle}`).toBeTruthy();
    expect(bg, `no tint for ${needle}`).toBeTruthy();
    expect(contrast(text, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it("the light theme is left alone: it has no such override", () => {
    expect(light).not.toContain('text-[#13120f]"]');
  });
});
