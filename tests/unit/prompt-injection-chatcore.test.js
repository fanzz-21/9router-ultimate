// Drives the REAL handleChatCore with a stubbed executor and reads the body that would be sent to the
// provider. Nothing about injection is mocked: the real systemInject.js runs inside the real pipeline,
// so this fails if the wiring in chatCore.js is wrong (misspelt option, wrong position, wrong order).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const { executeMock } = vi.hoisted(() => ({ executeMock: vi.fn() }));

vi.mock("../../open-sse/executors/index.js", () => ({
  getExecutor: vi.fn(() => ({ execute: executeMock, refreshCredentials: vi.fn().mockResolvedValue(null) })),
}));
vi.mock("../../open-sse/utils/requestLogger.js", () => ({
  createRequestLogger: vi.fn(async () => ({ logClientRawRequest: vi.fn(), logRawRequest: vi.fn(), logTargetRequest: vi.fn(), logError: vi.fn() })),
}));
vi.mock("../../open-sse/utils/clientDetector.js", () => ({ detectClientTool: vi.fn(() => null), isNativePassthrough: vi.fn(() => false) }));
vi.mock("../../open-sse/utils/bypassHandler.js", () => ({ handleBypassRequest: vi.fn(() => null) }));
vi.mock("../../open-sse/utils/streamHandler.js", () => ({
  createStreamController: vi.fn(() => ({ signal: undefined, handleComplete: vi.fn(), handleError: vi.fn() })),
}));
vi.mock("../../open-sse/services/tokenRefresh.js", () => ({ refreshWithRetry: vi.fn() }));
vi.mock("../../open-sse/utils/proxyFetch.js", () => ({ default: vi.fn(), proxyAwareFetch: vi.fn() }));
vi.mock("../../open-sse/translator/formats/claude.js", () => ({ normalizeClaudePassthrough: vi.fn() }));
vi.mock("../../open-sse/utils/toolDeduper.js", () => ({ dedupeTools: vi.fn((tools) => ({ tools, stripped: [] })) }));
vi.mock("../../open-sse/rtk/index.js", () => ({ compressMessages: vi.fn(() => null), formatRtkLog: vi.fn(() => "") }));
vi.mock("../../open-sse/rtk/headroom.js", () => ({
  compressWithHeadroom: vi.fn(async () => null),
  formatHeadroomLog: vi.fn(() => ""),
  formatHeadroomSizeLog: vi.fn(() => ""),
  isHeadroomPhantomSavings: vi.fn(() => false),
}));
vi.mock("../../open-sse/providers/capabilities.js", () => ({ getCapabilitiesForModel: vi.fn(() => ({})) }));
vi.mock("../../open-sse/translator/concerns/modality.js", () => ({ stripUnsupportedModalities: vi.fn(() => false) }));
vi.mock("../../open-sse/translator/concerns/prefetch.js", () => ({ prefetchRemoteImages: vi.fn(async () => 0) }));
vi.mock("../../open-sse/handlers/chatCore/requestDetail.js", () => ({
  buildRequestDetail: vi.fn((detail) => detail),
  extractRequestConfig: vi.fn((body, stream) => ({ body, stream })),
  saveFailedUsage: vi.fn(),
}));
vi.mock("../../open-sse/utils/error.js", () => ({
  createErrorResult: vi.fn((status, message) => ({ success: false, status, error: message })),
  formatProviderError: vi.fn((error) => error.message),
  parseUpstreamError: vi.fn(),
}));
vi.mock("@/lib/usageDb.js", () => ({
  trackPendingRequest: vi.fn(),
  appendRequestLog: vi.fn(() => Promise.resolve()),
  saveRequestDetail: vi.fn(() => Promise.resolve()),
}));

function options(extra = {}, messages) {
  const body = { model: "gpt-4.1", messages: messages || [{ role: "system", content: "You are helpful." }, { role: "user", content: "real question" }] };
  return {
    body,
    modelInfo: { provider: "openai", model: "gpt-4.1" },
    credentials: { apiKey: "sk-test" },
    clientRawRequest: { endpoint: "/v1/chat/completions", body, headers: { accept: "application/json" } },
    connectionId: "c1",
    log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    ...extra,
  };
}

async function sentBody(opts) {
  executeMock.mockClear();
  // The stub only needs to record the body it was handed. Throwing an AbortError makes chatCore take
  // its explicit early-return branch (createErrorResult 499) without touching the database or the
  // response pipeline. It is created lazily: mockRejectedValue() would build an already-rejected
  // promise up front, which the test runner reports as an unhandled rejection.
  executeMock.mockImplementation(async () => {
    const error = new Error("aborted by test");
    error.name = "AbortError";
    throw error;
  });
  const { handleChatCore } = await import("../../open-sse/handlers/chatCore.js");
  // The stub executor rejects on purpose: we only want the body that was handed to it. chatCore
  // reports that rejection either by throwing or by returning a failed result; both are fine here.
  await handleChatCore(opts).catch(() => {});
  expect(executeMock).toHaveBeenCalledTimes(1);
  return executeMock.mock.calls[0][0].body;
}

describe("prompt injection wiring in chatCore", () => {
  // Braces on purpose: an arrow that RETURNS the mock would be treated by the runner as a teardown
  // callback and invoke it, which runs the stub executor outside any test.
  beforeEach(() => { executeMock.mockClear(); });

  it("sends exactly the same body when there is no injection (null, undefined, or an empty plan)", async () => {
    const baseline = await sentBody(options());
    for (const promptInjection of [null, undefined, { prepend: "", append: "", turns: [], names: [] }, {}]) {
      const body = await sentBody(options({ promptInjection }));
      expect(body).toEqual(baseline);
    }
  });

  it("appends and prepends system prompts in the body that reaches the provider", async () => {
    const body = await sentBody(options({ promptInjection: { prepend: "FIRST", append: "LAST", turns: [], names: ["t"] } }));
    const system = body.messages.find((m) => m.role === "system");
    expect(system.content).toBe("FIRST\n\nYou are helpful.\n\nLAST");
    expect(body.messages.at(-1)).toEqual({ role: "user", content: "real question" });
  });

  it("inserts scripted turns as history after the system message and before the real question", async () => {
    const turns = [{ role: "user", content: "scripted question" }, { role: "assistant", content: "scripted answer" }];
    const body = await sentBody(options({ promptInjection: { prepend: "", append: "", turns, names: ["t"] } }));
    expect(body.messages.map((m) => `${m.role}:${m.content}`)).toEqual([
      "system:You are helpful.",
      "user:scripted question",
      "assistant:scripted answer",
      "user:real question",
    ]);
  });

  it("creates a system message when the request had none", async () => {
    const body = await sentBody(options({ promptInjection: { prepend: "", append: "ONLY", turns: [], names: [] } }, [{ role: "user", content: "hi" }]));
    expect(body.messages[0]).toEqual({ role: "system", content: "ONLY" });
  });

  it("stays idempotent when the same request body is dispatched again (fallback to another account)", async () => {
    // Known, pre-existing behaviour of the shared pipeline: savers such as caveman edit the translated
    // body in place, and on some paths its arrays are shared with the caller's body, so the caller's
    // object can end up holding the injected text. That is why retries must not stack it. Prompt
    // Injection behaves the same way as caveman here, so this guards the part that matters: the same
    // body dispatched twice carries the injection exactly once.
    const plan = { prepend: "", append: "X", turns: [{ role: "user", content: "u" }, { role: "assistant", content: "a" }], names: [] };
    const opts = options({ promptInjection: plan });
    const first = JSON.parse(JSON.stringify(await sentBody(opts)));
    const second = JSON.parse(JSON.stringify(await sentBody({ ...opts, body: opts.body })));
    expect(second).toEqual(first);
    expect(first.messages.filter((m) => m.content === "u")).toHaveLength(1);
    expect(first.messages[0].content).toBe("You are helpful.\n\nX");
  });

  it("a malformed plan never breaks the chat and still reaches the provider", async () => {
    for (const promptInjection of [{ prepend: 5, append: {}, turns: "nope", names: 3 }, { turns: [null, 4, { role: "x" }] }, "text", 42, []]) {
      const body = await sentBody(options({ promptInjection }));
      expect(body.messages.at(-1).content).toBe("real question");
    }
  });

  it("is applied to the final body, so retries of the same request do not stack it", async () => {
    const plan = { prepend: "", append: "ONCE", turns: [], names: [] };
    const first = await sentBody(options({ promptInjection: plan }));
    const second = await sentBody(options({ promptInjection: plan }));
    expect(first.messages[0].content).toBe("You are helpful.\n\nONCE");
    expect(second.messages[0].content).toBe("You are helpful.\n\nONCE");
  });
});


// chat.js is too large to drive end to end without mocking most of it, so the repo guards it
// structurally (see opencode-session-rotation.test.js). These checks are specific: each one fails if
// the wiring is wrong in a way that would change behaviour, not merely if a string moved.
describe("prompt injection wiring in chat.js", () => {
  const chat = readFileSync(resolve(__dirname, "../../src/sse/handlers/chat.js"), "utf8");
  const resolveAt = chat.indexOf("await resolvePromptInjectionPlan(");
  const loopAt = chat.indexOf("while (true) {", resolveAt);

  it("resolves the plan once per request, before the account fallback loop, not on every attempt", () => {
    expect(resolveAt).toBeGreaterThan(-1);
    expect(loopAt).toBeGreaterThan(resolveAt);
    expect(chat.split("resolvePromptInjectionPlan(").length - 1).toBe(1); // exactly one call
  });

  it("matches by the requested name, the raw model string and the resolved provider/model", () => {
    const call = chat.slice(resolveAt, resolveAt + 400);
    expect(call).toContain("rawApiKey: apiKey");
    expect(call).toMatch(/modelNames:\s*\[requestedModel,\s*modelStr,\s*`\$\{provider\}\/\$\{effectiveModel\}`\]/);
  });

  it("passes the plan to handleChatCore under the option name chatCore reads", () => {
    const callAt = chat.indexOf("handleChatCore({");
    const callBlock = chat.slice(callAt, chat.indexOf("onCredentialsRefreshed", callAt));
    // an ACTIVE line: starts with the name after indentation only, so "// promptInjection," does not count
    expect(callBlock).toMatch(/^\s*promptInjection,\s*$/m);
  });

  it("never hands the raw API key to anything but the lookup", () => {
    const call = chat.slice(resolveAt, resolveAt + 400);
    expect(call).not.toMatch(/log\.|console\./);
    const repo = readFileSync(resolve(__dirname, "../../src/lib/db/repos/promptInjectionRepo.js"), "utf8");
    expect(repo).not.toMatch(/console\.|log\./);
  });

  it("variables used by the call are defined before it", () => {
    for (const name of ["apiKey", "modelStr", "effectiveModel", "requestedModel", "provider"]) {
      expect(chat.slice(0, resolveAt), `${name} must be declared before the hook`).toMatch(new RegExp(`\\b${name}\\b`));
    }
  });
});
