// End-to-end routing through handleChat with a real (temp) database and a mocked
// upstream (handleChatCore). Covers three things that must hold together after
// the dash-free provider id rename and the DeepAI removal:
//   1. PR #14 (a custom node serves a prefix a built-in alias later claimed) and
//      upstream a5a219b0 (a pinned prefix without credentials falls back to the
//      bare name when that name is a combo), in the same instance.
//   2. Stored rows that still carry a pre-rename id (connection "minimax-code",
//      combo entry "qoder-cn/...") keep routing.
//   3. A stored connection or combo entry for the removed DeepAI provider never
//      crashes routing and never sends its key to another host.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const originalDataDir = process.env.DATA_DIR;
const calls = [];

vi.mock("open-sse/handlers/chatCore.js", () => ({
  handleChatCore: vi.fn(async ({ modelInfo, connectionId, body }) => {
    calls.push({ provider: modelInfo.provider, model: modelInfo.model, connectionId, body });
    return {
      success: true,
      response: new Response(JSON.stringify({ served: `${modelInfo.provider}/${modelInfo.model}` }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    };
  }),
}));

const NODE = {
  id: "openai-compatible-chat-legacy-th",
  type: "openai-compatible",
  name: "TokenHarbor node",
  prefix: "th",
  apiType: "chat",
  baseUrl: "https://compatible.test/v1",
};

async function setup() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "9router-legacy-routing-"));
  process.env.DATA_DIR = tempDir;
  vi.resetModules();
  const models = await import("@/models/index.js");
  const { handleChat } = await import("@/sse/handlers/chat.js");
  const { getAdapter } = await import("@/lib/db/driver.js");
  // The driver may hand back a connection opened by an earlier test of this file.
  const db0 = await getAdapter();
  db0.run(`DELETE FROM providerConnections`);
  db0.run(`DELETE FROM combos`);
  db0.run(`DELETE FROM providerNodes`);
  const { updateSettings } = await import("@/lib/localDb");
  await updateSettings({ requireApiKey: false });
  const connect = (provider, extra = {}) =>
    models.createProviderConnection({ provider, authType: "apikey", name: `${provider}-key`, apiKey: "sk-test", isActive: true, ...extra });
  // Insert a connection exactly as an older build stored it (pre-rename provider id).
  const connectLegacy = async (provider) => {
    const created = await connect("mm");
    const db = await getAdapter();
    db.run(`UPDATE providerConnections SET provider = ? WHERE id = ?`, [provider, created.id]);
    return created;
  };
  const chat = async (model) => {
    const res = await handleChat(
      new Request("http://localhost/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model, messages: [{ role: "user", content: "hi" }] }),
      })
    );
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, json, text };
  };
  return { ...models, connect, connectLegacy, chat, cleanup: () => fs.rmSync(tempDir, { recursive: true, force: true }) };
}

describe("legacy provider ids and removed providers through handleChat", () => {
  let cleanup = () => {};

  beforeEach(() => {
    calls.length = 0;
  });

  afterEach(() => {
    vi.resetModules();
    cleanup();
    cleanup = () => {};
    if (originalDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = originalDataDir;
  });

  describe("reserved prefix node (PR #14) together with the bare alias fallback (a5a219b0)", () => {
    it("serves a pinned reserved prefix from the node that has credentials, not the combo of the same bare name", async () => {
      const ctx = await setup();
      cleanup = ctx.cleanup;
      await ctx.createProviderNode(NODE);
      await ctx.connect(NODE.id);
      // A combo named like the bare model must not steal a request the node can answer.
      await ctx.createCombo({ name: "deepseek-v4.1-flash:free", models: ["mm/MiniMax-M2"] });
      await ctx.connect("mm");

      const out = await ctx.chat("th/deepseek-v4.1-flash:free");
      expect(out.status).toBe(200);
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({ provider: NODE.id, model: "deepseek-v4.1-flash:free" });
    });

    it("falls back to the bare combo name when neither the node nor the built-in has credentials", async () => {
      const ctx = await setup();
      cleanup = ctx.cleanup;
      await ctx.createProviderNode(NODE);
      await ctx.connect(NODE.id, { isActive: false });
      await ctx.createCombo({ name: "fast", models: ["mm/MiniMax-M2"] });
      await ctx.connect("mm");

      const out = await ctx.chat("th/fast");
      expect(out.status).toBe(200);
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({ provider: "mm", model: "MiniMax-M2" });
    });

    it("answers 404 when the pinned prefix has no credentials and the bare name is no combo", async () => {
      const ctx = await setup();
      cleanup = ctx.cleanup;
      await ctx.createProviderNode(NODE);
      await ctx.connect(NODE.id, { isActive: false });

      const out = await ctx.chat("th/not-a-combo");
      expect(out.status).toBe(404);
      expect(calls).toHaveLength(0);
    });
  });

  describe("stored data that still uses a pre-rename provider id", () => {
    it("routes the new id and the old id to a connection stored under the old id", async () => {
      const ctx = await setup();
      cleanup = ctx.cleanup;
      const conn = await ctx.connectLegacy("minimax-code");

      for (const model of ["mm/MiniMax-M2", "minimax-code/MiniMax-M2"]) {
        calls.length = 0;
        const out = await ctx.chat(model);
        expect(out.status, model).toBe(200);
        expect(calls[0]).toMatchObject({ provider: "mm", model: "MiniMax-M2", connectionId: conn.id });
      }
    });

    it("runs a combo whose entries were saved with old ids", async () => {
      const ctx = await setup();
      cleanup = ctx.cleanup;
      await ctx.connectLegacy("minimax-code");
      await ctx.createCombo({ name: "legacy-combo", models: ["minimax-code/MiniMax-M2"] });

      const out = await ctx.chat("legacy-combo");
      expect(out.status).toBe(200);
      expect(calls[0]).toMatchObject({ provider: "mm", model: "MiniMax-M2" });
    });

    it("still applies a per-model override saved under the old provider id", async () => {
      const ctx = await setup();
      cleanup = ctx.cleanup;
      await ctx.connect("mm");
      const { setModelOverride } = await import("@/lib/db/repos/modelEditorRepo.js");
      await setModelOverride("minimax-code|MiniMax-M2", { systemPrompt: "Answer in French." });

      const out = await ctx.chat("mm/MiniMax-M2");
      expect(out.status).toBe(200);
      expect(calls[0].body.messages[0]).toEqual({ role: "system", content: "Answer in French." });
    });

    it("keeps the stored provider spelling when the row is saved again", async () => {
      const ctx = await setup();
      cleanup = ctx.cleanup;
      const conn = await ctx.connectLegacy("minimax-code");
      const { getAdapter } = await import("@/lib/db/driver.js");
      const stored = async () => (await getAdapter()).get(`SELECT provider FROM providerConnections WHERE id = ?`, [conn.id]).provider;

      // token refresh, health update and priority change all go through updateProviderConnection
      await ctx.updateProviderConnection(conn.id, { accessToken: "new-token", testStatus: "active" });
      await ctx.updateProviderConnection(conn.id, { priority: 1 });
      expect(await stored()).toBe("minimax-code");
      expect((await ctx.getProviderConnectionById(conn.id)).provider).toBe("mm");

      // an explicit move to another provider is still written
      await ctx.updateProviderConnection(conn.id, { provider: "qdcn" });
      expect(await stored()).toBe("qdcn");
    });

    it("keeps custom node ids untouched", async () => {
      const ctx = await setup();
      cleanup = ctx.cleanup;
      await ctx.createProviderNode({ ...NODE, id: "openai-compatible-chat-mine", prefix: "mine" });
      await ctx.connect("openai-compatible-chat-mine");

      const out = await ctx.chat("mine/some-model");
      expect(out.status).toBe(200);
      expect(calls[0]).toMatchObject({ provider: "openai-compatible-chat-mine", model: "some-model" });
    });
  });

  describe("removed DeepAI provider", () => {
    it("rejects a request for a stored deepai connection with a 404 and never calls upstream", async () => {
      const ctx = await setup();
      cleanup = ctx.cleanup;
      await ctx.connect("deepai");

      for (const model of ["deepai/standard", "dai/standard"]) {
        const out = await ctx.chat(model);
        expect(out.status, model).toBe(404);
        expect(out.text).toMatch(/no longer supported/);
      }
      expect(calls).toHaveLength(0);
    });

    it("routes a custom node that uses the freed dai and deepai prefixes", async () => {
      const ctx = await setup();
      cleanup = ctx.cleanup;
      for (const prefix of ["dai", "deepai"]) {
        calls.length = 0;
        const node = { ...NODE, id: `openai-compatible-chat-${prefix}`, name: `${prefix} node`, prefix };
        await ctx.createProviderNode(node);
        await ctx.connect(node.id);

        const out = await ctx.chat(`${prefix}/some-model`);
        expect(out.status, prefix).toBe(200);
        expect(calls, prefix).toHaveLength(1);
        expect(calls[0], prefix).toMatchObject({ provider: node.id, model: "some-model" });
      }
    });

    it("still answers 404 for dai/ and deepai/ when a custom node exists but has no credentials for it", async () => {
      const ctx = await setup();
      cleanup = ctx.cleanup;
      await ctx.createProviderNode({ ...NODE, id: "openai-compatible-chat-other", prefix: "other" });
      await ctx.connect("deepai");
      for (const model of ["dai/standard", "deepai/standard"]) {
        const out = await ctx.chat(model);
        expect(out.status, model).toBe(404);
      }
      expect(calls).toHaveLength(0);
    });

    it("skips a dai/ entry in a stored combo and serves the next entry", async () => {
      const ctx = await setup();
      cleanup = ctx.cleanup;
      await ctx.connect("deepai");
      await ctx.connect("mm");
      await ctx.createCombo({ name: "with-dai", models: ["dai/standard", "mm/MiniMax-M2"] });

      const out = await ctx.chat("with-dai");
      expect(out.status).toBe(200);
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({ provider: "mm", model: "MiniMax-M2" });
    });

    it("lists a stored deepai connection without throwing and leaves the row in place", async () => {
      const ctx = await setup();
      cleanup = ctx.cleanup;
      const stored = await ctx.connect("deepai");

      const all = await ctx.getProviderConnections();
      expect(all.map((c) => c.id)).toContain(stored.id);
      expect(all.find((c) => c.id === stored.id).provider).toBe("deepai");
      const { AI_PROVIDERS } = await import("@/shared/constants/providers.js");
      expect(AI_PROVIDERS.deepai).toBeUndefined();
    });
  });
});
