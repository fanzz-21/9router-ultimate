// Dashboard and /v1/models listings with stored rows that name a removed provider
// (deepai, dai/ models) or a pre-rename provider id. Listing must not throw, must
// keep the legacy connection visible under its current id, and must leave the
// stored rows alone.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const originalDataDir = process.env.DATA_DIR;
let tempDir = "";

async function setup() {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "9router-legacy-listing-"));
  process.env.DATA_DIR = tempDir;
  vi.resetModules();
  const models = await import("@/models/index.js");
  const { getAdapter } = await import("@/lib/db/driver.js");
  const db = await getAdapter();
  db.run(`DELETE FROM providerConnections`);
  db.run(`DELETE FROM kv WHERE scope IN ('customModels', 'disabledModels', 'pricing', 'modelAliases')`);
  const legacy = await models.createProviderConnection({ provider: "mm", authType: "apikey", name: "legacy", apiKey: "sk-l", isActive: true });
  db.run(`UPDATE providerConnections SET provider = 'minimax-code' WHERE id = ?`, [legacy.id]);
  const dead = await models.createProviderConnection({ provider: "deepai", authType: "apikey", name: "dead", apiKey: "sk-d", isActive: true });
  db.run(`INSERT INTO kv(scope, key, value) VALUES('customModels', 'dai|standard|llm', ?)`, [JSON.stringify({ providerAlias: "dai", id: "standard", type: "llm", name: "standard" })]);
  db.run(`INSERT INTO kv(scope, key, value) VALUES('modelAliases', 'cheap', 'dai/standard')`);
  return { db, legacy, dead };
}

afterEach(() => {
  vi.resetModules();
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  tempDir = "";
  if (originalDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = originalDataDir;
});

describe("listings with stored deepai and pre-rename rows", () => {
  it("/api/providers lists both connections, the legacy one under its current id", async () => {
    const { db, legacy, dead } = await setup();
    const { GET } = await import("@/app/api/providers/route.js");
    const res = await GET();
    expect(res.status).toBe(200);
    const json = await res.json();
    const byId = Object.fromEntries(json.connections.map((c) => [c.id, c]));
    expect(byId[legacy.id].provider).toBe("mm");
    expect(byId[dead.id].provider).toBe("deepai");
    expect(db.get(`SELECT provider FROM providerConnections WHERE id = ?`, [legacy.id]).provider).toBe("minimax-code");
  });

  it("/v1/models answers 200 and lists the legacy provider's models once", async () => {
    await setup();
    const { GET } = await import("@/app/api/v1/models/route.js");
    const res = await GET(new Request("http://localhost/v1/models", { headers: { "x-9r-cli-token": "t" } }));
    expect(res.status).toBe(200);
    const json = await res.json();
    const ids = json.data.map((m) => m.id);
    expect(ids.some((id) => id.startsWith("mm/"))).toBe(true);
    expect(ids.some((id) => id.startsWith("minimax-code/"))).toBe(false);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
