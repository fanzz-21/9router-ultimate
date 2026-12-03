import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";

const root = resolve(__dirname, "../..");
const read = (p) => readFileSync(resolve(root, p), "utf8");
const css = read("src/shared/styles/unicorn.css");
const globals = read("src/app/globals.css");
const layout = read("src/app/layout.js");

const SCOPE = "html.neobrutalism.theme-unicorn.dark";

// --- tiny CSS walker: [{ selector, body, media }] for style rules, including those inside @media -----
function rules(source) {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, "");
  const out = [];
  let i = 0;
  function block(media) {
    let buf = "";
    while (i < text.length) {
      const ch = text[i++];
      if (ch === "{") {
        const head = buf.trim();
        buf = "";
        if (head.startsWith("@media") || head.startsWith("@supports")) {
          block(head);
        } else {
          const start = i;
          let depth = 1;
          while (i < text.length && depth) { const c = text[i++]; if (c === "{") depth++; else if (c === "}") depth--; }
          out.push({ selector: head, body: text.slice(start, i - 1), media });
        }
      } else if (ch === "}") {
        return;
      } else buf += ch;
    }
  }
  block(null);
  return out;
}

const hexToRgb = (h) => {
  const s = h.replace("#", "");
  const f = s.length === 3 ? s.split("").map((c) => c + c).join("") : s;
  return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16));
};
function lum([r, g, b]) {
  const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
const ratio = (a, b) => { const [hi, lo] = [lum(hexToRgb(a)), lum(hexToRgb(b))].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

const all = rules(css);
const tokenRule = all.find((r) => r.selector === SCOPE);
const tok = (name) => {
  const m = tokenRule.body.match(new RegExp(`${name.replace(/[-]/g, "\\-")}\\s*:\\s*(#[0-9a-fA-F]{3,6})\\s*;`));
  if (!m) throw new Error(`token ${name} missing in unicorn.css`);
  return m[1].toLowerCase();
};

describe("unicorn.css wiring", () => {
  it("is imported in globals.css after neobrutalism-dark.css", () => {
    const dark = globals.indexOf('@import "../shared/styles/neobrutalism-dark.css"');
    const uni = globals.indexOf('@import "../shared/styles/unicorn.css"');
    expect(dark).toBeGreaterThan(-1);
    expect(uni).toBeGreaterThan(dark);
  });

  it("every selector of every rule is scoped under html.neobrutalism.theme-unicorn.dark", () => {
    expect(all.length).toBeGreaterThan(40);
    for (const r of all) {
      for (const sel of r.selector.split(/,(?![^(]*\))/).map((s) => s.trim())) {
        expect(sel.startsWith(SCOPE), `unscoped selector: ${sel}`).toBe(true);
      }
    }
  });

  it("loads Faculty Glyphic from our own origin and exposes --font-faculty", () => {
    expect(layout).toMatch(/--font-faculty/);
    expect(layout).toMatch(/Faculty/);
    expect(layout).not.toMatch(/fonts\.googleapis\.com|fonts\.gstatic\.com/);
    expect(css).toMatch(/var\(--font-faculty\)/);
    expect(() => readFileSync(resolve(root, "src/app/fonts/FacultyGlyphic-Regular.woff2"))).not.toThrow();
  });

  it("never re-exports --font-faculty as a custom property (next/font defines it on <body>, not <html>)", () => {
    // `--x: var(--font-faculty)` declared on html resolves where --font-faculty is undefined, so every
    // heading silently falls back to the body font. Read it with var() inside a font-family on h1/h2/h3.
    for (const r of all) {
      expect(/--[\w-]+\s*:[^;]*var\(--font-faculty/.test(r.body), `custom property built on --font-faculty in: ${r.selector}`).toBe(false);
    }
    const headings = all.filter((r) => /(^|,|\s)(h1|h2|h3)\b/.test(r.selector) && /font-family/.test(r.body));
    expect(headings.length).toBeGreaterThan(0);
    for (const r of headings.filter((x) => /var\(--font-faculty/.test(x.body))) {
      expect(r.body).toMatch(/font-family:\s*var\(--font-faculty\),\s*Georgia/);
    }
    expect(all.some((r) => /^html\.neobrutalism\.theme-unicorn\.dark h1/.test(r.selector) && /var\(--font-faculty\)/.test(r.body))).toBe(true);
  });

  it("switches keep a visible off track and their pill radius", () => {
    const off = all.find((r) => r.selector === `${SCOPE} button[role="switch"][aria-checked="false"]`);
    expect(off, "off-state switch rule").toBeTruthy();
    const fill = off.body.match(/background-color:\s*(#[0-9a-f]{6})/i)[1];
    const edge = off.body.match(/inset 0 0 0 1px (#[0-9a-f]{6})/i)[1];
    expect(ratio(edge, tok("--uni-card")), "off switch edge vs card (non-text 3:1)").toBeGreaterThanOrEqual(3);
    expect(ratio("#ffffff", fill), "white thumb vs off track").toBeGreaterThanOrEqual(1.5);
    const pill = all.find((r) => r.selector === `${SCOPE} button[role="switch"]`);
    expect(pill.body).toMatch(/border-radius:\s*9999px\s*!important/);
    // the generic 3px button radius must not reach switches
    const generic = all.find((r) => /button:not\(\.neo-button\)/.test(r.selector) && /border-radius:\s*3px/.test(r.body));
    expect(generic.selector).toContain(':not([role="switch"])');
  });
});

describe("unicorn tokens", () => {
  it("match the design spec", () => {
    expect(tok("--neo-paper")).toBe("#181818");
    expect(tok("--color-sidebar")).toBe("#141414");
    expect(tok("--uni-card")).toBe("#1d1d1d");
    expect(tok("--uni-card-border")).toBe("#2a2a2a");
    expect(tok("--neo-line")).toBe("#262626");
    expect(tok("--neo-ink")).toBe("#dfdfdf");
    expect(tok("--color-text-muted")).toBe("#8c8c8c");
  });

  it("uses 3px radii (cards 4px) and flat shadows", () => {
    const b = tokenRule.body;
    expect(b).toMatch(/--r-chip:\s*3px/);
    expect(b).toMatch(/--r-control:\s*3px/);
    expect(b).toMatch(/--r-card:\s*4px/);
    expect(b).toMatch(/--r-card-lg:\s*4px/);
    expect(b).toMatch(/--neo-shadow:\s*transparent/);
  });

  it("collapses the neobrutalism accent blocks to greys", () => {
    for (const n of ["--neo-lime", "--neo-lilac", "--neo-sun", "--neo-rose"]) expect(tok(n)).toBe("#242424");
  });

  it("primary button is the cream gradient with dark text", () => {
    const r = all.find((x) => x.selector.includes('.neo-button[class~="bg-brand-500"]') && !x.selector.includes(":hover") && !x.selector.includes(":disabled"));
    expect(r.body).toMatch(/background-color:\s*#fcfeff/);
    expect(r.body).toMatch(/linear-gradient\(rgba\(44, 91, 140, 0\.2\)/);
    expect(r.body).toMatch(/color:\s*#05060a/);
  });

  it("no unicorn rule re-introduces a hard offset shadow", () => {
    for (const r of all) {
      const m = r.body.match(/box-shadow:\s*([^;]+);/g) || [];
      for (const decl of m) expect(decl, `${r.selector}: ${decl}`).not.toMatch(/\b\d+px \d+px 0 /);
    }
  });
});

describe("unicorn contrast (>= 4.5:1 for content text)", () => {
  const surfaces = {
    canvas: tok("--neo-paper"),
    sidebar: tok("--color-sidebar"),
    card: tok("--uni-card"),
    raise: tok("--uni-raise"),
    input: "#141414",
  };
  const AA = 4.5;

  it("body text on every surface", () => {
    for (const [name, bg] of Object.entries(surfaces)) {
      expect(ratio(tok("--neo-ink"), bg), `text on ${name}`).toBeGreaterThanOrEqual(AA);
    }
  });

  it("muted text on every surface", () => {
    for (const [name, bg] of Object.entries(surfaces)) {
      expect(ratio(tok("--color-text-muted"), bg), `muted on ${name}`).toBeGreaterThanOrEqual(AA);
      expect(ratio(tok("--uni-muted"), bg), `--uni-muted on ${name}`).toBeGreaterThanOrEqual(AA);
    }
  });

  it("accent colour (peach) on dark surfaces", () => {
    for (const [name, bg] of Object.entries(surfaces)) {
      expect(ratio(tok("--uni-peach"), bg), `peach on ${name}`).toBeGreaterThanOrEqual(AA);
    }
  });

  it("semantic text colours on their tinted backgrounds and on the card", () => {
    const pairs = [
      ["text-red", "#ff9aa2", "#2e1a1d"],
      ["text-green", "#b5e08a", "#1f2a1a"],
      ["text-info", "#8fd9e8", "#172a2e"],
      ["text-warning", "#f0c36a", "#1d1d1d"],
    ];
    for (const [name, fg, bg] of pairs) {
      expect(css.toLowerCase(), `${name} colour ${fg} present`).toContain(fg);
      expect(css.toLowerCase(), `${name} tint ${bg} present`).toContain(bg);
      expect(ratio(fg, bg), name).toBeGreaterThanOrEqual(AA);
      expect(ratio(fg, tok("--uni-card")), `${name} on card`).toBeGreaterThanOrEqual(AA);
    }
  });

  it("every token the design token map uses for semantic text clears AA on the card", () => {
    for (const n of ["--color-danger", "--color-success", "--color-warning", "--color-info"]) {
      expect(ratio(tok(n), tok("--uni-card")), n).toBeGreaterThanOrEqual(AA);
    }
  });

  it("dark text on the cream primary button", () => {
    expect(ratio("#05060a", "#fcfeff")).toBeGreaterThanOrEqual(AA);
    expect(ratio("#dfdfdf", "#242424"), "secondary button / active nav").toBeGreaterThanOrEqual(AA);
  });

  it("the helper itself fails when muted text is darkened", () => {
    expect(ratio("#5c5c5c", surfaces.card)).toBeLessThan(AA);
    expect(ratio("#707070", surfaces.canvas)).toBeLessThan(AA);
  });
});

describe("default theme is untouched", () => {
  // Commit-independent guard: the default theme's CSS must never mention the Unicorn theme.
  for (const f of ["src/shared/styles/neobrutalism.css", "src/shared/styles/neobrutalism-dark.css"]) {
    it(`${f} has no unicorn rules`, () => {
      expect(read(f)).not.toMatch(/theme-unicorn|unicorn/i);
    });
  }

  // Byte comparison against a pinned SHA-256 of each default-theme file. A content hash survives
  // rebase and squash and needs no git history, so it runs in a shallow CI checkout too. Adding a
  // Unicorn rule to these files (or any other edit) fails it. When a default-theme change is
  // intended (for example an upstream sync), review the diff and update the hash below. The
  // baseline is the 2026-12-01 upstream sync, which added the upstream provider-logo and
  // provider-menu rules to neobrutalism.css.
  const PINNED_SHA256 = {
    "src/shared/styles/neobrutalism.css": "2a1c9a704c29d58d63a21d5fd1ddd258b69c5f40e31e17b0893220625c62c1e9",
    "src/shared/styles/neobrutalism-dark.css": "32ec9485128b76d2b218c937c1753abbaff849f5346c365f8638fcf8fd33898b",
  };
  for (const [f, hash] of Object.entries(PINNED_SHA256)) {
    it(`${f} matches its pinned content hash`, () => {
      const actual = createHash("sha256").update(readFileSync(resolve(root, f))).digest("hex");
      expect(actual).toBe(hash);
    });
  }
});
