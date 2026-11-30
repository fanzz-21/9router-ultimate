// The route redacts first and truncates after. If the probe cut the upstream
// text first, a credential straddling the cut would no longer match the exact
// secret list. The probe must therefore hand over far more than the display cap.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/localDb", () => ({ getApiKeys: vi.fn(async () => []) }));
vi.mock("@/shared/constants/config", () => ({ UPDATER_CONFIG: { appPort: 20127 } }));
vi.mock("@/shared/utils/machineId", () => ({ getConsistentMachineId: vi.fn(async () => "cli-token") }));

const { pingModelByKind } = await import("../../src/app/api/models/test/ping.js");
const { sanitizeTestResult } = await import("../../src/shared/utils/testErrorFormat.js");

describe("ping keeps the full upstream detail for the route to redact", () => {
  beforeEach(() => vi.stubGlobal("fetch", vi.fn()));
  afterEach(() => vi.unstubAllGlobals());

  it.each(["llm", "embedding", "image"])("does not cut a key at 240 chars (%s)", async (kind) => {
    const key = "plainconnectionkey-" + "x".repeat(40);
    const detail = "a".repeat(230) + key + " tail";
    fetch.mockResolvedValue({
      ok: false,
      status: 401,
      text: async () => JSON.stringify({ error: { message: detail } }),
    });
    const result = await pingModelByKind("xc/gpt-4o", kind, "http://127.0.0.1:20127");
    expect(result.ok).toBe(false);
    expect(result.error).toContain(key);
    expect(sanitizeTestResult(result, [key]).error).not.toContain("plainconnectionkey");
  });
});
