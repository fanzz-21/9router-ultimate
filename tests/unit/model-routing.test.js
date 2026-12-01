import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const originalDataDir = process.env.DATA_DIR;

async function setupDb() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "9router-model-routing-"));
  process.env.DATA_DIR = tempDir;
  vi.resetModules();

  const { createProviderNode, createProviderConnection } = await import("@/models/index.js");
  const { getModelInfo } = await import("@/sse/services/model.js");

  return {
    createProviderNode,
    createProviderConnection,
    getModelInfo,
    cleanup() {
      fs.rmSync(tempDir, { recursive: true, force: true });
    },
  };
}

describe("model routing", () => {
  let cleanup = () => {};

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    cleanup();
    cleanup = () => {};
    if (originalDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = originalDataDir;
  });

  it("keeps built-in provider aliases ahead of compatible node prefixes", async () => {
    const ctx = await setupDb();
    cleanup = ctx.cleanup;

    await ctx.createProviderNode({
      id: "openai-compatible-chat-test",
      type: "openai-compatible",
      name: "Compatible CF Collision",
      prefix: "cf",
      apiType: "chat",
      baseUrl: "https://compatible.test/v1",
    });

    await expect(ctx.getModelInfo("cf/@cf/black-forest-labs/flux-2-klein-9b"))
      .resolves.toEqual({
        provider: "cloudflare-ai",
        model: "@cf/black-forest-labs/flux-2-klein-9b",
      });
  });

  it("keeps the built-in OpenAI alias ahead of a conflicting custom prefix", async () => {
    const ctx = await setupDb();
    cleanup = ctx.cleanup;

    await ctx.createProviderNode({
      id: "openai-compatible-chat-openai-collision",
      type: "openai-compatible",
      name: "Compatible OpenAI Collision",
      prefix: "openai",
      apiType: "chat",
      baseUrl: "https://compatible.test/v1",
    });

    await expect(ctx.getModelInfo("openai/wz/gpt-5.6-luna"))
      .resolves.toEqual({
        provider: "openai",
        model: "wz/gpt-5.6-luna",
      });
  });

  it("still routes non-reserved compatible node prefixes", async () => {
    const ctx = await setupDb();
    cleanup = ctx.cleanup;

    await ctx.createProviderNode({
      id: "openai-compatible-chat-test",
      type: "openai-compatible",
      name: "Compatible OCT",
      prefix: "oct",
      apiType: "chat",
      baseUrl: "https://compatible.test/v1",
    });

    await expect(ctx.getModelInfo("oct/gpt-image-1"))
      .resolves.toEqual({
        provider: "openai-compatible-chat-test",
        model: "gpt-image-1",
      });
  });

  // A node saved before the registry claimed its prefix (`th` became an alias of
  // tokenharbor) lists its models as `th/...`, and its own test passes by node id,
  // while the prefix used to answer "No credentials are serving th/...".
  describe("custom node whose prefix a built-in alias later claimed", () => {
    const NODE = {
      id: "openai-compatible-chat-legacy-th",
      type: "openai-compatible",
      name: "TokenHarbor",
      prefix: "th",
      apiType: "chat",
      baseUrl: "https://compatible.test/v1",
    };
    const connect = (ctx, provider, extra = {}) =>
      ctx.createProviderConnection({ provider, authType: "apikey", name: provider, apiKey: "sk-test", isActive: true, ...extra });

    it("routes the prefix to the node when the built-in provider has no active connection", async () => {
      const ctx = await setupDb();
      cleanup = ctx.cleanup;
      await ctx.createProviderNode(NODE);
      await connect(ctx, NODE.id);

      await expect(ctx.getModelInfo("th/deepseek-v4.1-flash:free"))
        .resolves.toEqual({ provider: NODE.id, model: "deepseek-v4.1-flash:free" });
    });

    it("keeps the built-in provider when it has an active connection", async () => {
      const ctx = await setupDb();
      cleanup = ctx.cleanup;
      await ctx.createProviderNode(NODE);
      await connect(ctx, NODE.id);
      await connect(ctx, "tokenharbor");

      await expect(ctx.getModelInfo("th/deepseek-v4.1-flash:free"))
        .resolves.toEqual({ provider: "tokenharbor", model: "deepseek-v4.1-flash:free" });
    });

    it("keeps the built-in provider when the node has no active connection", async () => {
      const ctx = await setupDb();
      cleanup = ctx.cleanup;
      await ctx.createProviderNode(NODE);
      await connect(ctx, NODE.id, { isActive: false });

      await expect(ctx.getModelInfo("th/deepseek-v4.1-flash:free"))
        .resolves.toEqual({ provider: "tokenharbor", model: "deepseek-v4.1-flash:free" });
    });

    it("does not move the full built-in id or other aliases onto the node", async () => {
      const ctx = await setupDb();
      cleanup = ctx.cleanup;
      await ctx.createProviderNode(NODE);
      await connect(ctx, NODE.id);

      await expect(ctx.getModelInfo("tokenharbor/deepseek-v4.1-flash:free"))
        .resolves.toEqual({ provider: "tokenharbor", model: "deepseek-v4.1-flash:free" });
      await expect(ctx.getModelInfo("thh/deepseek-v4.1-flash:free"))
        .resolves.toEqual({ provider: "tokenharbor", model: "deepseek-v4.1-flash:free" });
    });
  });
});
