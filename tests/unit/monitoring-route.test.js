// Seeds a real (throwaway) SQLite database and calls the /api/monitoring handler, so the
// SQL for "fastest provider" and the usage aggregation are exercised against real rows,
// not only against the pure helpers.
import { describe, it, expect, beforeAll } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "monitoring-route-"));

let GET;
let data;

describe("GET /api/monitoring against a seeded database", () => {
  beforeAll(async () => {
    const { getAdapter } = await import("../../src/lib/db/driver.js");
    const db = await getAdapter();
    const now = Date.now();
    const iso = (msAgo) => new Date(now - msAgo).toISOString();

    // Provider connections: 2 for kiro (one inactive), 1 for opencode.
    const { createProviderConnection } = await import("../../src/lib/db/repos/connectionsRepo.js");
    await createProviderConnection({ provider: "kiro", authType: "oauth", name: "K1", accessToken: "t1", isActive: true });
    await createProviderConnection({ provider: "kiro", authType: "oauth", name: "K2", accessToken: "t2", isActive: false });
    await createProviderConnection({ provider: "opencode", authType: "apikey", name: "O1", apiKey: "sk-o", isActive: true });

    // Two API keys; "Laptop" is used on two models (3 + 3 = 6), "CI" on one model (5).
    const { createApiKey } = await import("../../src/lib/db/repos/apiKeysRepo.js");
    const laptop = await createApiKey("Laptop", "machine-1");
    const ci = await createApiKey("CI", "machine-1");

    const { saveRequestUsage } = await import("../../src/lib/db/repos/usageRepo.js");
    let n = 0;
    const use = async (provider, model, apiKey, count) => {
      for (let i = 0; i < count; i++) {
        await saveRequestUsage({
          timestamp: iso(1000 * (++n)),
          provider,
          model,
          apiKey: apiKey.key,
          connectionId: "c-" + provider,
          endpoint: "/v1/chat/completions",
          tokens: { prompt_tokens: 10, completion_tokens: 5 },
        });
      }
    };
    await use("kiro", "claude-a", laptop, 3);
    await use("kiro", "claude-b", laptop, 3);
    await use("opencode", "big-pickle", ci, 5);

    // requestDetails: opencode is faster (median 400) than kiro (median 900), 6 samples each,
    // plus one lucky 5 ms kiro request that must not win, and one failed request that must be ignored.
    const putDetail = (id, provider, totalMs, status = "success") =>
      db.run(
        `INSERT INTO requestDetails(id, timestamp, provider, model, connectionId, status, data) VALUES(?, ?, ?, ?, ?, ?, ?)`,
        [id, iso(500 + Number(id.replace(/\D/g, "")) ), provider, "m", "c", status, JSON.stringify({ latency: { ttft: 0, total: totalMs } })]
      );
    for (let i = 0; i < 6; i++) putDetail(`oc${i}`, "opencode", 400);
    for (let i = 0; i < 6; i++) putDetail(`kr${i}`, "kiro", 900);
    putDetail("kr99", "kiro", 5);
    putDetail("bad1", "opencode", 1, "error");

    ({ GET } = await import("../../src/app/api/monitoring/route.js"));
    const res = await GET();
    expect(res.status).toBe(200);
    data = await res.json();
  });

  it("reports the database as healthy and exposes server specs", () => {
    expect(data.health).toEqual({ db: "ok" });
    expect(data.system.cpuCores).toBeGreaterThan(0);
    expect(data.system.memTotalBytes).toBeGreaterThan(0);
  });

  it("counts connections, keys and combos", () => {
    expect(data.providers).toEqual({ total: 3, active: 2 });
    expect(data.keys.total).toBe(2);
    expect(data.combos.total).toBe(0);
  });

  it("picks the fastest provider by median latency, ignoring a lucky outlier and failed requests", () => {
    expect(data.fastest).toMatchObject({ id: "opencode", p50Ms: 400, samples: 6 });
    expect(typeof data.fastest.name).toBe("string");
  });

  it("finds the most used provider from usage history", () => {
    expect(data.mostUsed).toMatchObject({ id: "kiro", requests: 6 });
    expect(data.mostUsed.sharePct).toBe(55);
  });

  it("folds the most used key across models, and never returns a raw key", () => {
    expect(data.mostUsedKey).toMatchObject({ name: "Laptop", requests: 6 });
    const text = JSON.stringify(data);
    expect(text).not.toMatch(/sk-[A-Za-z0-9_-]{12,}/);
    expect(text).not.toContain("accessToken");
  });

  it("reports the provider with the most connections", () => {
    expect(data.mostKeys).toMatchObject({ id: "kiro", total: 2, active: 1 });
  });
});
