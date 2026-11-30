import { describe, it, expect, vi } from "vitest";
import {
  ERROR_FULL_CHARS,
  ERROR_PREVIEW_CHARS,
  buildModelTestResult,
  buildTransportFailure,
  classifyTestError,
  collectConnectionSecrets,
  cleanErrorText,
  describeTestFailure,
  formatTestError,
  keepTokensForModel,
  redactSecrets,
  runModelTest,
  sanitizeTestResult,
  truncateError,
} from "../../src/shared/utils/testErrorFormat.js";

const REDACTED = "[redacted]";

describe("redactSecrets", () => {
  it("removes Bearer tokens", () => {
    const out = redactSecrets("Request failed with Authorization: Bearer abcDEF123456.tokenvalue");
    expect(out).not.toContain("abcDEF123456");
    expect(out).toContain(REDACTED);
  });

  it("removes sk- and key- style keys", () => {
    const out = redactSecrets("bad key sk-proj-AbCdEf1234567890xyz and key-0123456789abcdef");
    expect(out).not.toContain("AbCdEf1234567890xyz");
    expect(out).not.toContain("0123456789abcdef");
  });

  it("removes api_key= query values and keeps the rest of the URL", () => {
    const out = redactSecrets("GET https://api.example.com/v1/models?api_key=SECRETVALUE99&limit=5 failed");
    expect(out).not.toContain("SECRETVALUE99");
    expect(out).toContain("limit=5");
  });

  it("removes JSON values for key-like names", () => {
    const out = redactSecrets('{"error":"nope","api_key":"abc-123-secret","token":"zzz999","authorization":"Bearer qqq111222"}');
    for (const leaked of ["abc-123-secret", "zzz999", "qqq111222"]) expect(out).not.toContain(leaked);
    expect(out).toContain('"error":"nope"');
  });

  it("removes credentials embedded in URLs", () => {
    const out = redactSecrets("proxy http://user:p4ssw0rd@10.0.0.1:8080 refused");
    expect(out).not.toContain("p4ssw0rd");
    expect(out).not.toContain("user:");
    expect(out).toContain("10.0.0.1:8080");
  });

  it("removes the connection's own key even when it has no recognisable shape", () => {
    const own = "my-plain-connection-key";
    const out = redactSecrets(`upstream says ${own} is invalid`, [own]);
    expect(out).not.toContain(own);
  });

  it("removes long hex and base64 tokens but keeps ordinary ids and sentences", () => {
    const hex = "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4";
    const b64 = "Zm9vYmFyQmF6MTIzNDU2Nzg5MEFCQ0RFRkdISUpL";
    const out = redactSecrets(`tokens ${hex} ${b64} for model gpt-4o-mini-2024-07-18 and llama-3.1-70b-instruct`);
    expect(out).not.toContain(hex);
    expect(out).not.toContain(b64);
    expect(out).toContain("gpt-4o-mini-2024-07-18");
    expect(out).toContain("llama-3.1-70b-instruct");
  });

  it("keeps a readable upstream message such as an invalid key notice", () => {
    expect(redactSecrets("Incorrect API key provided: sk-abc***xyz. You can find your API key at the dashboard."))
      .toContain("Incorrect API key provided");
  });

  it("handles null and non-string input", () => {
    expect(redactSecrets(null)).toBe("");
    expect(redactSecrets(undefined)).toBe("");
    expect(redactSecrets(42)).toBe("42");
  });
});

describe("cleanErrorText and truncateError", () => {
  it("strips tags, scripts, control characters and collapses whitespace", () => {
    const out = cleanErrorText("<html><head><style>p{}</style></head><body>\n<h1>502   Bad\tGateway</h1><script>alert(1)</script>\u0007</body></html>");
    expect(out).toBe("502 Bad Gateway");
  });

  it("drops an unterminated trailing tag", () => {
    expect(cleanErrorText("oops <div class=\"x")).toBe("oops");
  });

  it("caps long text with an ellipsis at the requested length", () => {
    const out = truncateError("x".repeat(500), 300);
    expect(out.length).toBe(300);
    expect(out.endsWith("\u2026")).toBe(true);
    expect(truncateError("short", 300)).toBe("short");
  });

  it("does not split a surrogate pair", () => {
    const out = truncateError("a".repeat(298) + "\u{1F600}\u{1F600}", 300);
    expect(out).toBe(`${"a".repeat(298)}\u2026`);
  });
});

describe("classifyTestError", () => {
  it.each([
    [{ status: 401 }, "auth"],
    [{ status: 403 }, "auth"],
    [{ status: 404 }, "model"],
    [{ status: 400 }, "model"],
    [{ status: 429 }, "rate_limit"],
    [{ status: 402 }, "rate_limit"],
    [{ status: 503 }, "upstream"],
    [{ error: "fetch failed ECONNREFUSED 127.0.0.1:9" }, "network"],
    [{ error: "The operation was aborted due to timeout" }, "timeout"],
    [{ error: "Proxy tunnel failed" }, "proxy"],
    [{ error: "Invalid API key" }, "auth"],
    [{ error: "something odd" }, "unknown"],
    [{}, "unknown"],
  ])("%j -> %s", (input, stage) => {
    expect(classifyTestError(input)).toBe(stage);
  });
});

describe("formatTestError", () => {
  it("splits the HTTP prefix, labels the stage and keeps latency", () => {
    const info = formatTestError({ error: "HTTP 401: Incorrect API key provided", latencyMs: 123 });
    expect(info.httpStatus).toBe(401);
    expect(info.stage).toBe("auth");
    expect(info.label).toBe("Key rejected");
    expect(info.message).toBe("Incorrect API key provided");
    expect(info.latencyMs).toBe(123);
    expect(info.truncated).toBe(false);
  });

  it("prefers an explicit status over the prefix and an explicit stage over classification", () => {
    const info = formatTestError({ status: 429, error: "HTTP 500: busy", stage: "upstream" });
    expect(info.httpStatus).toBe(429);
    expect(info.stage).toBe("upstream");
  });

  it("offers an expandable full text when the message is long", () => {
    const info = formatTestError({ status: 500, error: `HTTP 500: ${"word ".repeat(400)}` });
    expect(info.message.length).toBeLessThanOrEqual(ERROR_PREVIEW_CHARS);
    expect(info.truncated).toBe(true);
    expect(info.full.length).toBeGreaterThan(info.message.length);
    expect(info.full.length).toBeLessThanOrEqual(ERROR_FULL_CHARS);
  });

  it("redacts the connection key in both message and full", () => {
    const info = formatTestError({ status: 401, error: "HTTP 401: key plainkey-1234 not valid", secrets: ["plainkey-1234"] });
    expect(info.message).not.toContain("plainkey-1234");
    expect(info.full).not.toContain("plainkey-1234");
  });

  it("returns null latency for missing or invalid values", () => {
    expect(formatTestError({ error: "x" }).latencyMs).toBeNull();
    expect(formatTestError({ error: "x", latencyMs: "abc" }).latencyMs).toBeNull();
  });
});

describe("sanitizeTestResult (server shaping)", () => {
  it("leaves passing results alone", () => {
    const ok = { ok: true, latencyMs: 5, error: null, status: 200, note: "n" };
    expect(sanitizeTestResult(ok)).toBe(ok);
  });

  it("redacts the error, adds a stage and keeps the other fields", () => {
    const out = sanitizeTestResult({ ok: false, latencyMs: 40, status: 401, error: "HTTP 401: bad key sk-live-ABCDEFGHIJKLMNOP and Bearer tok123456789" });
    expect(out.error).not.toContain("ABCDEFGHIJKLMNOP");
    expect(out.error).not.toContain("tok123456789");
    expect(out.error.startsWith("HTTP 401:")).toBe(true);
    expect(out.stage).toBe("auth");
    expect(out.latencyMs).toBe(40);
    expect(out.status).toBe(401);
  });

  it("caps very long upstream bodies", () => {
    const out = sanitizeTestResult({ ok: false, status: 500, error: `HTTP 500: ${"y".repeat(5000)}` });
    expect(out.error.length).toBeLessThanOrEqual(ERROR_FULL_CHARS);
  });
});

describe("client result building", () => {
  it("builds ok and error results from the route answer", () => {
    expect(buildModelTestResult({ ok: true, latencyMs: 12, status: 200 })).toMatchObject({ status: "ok", latencyMs: 12 });
    const bad = buildModelTestResult({ ok: false, status: 404, error: "HTTP 404: model not found", latencyMs: 80, stage: "model" });
    expect(bad).toMatchObject({ status: "error", httpStatus: 404, stage: "model", latencyMs: 80, message: "model not found" });
  });

  it("redacts again client-side", () => {
    const bad = buildModelTestResult({ ok: false, status: 401, error: "HTTP 401: Bearer abcdef123456 rejected" });
    expect(bad.message).not.toContain("abcdef123456");
  });

  it("describes failures for the page-level hint", () => {
    expect(describeTestFailure({ status: "error", httpStatus: 401, message: "nope", stage: "auth" })).toBe("HTTP 401: nope");
    expect(describeTestFailure({ status: "error", httpStatus: null, message: "", stage: "network" })).toBe("Connection failed");
    expect(describeTestFailure({ status: "ok" })).toBe("");
  });

  it("turns a thrown fetch into a network result", () => {
    expect(buildTransportFailure(new Error("Failed to fetch"))).toMatchObject({ status: "error", stage: "network", message: "Failed to fetch" });
  });

  it("runModelTest survives a non-JSON dashboard answer and reports its HTTP status", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ status: 502, json: () => Promise.reject(new Error("bad json")) });
    const result = await runModelTest({ model: "a/b" }, fetchImpl);
    expect(result).toMatchObject({ status: "error", httpStatus: 502 });
  });

  it("runModelTest posts the body and parses a failing answer", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      status: 200,
      json: async () => ({ ok: false, status: 401, error: "HTTP 401: Incorrect API key", latencyMs: 9, stage: "auth" }),
    });
    const result = await runModelTest({ model: "xc/gpt" }, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith("/api/models/test", expect.objectContaining({ method: "POST", body: JSON.stringify({ model: "xc/gpt" }) }));
    expect(result).toMatchObject({ status: "error", httpStatus: 401, message: "Incorrect API key", stage: "auth" });
  });

  it("runModelTest maps a rejected fetch to a result", async () => {
    const result = await runModelTest({ model: "a/b" }, vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    expect(result.status).toBe("error");
    expect(result.stage).toBe("network");
  });
});

describe("redactSecrets review fixes", () => {
  it("removes a long lowercase alphanumeric key that has no recognisable prefix", () => {
    const key = "abcdefghij1234567890abcdefghij1234567890";
    const out = redactSecrets(`HTTP 401: key ${key} rejected`);
    expect(out).not.toContain(key);
    expect(out).toContain("rejected");
  });

  it("keeps long hyphenated model ids", () => {
    const id = "meta-llama-3-1-70b-instruct-turbo-free-v2";
    expect(redactSecrets(`model ${id} not found`)).toContain(id);
  });

  it("removes the whole quoted value, including spaces", () => {
    const out = redactSecrets('{"password": "abc def ghi", "error": "bad"} tail');
    expect(out).not.toMatch(/abc|def|ghi/);
    expect(out).toContain('"error": "bad"');
    expect(out).toContain("tail");
  });

  it("removes a quoted value inside escaped JSON", () => {
    const out = redactSecrets(String.raw`{\"password\": \"abc def\"} tail`);
    expect(out).not.toMatch(/abc|def/);
    expect(out).toContain("tail");
  });

  it("keeps the explanation after the words token and authorization", () => {
    expect(redactSecrets("invalid token: expired at 10:00")).toBe("invalid token: expired at 10:00");
    expect(redactSecrets("authorization: token expired")).toBe("authorization: token expired");
  });

  it("still removes credential-shaped values after token and authorization", () => {
    expect(redactSecrets("token=abc")).not.toContain("abc");
    expect(redactSecrets("token: abc123xyz")).not.toContain("abc123xyz");
    expect(redactSecrets("token: " + "a".repeat(24))).not.toContain("aaaa");
    expect(redactSecrets("Authorization: Bearer abc123def456")).not.toContain("abc123def456");
    expect(redactSecrets('{"token":"zzz","authorization":"Basic dXNlcjpwYXNz"}')).not.toMatch(/zzz|dXNlcjpwYXNz/);
  });
});

describe("collectConnectionSecrets", () => {
  it("returns well-known fields and credential-named providerSpecificData strings", () => {
    const secrets = collectConnectionSecrets({
      apiKey: "k-1",
      accessToken: "at-2",
      refreshToken: "rt-3",
      idToken: "it-4",
      name: "my account",
      providerSpecificData: {
        cookie: "session=abc",
        webSessionToken: "wst-5",
        secretKey: "sk-6",
        baseUrl: "https://example.com",
        nested: { authToken: "nt-7", label: "plain" },
        proxyPoolId: "pool-1",
      },
    });
    expect(secrets.sort()).toEqual(["session=abc", "wst-5", "sk-6", "nt-7", "k-1", "at-2", "rt-3", "it-4"].sort());
  });

  it("tolerates missing input", () => {
    expect(collectConnectionSecrets(null)).toEqual([]);
    expect(collectConnectionSecrets({})).toEqual([]);
    expect(collectConnectionSecrets({ providerSpecificData: "x" })).toEqual([]);
  });
});

describe("redactSecrets second review fixes", () => {
  it("removes every pair of an unquoted cookie header", () => {
    const out = redactSecrets("HTTP 401: cookie: a=b; c=d; session=xyz987 rejected");
    expect(out).not.toMatch(/a=b|c=d|xyz987/);
    expect(out).toContain("rejected");
  });

  it("removes every pair of a Set-Cookie style header before the next field", () => {
    const out = redactSecrets("Cookie: sid=abc123;theme=dark, next field ok");
    expect(out).not.toMatch(/abc123|theme=dark/);
    expect(out).toContain("next field ok");
  });

  it("keeps ordinary numbers after the word token", () => {
    expect(redactSecrets("invalid token: 401 unauthorized")).toBe("invalid token: 401 unauthorized");
    expect(redactSecrets("token: 4096 exceeded")).toBe("token: 4096 exceeded");
  });

  it("still removes a short credential with digits after token", () => {
    expect(redactSecrets("token: abcd1234")).not.toContain("abcd1234");
  });

  it("keeps the plain word after secret and password", () => {
    expect(redactSecrets("secret: not set")).toBe("secret: not set");
    expect(redactSecrets("password: required")).toBe("password: required");
  });

  it("still removes a real value after secret and password", () => {
    expect(redactSecrets("password: hunter2")).not.toContain("hunter2");
    expect(redactSecrets("client_secret: abcdef")).not.toContain("abcdef");
    expect(redactSecrets("secret=not")).not.toContain("not");
    expect(redactSecrets('"secret": "not"')).not.toContain("not");
  });

  it("keeps the id of the tested model while still removing other long keys", () => {
    const id = "Qwen3Coder480BA35BInstructFP8Turbo12";
    const key = "abcdefghij1234567890abcdefghij1234567890";
    expect(redactSecrets(`model ${id} not found`)).not.toContain(id);
    const out = redactSecrets(`model ${id} not found, key ${key}`, [], { keep: keepTokensForModel(`xc/${id}`) });
    expect(out).toContain(id);
    expect(out).not.toContain(key);
  });
});

describe("keepTokensForModel", () => {
  it("returns only the path segments that look like a key", () => {
    expect(keepTokensForModel("xc/Qwen3Coder480BA35BInstructFP8Turbo12")).toEqual(["Qwen3Coder480BA35BInstructFP8Turbo12"]);
    expect(keepTokensForModel("xc/gpt-4o")).toEqual([]);
    expect(keepTokensForModel(undefined)).toEqual([]);
  });
});

describe("keeping the model id through every pass", () => {
  const id = "Qwen3Coder480BA35BInstructFP8Turbo12";

  it("sanitizeTestResult keeps it when told to", () => {
    const result = { ok: false, status: 404, error: `HTTP 404: model ${id} not found` };
    expect(sanitizeTestResult(result, [], { keep: [id] }).error).toContain(id);
    expect(sanitizeTestResult(result, []).error).not.toContain(id);
  });

  it("runModelTest keeps it in the stored result and in the page hint", async () => {
    const fetchImpl = vi.fn(async () => ({
      json: async () => ({ ok: false, status: 404, error: `HTTP 404: model ${id} not found` }),
      status: 404,
    }));
    const result = await runModelTest({ model: `xc/${id}` }, fetchImpl);
    expect(result.message).toContain(id);
    expect(result.keep).toEqual([id]);
    expect(describeTestFailure(result)).toContain(id);
  });
});

describe("collectConnectionSecrets skips addresses and timestamps", () => {
  it("ignores url, endpoint and expiry fields that match a credential name", () => {
    const secrets = collectConnectionSecrets({
      providerSpecificData: {
        tokenEndpoint: "https://auth.example.com/oauth/token",
        tokenUrl: "tokenurl-looking-value",
        copilotTokenExpiresAt: "2026-01-01T00:00:00Z",
        sessionExpiry: "later-than-now",
        tokenIssuedAt: "yesterday-ish",
        authUrl: "https://example.com/auth",
        webSessionToken: "wst-real-value",
        apiKeyHeader: "https://not-a-key.example.com",
      },
    });
    expect(secrets).toEqual(["wst-real-value"]);
  });
});
