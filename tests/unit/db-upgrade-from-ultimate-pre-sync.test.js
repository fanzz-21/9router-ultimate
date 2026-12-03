// A database written by the fork before the 2026-12-01 upstream sync (schema 16, no access/monthly cap
// columns, prompt injection stored in kv) must open under the merged code, gain the new columns, keep
// every row, and keep serving prompt injection plans. Migration numbers must stay 1..5 with no gaps.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const originalDataDir = process.env.DATA_DIR;
let tempDir = "";

const NEW_COLUMNS = {
  apiKeys: ["accessRestricted", "accessAllow", "monthlyCostLimit", "costMonthSpent", "costMonth"],
  combos: ["dailyCostLimit", "costSpent", "costDay"],
};

const columns = (db, table) => db.all(`PRAGMA table_info(${table})`).map((c) => c.name);

async function openFresh() {
  vi.resetModules();
  const { initDb } = await import("@/lib/db/index.js");
  await initDb();
  const { getAdapter } = await import("@/lib/db/driver.js");
  return getAdapter();
}

/** Seed with the merged code, then strip the sync's additions so the file looks like a pre-sync one. */
async function buildPreSyncDb() {
  const models = await import("@/models/index.js");
  const pi = await import("@/lib/db/repos/promptInjectionRepo.js");
  const pv = await import("@/lib/db/repos/promptVariantRepo.js");
  const ps = await import("@/lib/db/repos/promptInjectionStatsRepo.js");
  const db = await openFresh();

  await models.createProviderConnection({ provider: "openai", authType: "apikey", name: "oa", apiKey: "sk-oa", isActive: true });
  await models.createCombo({ name: "fast", models: ["openai/gpt-4o"] });
  const key = await models.createApiKey("seed key", "machine1");
  await pi.savePromptInjection("global", null, { content: "GLOBAL PROMPT", position: "prepend" });
  await pi.savePromptInjection("key", key.id, { content: "KEY PROMPT" });
  await pi.savePromptInjection("model", "openai/gpt-4o", { content: "MODEL PROMPT" });
  expect((await pv.saveVariant({ name: "my-variant", model: "openai/gpt-4o", content: "VARIANT PROMPT" })).ok).toBe(true);
  await pi.savePromptTemplate("tmpl", { content: "TEMPLATE" });
  ps.recordPromptInjectionFire([{ scope: "variant", target: "my-variant" }]);
  await ps.flushPromptInjectionStats();

  for (const [table, cols] of Object.entries(NEW_COLUMNS)) {
    for (const col of cols) db.run(`ALTER TABLE ${table} DROP COLUMN ${col}`);
  }
  db.run(`UPDATE _meta SET value = '16' WHERE key = 'backupSchemaVersion'`);
  const { closeDb } = await import("@/lib/db/driver.js");
  await closeDb();
  return { keyId: key.id };
}

afterEach(() => {
  vi.resetModules();
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  tempDir = "";
  if (originalDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = originalDataDir;
});

describe("upgrading a pre-sync database", () => {
  it("adds the upstream columns, backs up first, and keeps connections, combos and prompt injection data", async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "9router-pre-sync-"));
    process.env.DATA_DIR = tempDir;
    const { keyId } = await buildPreSyncDb();

    const preDb = await openFresh();
    // Opening already synced the columns back; the point is that it did so without throwing and with data intact.
    for (const [table, cols] of Object.entries(NEW_COLUMNS)) {
      for (const col of cols) expect(columns(preDb, table)).toContain(col);
    }
    const backups = fs.readdirSync(path.join(tempDir, "db", "backups"));
    expect(backups.some((name) => name.startsWith("schema-16-to-"))).toBe(true);

    const models = await import("@/models/index.js");
    expect((await models.getProviderConnections()).map((c) => c.name)).toEqual(["oa"]);
    expect((await models.getCombos()).map((c) => c.name)).toEqual(["fast"]);
    expect((await models.getApiKeys()).map((k) => k.id)).toEqual([keyId]);

    const pi = await import("@/lib/db/repos/promptInjectionRepo.js");
    const pv = await import("@/lib/db/repos/promptVariantRepo.js");
    const ps = await import("@/lib/db/repos/promptInjectionStatsRepo.js");
    const cfg = await pi.getPromptInjectionConfig();
    expect(cfg.global.content).toBe("GLOBAL PROMPT");
    expect(cfg.byKey[keyId].content).toBe("KEY PROMPT");
    expect(cfg.byModel["openai/gpt-4o"].content).toBe("MODEL PROMPT");
    expect(cfg.byVariant["my-variant"].content).toBe("VARIANT PROMPT");
    expect((await pv.listVariants()).map((v) => [v.name, v.routable])).toEqual([["my-variant", true]]);
    expect((await ps.getPromptInjectionStats(14)).totals.byTarget["variant:my-variant"]).toBe(1);
    expect((await pi.getPromptTemplates()).tmpl.content).toBe("TEMPLATE");
    const plan = await pi.resolvePromptInjectionPlan({ rawApiKey: null, modelNames: ["my-variant"] });
    expect(plan.layers.map((l) => l.scope)).toEqual(expect.arrayContaining(["global", "variant"]));
  });

  it("migration versions are unique, gap free and start at 1", async () => {
    const { MIGRATIONS, latestVersion } = await import("@/lib/db/migrations/index.js");
    const versions = MIGRATIONS.map((m) => m.version);
    expect(new Set(versions).size).toBe(versions.length);
    expect(versions).toEqual(versions.map((_, i) => i + 1));
    expect(latestVersion()).toBe(versions.length);
  });
});
