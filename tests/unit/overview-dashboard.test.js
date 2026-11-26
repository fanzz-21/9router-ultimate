import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  countProxies,
  median,
  fastestProvider,
  latencySampleFromRow,
  topProviderByRequests,
  topApiKey,
  providerWithMostConnections,
} from "../../src/lib/monitoring/summary.js";
import {
  FULL_PERMISSIONS,
  PERMISSION_KEYS,
  canOpenPage,
  firstAllowedPage,
  requiredPermissionsForApiPath,
  requiredPermissionsForPage,
} from "../../src/lib/auth/permissionPaths.js";

const root = resolve(__dirname, "../..");
const read = (p) => readFileSync(resolve(root, p), "utf8");

describe("overview: pure summary helpers", () => {
  it("counts individual proxies across pools", () => {
    expect(countProxies([{ proxyUrl: "http://a:1, http://b:2" }, { data: { proxyUrl: "http://c:3;http://d:4 http://e:5" } }, {}])).toBe(5);
    expect(countProxies(null)).toBe(0);
    expect(countProxies([{ proxyUrl: 42 }])).toBe(0);
  });

  it("median handles odd, even, empty and non-finite input", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
    expect(median([NaN, 5])).toBe(5);
  });

  it("fastestProvider prefers providers with enough samples", () => {
    const samples = [
      // lucky single fast request must not beat a reliable provider
      { provider: "lucky", totalMs: 10 },
      ...Array.from({ length: 6 }, () => ({ provider: "steady", totalMs: 800 })),
      ...Array.from({ length: 6 }, () => ({ provider: "slow", totalMs: 2000 })),
    ];
    expect(fastestProvider(samples)).toEqual({ id: "steady", p50Ms: 800, samples: 6 });
  });

  it("fastestProvider falls back to thin data when nothing is reliable, and ignores bad rows", () => {
    expect(fastestProvider([{ provider: "a", totalMs: 300 }, { provider: "b", totalMs: 200 }])).toEqual({ id: "b", p50Ms: 200, samples: 1 });
    expect(fastestProvider([{ provider: "a", totalMs: 0 }, { provider: "", totalMs: 5 }, { provider: "c", totalMs: NaN }])).toBeNull();
    expect(fastestProvider([])).toBeNull();
  });

  it("reads latency.total from a stored requestDetails row", () => {
    expect(latencySampleFromRow({ provider: "kr", data: JSON.stringify({ latency: { ttft: 0, total: 1234 } }) })).toEqual({ provider: "kr", totalMs: 1234 });
    expect(latencySampleFromRow({ provider: "kr", data: { latency: { total: 50 } } })).toEqual({ provider: "kr", totalMs: 50 });
    expect(latencySampleFromRow({ provider: "kr", data: "{not json" })).toBeNull();
    expect(latencySampleFromRow({ provider: "kr", data: JSON.stringify({ latency: { total: 0 } }) })).toBeNull();
    expect(latencySampleFromRow({ data: "{}" })).toBeNull();
  });

  it("topProviderByRequests returns share and token totals", () => {
    const out = topProviderByRequests(
      { a: { requests: 10, promptTokens: 100, completionTokens: 50 }, b: { requests: 30, promptTokens: 1, completionTokens: 2 }, c: { requests: 0 } },
      40
    );
    expect(out).toEqual({ id: "b", requests: 30, tokens: 3, sharePct: 75 });
    expect(topProviderByRequests({}, 0)).toBeNull();
  });

  it("topApiKey folds per key across models, not per key+model entry", () => {
    // key A: 3 + 3 = 6 requests across two models; key B: 5 on one model.
    // Ranking raw entries would wrongly pick B (5 > 3).
    const byApiKey = {
      "sk-a***|m1|kr": { apiKeyKey: "sk-a***", keyName: "Laptop", requests: 3, promptTokens: 10, completionTokens: 5, provider: "Kiro" },
      "sk-a***|m2|kr": { apiKeyKey: "sk-a***", keyName: "Laptop", requests: 3, promptTokens: 10, completionTokens: 5, provider: "Kiro" },
      "sk-b***|m1|oc": { apiKeyKey: "sk-b***", keyName: "CI", requests: 5, promptTokens: 1, completionTokens: 1, provider: "OpenCode" },
    };
    expect(topApiKey(byApiKey, 11)).toEqual({ name: "Laptop", provider: "Kiro", requests: 6, tokens: 30, sharePct: 55 });
    expect(topApiKey({}, 0)).toBeNull();
  });

  it("topApiKey never exposes anything but name, provider and counts", () => {
    const out = topApiKey({ k: { apiKeyKey: "sk-live-SECRET1234", keyName: "Prod", apiKeyMasked: "sk-l***1234", requests: 1, provider: "X" } }, 1);
    expect(Object.keys(out).sort()).toEqual(["name", "provider", "requests", "sharePct", "tokens"]);
    expect(JSON.stringify(out)).not.toContain("SECRET");
  });

  it("providerWithMostConnections counts totals and active ones", () => {
    const out = providerWithMostConnections([
      { provider: "kr", isActive: true }, { provider: "kr", isActive: false }, { provider: "oc" },
    ]);
    expect(out).toEqual({ id: "kr", total: 2, active: 1, sharePct: 67 });
    expect(providerWithMostConnections([])).toBeNull();
  });
});

describe("overview: administrator-only, deny-by-default", () => {
  it("no key permission opens the dashboard index", () => {
    expect(requiredPermissionsForPage("/dashboard")).toEqual([]);
    for (const key of PERMISSION_KEYS) {
      const perms = Object.fromEntries(PERMISSION_KEYS.map((k) => [k, k === key]));
      expect(canOpenPage("/dashboard", perms), `${key} must not open /dashboard`).toBe(false);
    }
    expect(canOpenPage("/dashboard", FULL_PERMISSIONS)).toBe(false);
  });

  it("the endpoint page keeps its own permission and is where key sessions land", () => {
    expect(requiredPermissionsForPage("/dashboard/endpoint")).toEqual(["manageApiKeys"]);
    expect(firstAllowedPage({ manageApiKeys: true })).toBe("/dashboard/endpoint");
  });

  it("/api/monitoring has no key-session rule, so key sessions get 403", () => {
    expect(requiredPermissionsForApiPath("/api/monitoring", "GET")).toBeNull();
  });

  it("the usage endpoints the overview reads stay open to viewUsage as before", () => {
    expect(requiredPermissionsForApiPath("/api/usage/stats", "GET")).toEqual(["viewUsage"]);
    expect(requiredPermissionsForApiPath("/api/usage/sparks", "GET")).toEqual(["viewUsage"]);
  });
});

describe("overview: wiring", () => {
  const sidebar = read("src/shared/components/Sidebar.js");

  it("sidebar lists Dashboard first and hides it from key sessions", () => {
    expect(sidebar).toMatch(/const navItems = \[\s*\{ href: "\/dashboard", label: "Dashboard"/);
    expect(sidebar).toContain('if (item.href === "/dashboard") return false;');
  });

  it("the overview is active only on the exact path", () => {
    expect(sidebar).toContain('if (href === "/dashboard") return pathname === "/dashboard";');
    // the old rule made the Endpoint item active on the dashboard home
    expect(sidebar).not.toContain('pathname === "/dashboard" || pathname.startsWith("/dashboard/endpoint")');
  });

  it("the dashboard home renders the overview, not the endpoint page", () => {
    const page = read("src/app/(dashboard)/dashboard/page.js");
    expect(page).toContain("OverviewPageClient");
    expect(page).not.toContain("EndpointPageClient");
  });

  it("the monitoring route reads no breaker or latency modules that do not exist here", () => {
    const route = read("src/app/api/monitoring/route.js");
    expect(route).not.toContain("providerBreaker");
    expect(route).not.toContain("latencyStats");
    expect(route).toContain('export const dynamic = "force-dynamic"');
  });
});
