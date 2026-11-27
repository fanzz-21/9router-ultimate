// Runs the REAL production guard (src/dashboardGuard.js, the module custom-server.js
// loads) against synthetic requests, so the overview's access rules are proven on the
// code path that actually protects the app. `next dev` never runs this guard (Next 14
// has no Node middleware), which is why a dev-server smoke test cannot prove them.
import { describe, it, expect, beforeAll } from "vitest";

process.env.JWT_SECRET = "overview-guard-test-secret-0123456789abcdef";
process.env.DATA_DIR = process.env.DATA_DIR || "/tmp/overview-guard-test-data";

let guard;
let createDashboardAuthToken;
let FULL_PERMISSIONS;

function makeRequest(pathname, { method = "GET", token = null, host = "router.example.com" } = {}) {
  const headers = new Map([["host", host]]);
  return {
    method,
    url: `http://${host}${pathname}`,
    nextUrl: { pathname, searchParams: new URLSearchParams() },
    headers: { get: (n) => headers.get(String(n).toLowerCase()) ?? null },
    cookies: { get: (n) => (n === "auth_token" && token ? { name: n, value: token } : undefined) },
  };
}

const statusOf = (res) => (res && typeof res.status === "number" ? res.status : null);
const isPassThrough = (res) => !res || res.headers?.get?.("x-middleware-next") === "1" || statusOf(res) === 200;

describe("overview access, through the production guard", () => {
  beforeAll(async () => {
    ({ createDashboardAuthToken } = await import("../../src/lib/auth/dashboardSession.js"));
    ({ FULL_PERMISSIONS } = await import("../../src/lib/auth/permissionPaths.js"));
    guard = await import("../../src/dashboardGuard.js");
  });

  it("anonymous remote request to /api/monitoring is refused", async () => {
    const res = await guard.proxy(makeRequest("/api/monitoring"));
    expect(statusOf(res)).toBe(401);
  });

  it("an administrator session may read /api/monitoring", async () => {
    const token = await createDashboardAuthToken({ role: "admin" });
    const res = await guard.proxy(makeRequest("/api/monitoring", { token }));
    expect(isPassThrough(res)).toBe(true);
  });

  it("an API key session gets 403 on /api/monitoring even holding every permission", async () => {
    const token = await createDashboardAuthToken({ role: "apikey", permissions: FULL_PERMISSIONS });
    const res = await guard.proxy(makeRequest("/api/monitoring", { token }));
    expect(statusOf(res)).toBe(403);
  });

  it("an API key session cannot open the overview page and is sent to a page it can use", async () => {
    const token = await createDashboardAuthToken({ role: "apikey", permissions: { ...FULL_PERMISSIONS } });
    const res = await guard.proxy(makeRequest("/dashboard", { token }));
    expect(statusOf(res)).toBeGreaterThanOrEqual(300);
    expect(statusOf(res)).toBeLessThan(400);
    expect(res.headers.get("location")).toContain("/dashboard/endpoint");
  });

  it("an API key session that only manages keys still reaches the endpoint page", async () => {
    const token = await createDashboardAuthToken({
      role: "apikey",
      permissions: { manageApiKeys: true, viewUsage: false },
    });
    const res = await guard.proxy(makeRequest("/dashboard/endpoint", { token }));
    expect(isPassThrough(res)).toBe(true);
  });

  it("an administrator session may open the overview page", async () => {
    const token = await createDashboardAuthToken({ role: "admin" });
    const res = await guard.proxy(makeRequest("/dashboard", { token }));
    expect(isPassThrough(res)).toBe(true);
  });

  // ---- Prompt Injection (changes what is sent to the model for other people's requests) ----
  for (const method of ["GET", "PUT", "DELETE"]) {
    it(`anonymous ${method} /api/prompt-injection is refused`, async () => {
      expect(statusOf(await guard.proxy(makeRequest("/api/prompt-injection", { method })))).toBe(401);
    });

    it(`an API key session gets 403 on ${method} /api/prompt-injection even holding every permission`, async () => {
      const token = await createDashboardAuthToken({ role: "apikey", permissions: FULL_PERMISSIONS });
      expect(statusOf(await guard.proxy(makeRequest("/api/prompt-injection", { method, token })))).toBe(403);
    });

    it(`an administrator session may ${method} /api/prompt-injection`, async () => {
      const token = await createDashboardAuthToken({ role: "admin" });
      expect(isPassThrough(await guard.proxy(makeRequest("/api/prompt-injection", { method, token })))).toBe(true);
    });
  }

  // The export, import, library and preview routes read or change the same data, so they are admin-only too.
  const subRoutes = [
    ["/api/prompt-injection/export", ["GET"]],
    ["/api/prompt-injection/import", ["POST"]],
    ["/api/prompt-injection/templates", ["GET", "PUT", "DELETE"]],
    ["/api/prompt-injection/preview", ["GET"]],
    ["/api/prompt-injection/stats", ["GET"]],
  ];
  for (const [path, methods] of subRoutes) {
    for (const method of methods) {
      it(`anonymous ${method} ${path} is refused`, async () => {
        expect(statusOf(await guard.proxy(makeRequest(path, { method })))).toBe(401);
      });

      it(`an API key session gets 403 on ${method} ${path} even holding every permission`, async () => {
        const token = await createDashboardAuthToken({ role: "apikey", permissions: FULL_PERMISSIONS });
        expect(statusOf(await guard.proxy(makeRequest(path, { method, token })))).toBe(403);
      });

      it(`an administrator session may ${method} ${path}`, async () => {
        const token = await createDashboardAuthToken({ role: "admin" });
        expect(isPassThrough(await guard.proxy(makeRequest(path, { method, token })))).toBe(true);
      });
    }
  }

  it("an API key session cannot open the Prompt Injection page", async () => {
    const token = await createDashboardAuthToken({ role: "apikey", permissions: FULL_PERMISSIONS });
    const res = await guard.proxy(makeRequest("/dashboard/prompt-injection", { token }));
    expect(statusOf(res)).toBeGreaterThanOrEqual(300);
    expect(statusOf(res)).toBeLessThan(400);
  });

  it("an administrator session may open the Prompt Injection page", async () => {
    const token = await createDashboardAuthToken({ role: "admin" });
    expect(isPassThrough(await guard.proxy(makeRequest("/dashboard/prompt-injection", { token })))).toBe(true);
  });
});
