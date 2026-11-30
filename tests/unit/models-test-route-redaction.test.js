import { describe, it, expect, beforeEach, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  pingModelByKind: vi.fn(),
  getApiKeys: vi.fn(),
  getProviderConnections: vi.fn(),
}));

vi.mock("../../src/app/api/models/test/ping", () => ({ pingModelByKind: mocks.pingModelByKind }));
vi.mock("@/lib/localDb", () => ({
  getApiKeys: mocks.getApiKeys,
  getProviderConnections: mocks.getProviderConnections,
}));
vi.mock("next/server", () => ({
  NextResponse: {
    json(body, init = {}) {
      return new Response(JSON.stringify(body), { status: init.status || 200, headers: { "Content-Type": "application/json" } });
    },
  },
}));

const call = async (body = { model: "xc/gpt-4o" }) => {
  const { POST } = await import("../../src/app/api/models/test/route.js");
  const res = await POST(new Request("http://localhost/api/models/test", { method: "POST", body: JSON.stringify(body) }));
  return { res, json: await res.json() };
};

describe("POST /api/models/test redaction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getApiKeys.mockResolvedValue([{ key: "internal-router-key-123", isActive: true }]);
    mocks.getProviderConnections.mockResolvedValue([{ id: "c1", apiKey: "upstream-connection-key-456" }]);
  });

  it("returns passing results unchanged", async () => {
    const ok = { ok: true, latencyMs: 12, error: null, status: 200 };
    mocks.pingModelByKind.mockResolvedValue(ok);
    const { json } = await call();
    expect(json).toEqual(ok);
  });

  it("redacts keys echoed by the upstream and adds a stage", async () => {
    mocks.pingModelByKind.mockResolvedValue({
      ok: false,
      latencyMs: 31,
      status: 401,
      error: "HTTP 401: Incorrect API key provided: upstream-connection-key-456 / Bearer sk-live-ABCDEFGHIJKLMNOP / internal-router-key-123",
    });
    const { json } = await call();
    expect(json.error).toContain("HTTP 401: Incorrect API key provided");
    for (const leaked of ["upstream-connection-key-456", "ABCDEFGHIJKLMNOP", "internal-router-key-123"]) {
      expect(json.error).not.toContain(leaked);
    }
    expect(json.stage).toBe("auth");
    expect(json.status).toBe(401);
    expect(json.latencyMs).toBe(31);
  });

  it("redacts and classifies the error thrown by the probe itself", async () => {
    mocks.pingModelByKind.mockRejectedValue(new Error("fetch failed: connect ECONNREFUSED 127.0.0.1:9 key=upstream-connection-key-456"));
    const { res, json } = await call();
    expect(res.status).toBe(500);
    expect(json.ok).toBe(false);
    expect(json.error).not.toContain("upstream-connection-key-456");
    expect(json.stage).toBe("network");
  });

  it("still redacts by pattern when the key lookup fails", async () => {
    mocks.getApiKeys.mockRejectedValue(new Error("db down"));
    mocks.getProviderConnections.mockRejectedValue(new Error("db down"));
    mocks.pingModelByKind.mockResolvedValue({ ok: false, status: 401, error: "HTTP 401: bad Bearer abcdef0123456789" });
    const { json } = await call();
    expect(json.error).not.toContain("abcdef0123456789");
  });

  it("redacts credentials kept in providerSpecificData", async () => {
    mocks.getProviderConnections.mockResolvedValue([
      { id: "c2", providerSpecificData: { cookie: "opaque-cookie-value-9", note: "not a secret value" } },
    ]);
    mocks.pingModelByKind.mockResolvedValue({
      ok: false,
      status: 401,
      error: "HTTP 401: rejected opaque-cookie-value-9 (not a secret value)",
    });
    const { json } = await call();
    expect(json.error).not.toContain("opaque-cookie-value-9");
    expect(json.error).toContain("not a secret value");
  });

  it("keeps the id of the tested model when it looks like a key", async () => {
    const id = "Qwen3Coder480BA35BInstructFP8Turbo12";
    mocks.pingModelByKind.mockResolvedValue({ ok: false, status: 404, error: `HTTP 404: model ${id} not found` });
    const { json } = await call({ model: `xc/${id}` });
    expect(json.error).toContain(id);
  });

  it("keeps the 400 for a missing model", async () => {
    const { res, json } = await call({});
    expect(res.status).toBe(400);
    expect(json.error).toBe("Model required");
  });
});
