import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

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
