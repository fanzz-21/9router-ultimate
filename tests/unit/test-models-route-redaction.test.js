import { describe, it, expect, beforeEach, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  pingModelByKind: vi.fn(),
  getApiKeys: vi.fn(),
  getProviderConnections: vi.fn(),
  getProviderConnectionById: vi.fn(),
  models: null,
}));

// Tests may swap the provider's static model list; null keeps the real one.
vi.mock("open-sse/config/providerModels.js", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, getProviderModels: (alias) => mocks.models || actual.getProviderModels(alias) };
});

vi.mock("@/app/api/models/test/ping", () => ({
  pingModelByKind: mocks.pingModelByKind,
  WEB_COOKIE_PROVIDERS: new Set(),
}));
vi.mock("@/lib/localDb", () => ({
  getApiKeys: mocks.getApiKeys,
  getProviderConnections: mocks.getProviderConnections,
  getProviderConnectionById: mocks.getProviderConnectionById,
}));
vi.mock("next/server", () => ({
  NextResponse: {
    json(body, init = {}) {
      return new Response(JSON.stringify(body), { status: init.status || 200, headers: { "Content-Type": "application/json" } });
    },
  },
}));

const call = async () => {
  const { POST } = await import("../../src/app/api/providers/[id]/test-models/route.js");
  const res = await POST(new Request("http://localhost/x", { method: "POST" }), { params: Promise.resolve({ id: "conn-1" }) });
  return { res, json: await res.json() };
};

describe("POST /api/providers/[id]/test-models redaction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.models = null;
    // "openai" has a static model list, so the route never calls its own API.
    mocks.getProviderConnectionById.mockResolvedValue({ id: "conn-1", provider: "openai", apiKey: "upstream-connection-key-456" });
    mocks.getApiKeys.mockResolvedValue([{ key: "internal-router-key-123" }]);
    mocks.getProviderConnections.mockResolvedValue([
      { id: "conn-1", provider: "openai", apiKey: "upstream-connection-key-456" },
    ]);
  });

  it("redacts and caps the raw upstream text of every failed model, and leaves passes alone", async () => {
    const long = "x".repeat(3000);
    mocks.pingModelByKind.mockImplementation(async (model) => {
      if (model.endsWith("/gpt-4o")) return { ok: true, latencyMs: 5, error: null, status: 200 };
      return {
        ok: false,
        latencyMs: 9,
        status: 401,
        error: `HTTP 401: echoed Bearer abcdef0123456789 and upstream-connection-key-456 and internal-router-key-123 ${long}`,
      };
    });
    const { res, json } = await call();
    expect(res.status).toBe(200);
    const failed = json.results.filter((entry) => !entry.ok);
    const passed = json.results.filter((entry) => entry.ok);
    expect(failed.length).toBeGreaterThan(0);
    expect(passed.length).toBeGreaterThan(0);
    for (const entry of failed) {
      expect(entry.error).not.toMatch(/abcdef0123456789|upstream-connection-key-456|internal-router-key-123/);
      expect(entry.error.length).toBeLessThanOrEqual(1000);
      expect(entry.stage).toBe("auth");
      expect(entry.modelId).toBeTruthy();
    }
    for (const entry of passed) expect(entry).not.toHaveProperty("stage");
  });

  it("keeps the id of each tested model when it looks like a key", async () => {
    const id = "Qwen3Coder480BA35BInstructFP8Turbo12";
    mocks.models = [{ id }];
    mocks.pingModelByKind.mockResolvedValue({ ok: false, status: 404, error: `HTTP 404: model ${id} not found` });
    const { json } = await call();
    expect(json.results[0].error).toContain(id);
  });

  it("still redacts by pattern when the secret lookup fails", async () => {
    mocks.getApiKeys.mockRejectedValue(new Error("db down"));
    mocks.getProviderConnections.mockRejectedValue(new Error("db down"));
    mocks.pingModelByKind.mockResolvedValue({ ok: false, status: 401, error: "HTTP 401: bad Bearer abcdef0123456789" });
    const { json } = await call();
    for (const entry of json.results) expect(entry.error).not.toContain("abcdef0123456789");
  });
});
