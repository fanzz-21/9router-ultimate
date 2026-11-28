import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  EXPORT_KIND,
  EXPORT_VERSION,
  MAX_IMPORT_ENTRIES,
  MAX_TEMPLATES,
  buildExport,
  cleanTemplate,
  cleanTemplateMap,
  parseImport,
  planImport,
  publicPlan,
  summarisePlan,
} from "../../src/lib/promptInjection/transfer.js";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "prompt-injection-transfer-"));

const single = (content, extra = {}) => ({ mode: "single", content, position: "append", enabled: true, name: null, turns: [], ...extra });
const file = (over = {}) => ({ kind: EXPORT_KIND, version: EXPORT_VERSION, ...over });
const state = (over = {}) => ({ config: { global: null, byKey: {}, byModel: {} }, keys: [], templates: {}, ...over });

describe("cleanTemplate / cleanTemplateMap", () => {
  it("needs a name and something to inject, and forces enabled", () => {
    expect(cleanTemplate("Friendly", { mode: "single", content: "Be kind.", enabled: false })).toMatchObject({ name: "Friendly", enabled: true, mode: "single" });
    for (const bad of [["", { mode: "single", content: "x" }], ["  ", { mode: "single", content: "x" }], ["ok", { mode: "single", content: " " }], ["ok", null], ["__proto__", { mode: "single", content: "x" }]]) {
      expect(cleanTemplate(...bad)).toBeNull();
    }
  });

  it("trims and caps the name, and drops invalid entries from a map", () => {
    expect(cleanTemplate("  x ".repeat(100), { mode: "single", content: "x" }).name.length).toBeLessThanOrEqual(80);
    const map = cleanTemplateMap({ good: { mode: "single", content: "x" }, bad: { mode: "single", content: "" }, constructor: { mode: "single", content: "x" } });
    expect(Object.keys(map)).toEqual(["good"]);
    expect(cleanTemplateMap([1, 2])).toEqual({});
    expect(cleanTemplateMap(null)).toEqual({});
  });

  it("never holds more than the library limit", () => {
    const many = Object.fromEntries(Array.from({ length: MAX_TEMPLATES + 30 }, (_, i) => [`t${i}`, { mode: "single", content: "x" }]));
    expect(Object.keys(cleanTemplateMap(many))).toHaveLength(MAX_TEMPLATES);
  });
});

describe("buildExport", () => {
  const config = { global: single("G"), byKey: { k1: single("K") }, byModel: { "kr/x": single("M") } };
  const out = buildExport({ config, keys: [{ id: "k1", name: "Laptop" }], templates: { Friendly: single("T", { name: "Friendly" }) }, now: "2026-11-26T00:00:00.000Z" });

  it("labels the file so it can be recognised on the way back in", () => {
    expect(out).toMatchObject({ app: "9router-ultimate", kind: EXPORT_KIND, version: EXPORT_VERSION, exportedAt: "2026-11-26T00:00:00.000Z" });
  });

  it("writes a key injection with the key's id and name, never a secret", () => {
    expect(out.byKey).toEqual([{ keyId: "k1", keyName: "Laptop", entry: config.byKey.k1 }]);
    expect(JSON.stringify(out)).not.toMatch(/sk-|"key":|apiKey|secret/i);
  });

  it("keeps a key injection whose key is gone (name null) rather than dropping it silently", () => {
    const o = buildExport({ config: { global: null, byKey: { gone: single("K") }, byModel: {} }, keys: [], templates: {} });
    expect(o.byKey[0]).toMatchObject({ keyId: "gone", keyName: null });
  });

  it("round-trips: parsing what was exported yields every entry", () => {
    const parsed = parseImport(JSON.parse(JSON.stringify(out)));
    expect(parsed.ok).toBe(true);
    expect(parsed.candidates.map((c) => `${c.scope}:${c.target}`).sort()).toEqual(["global:global", "key:k1", "model:kr/x", "template:Friendly"]);
    expect(parsed.candidates.every((c) => c.entry)).toBe(true);
  });
});

describe("parseImport", () => {
  it.each([null, undefined, 4, "x", [], {}, { kind: "something-else", version: 1 }])("refuses %j as not an export", (bad) => {
    expect(parseImport(bad).ok).toBe(false);
  });

  it("refuses a missing, zero or non-numeric version, and one newer than it can read", () => {
    for (const v of [undefined, 0, "1", NaN, -1]) expect(parseImport({ kind: EXPORT_KIND, version: v }).ok).toBe(false);
    // Version 2 (the older "ultra" layout) IS readable; only something past that is refused.
    const newer = parseImport({ kind: EXPORT_KIND, version: 3 });
    expect(newer.ok).toBe(false);
    expect(newer.error).toMatch(/newer version/i);
  });

  it("refuses malformed containers instead of guessing", () => {
    expect(parseImport(file({ byKey: {} })).ok).toBe(false);
    expect(parseImport(file({ byModel: [] })).ok).toBe(false);
    expect(parseImport(file({ templates: [] })).ok).toBe(false);
  });

  it("accepts an empty export", () => {
    expect(parseImport(file())).toEqual({ ok: true, candidates: [] });
  });

  it("keeps an unusable entry as a candidate with entry null, so the preview can say why it is skipped", () => {
    const parsed = parseImport(file({ global: { mode: "single", content: "  " }, byModel: { "kr/x": 5, "": { mode: "single", content: "x" } } }));
    expect(parsed.candidates).toHaveLength(3);
    expect(parsed.candidates.every((c) => c.entry === null)).toBe(true);
  });

  it("ignores prototype-polluting names", () => {
    const parsed = parseImport(JSON.parse('{"kind":"prompt-injections","version":1,"byModel":{"__proto__":{"mode":"single","content":"x"},"constructor":{"mode":"single","content":"x"}}}'));
    expect(parsed.candidates.every((c) => c.entry === null)).toBe(true);
    expect({}.content).toBeUndefined();
  });

  it("refuses a file with too many entries", () => {
    const byModel = Object.fromEntries(Array.from({ length: MAX_IMPORT_ENTRIES + 1 }, (_, i) => [`m${i}`, { mode: "single", content: "x" }]));
    expect(parseImport(file({ byModel })).ok).toBe(false);
  });
});

describe("planImport", () => {
  const keys = [{ id: "k-here", name: "Laptop" }, { id: "k2", name: "Twin" }, { id: "k3", name: "Twin" }];
  const cands = (list) => list.map((c) => ({ entry: single("x"), ...c }));

  it("marks new entries new and existing ones overwrite or skip, by policy", () => {
    const st = state({ config: { global: single("old"), byKey: {}, byModel: { "kr/x": single("old") } }, keys });
    const list = cands([{ scope: "global", target: "global" }, { scope: "model", target: "kr/x" }, { scope: "model", target: "kr/new" }]);
    expect(planImport(list, st, "skip").map((r) => r.action)).toEqual(["skip", "skip", "new"]);
    expect(planImport(list, st, "overwrite").map((r) => r.action)).toEqual(["overwrite", "overwrite", "new"]);
    expect(planImport(list, st, "anything-else").map((r) => r.action)).toEqual(["skip", "skip", "new"]);
  });

  it("matches a key by id first, then by a unique name, and otherwise skips with a reason", () => {
    const st = state({ keys });
    const rows = planImport(cands([
      { scope: "key", target: "k-here", keyName: "Renamed" },
      { scope: "key", target: "other-id", keyName: "Laptop" },
      { scope: "key", target: "nope", keyName: "Missing" },
      { scope: "key", target: "nope2", keyName: "Twin" },
      { scope: "key", target: "nope3", keyName: null },
    ]), st);
    expect(rows.map((r) => [r.action, r.target])).toEqual([["new", "k-here"], ["skip", "k-here"], ["skip", "nope"], ["skip", "nope2"], ["skip", "nope3"]]);
    expect(rows[1].reason).toBe("Listed twice in the file");
    expect(rows[2].reason).toMatch(/No API key/);
    expect(rows[3].reason).toMatch(/Several keys/);
  });

  it("resolves a key by name when the id is unknown", () => {
    const rows = planImport(cands([{ scope: "key", target: "other-id", keyName: "Laptop" }]), state({ keys }));
    expect(rows[0]).toMatchObject({ action: "new", target: "k-here", label: 'API key "Laptop"' });
  });

  it("skips an entry that appears twice and entries that are empty or invalid", () => {
    const rows = planImport([
      { scope: "model", target: "kr/x", entry: single("a") },
      { scope: "model", target: "kr/x", entry: single("b") },
      { scope: "global", target: "global", entry: null },
      { scope: "template", target: "", entry: null },
    ], state());
    expect(rows.map((r) => r.action)).toEqual(["new", "skip", "skip", "skip"]);
    expect(rows[1].reason).toMatch(/twice/);
    expect(rows[2].reason).toMatch(/invalid/i);
  });

  it("stops adding to a full library", () => {
    const templates = Object.fromEntries(Array.from({ length: MAX_TEMPLATES }, (_, i) => [`t${i}`, single("x")]));
    const rows = planImport(cands([{ scope: "template", target: "extra" }, { scope: "template", target: "t1" }]), state({ templates }), "overwrite");
    expect(rows.map((r) => r.action)).toEqual(["skip", "overwrite"]);
    expect(rows[0].reason).toMatch(/full/i);
  });

  it("counts, and publishes a plan with no prompt text", () => {
    const rows = planImport(cands([{ scope: "model", target: "a", entry: single("SECRET-PROMPT-TEXT") }, { scope: "global", target: "global", entry: null }]), state());
    expect(summarisePlan(rows)).toEqual({ new: 1, overwrite: 0, skip: 1 });
    expect(JSON.stringify(publicPlan(rows))).not.toContain("SECRET-PROMPT-TEXT");
  });
});

// ---------------------------------------------------------------- storage (real SQLite)
describe("library, export and import against a real database", () => {
  let repo, keys;
  beforeAll(async () => {
    repo = await import("../../src/lib/db/repos/promptInjectionRepo.js");
    keys = await import("../../src/lib/db/repos/apiKeysRepo.js");
  });
  beforeEach(async () => {
    await repo.deletePromptInjection("global");
    for (const name of Object.keys(await repo.getPromptTemplates())) await repo.deletePromptTemplate(name);
    for (const model of Object.keys((await repo.getPromptInjectionConfig()).byModel)) await repo.deletePromptInjection("model", model);
  });

  it("saves, replaces and deletes library entries", async () => {
    expect((await repo.savePromptTemplate("Friendly", { mode: "single", content: "Be kind." })).ok).toBe(true);
    expect((await repo.savePromptTemplate("Friendly", { mode: "single", content: "Be warm.", position: "prepend" })).entry.content).toBe("Be warm.");
    expect(Object.keys(await repo.getPromptTemplates())).toEqual(["Friendly"]);
    expect((await repo.savePromptTemplate("", { mode: "single", content: "x" })).ok).toBe(false);
    expect((await repo.savePromptTemplate("Empty", { mode: "single", content: "" })).ok).toBe(false);
    expect(await repo.deletePromptTemplate("Friendly")).toBe(true);
    expect(await repo.deletePromptTemplate("Friendly")).toBe(false);
  });

  it("a library entry is not an injection: it is never applied to a request", async () => {
    await repo.savePromptTemplate("Loud", { mode: "single", content: "LIBRARY-ONLY" });
    const plan = await repo.resolvePromptInjectionPlan({ rawApiKey: null, modelNames: ["Loud", "kr/x"] });
    expect(plan).toEqual({ prepend: "", append: "", turns: [], names: [], sampling: null, layers: [] });
  });

  it("exports everything with key names, and importing it into an empty instance restores it", async () => {
    const key = await keys.createApiKey("Export key", "machine-1");
    await repo.savePromptInjection("global", null, { mode: "single", content: "G" });
    await repo.savePromptInjection("key", key.id, { mode: "single", content: "K" });
    await repo.savePromptInjection("model", "kr/x", { mode: "chat", turns: [{ role: "user", content: "u" }, { role: "assistant", content: "a" }] });
    await repo.savePromptTemplate("Lib", { mode: "single", content: "T" });
    const exported = JSON.parse(JSON.stringify(await repo.exportPromptInjections()));
    expect(exported.byKey.find((k) => k.keyId === key.id).keyName).toBe("Export key");
    expect(JSON.stringify(exported)).not.toContain(key.key);

    await repo.deletePromptInjection("global");
    await repo.deletePromptInjection("key", key.id);
    await repo.deletePromptInjection("model", "kr/x");
    await repo.deletePromptTemplate("Lib");

    const res = await repo.importPromptInjections(exported, { apply: true });
    expect(res).toMatchObject({ ok: true, applied: true, summary: { new: 4, overwrite: 0, skip: 0 } });
    const cfg = await repo.getPromptInjectionConfig();
    expect(cfg.global.content).toBe("G");
    expect(cfg.byKey[key.id].content).toBe("K");
    expect(cfg.byModel["kr/x"].turns).toHaveLength(2);
    expect((await repo.getPromptTemplates()).Lib.content).toBe("T");
  });

  it("a dry run changes nothing and reports the plan without prompt text", async () => {
    await repo.savePromptInjection("model", "kr/keep", { mode: "single", content: "KEEP-ME" });
    const exported = { kind: EXPORT_KIND, version: 1, byModel: { "kr/keep": single("REPLACEMENT-TEXT"), "kr/add": single("ADDED-TEXT") } };
    const dry = await repo.importPromptInjections(exported, { onConflict: "overwrite" });
    expect(dry).toMatchObject({ ok: true, applied: false, summary: { new: 1, overwrite: 1, skip: 0 } });
    expect(JSON.stringify(dry)).not.toMatch(/REPLACEMENT-TEXT|ADDED-TEXT|KEEP-ME/);
    const cfg = await repo.getPromptInjectionConfig();
    expect(cfg.byModel["kr/keep"].content).toBe("KEEP-ME");
    expect(cfg.byModel["kr/add"]).toBeUndefined();
  });

  it("skip keeps what exists, overwrite replaces it", async () => {
    await repo.savePromptInjection("model", "kr/x", { mode: "single", content: "OLD" });
    const data = { kind: EXPORT_KIND, version: 1, byModel: { "kr/x": single("NEW") } };
    await repo.importPromptInjections(data, { apply: true });
    expect((await repo.getPromptInjectionConfig()).byModel["kr/x"].content).toBe("OLD");
    await repo.importPromptInjections(data, { apply: true, onConflict: "overwrite" });
    expect((await repo.getPromptInjectionConfig()).byModel["kr/x"].content).toBe("NEW");
  });

  it("an imported key entry lands on the local key matched by name, never on a missing id", async () => {
    const key = await keys.createApiKey("Matched by name", "machine-1");
    const data = { kind: EXPORT_KIND, version: 1, byKey: [{ keyId: "id-from-another-instance", keyName: "Matched by name", entry: single("K") }, { keyId: "ghost", keyName: "Nobody", entry: single("X") }] };
    const res = await repo.importPromptInjections(data, { apply: true });
    expect(res.summary).toEqual({ new: 1, overwrite: 0, skip: 1 });
    const cfg = await repo.getPromptInjectionConfig();
    expect(Object.keys(cfg.byKey)).toContain(key.id);
    expect(cfg.byKey["ghost"]).toBeUndefined();
    expect(cfg.byKey["id-from-another-instance"]).toBeUndefined();
  });

  it("refuses a file that is not an export and writes nothing", async () => {
    const before = await repo.getPromptInjectionConfig();
    const res = await repo.importPromptInjections({ kind: "other", version: 1, global: single("X") }, { apply: true });
    expect(res.ok).toBe(false);
    expect((await repo.getPromptInjectionConfig()).global).toEqual(before.global);
  });

  it("stack preview lists the layers in order, with sizes and no prompt text", async () => {
    const key = await keys.createApiKey("Preview key", "machine-1");
    await repo.savePromptInjection("global", null, { mode: "single", content: "GGGG", position: "append" });
    await repo.savePromptInjection("key", key.id, { mode: "single", content: "KK", position: "prepend" });
    await repo.savePromptInjection("model", "kr/p", { mode: "chat", turns: [{ role: "user", content: "hello" }, { role: "assistant", content: "hi" }] });
    const p = await repo.previewPromptInjectionStack({ model: "kr/p", apiKeyId: key.id });
    expect(p.layers.map((l) => l.scope)).toEqual(["global", "key", "model"]);
    expect(p.layers[2]).toMatchObject({ mode: "chat", turns: 2, chars: 7 });
    expect(p.result).toEqual({ systemBefore: 2, systemAfter: 4, turns: 2 });
    expect(JSON.stringify(p)).not.toMatch(/GGGG|"KK"|hello/);
    const other = await repo.previewPromptInjectionStack({ model: "kr/other", apiKeyId: null });
    expect(other.layers.map((l) => l.scope)).toEqual(["global"]);
  });

  it("stack preview reports a paused layer instead of silently omitting it", async () => {
    await repo.savePromptInjection("model", "kr/paused", { mode: "single", content: "x", enabled: false });
    const p = await repo.previewPromptInjectionStack({ model: "kr/paused" });
    expect(p.layers).toEqual([]);
    expect(p.paused).toEqual([{ scope: "model", name: null }]);
  });
});
