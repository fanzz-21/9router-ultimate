import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KiroExecutor } from "../../open-sse/executors/kiro.js";
import { KIRO_VERSION } from "../../open-sse/config/kiroClient.js";
import {
  KIRO_CLIENT_VERSION_HEADER,
  buildKiroIdentityHeaders,
  kiroClientVersionFromOverrideHeaders,
  sanitizeKiroClientVersion,
} from "../../open-sse/shared/kiroIdentity.js";

// Kiro rejects clients older than 0.11.133 ("This version of Kiro is no longer supported").
const GATE = [0, 11, 133];
const atLeastGate = (v) => {
  const p = v.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if ((p[i] || 0) !== GATE[i]) return (p[i] || 0) > GATE[i];
  }
  return true;
};

const creds = (extra = {}) => ({
  accessToken: "access-token-value",
  refreshToken: "refresh-token-value",
  providerSpecificData: { authMethod: "builder-id", region: "us-east-1", ...extra },
});

describe("Kiro identity and the client-version gate", () => {
  it("ships a default version at or above the gate", () => {
    expect(atLeastGate(KIRO_VERSION)).toBe(true);
  });

  it("identifies as the default version and never as the old 0.10.x / kiro-ide/1.0.0 clients", () => {
    const h = buildKiroIdentityHeaders(creds());
    expect(h["User-Agent"]).toContain(`KiroIDE-${KIRO_VERSION}-`);
    expect(h["x-amz-user-agent"]).toContain(`KiroIDE-${KIRO_VERSION}-`);
    expect(JSON.stringify(h)).not.toMatch(/0\.10\.32|kiro-ide\/1\.0\.0/);
  });

  it("uses the same machine id for the same account and a different one for another account", () => {
    const a1 = buildKiroIdentityHeaders(creds());
    const a2 = buildKiroIdentityHeaders(creds());
    const b = buildKiroIdentityHeaders({ ...creds(), refreshToken: "someone-else" });
    expect(a1["User-Agent"]).toBe(a2["User-Agent"]);
    expect(a1["User-Agent"]).not.toBe(b["User-Agent"]);
  });

  it("never puts a raw token in a header", () => {
    const h = JSON.stringify(buildKiroIdentityHeaders(creds()));
    expect(h).not.toContain("access-token-value");
    expect(h).not.toContain("refresh-token-value");
  });

  it("honours providerSpecificData.kiroClientVersion, and an explicit version beats it", () => {
    expect(buildKiroIdentityHeaders(creds({ kiroClientVersion: "1.9.0" }))["User-Agent"]).toContain("KiroIDE-1.9.0-");
    expect(buildKiroIdentityHeaders(creds({ kiroClientVersion: "1.9.0" }), "2.0.1")["User-Agent"]).toContain("KiroIDE-2.0.1-");
  });

  it.each(["", "abc", "1", "1.2.3.4.5", "1.5.11; rm -rf", "1.5.11\r\nX-Evil: 1", " ", "99999.1", null, undefined, 1.5, {}])(
    "rejects a malformed version %j and falls back to the default",
    (bad) => {
      expect(sanitizeKiroClientVersion(bad)).toBeNull();
      const ua = buildKiroIdentityHeaders(creds({ kiroClientVersion: bad }))["User-Agent"];
      expect(ua).toContain(`KiroIDE-${KIRO_VERSION}-`);
      expect(ua).not.toMatch(/[\r\n]/);
    },
  );

  it("reads the override pseudo-header case-insensitively and ignores unrelated headers", () => {
    expect(kiroClientVersionFromOverrideHeaders({ "x-kiro-client-version": "1.6.0" })).toBe("1.6.0");
    expect(kiroClientVersionFromOverrideHeaders({ [KIRO_CLIENT_VERSION_HEADER]: "1.6.1" })).toBe("1.6.1");
    expect(kiroClientVersionFromOverrideHeaders({ "X-Other": "1.6.0" })).toBeNull();
    expect(kiroClientVersionFromOverrideHeaders({ "x-kiro-client-version": "bad" })).toBeNull();
    expect(kiroClientVersionFromOverrideHeaders(null)).toBeNull();
  });
});

describe("KiroExecutor sends the current identity", () => {
  const executor = new KiroExecutor();

  it("buildHeaders carries the default identity, with no stale registry User-Agent", () => {
    const h = executor.buildHeaders(creds(), true, "https://q.us-east-1.amazonaws.com/generateAssistantResponse");
    expect(h["User-Agent"]).toContain(`KiroIDE-${KIRO_VERSION}-`);
    expect(h["X-Amz-User-Agent"]).toContain(`KiroIDE-${KIRO_VERSION}-`);
    expect(JSON.stringify(h)).not.toMatch(/kiro-ide\/1\.0\.0/);
  });

  it("buildHeaders honours a per-request client version", () => {
    const h = executor.buildHeaders(creds({ kiroClientVersion: "1.9.0" }), true, "https://q.us-east-1.amazonaws.com/x");
    expect(h["User-Agent"]).toContain("KiroIDE-1.9.0-");
  });

  describe("execute() with the X-Kiro-Client-Version override", () => {
    let seen;
    let Executor;
    beforeEach(async () => {
      seen = [];
      vi.resetModules();
      // No request may leave the test: the transport is replaced entirely.
      vi.doMock("../../open-sse/utils/proxyFetch.js", () => ({
        proxyAwareFetch: vi.fn(async (url, init) => {
          seen.push({ url: String(url), headers: { ...init.headers } });
          return new Response("{}", { status: 400, headers: { "content-type": "application/json" } });
        }),
      }));
      ({ KiroExecutor: Executor } = await import("../../open-sse/executors/kiro.js"));
    });
    afterEach(() => { vi.doUnmock("../../open-sse/utils/proxyFetch.js"); vi.resetModules(); });

    const run = (providerOverrides) =>
      new Executor().execute({
        model: "claude-sonnet-4.5",
        body: { conversationState: { currentMessage: { userInputMessage: { content: "hi", modelId: "claude-sonnet-4.5" } } } },
        stream: false,
        credentials: creds(),
        providerOverrides,
      });

    it("applies the operator version to the User-Agent and does not forward the pseudo-header", async () => {
      await run({ headers: { "X-Kiro-Client-Version": "1.7.3" } }).catch(() => {});
      expect(seen.length).toBeGreaterThan(0);
      for (const call of seen) {
        expect(call.headers["User-Agent"]).toContain("KiroIDE-1.7.3-");
        expect(call.headers["X-Amz-User-Agent"]).toContain("KiroIDE-1.7.3-");
        expect(Object.keys(call.headers).map((k) => k.toLowerCase())).not.toContain("x-kiro-client-version");
      }
    });

    it("keeps other custom headers while stripping only the pseudo-header", async () => {
      await run({ headers: { "x-kiro-client-version": "1.7.3", "X-Team": "blue" } }).catch(() => {});
      expect(seen[0].headers["X-Team"]).toBe("blue");
    });

    it("ignores a malformed operator version and uses the default", async () => {
      await run({ headers: { "X-Kiro-Client-Version": "latest" } }).catch(() => {});
      expect(seen[0].headers["User-Agent"]).toContain(`KiroIDE-${KIRO_VERSION}-`);
    });

    it("uses the default with no override", async () => {
      await run(null).catch(() => {});
      expect(seen[0].headers["User-Agent"]).toContain(`KiroIDE-${KIRO_VERSION}-`);
    });

    it("does not mutate the caller's override object", async () => {
      const overrides = { headers: { "X-Kiro-Client-Version": "1.7.3" } };
      await run(overrides).catch(() => {});
      expect(overrides).toEqual({ headers: { "X-Kiro-Client-Version": "1.7.3" } });
    });
  });
});

describe("Kiro usage endpoint sends the current identity", () => {
  afterEach(() => { vi.doUnmock("../../open-sse/utils/proxyFetch.js"); vi.resetModules(); });

  it("sends the KiroIDE identity, not the bare 'aws-sdk-js/1.0.0 KiroIDE' agent", async () => {
    vi.resetModules();
    const seen = [];
    vi.doMock("../../open-sse/utils/proxyFetch.js", () => ({
      proxyAwareFetch: vi.fn(async (url, init) => {
        seen.push({ url: String(url), headers: Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v])) });
        return new Response("{}", { status: 500 });
      }),
    }));
    const { getKiroUsage } = await import("../../open-sse/services/usage/kiro.js");
    await getKiroUsage("tok", { authMethod: "builder-id", region: "us-east-1", kiroClientVersion: "1.8.0" }).catch(() => {});
    expect(seen.length).toBeGreaterThan(0);
    for (const call of seen) {
      expect(call.headers["user-agent"]).toContain("KiroIDE-1.8.0-");
      expect(call.headers["x-amz-user-agent"]).toContain("KiroIDE-1.8.0-");
      expect(call.headers["user-agent"]).not.toBe("aws-sdk-js/1.0.0 KiroIDE");
    }
  });
});

describe("overrides route: Kiro client-version pseudo-header", () => {
  let store;
  beforeEach(() => {
    vi.resetModules();
    store = { providerOverrides: {} };
    vi.doMock("@/lib/localDb", () => ({
      getSettings: vi.fn(async () => store),
      updateSettings: vi.fn(async (patch) => { store = { ...store, ...patch }; return store; }),
    }));
  });
  afterEach(() => { vi.doUnmock("@/lib/localDb"); });

  const call = (method, id, body) => {
    const req = new Request(`http://x/api/providers/${id}/overrides`, {
      method,
      headers: { "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return import("../../src/app/api/providers/[id]/overrides/route.js").then((m) => m[method](req, { params: Promise.resolve({ id }) }));
  };

  it("pre-fills the default version for kiro only", async () => {
    const kiro = await (await call("GET", "kiro")).json();
    expect(kiro.builtinHeaders[KIRO_CLIENT_VERSION_HEADER]).toBe(KIRO_VERSION);
    expect(JSON.stringify(kiro.builtinHeaders)).not.toMatch(/kiro-ide\/1\.0\.0/);
    const other = await (await call("GET", "openai")).json();
    expect(other.builtinHeaders[KIRO_CLIENT_VERSION_HEADER]).toBeUndefined();
  });

  it("stores a valid version", async () => {
    const res = await call("PUT", "kiro", { headers: { [KIRO_CLIENT_VERSION_HEADER]: "1.6.2" } });
    expect(res.status).toBe(200);
    expect(store.providerOverrides.kiro.headers[KIRO_CLIENT_VERSION_HEADER]).toBe("1.6.2");
  });

  it.each(["latest", "1.5.11\r\nX-Evil: 1", "1", "1.5.11; x"])("rejects %j with 400 and stores nothing", async (bad) => {
    const res = await call("PUT", "kiro", { headers: { [KIRO_CLIENT_VERSION_HEADER]: bad } });
    expect(res.status).toBe(400);
    expect(store.providerOverrides.kiro).toBeUndefined();
  });

  it("treats an empty value as 'clear the override' and stores nothing", async () => {
    const res = await call("PUT", "kiro", { headers: { [KIRO_CLIENT_VERSION_HEADER]: "" } });
    expect(res.status).toBe(200);
    expect(store.providerOverrides.kiro ?? null).toBeNull();
  });
});

describe("Kiro model catalog and API-key validation send the current identity", () => {
  const realFetch = global.fetch;
  let seen;
  // proxyFetch.js replaces globalThis.fetch when it is first imported, so the mock
  // is installed after the module under test (and its imports) has been loaded.
  const installFetch = () => {
    global.fetch = vi.fn(async (url, init) => {
      seen.push({ url: String(url), headers: Object.fromEntries(Object.entries(init?.headers || {}).map(([k, v]) => [k.toLowerCase(), v])) });
      return new Response(JSON.stringify({ models: [] }), { status: 200, headers: { "content-type": "application/json" } });
    });
  };
  beforeEach(() => { vi.resetModules(); seen = []; });
  afterEach(() => { global.fetch = realFetch; vi.doUnmock("@/lib/localDb"); vi.resetModules(); });

  it("the model catalog uses the default identity, and the per-account version when set", async () => {
    const { resolveKiroModels, clearKiroModelCache } = await import("../../open-sse/services/kiroModels.js");
    installFetch();
    clearKiroModelCache();
    await resolveKiroModels(creds()).catch(() => {});
    clearKiroModelCache();
    await resolveKiroModels(creds({ kiroClientVersion: "1.8.2" })).catch(() => {});
    expect(seen.length).toBe(2);
    expect(seen[0].headers["user-agent"]).toContain(`KiroIDE-${KIRO_VERSION}-`);
    expect(seen[1].headers["user-agent"]).toContain("KiroIDE-1.8.2-");
    expect(JSON.stringify(seen)).not.toMatch(/0\.10\.32|kiro-ide\/1\.0\.0/);
  });

  it("API-key validation uses the stored operator version, else the default", async () => {
    let settings = { providerOverrides: { kiro: { headers: { "x-kiro-client-version": "1.8.3" } } } };
    vi.doMock("@/lib/localDb", () => ({ getSettings: vi.fn(async () => settings) }));
    const { KiroService } = await import("../../src/lib/oauth/services/kiro.js");
    const svc = new KiroService();
    installFetch();
    await svc.listAvailableApiKeyModels("key-1").catch(() => {});
    settings = { providerOverrides: {} };
    await svc.listAvailableApiKeyModels("key-1").catch(() => {});
    expect(seen[0].headers["user-agent"]).toContain("KiroIDE-1.8.3-");
    expect(seen[1].headers["user-agent"]).toContain(`KiroIDE-${KIRO_VERSION}-`);
    expect(JSON.stringify(seen)).not.toContain("kiro-ide/1.0.0");
  });
});

describe("withKiroClientVersion", () => {
  afterEach(() => { vi.doUnmock("@/lib/localDb"); vi.resetModules(); });

  const load = async (settings, fail = false) => {
    vi.resetModules();
    vi.doMock("@/lib/localDb", () => ({
      getSettings: vi.fn(async () => { if (fail) throw new Error("db down"); return settings; }),
    }));
    return import("../../src/lib/kiro/clientVersion.js");
  };

  it("stamps the operator version without changing other fields or the input object", async () => {
    const { withKiroClientVersion } = await load({ providerOverrides: { kiro: { headers: { "X-Kiro-Client-Version": "1.9.1" } } } });
    const input = { region: "us-east-1", authMethod: "builder-id" };
    const out = await withKiroClientVersion(input);
    expect(out).toEqual({ region: "us-east-1", authMethod: "builder-id", kiroClientVersion: "1.9.1" });
    expect(input).toEqual({ region: "us-east-1", authMethod: "builder-id" });
  });

  it("leaves the data alone when nothing is configured, the value is invalid, or the store fails", async () => {
    for (const [settings, fail] of [[{}, false], [{ providerOverrides: { kiro: { headers: { "X-Kiro-Client-Version": "nope" } } } }, false], [{}, true]]) {
      const { withKiroClientVersion } = await load(settings, fail);
      expect(await withKiroClientVersion({ region: "r" })).toEqual({ region: "r" });
    }
    const { withKiroClientVersion } = await load({});
    expect(await withKiroClientVersion(undefined)).toEqual({});
  });
});

// serenhope/9router calls buildKiroIdentityHeaders(credentials, client) with an AWS
// SDK client name; ultimate calls it with a version string. Both must work, and an
// options object carries either.
describe("buildKiroIdentityHeaders accepts a version, a client name or an options object", () => {
  const runtimeApi = "api/codewhispererruntime#1.0.0 m/N,E";
  const streamingApi = "api/codewhispererstreaming#1.0.0 m/E";

  it("defaults to the runtime client at the default version", () => {
    const ua = buildKiroIdentityHeaders(creds())["User-Agent"];
    expect(ua).toContain(runtimeApi);
    expect(ua).toContain(`KiroIDE-${KIRO_VERSION}-`);
  });

  it("treats a version string as the version (ultimate call shape)", () => {
    const h = buildKiroIdentityHeaders(creds(), "2.0.1");
    expect(h["User-Agent"]).toContain("KiroIDE-2.0.1-");
    expect(h["User-Agent"]).toContain(runtimeApi);
    expect(h["x-amz-user-agent"]).toContain("KiroIDE-2.0.1-");
  });

  it("treats 'streaming' and 'runtime' as the SDK client (upstream call shape)", () => {
    const streaming = buildKiroIdentityHeaders(creds(), "streaming");
    expect(streaming["User-Agent"]).toContain(streamingApi);
    expect(streaming["User-Agent"]).not.toContain("codewhispererruntime");
    expect(streaming["User-Agent"]).toContain(`KiroIDE-${KIRO_VERSION}-`);
    const runtime = buildKiroIdentityHeaders(creds(), "runtime");
    expect(runtime["User-Agent"]).toContain(runtimeApi);
    // The short header never depends on the client.
    expect(streaming["x-amz-user-agent"]).toBe(runtime["x-amz-user-agent"]);
  });

  it("accepts { client, version } and ignores bad values", () => {
    const both = buildKiroIdentityHeaders(creds(), { client: "streaming", version: "2.0.1" });
    expect(both["User-Agent"]).toContain(streamingApi);
    expect(both["User-Agent"]).toContain("KiroIDE-2.0.1-");
    const onlyClient = buildKiroIdentityHeaders(creds(), { client: "streaming" });
    expect(onlyClient["User-Agent"]).toContain(`KiroIDE-${KIRO_VERSION}-`);
    const bad = buildKiroIdentityHeaders(creds(), { client: "nope", version: "<script>" });
    expect(bad["User-Agent"]).toContain(runtimeApi);
    expect(bad["User-Agent"]).toContain(`KiroIDE-${KIRO_VERSION}-`);
  });

  it("keeps the machine id stable across call shapes and falls back to apiKey", () => {
    const id = (h) => h["User-Agent"].match(/KiroIDE-[\d.]+-([0-9a-f]{64})/)[1];
    expect(id(buildKiroIdentityHeaders(creds()))).toBe(id(buildKiroIdentityHeaders(creds(), "streaming")));
    expect(id(buildKiroIdentityHeaders(creds()))).toBe(id(buildKiroIdentityHeaders(creds(), "2.0.1")));
    expect(id(buildKiroIdentityHeaders({ apiKey: "ksk-1" }))).not.toBe(id(buildKiroIdentityHeaders({})));
    expect(JSON.stringify(buildKiroIdentityHeaders({ apiKey: "ksk-1" }))).not.toContain("ksk-1");
  });
});
