import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  EXPORT_KIND,
  MAX_READABLE_VERSION,
  buildExport,
  parseImport,
  planImport,
} from "../../src/lib/promptInjection/transfer.js";
import {
  cleanConfig,
  cleanKeyModelMap,
  resolveStack,
  EMPTY_CONFIG,
} from "../../src/lib/promptInjection/normalize.js";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "prompt-injection-ultra-"));
const ultra = JSON.parse(readFileSync(resolve(__dirname, "fixtures/ultra-export-v2.json"), "utf8"));
const single = (content, extra = {}) => ({ mode: "single", content, position: "append", enabled: true, ...extra });

describe("the ultra layout is the version we can read, not the one we write", () => {
  it("writes version 1 but reads up to version 2", () => {
    expect(MAX_READABLE_VERSION).toBe(2);
    expect(buildExport({ config: EMPTY_CONFIG, keys: [], templates: {} }).version).toBe(1);
  });
  it("still refuses something newer than it can read", () => {
    expect(parseImport({ kind: EXPORT_KIND, version: 3 }).ok).toBe(false);
  });
});

describe("cleanKeyModelMap", () => {
  it("keeps a nested key -> model -> injection map and drops junk", () => {
    const out = cleanKeyModelMap({ k1: { "m/a": single("x"), empty: single("") }, bad: 5, __proto__: { "m/a": single("x") }, k2: {} });
    expect(Object.keys(out)).toEqual(["k1"]);
    expect(Object.keys(out.k1)).toEqual(["m/a"]);
    expect(cleanKeyModelMap(null)).toEqual({});
  });
  it("cleanConfig carries byKeyModel and EMPTY_CONFIG has the slot", () => {
    expect(cleanConfig({ byKeyModel: { k1: { "m/a": single("x") } } }).byKeyModel.k1["m/a"].content).toBe("x");
    expect(EMPTY_CONFIG.byKeyModel).toEqual({});
  });
});

describe("resolveStack with a key+model layer", () => {
  const cfg = {
    global: single("G", { name: "global" }),
    byKey: {},
    byModel: { "kr/x": single("M", { name: "model" }) },
    byVariant: { persona: { ...single("V", { name: "persona" }), model: "kr/x" } },
    byKeyModel: { k1: { "kr/x": single("KM", { name: "keymodel" }) } },
  };
  it("adds the key+model layer after the model layer, only for that key and model", () => {
    const stack = resolveStack(cfg, { apiKeyId: "k1", modelNames: ["kr/x"] });
    expect(stack.map((s) => s.scope)).toEqual(["global", "model", "keyModel"]);
    expect(stack.at(-1).target).toBe("k1::kr/x");
  });
  it("does not add it for a different key or model", () => {
    expect(resolveStack(cfg, { apiKeyId: "other", modelNames: ["kr/x"] }).some((s) => s.scope === "keyModel")).toBe(false);
    expect(resolveStack(cfg, { apiKeyId: "k1", modelNames: ["kr/y"] }).some((s) => s.scope === "keyModel")).toBe(false);
  });
  it("a variant pick suppresses the key+model layer, same as it suppresses the model layer", () => {
    const stack = resolveStack(cfg, { apiKeyId: "k1", modelNames: ["persona", "kr/x"] });
    expect(stack.map((s) => s.scope)).toEqual(["global", "variant"]);
  });
});

describe("parseImport reads a real ultra v2 export", () => {
  const parsed = parseImport(ultra);
  it("accepts it and finds every coordinate", () => {
    expect(parsed.ok).toBe(true);
    const byScope = {};
    for (const c of parsed.candidates) byScope[c.scope] = (byScope[c.scope] || 0) + 1;
    expect(byScope).toMatchObject({ global: 1, key: 1, variant: 2, model: 1, keyModel: 1, template: 1 });
  });
  it("maps userPrompts to key, variants to variant (with model and sampling), prompts to model", () => {
    const variant = parsed.candidates.find((c) => c.scope === "variant" && c.target === "pirate-glm");
    expect(variant.entry).toMatchObject({ model: "dai/glm-5.3-flash", content: "Start every reply with AHOY.", sampling: { temperature: 0.3, max_tokens: 200 } });
    expect(parsed.candidates.find((c) => c.scope === "key").target).toBe("key-id-from-another-instance");
    expect(parsed.candidates.find((c) => c.scope === "model").target).toBe("dai/qwen3.8-flash");
    expect(parsed.candidates.find((c) => c.scope === "template").target).toBe("Friendly persona");
  });
  it("maps keyModelPrompts to the key+model coordinate", () => {
    const km = parsed.candidates.find((c) => c.scope === "keyModel");
    expect(km.target).toBe("key-id-from-another-instance::dai/glm-5.3-flash");
    expect(km.entry.content).toBe("key+model combo prompt");
  });

  it("refuses an ultra file with a malformed container", () => {
    expect(parseImport({ ...ultra, variants: [] }).ok).toBe(false);
    expect(parseImport({ ...ultra, userPrompts: 5 }).ok).toBe(false);
    expect(parseImport({ ...ultra, keyModelPrompts: [] }).ok).toBe(false);
  });

  it("reports an ultra preset block as unsupported here rather than dropping it silently", () => {
    const withPresets = parseImport({ ...ultra, presets: [{ name: "p1" }, { name: "p2" }] });
    expect(withPresets.unsupported).toHaveLength(2);
    expect(withPresets.unsupported[0]).toMatchObject({ scope: "unsupported" });
  });
});

describe("planImport over an ultra export", () => {
  const keys = [{ id: "key-id-from-another-instance", name: "Laptop" }];
  const state = { config: { global: null, byKey: {}, byModel: {}, byVariant: {}, byKeyModel: {} }, keys, templates: {}, variantProblems: {} };

  it("plans the key and key+model entries onto the local key id, and lists a preset as skipped", () => {
    const parsed = parseImport({ ...ultra, presets: [{ name: "p1" }] });
    const rows = planImport(parsed.candidates, { ...state, unsupported: parsed.unsupported });
    const km = rows.find((r) => r.scope === "keyModel");
    expect(km).toMatchObject({ action: "new", target: "key-id-from-another-instance::dai/glm-5.3-flash" });
    expect(rows.find((r) => r.scope === "key").action).toBe("new");
    const preset = rows.find((r) => r.scope === "unsupported");
    expect(preset).toMatchObject({ action: "skip" });
    expect(preset.reason).toMatch(/no equivalent/i);
  });

  it("a key coordinate whose id and name are both unknown here is skipped with a reason", () => {
    const parsed = parseImport(ultra);
    const rows = planImport(parsed.candidates, { config: state.config, keys: [], templates: {}, variantProblems: {} });
    for (const scope of ["key", "keyModel"]) {
      expect(rows.find((r) => r.scope === scope)).toMatchObject({ action: "skip" });
    }
  });
});

// ---------------------------------------------------------------- storage (real SQLite)
describe("importing an ultra export, end to end against the database", () => {
  let repo, keys, variants, studio;
  beforeAll(async () => {
    repo = await import("../../src/lib/db/repos/promptInjectionRepo.js");
    keys = await import("../../src/lib/db/repos/apiKeysRepo.js");
    variants = await import("../../src/lib/db/repos/promptVariantRepo.js");
    studio = await import("../../src/lib/db/repos/modelEditorRepo.js");
  });
  beforeEach(async () => {
    await repo.deletePromptInjection("global");
    for (const m of Object.keys((await repo.getPromptInjectionConfig()).byModel)) await repo.deletePromptInjection("model", m);
    for (const v of await variants.listVariants()) await variants.deleteVariant(v.name);
    for (const name of Object.keys(await repo.getPromptTemplates())) await repo.deletePromptTemplate(name);
    await repo.writeKeyModelMap({});
  });

  it("restores global, the key (matched by name), the variants, the model prompt, key+model and the library", async () => {
    const key = await keys.createApiKey("Laptop", "m1");
    // A real restore onto this instance uses this instance's key id. Rewrite the foreign id to the
    // local one (ultra's v2 file records only ids for key and key+model, no names to match by).
    const old = "key-id-from-another-instance";
    const file = JSON.parse(JSON.stringify(ultra).split(old).join(key.id));
    const res = await repo.importPromptInjections(file, { apply: true });
    expect(res.applied).toBe(true);
    expect(res.summary.new).toBeGreaterThanOrEqual(6);
    expect(res.summary.skip).toBe(0);

    const cfg = await repo.getPromptInjectionConfig();
    expect(cfg.global.content).toBe("Always answer in English.");
    expect(cfg.byKey[key.id].content).toBe("This key is for testing.");
    expect(cfg.byModel["dai/qwen3.8-flash"].content).toBe("Legacy per-model prompt.");
    expect(cfg.byKeyModel[key.id]["dai/glm-5.3-flash"].content).toBe("key+model combo prompt");
    expect((await repo.getPromptTemplates())["Friendly persona"].content).toBe("Be warm and concise.");

    const names = (await variants.listVariants()).map((v) => v.name).sort();
    expect(names).toEqual(["pirate-glm", "scripted-ds"]);
    expect(await studio.getStudioModel("pirate-glm")).toBeTruthy();

    // What a request actually receives proves the coordinates landed where they resolve.
    const viaVariant = await repo.resolvePromptInjectionPlan({ rawApiKey: key.key, modelNames: ["pirate-glm"] });
    expect(viaVariant.append).toContain("AHOY");
    const viaKeyModel = await repo.resolvePromptInjectionPlan({ rawApiKey: key.key, modelNames: ["dai/glm-5.3-flash"] });
    expect(viaKeyModel.append).toContain("key+model combo prompt");
    await keys.deleteApiKey(key.id);
  });

  it("a dry run of an ultra file changes nothing", async () => {
    const before = await repo.getPromptInjectionConfig();
    const res = await repo.importPromptInjections(ultra);
    expect(res.applied).toBe(false);
    expect(res.summary.new).toBeGreaterThan(0);
    expect(await repo.getPromptInjectionConfig()).toEqual(before);
  });

  it("export then re-import round-trips a key+model entry", async () => {
    const key = await keys.createApiKey("RoundTrip", "m1");
    await repo.writeKeyModelMap({ [key.id]: { "dai/glm-5.3-flash": { mode: "single", content: "KM", position: "append", enabled: true } } });
    const exported = JSON.parse(JSON.stringify(await repo.exportPromptInjections()));
    expect(exported.byKeyModel).toHaveLength(1);
    expect(exported.byKeyModel[0]).toMatchObject({ keyId: key.id, keyName: "RoundTrip", model: "dai/glm-5.3-flash" });
    await repo.writeKeyModelMap({});
    await repo.importPromptInjections(exported, { apply: true });
    expect((await repo.getPromptInjectionConfig()).byKeyModel[key.id]["dai/glm-5.3-flash"].content).toBe("KM");
    await keys.deleteApiKey(key.id);
  });
});
