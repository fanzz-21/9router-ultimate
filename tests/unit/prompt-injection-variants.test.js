import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  EMPTY_CONFIG,
  MAX_VARIANTS,
  applyLockedSampling,
  cleanBackingModel,
  cleanConfig,
  cleanSampling,
  cleanVariant,
  cleanVariantMap,
  cleanVariantName,
  isReservedVariantName,
  planInjection,
  resolveStack,
} from "../../src/lib/promptInjection/normalize.js";
import { EXPORT_KIND, buildExport, parseImport, planImport } from "../../src/lib/promptInjection/transfer.js";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "prompt-injection-variants-"));

const single = (content, extra = {}) => ({ mode: "single", content, position: "append", enabled: true, ...extra });
// Model Studio stores the canonical provider id, so "kr/..." is kept as "kiro/...".
const PICKED = "kr/claude-sonnet-4.5";
const CANON = "kiro/claude-sonnet-4.5";

describe("variant names and backing models", () => {
  it.each(["dahlunce", "my-persona", "v1.2_test", "A", "a".repeat(64)])("accepts %s", (name) => {
    expect(cleanVariantName(name)).toBe(name);
  });

  it.each(["", " ", "has space", "with/slash", "-lead", ".lead", "a".repeat(65), "naïve", "x:y", null, undefined, 5, {}, "global", "User", "AUTO", "auto"])("rejects %j", (name) => {
    expect(cleanVariantName(name)).toBeNull();
  });

  it("trims, and flags the reserved words case-insensitively", () => {
    expect(cleanVariantName("  persona  ")).toBe("persona");
    for (const w of ["global", "GLOBAL", " user ", "Auto"]) expect(isReservedVariantName(w)).toBe(true);
    expect(isReservedVariantName("persona")).toBe(false);
  });

  it("a backing model is provider/model with something on both sides", () => {
    expect(cleanBackingModel(" kr/claude-sonnet-4.5 ")).toBe("kr/claude-sonnet-4.5");
    expect(cleanBackingModel("dahl/deepseek-ai/DeepSeek-V4")).toBe("dahl/deepseek-ai/DeepSeek-V4");
    for (const bad of ["", "nomodel", "/model", "provider/", null, 4, "x/".repeat(200)]) expect(cleanBackingModel(bad)).toBeNull();
  });
});

describe("cleanSampling", () => {
  it("keeps in-range values and drops the rest", () => {
    expect(cleanSampling({ temperature: 0.7, top_p: 0.9, max_tokens: 512 })).toEqual({ temperature: 0.7, top_p: 0.9, max_tokens: 512 });
    expect(cleanSampling({ temperature: "1.5", max_tokens: "100" })).toEqual({ temperature: 1.5, max_tokens: 100 });
    expect(cleanSampling({ temperature: 0, top_p: 0 })).toEqual({ temperature: 0, top_p: 0 });
  });

  it.each([
    [{ temperature: -0.1 }], [{ temperature: 2.1 }], [{ top_p: 1.01 }], [{ top_p: -1 }], [{ max_tokens: 0 }], [{ max_tokens: 1.5 }], [{ max_tokens: 1_000_001 }],
    [{ temperature: "" }], [{ temperature: null }], [{ temperature: true }], [{ temperature: "abc" }], [{}], [null], ["x"], [undefined],
  ])("treats %j as no sampling", (input) => {
    expect(cleanSampling(input)).toBeNull();
  });

  it("blank fields mean the client's choice, not zero", () => {
    expect(cleanSampling({ temperature: "", top_p: "", max_tokens: "" })).toBeNull();
    expect(cleanSampling({ temperature: "", top_p: 0.5 })).toEqual({ top_p: 0.5 });
  });
});

describe("cleanVariant / cleanVariantMap", () => {
  it("needs both something to inject and a backing model", () => {
    expect(cleanVariant({ mode: "single", content: "x", model: "kr/a" }, "p")).toMatchObject({ name: "p", model: "kr/a", mode: "single" });
    expect(cleanVariant({ mode: "single", content: "x" }, "p")).toBeNull();
    expect(cleanVariant({ mode: "single", content: " ", model: "kr/a" }, "p")).toBeNull();
    expect(cleanVariant({ mode: "single", content: "x", model: "bare" }, "p")).toBeNull();
  });

  it("stores sampling only when something is set", () => {
    expect(cleanVariant({ content: "x", model: "kr/a", sampling: { temperature: 0.2 } }, "p").sampling).toEqual({ temperature: 0.2 });
    expect("sampling" in cleanVariant({ content: "x", model: "kr/a", sampling: {} }, "p")).toBe(false);
  });

  it("the name on the record is the variant's name, whatever the entry says", () => {
    expect(cleanVariant({ content: "x", model: "kr/a", name: "something else" }, "persona").name).toBe("persona");
  });

  it("drops bad names and entries, caps the count, and survives garbage", () => {
    const map = cleanVariantMap({ ok: { content: "x", model: "kr/a" }, "bad name": { content: "x", model: "kr/a" }, global: { content: "x", model: "kr/a" }, empty: { content: "", model: "kr/a" }, nomodel: { content: "x" }, __proto__: { content: "x", model: "kr/a" } });
    expect(Object.keys(map)).toEqual(["ok"]);
    const many = Object.fromEntries(Array.from({ length: MAX_VARIANTS + 40 }, (_, i) => [`v${i}`, { content: "x", model: "kr/a" }]));
    expect(Object.keys(cleanVariantMap(many))).toHaveLength(MAX_VARIANTS);
    for (const bad of [null, undefined, 3, "s", []]) expect(cleanVariantMap(bad)).toEqual({});
  });

  it("cleanConfig carries variants and EMPTY_CONFIG has the slot", () => {
    expect(cleanConfig({ byVariant: { p: { content: "x", model: "kr/a" } } }).byVariant.p.model).toBe("kr/a");
    expect(EMPTY_CONFIG.byVariant).toEqual({});
  });
});

describe("resolveStack with variants", () => {
  const cfg = {
    global: single("G", { name: "global" }),
    byKey: { k1: single("K", { name: "key" }) },
    byModel: { "kr/x": single("M", { name: "model" }) },
    byVariant: { persona: { ...single("V", { name: "persona" }), model: "kr/x", sampling: { temperature: 0.3 } }, paused: { ...single("P", { enabled: false }), model: "kr/x" } },
  };

  it("stacks global, key, then the variant, in that order", () => {
    const stack = resolveStack(cfg, { apiKeyId: "k1", modelNames: ["persona", "persona", "kr/x"] });
    expect(stack.map((s) => [s.scope, s.target])).toEqual([["global", "global"], ["key", "k1"], ["variant", "persona"]]);
  });

  it("picking a variant suppresses the model layer, so the two never both apply", () => {
    const stack = resolveStack(cfg, { modelNames: ["persona", "kr/x"] });
    expect(stack.some((s) => s.scope === "model")).toBe(false);
  });

  it("the raw model still gets its own (older) model injection and never the variant's prompt", () => {
    const stack = resolveStack(cfg, { modelNames: ["kr/x"] });
    expect(stack.map((s) => s.scope)).toEqual(["global", "model"]);
    expect(stack.some((s) => s.scope === "variant")).toBe(false);
  });

  it("a paused variant adds nothing yet still hides the model layer", () => {
    const stack = resolveStack(cfg, { modelNames: ["paused", "kr/x"] });
    expect(stack.map((s) => s.scope)).toEqual(["global"]);
  });

  it("a variant is only matched by an exact name, and inherited object keys are not names", () => {
    expect(resolveStack(cfg, { modelNames: ["Persona"] }).some((s) => s.scope === "variant")).toBe(false);
    expect(resolveStack(cfg, { modelNames: ["constructor", "__proto__", "toString"] }).some((s) => s.scope === "variant")).toBe(false);
  });
});

describe("planInjection with variants", () => {
  const stack = [
    { scope: "global", target: "global", mode: "single", position: "append", content: "G", name: "global" },
    { scope: "variant", target: "persona", mode: "single", position: "prepend", content: "V", name: "persona", sampling: { temperature: 0.3, max_tokens: 200 } },
  ];

  it("takes sampling from the variant layer and lists the layers by coordinate only", () => {
    const plan = planInjection(stack);
    expect(plan.sampling).toEqual({ temperature: 0.3, max_tokens: 200 });
    expect(plan.layers).toEqual([{ scope: "global", target: "global" }, { scope: "variant", target: "persona" }]);
    expect(JSON.stringify(plan.layers)).not.toMatch(/"G"|"V"/);
  });

  it("has no sampling without a variant, and an empty stack plans nothing", () => {
    expect(planInjection([stack[0]]).sampling).toBeNull();
    expect(planInjection([])).toMatchObject({ sampling: null, layers: [] });
  });
});

describe("applyLockedSampling", () => {
  const body = { model: "m", messages: [{ role: "user", content: "x" }], temperature: 1, top_p: 0.5, max_tokens: 10, stream: true };

  it("overrides only the locked values and leaves the rest alone", () => {
    expect(applyLockedSampling(body, { temperature: 0.2 })).toEqual({ ...body, temperature: 0.2 });
    expect(applyLockedSampling(body, { top_p: 1, max_tokens: 99 })).toEqual({ ...body, top_p: 1, max_tokens: 99 });
  });

  it("adds a value the client did not send, and does not mutate the input", () => {
    const plain = { model: "m", messages: [] };
    const out = applyLockedSampling(plain, { temperature: 0 });
    expect(out.temperature).toBe(0);
    expect("temperature" in plain).toBe(false);
  });

  it("returns the body as it was when there is nothing to lock or it is not chat-shaped", () => {
    expect(applyLockedSampling(body, null)).toBe(body);
    const gemini = { contents: [{ role: "user", parts: [{ text: "x" }] }] };
    expect(applyLockedSampling(gemini, { temperature: 0.1 })).toBe(gemini);
    expect(applyLockedSampling(null, { temperature: 0.1 })).toBeNull();
  });
});

describe("export and import carry variants", () => {
  const config = { global: null, byKey: {}, byModel: {}, byVariant: { persona: { ...single("V", { name: "persona" }), model: "kr/x", sampling: { temperature: 0.4 } } } };

  it("writes variants with their model and sampling, and reads them back", () => {
    const out = buildExport({ config, keys: [], templates: {} });
    expect(out.variants.persona).toMatchObject({ model: "kr/x", sampling: { temperature: 0.4 } });
    const parsed = parseImport(JSON.parse(JSON.stringify(out)));
    expect(parsed.ok).toBe(true);
    expect(parsed.candidates).toHaveLength(1);
    expect(parsed.candidates[0]).toMatchObject({ scope: "variant", target: "persona", entry: { model: "kr/x", sampling: { temperature: 0.4 } } });
  });

  it("an export from before variants (no variants field) still imports", () => {
    expect(parseImport({ kind: EXPORT_KIND, version: 1, byModel: { "kr/x": single("M") } }).ok).toBe(true);
  });

  it("refuses a malformed variants container, and marks a variant with no model unusable", () => {
    expect(parseImport({ kind: EXPORT_KIND, version: 1, variants: [] }).ok).toBe(false);
    const parsed = parseImport({ kind: EXPORT_KIND, version: 1, variants: { ok: { content: "x", model: "kr/a" }, nomodel: { content: "x" }, "bad name": { content: "x", model: "kr/a" } } });
    expect(parsed.candidates.map((c) => [c.target, !!c.entry])).toEqual([["ok", true], ["nomodel", false], ["bad name", false]]);
  });

  it("plans a variant as new or overwrite, skipping names that clash with something else", () => {
    const st = { config: { ...config }, keys: [], templates: {}, variantProblems: { taken: "\"taken\" is already used by a combo. Pick another name." } };
    const cands = [
      { scope: "variant", target: "persona", entry: cleanVariant({ content: "N", model: "kr/y" }, "persona") },
      { scope: "variant", target: "fresh", entry: cleanVariant({ content: "N", model: "kr/y" }, "fresh") },
      { scope: "variant", target: "taken", entry: cleanVariant({ content: "N", model: "kr/y" }, "taken") },
    ];
    expect(planImport(cands, st, "overwrite").map((r) => r.action)).toEqual(["overwrite", "new", "skip"]);
    expect(planImport(cands, st, "skip").map((r) => r.action)).toEqual(["skip", "new", "skip"]);
    expect(planImport(cands, st)[2].reason).toMatch(/combo/);
    expect(planImport(cands, st)[1].label).toBe('Variant "fresh" serving kr/y');
  });

  it("stops adding variants at the limit", () => {
    const full = Object.fromEntries(Array.from({ length: MAX_VARIANTS }, (_, i) => [`v${i}`, { ...single("x"), model: "kr/a" }]));
    const rows = planImport([{ scope: "variant", target: "extra", entry: cleanVariant({ content: "x", model: "kr/a" }, "extra") }], { config: { byVariant: full, byKey: {}, byModel: {} }, keys: [], templates: {} });
    expect(rows[0]).toMatchObject({ action: "skip", reason: "There are too many variants" });
  });
});

// ---------------------------------------------------------------- Model Studio + storage (real SQLite)
describe("variants against a real database", () => {
  let repo, variants, studio, combos, aliases, keys, stats;
  const names = [];
  beforeAll(async () => {
    repo = await import("../../src/lib/db/repos/promptInjectionRepo.js");
    variants = await import("../../src/lib/db/repos/promptVariantRepo.js");
    studio = await import("../../src/lib/db/repos/modelEditorRepo.js");
    combos = await import("../../src/lib/db/repos/combosRepo.js");
    aliases = await import("../../src/lib/db/repos/aliasRepo.js");
    keys = await import("../../src/lib/db/repos/apiKeysRepo.js");
    stats = await import("../../src/lib/db/repos/promptInjectionStatsRepo.js");
  });
  beforeEach(async () => {
    for (const v of await variants.listVariants()) await variants.deleteVariant(v.name);
    for (const m of await studio.getStudioModels()) await studio.deleteStudioModel(m.callName);
  });
  const save = (name, extra = {}) => variants.saveVariant({ name, model: PICKED, mode: "single", content: `prompt for ${name}`, ...extra });

  it("creating a variant also makes the name callable through Model Studio", async () => {
    const res = await save("persona");
    expect(res.ok).toBe(true);
    const model = await studio.getStudioModel("persona");
    expect(model).toMatchObject({ callName: "persona", provider: "kiro", model: "claude-sonnet-4.5", ownedBy: "variant" });
    const [v] = await variants.listVariants();
    expect(v).toMatchObject({ name: "persona", model: CANON, routable: true, content: "prompt for persona" });
  });

  it("the prompt reaches a request made with the variant name and not one made with the raw model", async () => {
    await save("persona");
    const viaName = await repo.resolvePromptInjectionPlan({ modelNames: ["persona", "persona", CANON] });
    expect(viaName.append).toBe("prompt for persona");
    const viaRaw = await repo.resolvePromptInjectionPlan({ modelNames: [CANON, PICKED] });
    expect(viaRaw.append).toBe("");
  });

  it("two variants can put different prompts on the same model", async () => {
    await save("formal", { content: "Be formal." });
    await save("casual", { content: "Be casual." });
    expect((await repo.resolvePromptInjectionPlan({ modelNames: ["formal"] })).append).toBe("Be formal.");
    expect((await repo.resolvePromptInjectionPlan({ modelNames: ["casual"] })).append).toBe("Be casual.");
  });

  it("locked sampling is part of the plan and a chat script works as a variant too", async () => {
    await save("tuned", { sampling: { temperature: 0.1, max_tokens: 64 } });
    expect((await repo.resolvePromptInjectionPlan({ modelNames: ["tuned"] })).sampling).toEqual({ temperature: 0.1, max_tokens: 64 });
    await save("scripted", { mode: "chat", content: undefined, turns: [{ role: "user", content: "hi" }, { role: "assistant", content: "hello" }] });
    expect((await repo.resolvePromptInjectionPlan({ modelNames: ["scripted"] })).turns).toHaveLength(2);
  });

  it("a paused variant keeps the name working but adds no prompt and no locked sampling", async () => {
    await save("quiet", { enabled: false, sampling: { temperature: 0.1 } });
    const plan = await repo.resolvePromptInjectionPlan({ modelNames: ["quiet"] });
    expect(plan).toMatchObject({ append: "", sampling: null });
    expect(await studio.getStudioModel("quiet")).toBeTruthy();
  });

  it.each([
    [{ name: "" }, /name/i], [{ name: "has space" }, /usable name/i], [{ name: "a/b" }, /usable name/i], [{ name: "global" }, /reserved/i], [{ name: "auto" }, /reserved/i],
    [{ model: "" }, /provider\/model/i], [{ model: "nomodel" }, /provider\/model/i], [{ content: " " }, /prompt/i],
  ])("refuses %j", async (override, message) => {
    const res = await save("candidate", override);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(message);
    expect(await variants.listVariants()).toEqual([]);
  });

  it("refuses a name used by a combo, an alias or another Model Studio model, and writes nothing", async () => {
    await combos.createCombo({ name: "mycombo", models: ["kr/claude-sonnet-4.5"] });
    await aliases.setModelAlias("myalias", "kr/claude-sonnet-4.5");
    await studio.setStudioModel({ callName: "studiomodel", targetModel: "kr/claude-sonnet-4.5" });
    for (const [name, why] of [["mycombo", /combo/], ["myalias", /alias/], ["studiomodel", /Model Studio/]]) {
      const res = await save(name);
      expect(res.ok, name).toBe(false);
      expect(res.error).toMatch(why);
    }
    expect(await variants.listVariants()).toEqual([]);
    expect((await studio.getStudioModel("studiomodel")).callName).toBe("studiomodel");
    await aliases.deleteModelAlias("myalias");
    for (const c of await combos.getCombos()) await combos.deleteCombo(c.id);
  });

  it("updating a variant keeps its Model Studio settings, and changes the model it serves", async () => {
    await save("persona");
    await studio.setStudioModel({ callName: "persona", targetModel: "kr/claude-sonnet-4.5", displayName: "Nice name", ownedBy: "variant", contextWindow: 123456, inputMultiplier: 2 });
    const res = await save("persona", { model: "kr/claude-opus-4.5", content: "changed" });
    expect(res.ok).toBe(true);
    const model = await studio.getStudioModel("persona");
    expect(model).toMatchObject({ model: "claude-opus-4.5", displayName: "Nice name", contextWindow: 123456, inputMultiplier: 2 });
    expect((await variants.listVariants())[0].content).toBe("changed");
  });

  it("renaming moves the prompt and the callable name, and the keys that listed the old name follow", async () => {
    await save("old-name");
    const key = await keys.createApiKey("Restricted", "machine-1", { allowedModels: "old-name,kr/other" });
    const res = await save("new-name", { previousName: "old-name" });
    expect(res.ok).toBe(true);
    expect((await variants.listVariants()).map((v) => v.name)).toEqual(["new-name"]);
    expect(await studio.getStudioModel("old-name")).toBeNull();
    expect(await studio.getStudioModel("new-name")).toBeTruthy();
    expect((await repo.resolvePromptInjectionPlan({ modelNames: ["old-name"] })).append).toBe("");
    expect((await repo.resolvePromptInjectionPlan({ modelNames: ["new-name"] })).append).toBe("prompt for new-name");
    const after = (await keys.getApiKeys()).find((k) => k.id === key.id);
    expect(after.allowedModels.split(/[\s,]+/)).toContain("new-name");
    expect(after.allowedModels.split(/[\s,]+/)).not.toContain("old-name");
  });

  it("renaming onto an existing variant, or from one that does not exist, is refused and changes nothing", async () => {
    await save("a-one");
    await save("b-two");
    const onto = await save("b-two", { previousName: "a-one" });
    expect(onto.ok).toBe(false);
    expect(onto.error).toMatch(/already a variant/);
    const ghost = await save("c-three", { previousName: "ghost" });
    expect(ghost.ok).toBe(false);
    expect((await variants.listVariants()).map((v) => v.name)).toEqual(["a-one", "b-two"]);
  });

  it("deleting removes the prompt and the name, and reports a key left with no models", async () => {
    await save("gone");
    const key = await keys.createApiKey("Only gone", "machine-1", { allowedModels: "gone" });
    const res = await variants.deleteVariant("gone");
    expect(res.ok).toBe(true);
    expect(res.keysLeftForReview).toContain("Only gone");
    expect(await studio.getStudioModel("gone")).toBeNull();
    expect((await repo.resolvePromptInjectionPlan({ modelNames: ["gone"] })).append).toBe("");
    expect((await variants.deleteVariant("gone")).ok).toBe(false);
    await keys.deleteApiKey(key.id);
  });

  it("flags a variant whose Model Studio entry was deleted behind its back", async () => {
    await save("orphan");
    await studio.deleteStudioModel("orphan");
    expect((await variants.listVariants())[0]).toMatchObject({ name: "orphan", routable: false });
    expect((await save("orphan")).ok).toBe(true);
    expect((await variants.listVariants())[0].routable).toBe(true);
  });

  it("shows where Model Studio really points, when it was changed there", async () => {
    await save("moved");
    await studio.setStudioModel({ callName: "moved", targetModel: "kr/claude-haiku-4.5", ownedBy: "variant" });
    expect((await variants.listVariants())[0].model).toBe("kr/claude-haiku-4.5");
  });

  it("export then import round-trips variants, and an import cannot take a name a combo holds", async () => {
    await save("persona", { sampling: { temperature: 0.4 } });
    const exported = JSON.parse(JSON.stringify(await repo.exportPromptInjections()));
    expect(exported.variants.persona).toMatchObject({ model: CANON, sampling: { temperature: 0.4 } });
    await variants.deleteVariant("persona");
    const back = await repo.importPromptInjections(exported, { apply: true });
    expect(back.summary).toMatchObject({ new: 1, skip: 0 });
    expect(await studio.getStudioModel("persona")).toBeTruthy();
    expect((await repo.resolvePromptInjectionPlan({ modelNames: ["persona"] })).sampling).toEqual({ temperature: 0.4 });

    await variants.deleteVariant("persona");
    await combos.createCombo({ name: "persona", models: ["kr/claude-sonnet-4.5"] });
    // The preview must already say so, before anything is applied.
    const preview = await repo.importPromptInjections(exported);
    expect(preview).toMatchObject({ applied: false, summary: { new: 0, skip: 1 } });
    expect(preview.plan[0].reason).toMatch(/combo/);
    const blocked = await repo.importPromptInjections(exported, { apply: true });
    expect(blocked.summary).toMatchObject({ new: 0, skip: 1 });
    expect(blocked.plan[0].reason).toMatch(/combo/);
    expect(await variants.listVariants()).toEqual([]);
    for (const c of await combos.getCombos()) await combos.deleteCombo(c.id);
  });

  it("an import dry run does not create the Model Studio name", async () => {
    const data = { kind: EXPORT_KIND, version: 1, variants: { dry: { content: "x", model: "kr/claude-sonnet-4.5" } } };
    const dry = await repo.importPromptInjections(data);
    expect(dry.summary.new).toBe(1);
    expect(await studio.getStudioModel("dry")).toBeNull();
    expect(await variants.listVariants()).toEqual([]);
  });

  it("stack preview shows the variant layer, its model and sampling, and a paused variant", async () => {
    await save("persona", { sampling: { temperature: 0.4 } });
    const p = await repo.previewPromptInjectionStack({ model: "persona" });
    expect(p.layers.at(-1)).toMatchObject({ scope: "variant", target: "persona", model: CANON, sampling: { temperature: 0.4 } });
    await save("persona", { enabled: false });
    const paused = await repo.previewPromptInjectionStack({ model: "persona" });
    expect(paused.paused).toEqual([{ scope: "variant", name: "persona" }]);
    expect(paused.layers.some((l) => l.scope === "variant")).toBe(false);
  });

  it("usage counters count layers per request, by coordinate, and never store text", async () => {
    stats.resetPromptInjectionStatsBuffer();
    const layers = [{ scope: "global", target: "global" }, { scope: "variant", target: "persona" }];
    stats.recordPromptInjectionFire(layers);
    stats.recordPromptInjectionFire([{ scope: "variant", target: "persona" }]);
    stats.recordPromptInjectionFire([]);
    stats.recordPromptInjectionFire(null);
    const live = await stats.getPromptInjectionStats(7);
    expect(live.totals.requests).toBe(2);
    expect(live.totals.byScope).toMatchObject({ global: 1, variant: 2 });
    expect(live.totals.byTarget["variant:persona"]).toBe(2);
    await stats.flushPromptInjectionStats();
    const flushed = await stats.getPromptInjectionStats(7);
    expect(flushed.totals.byTarget["variant:persona"]).toBe(2);
    expect(JSON.stringify(flushed)).not.toMatch(/prompt for/);
    const old = await stats.getPromptInjectionStats(7, Date.now() + 30 * 86_400_000);
    expect(old.totals.requests).toBe(0);
  });

  it("counters ignore prototype-polluting names", async () => {
    stats.resetPromptInjectionStatsBuffer();
    stats.recordPromptInjectionFire([{ scope: "__proto__", target: "x" }, { scope: "variant", target: "__proto__" }]);
    const s = await stats.getPromptInjectionStats(1);
    expect(Object.prototype.hasOwnProperty.call(s.totals.byScope, "__proto__")).toBe(false);
    for (const bad of ["__proto__", "constructor", "prototype"]) {
      expect(Object.prototype.hasOwnProperty.call(s.totals.byScope, bad)).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(s.totals.byTarget, bad)).toBe(false);
    }
    expect({}.polluted).toBeUndefined();
    await stats.flushPromptInjectionStats();
  });
});

describe("an import whose variant cannot be saved at apply time", () => {
  it("reports it as skipped and leaves nothing half-written", async () => {
    const { vi } = await import("vitest");
    vi.resetModules();
    vi.doMock("../../src/lib/db/repos/promptVariantRepo.js", () => ({
      nameProblem: async () => null,
      listVariants: async () => [],
      saveVariant: async () => ({ ok: false, error: "boom: could not save" }),
    }));
    try {
      const repo = await import("../../src/lib/db/repos/promptInjectionRepo.js");
      const data = { kind: EXPORT_KIND, version: 1, variants: { half: { content: "x", model: "kr/claude-sonnet-4.5" } }, byModel: { "kr/other": { mode: "single", content: "kept going" } } };
      const res = await repo.importPromptInjections(data, { apply: true });
      expect(res.summary).toEqual({ new: 1, overwrite: 0, skip: 1 });
      const row = res.plan.find((r) => r.scope === "variant");
      expect(row).toMatchObject({ action: "skip", reason: "boom: could not save" });
      expect((await repo.getPromptInjectionConfig()).byVariant.half).toBeUndefined();
      expect((await repo.getPromptInjectionConfig()).byModel["kr/other"].content).toBe("kept going");
    } finally {
      vi.doUnmock("../../src/lib/db/repos/promptVariantRepo.js");
      vi.resetModules();
    }
  });
});
