// Stored data written before the dash-free provider id rename (qoder-cn -> qdcn,
// minimax-code -> mm, xiaomi-mimo -> mimo, ...) must keep working. Nothing is
// rewritten in the database: reads normalise the id and lookups match both
// spellings. These tests seed rows exactly as an older build stored them.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, afterEach, vi } from "vitest";
import {
  LEGACY_PROVIDER_IDS,
  canonicalProviderId,
  canonicalProviderAlias,
  providerIdVariants,
  modelStringVariants,
  canonicalModelString,
  isRemovedProviderId,
} from "../../open-sse/providers/legacyIds.js";
import { parseAllowedModels, matchesAllowedModels, buildAllowedModelsSql } from "../../src/lib/db/repos/allowedModels.js";
import { resolveStack } from "../../src/lib/promptInjection/normalize.js";

describe("legacy provider id table", () => {
  it("maps every id the brief names to its dash-free id", () => {
    expect(canonicalProviderId("qoder-cn")).toBe("qdcn");
    expect(canonicalProviderId("minimax-code")).toBe("mm");
    expect(canonicalProviderId("minimax-code-global")).toBe("mmg");
    expect(canonicalProviderId("xiaomi-mimo")).toBe("mimo");
    expect(canonicalProviderId("grok-cli")).toBe("gcli");
    expect(canonicalProviderId("gemini-web")).toBe("gweb");
  });

  it("leaves current ids, custom node ids and removed providers unchanged", () => {
    for (const id of ["qdcn", "mm", "openai", "openai-compatible-chat-abc", "anthropic-compatible-xyz", "custom-embedding-1", "deepai"]) {
      expect(canonicalProviderId(id)).toBe(id);
    }
    expect(canonicalProviderId(undefined)).toBeUndefined();
    expect(LEGACY_PROVIDER_IDS["openai-compatible-chat-abc"]).toBeUndefined();
  });

  it("never treats a current id as legacy", () => {
    for (const [legacy] of Object.entries(LEGACY_PROVIDER_IDS)) {
      expect(canonicalProviderId(legacy)).not.toBe(legacy);
    }
  });

  it("lists the legacy spellings next to the current id", () => {
    expect(providerIdVariants("mm")).toEqual(expect.arrayContaining(["mm", "minimax-code"]));
    expect(providerIdVariants("minimax-code")).toEqual(expect.arrayContaining(["mm", "minimax-code"]));
    expect(providerIdVariants("openai-compatible-chat-abc")).toEqual(["openai-compatible-chat-abc"]);
  });

  it("maps stored aliases to the current primary alias", () => {
    expect(canonicalProviderAlias("alicode-intl")).toBe("alicodeintl");
    expect(canonicalProviderAlias("alicodeintl")).toBe("alicodeintl");
    expect(canonicalProviderAlias("something-custom")).toBe("something-custom");
  });

  it("rewrites only a legacy provider prefix of a model string", () => {
    expect(canonicalModelString("minimax-code/MiniMax-M2")).toBe("mm/MiniMax-M2");
    expect(canonicalModelString("mm/MiniMax-M2")).toBe("mm/MiniMax-M2");
    expect(canonicalModelString("bare-name")).toBe("bare-name");
    expect(modelStringVariants("mm/x")).toEqual(expect.arrayContaining(["mm/x", "minimax-code/x"]));
  });

  it("flags removed providers only when no registry entry claims the id", () => {
    expect(isRemovedProviderId("deepai")).toBe(true);
    expect(isRemovedProviderId("dai")).toBe(true);
    expect(isRemovedProviderId("mm")).toBe(false);
    expect(isRemovedProviderId(null)).toBe(false);
  });
});

describe("API key model restrictions saved with an old provider id", () => {
  it("still admit the same models under the new id, and the other way round", () => {
    const oldPatterns = parseAllowedModels("minimax-code/*,qoder-cn/auto");
    expect(matchesAllowedModels(oldPatterns, "mm/MiniMax-M2")).toBe(true);
    expect(matchesAllowedModels(oldPatterns, "qdcn/auto")).toBe(true);
    expect(matchesAllowedModels(oldPatterns, "minimax-code/MiniMax-M2")).toBe(true);
    expect(matchesAllowedModels(oldPatterns, "openai/gpt-5")).toBe(false);

    const newPatterns = parseAllowedModels("mm/*");
    expect(matchesAllowedModels(newPatterns, "minimax-code/MiniMax-M2")).toBe(true);
    expect(matchesAllowedModels(newPatterns, "mmg/other")).toBe(false);
  });

  it("widens the usage SQL filter to both spellings", () => {
    const { sql, params } = buildAllowedModelsSql(parseAllowedModels("mm/*"));
    expect(params).toEqual(expect.arrayContaining(["mm/%", "minimax-code/%"]));
    expect(sql).toContain("LIKE");
  });
});

describe("prompt injection targets saved with an old provider id", () => {
  const config = { global: null, byKey: {}, byVariant: {}, byKeyModel: {}, byModel: { "minimax-code/MiniMax-M2": { enabled: true, mode: "single", position: "prepend", content: "be brief" } } };
  it("applies to the same model addressed by its new id", () => {
    const stack = resolveStack(config, { modelNames: ["mm/MiniMax-M2"] });
    expect(stack.map((s) => s.scope)).toEqual(["model"]);
    expect(stack[0].content).toBe("be brief");
  });
  it("does not apply to another model", () => {
    expect(resolveStack(config, { modelNames: ["mm/Other"] })).toEqual([]);
  });
});

describe("database reads of rows stored under an old provider id", () => {
  const originalDataDir = process.env.DATA_DIR;
  let cleanup = () => {};

  afterEach(() => {
    vi.resetModules();
    cleanup();
    cleanup = () => {};
    if (originalDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = originalDataDir;
  });

  async function setup() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "9router-legacy-ids-"));
    process.env.DATA_DIR = dir;
    vi.resetModules();
    cleanup = () => fs.rmSync(dir, { recursive: true, force: true });
    const { getAdapter } = await import("@/lib/db/driver.js");
    const db = await getAdapter();
    // The driver may hand back a connection opened by an earlier test of this file.
    db.run(`DELETE FROM providerConnections`);
    db.run(`DELETE FROM kv WHERE scope IN ('customModels', 'disabledModels', 'pricing')`);
    return { db, dir };
  }

  it("finds a connection saved as minimax-code by the new id, the old id and the unfiltered list", async () => {
    const { db } = await setup();
    const repo = await import("@/lib/db/repos/connectionsRepo.js");
    const created = await repo.createProviderConnection({ provider: "mm", authType: "apikey", name: "k", apiKey: "sk-test" });
    db.run(`UPDATE providerConnections SET provider = ? WHERE id = ?`, ["minimax-code", created.id]);

    for (const filter of ["mm", "minimax-code"]) {
      const rows = await repo.getProviderConnections({ provider: filter, isActive: true });
      expect(rows.map((r) => r.id), filter).toEqual([created.id]);
      expect(rows[0].provider).toBe("mm");
    }
    // Reading does not rewrite the stored value.
    expect(db.get(`SELECT provider FROM providerConnections WHERE id = ?`, [created.id]).provider).toBe("minimax-code");
    expect((await repo.getProviderConnectionById(created.id)).provider).toBe("mm");
  });

  it("treats a legacy row as the same provider for name de-duplication and priority", async () => {
    const { db } = await setup();
    const repo = await import("@/lib/db/repos/connectionsRepo.js");
    const first = await repo.createProviderConnection({ provider: "qdcn", authType: "apikey", name: "dup", apiKey: "sk-1" });
    db.run(`UPDATE providerConnections SET provider = ? WHERE id = ?`, ["qoder-cn", first.id]);

    await expect(
      repo.createProviderConnection({ provider: "qdcn", authType: "apikey", name: "dup", apiKey: "sk-2", allowOverwrite: false })
    ).rejects.toMatchObject({ code: "PROVIDER_NAME_CONFLICT", existingId: first.id });

    const second = await repo.createProviderConnection({ provider: "qdcn", authType: "apikey", name: "other", apiKey: "sk-3" });
    expect(second.priority).toBe(first.priority + 1);
  });

  it("leaves other providers and custom node connections alone", async () => {
    const { db } = await setup();
    const repo = await import("@/lib/db/repos/connectionsRepo.js");
    const node = await repo.createProviderConnection({ provider: "openai-compatible-chat-abc", authType: "apikey", name: "n", apiKey: "sk-n" });
    const other = await repo.createProviderConnection({ provider: "mmg", authType: "apikey", name: "g", apiKey: "sk-g" });
    db.run(`UPDATE providerConnections SET provider = ? WHERE id = ?`, ["minimax-code-global", other.id]);

    expect((await repo.getProviderConnections({ provider: "mm" })).length).toBe(0);
    expect((await repo.getProviderConnections({ provider: "openai-compatible-chat-abc" })).map((r) => r.id)).toEqual([node.id]);
    expect((await repo.getProviderConnections({ provider: "mmg" })).map((r) => r.id)).toEqual([other.id]);
  });

  it("deleting by the new id also removes rows saved under the old id", async () => {
    const { db } = await setup();
    const repo = await import("@/lib/db/repos/connectionsRepo.js");
    const created = await repo.createProviderConnection({ provider: "mm", authType: "apikey", name: "k", apiKey: "sk-test" });
    db.run(`UPDATE providerConnections SET provider = ? WHERE id = ?`, ["minimax-code", created.id]);
    expect(await repo.deleteProviderConnectionsByProvider("mm")).toBe(1);
  });

  it("returns custom models filed under an old alias under the current alias", async () => {
    const { db } = await setup();
    const repo = await import("@/lib/db/repos/aliasRepo.js");
    db.run(`INSERT INTO kv(scope, key, value) VALUES('customModels', ?, ?)`, [
      "alicode-intl|my-model|llm",
      JSON.stringify({ providerAlias: "alicode-intl", id: "my-model", type: "llm", name: "my-model" }),
    ]);
    const models = await repo.getCustomModels();
    expect(models).toHaveLength(1);
    expect(models[0].providerAlias).toBe("alicodeintl");
    expect(db.get(`SELECT key FROM kv WHERE scope = 'customModels'`).key).toBe("alicode-intl|my-model|llm");

    await repo.deleteCustomModel({ providerAlias: "alicodeintl", id: "my-model", type: "llm" });
    expect(await repo.getCustomModels()).toHaveLength(0);
  });

  it("keeps models disabled that were disabled under an old alias, and re-enables them under either", async () => {
    const { db } = await setup();
    const repo = await import("@/lib/db/repos/disabledModelsRepo.js");
    db.run(`INSERT INTO kv(scope, key, value) VALUES('disabledModels', ?, ?)`, ["alicode-intl", JSON.stringify(["a", "b"])]);
    await repo.disableModels("alicodeintl", ["c"]);

    const all = await repo.getDisabledModels();
    expect([...all.alicodeintl].sort()).toEqual(["a", "b", "c"]);
    expect(all["alicode-intl"]).toBeUndefined();
    expect([...(await repo.getDisabledByProvider("alicodeintl"))].sort()).toEqual(["a", "b", "c"]);

    await repo.enableModels("alicodeintl", ["a"]);
    expect([...(await repo.getDisabledByProvider("alicodeintl"))].sort()).toEqual(["b", "c"]);
  });

  it("reads prices saved under an old alias and lets the current alias win", async () => {
    const { db } = await setup();
    const repo = await import("@/lib/db/repos/pricingRepo.js");
    db.run(`INSERT INTO kv(scope, key, value) VALUES('pricing', ?, ?)`, ["alicode-intl", JSON.stringify({ m1: { input: 1, output: 2 }, m2: { input: 5, output: 6 } })]);
    db.run(`INSERT INTO kv(scope, key, value) VALUES('pricing', ?, ?)`, ["alicodeintl", JSON.stringify({ m2: { input: 9, output: 9 } })]);
    const pricing = await repo.getPricing();
    expect(pricing.alicodeintl.m1).toMatchObject({ input: 1, output: 2 });
    expect(pricing.alicodeintl.m2).toMatchObject({ input: 9, output: 9 });
  });

  it("does not throw reading rows for a provider the registry no longer has (deepai)", async () => {
    const { db } = await setup();
    const repo = await import("@/lib/db/repos/connectionsRepo.js");
    const created = await repo.createProviderConnection({ provider: "deepai", authType: "apikey", name: "d", apiKey: "sk-d" });
    db.run(`INSERT INTO kv(scope, key, value) VALUES('disabledModels', 'dai', ?)`, [JSON.stringify(["standard"])]);
    db.run(`INSERT INTO kv(scope, key, value) VALUES('customModels', 'dai|standard|llm', ?)`, [JSON.stringify({ providerAlias: "dai", id: "standard", type: "llm", name: "standard" })]);
    db.run(`INSERT INTO kv(scope, key, value) VALUES('pricing', 'dai', ?)`, [JSON.stringify({ standard: { input: 1, output: 1 } })]);

    expect((await repo.getProviderConnections({ provider: "deepai" })).map((r) => r.id)).toEqual([created.id]);
    expect((await (await import("@/lib/db/repos/disabledModelsRepo.js")).getDisabledModels()).dai).toEqual(["standard"]);
    expect((await (await import("@/lib/db/repos/aliasRepo.js")).getCustomModels())[0].providerAlias).toBe("dai");
    expect((await (await import("@/lib/db/repos/pricingRepo.js")).getPricing()).dai.standard).toMatchObject({ input: 1 });
  });
});
