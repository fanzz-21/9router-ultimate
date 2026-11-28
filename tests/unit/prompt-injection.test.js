import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MAX_TURNS,
  cleanConfig,
  cleanInjection,
  cleanInjectionMap,
  planInjection,
  resolveStack,
} from "../../src/lib/promptInjection/normalize.js";
import { injectSystemPrompt, injectChatTurns } from "../../open-sse/rtk/systemInject.js";
import { FORMATS } from "../../open-sse/translator/formats.js";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "prompt-injection-"));

describe("cleanInjection", () => {
  it("accepts a system prompt and a chat script, and defaults to append and enabled", () => {
    expect(cleanInjection({ mode: "single", content: " Be brief. " })).toMatchObject({ mode: "single", content: " Be brief. ", position: "append", enabled: true, turns: [] });
    expect(cleanInjection({ mode: "chat", turns: [{ role: "user", content: "hi" }] })).toMatchObject({ mode: "chat", content: "" });
  });

  it("rejects entries that would inject nothing", () => {
    for (const bad of [null, undefined, 3, "x", {}, { mode: "single", content: "   " }, { mode: "single" }, { mode: "chat", turns: [] }, { mode: "chat", turns: [{ role: "system", content: "x" }] }, { mode: "chat", turns: [{ role: "user", content: " " }] }]) {
      expect(cleanInjection(bad)).toBeNull();
    }
  });

  it("only ever stores known roles, a known position, and caps turns and sizes", () => {
    const turns = Array.from({ length: MAX_TURNS + 20 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `t${i}` }));
    const entry = cleanInjection({ mode: "chat", turns: [{ role: "tool", content: "x" }, ...turns], position: "middle" });
    expect(entry.turns).toHaveLength(MAX_TURNS);
    expect(entry.turns.every((t) => t.role === "user" || t.role === "assistant")).toBe(true);
    expect(entry.position).toBe("append");
    expect(cleanInjection({ mode: "single", content: "x".repeat(500_000) }).content.length).toBeLessThanOrEqual(100_000);
    expect(cleanInjection({ mode: "single", content: "x", name: "n".repeat(500) }).name.length).toBe(80);
  });

  it("an unknown mode is treated as a single system prompt, not as chat", () => {
    expect(cleanInjection({ mode: "weird", content: "x" }).mode).toBe("single");
  });
});

describe("cleanInjectionMap / cleanConfig", () => {
  it("drops invalid entries and dangerous target names", () => {
    const map = cleanInjectionMap({
      good: { mode: "single", content: "x" },
      empty: { mode: "single", content: "" },
      "": { mode: "single", content: "x" },
      ["t".repeat(300)]: { mode: "single", content: "x" },
      __proto__: { mode: "single", content: "x" },
      constructor: { mode: "single", content: "x" },
    });
    expect(Object.keys(map)).toEqual(["good"]);
    expect(Object.getPrototypeOf(map)).toBe(Object.prototype);
  });

  it("tolerates garbage config", () => {
    for (const bad of [null, undefined, 4, "s", [], { byKey: [], byModel: "x" }]) {
      expect(cleanConfig(bad)).toEqual({ global: null, byKey: {}, byModel: {}, byVariant: {}, byKeyModel: {} });
    }
  });
});

describe("resolveStack", () => {
  const config = cleanConfig({
    global: { mode: "single", content: "G", name: "all" },
    byKey: { "key-1": { mode: "single", content: "K" } },
    byModel: { "kr/claude-sonnet-4.5": { mode: "single", content: "M" }, fast: { mode: "single", content: "F" } },
  });

  it("stacks global, then key, then model", () => {
    const stack = resolveStack(config, { apiKeyId: "key-1", modelNames: ["kr/claude-sonnet-4.5"] });
    expect(stack.map((s) => [s.scope, s.content])).toEqual([["global", "G"], ["key", "K"], ["model", "M"]]);
  });

  it("matches only what applies", () => {
    expect(resolveStack(config, { apiKeyId: "other", modelNames: ["nope"] }).map((s) => s.scope)).toEqual(["global"]);
    expect(resolveStack(config, { apiKeyId: null, modelNames: [] }).map((s) => s.scope)).toEqual(["global"]);
  });

  it("uses at most one model injection, the first matching name", () => {
    const stack = resolveStack(config, { modelNames: ["fast", "kr/claude-sonnet-4.5"] });
    expect(stack.filter((s) => s.scope === "model").map((s) => s.content)).toEqual(["F"]);
  });

  it("skips disabled injections and never matches inherited object properties", () => {
    const off = cleanConfig({ global: { mode: "single", content: "G", enabled: false }, byModel: { m: { mode: "single", content: "M", enabled: false } } });
    expect(resolveStack(off, { modelNames: ["m"] })).toEqual([]);
    expect(resolveStack(config, { apiKeyId: "toString", modelNames: ["constructor", "__proto__", "hasOwnProperty"] }).map((s) => s.scope)).toEqual(["global"]);
  });
});

describe("planInjection", () => {
  it("groups system prompts by position and puts the most specific prepend first", () => {
    const stack = resolveStack(
      cleanConfig({
        global: { mode: "single", content: "G", position: "prepend" },
        byKey: { k: { mode: "single", content: "K", position: "prepend" } },
        byModel: { m: { mode: "single", content: "M", position: "append" } },
      }),
      { apiKeyId: "k", modelNames: ["m"] }
    );
    const plan = planInjection(stack);
    expect(plan.prepend).toBe("K\n\nG");
    expect(plan.append).toBe("M");
    expect(plan.turns).toEqual([]);
  });

  it("flattens chat turns in stack order", () => {
    const stack = resolveStack(
      cleanConfig({
        global: { mode: "chat", turns: [{ role: "user", content: "a" }, { role: "assistant", content: "b" }] },
        byModel: { m: { mode: "chat", turns: [{ role: "user", content: "c" }, { role: "assistant", content: "d" }] } },
      }),
      { modelNames: ["m"] }
    );
    expect(planInjection(stack).turns.map((t) => t.content)).toEqual(["a", "b", "c", "d"]);
  });

  it("an empty stack is an empty plan", () => {
    expect(planInjection([])).toEqual({ prepend: "", append: "", turns: [], names: [], sampling: null, layers: [] });
  });
});

describe("applying a plan to a request, end to end through the injector", () => {
  const apply = (body, format, plan) => {
    if (plan.prepend) injectSystemPrompt(body, format, plan.prepend, "prepend");
    if (plan.append) injectSystemPrompt(body, format, plan.append, "append");
    if (plan.turns.length) injectChatTurns(body, format, plan.turns);
    return body;
  };

  it("changes nothing when there is nothing to inject", () => {
    const body = { messages: [{ role: "user", content: "hi" }] };
    const before = JSON.parse(JSON.stringify(body));
    apply(body, FORMATS.OPENAI, planInjection([]));
    expect(body).toEqual(before);
  });

  it("system prompts and a script land in the right order on an OpenAI body", () => {
    const stack = resolveStack(
      cleanConfig({
        global: { mode: "single", content: "GLOBAL", position: "prepend" },
        byModel: { m: { mode: "chat", turns: [{ role: "user", content: "Who are you?" }, { role: "assistant", content: "A pirate." }] } },
      }),
      { modelNames: ["m"] }
    );
    const body = apply({ messages: [{ role: "system", content: "Base." }, { role: "user", content: "real question" }] }, FORMATS.OPENAI, planInjection(stack));
    expect(body.messages.map((m) => m.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(body.messages[0].content).toBe("GLOBAL\n\nBase.");
    expect(body.messages[3].content).toBe("real question");
  });

  it("works on claude, gemini, responses and leaves kiro's history alone", () => {
    const plan = planInjection([{ mode: "single", position: "append", content: "P", scope: "global" }, { mode: "chat", turns: [{ role: "user", content: "u" }, { role: "assistant", content: "a" }], scope: "model" }]);
    const claude = apply({ system: "S", messages: [{ role: "user", content: "x" }] }, FORMATS.CLAUDE, plan);
    expect(claude.system).toBe("S\n\nP");
    expect(claude.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    const gemini = apply({ systemInstruction: { parts: [{ text: "G" }] }, contents: [{ role: "user", parts: [{ text: "x" }] }] }, FORMATS.GEMINI, plan);
    expect(gemini.systemInstruction.parts.map((p) => p.text)).toEqual(["G", "P"]);
    expect(gemini.contents.map((c) => c.role)).toEqual(["user", "model", "user"]);
    const resp = apply({ instructions: "I", input: [{ type: "message", role: "user", content: [{ type: "input_text", text: "x" }] }] }, FORMATS.OPENAI_RESPONSES, plan);
    expect(resp.instructions).toBe("I\n\nP");
    const kiro = apply({ conversationState: { currentMessage: { userInputMessage: { content: "hello" } }, history: [] } }, FORMATS.KIRO, plan);
    expect(kiro.conversationState.history).toEqual([]);
    expect(kiro.conversationState.currentMessage.userInputMessage.content).toContain("P");
  });

  it("is idempotent across a retry (the same plan applied twice)", () => {
    const plan = planInjection([{ mode: "single", position: "append", content: "P", scope: "global" }]);
    const body = apply({ messages: [{ role: "system", content: "S" }, { role: "user", content: "x" }] }, FORMATS.OPENAI, plan);
    const once = JSON.parse(JSON.stringify(body));
    apply(body, FORMATS.OPENAI, plan);
    expect(body).toEqual(once);
  });
});

// ---------------------------------------------------------------- storage (real SQLite)
describe("repository against a real database", () => {
  let repo, keys;
  beforeAll(async () => {
    repo = await import("../../src/lib/db/repos/promptInjectionRepo.js");
    keys = await import("../../src/lib/db/repos/apiKeysRepo.js");
  });
  beforeEach(async () => {
    await repo.deletePromptInjection("global");
  });

  it("saves, reads and deletes each scope", async () => {
    const key = await keys.createApiKey("Laptop", "machine-1");
    expect((await repo.savePromptInjection("global", null, { mode: "single", content: "G" })).ok).toBe(true);
    expect((await repo.savePromptInjection("key", key.id, { mode: "single", content: "K" })).ok).toBe(true);
    expect((await repo.savePromptInjection("model", "kr/x", { mode: "chat", turns: [{ role: "user", content: "u" }] })).ok).toBe(true);
    const cfg = await repo.getPromptInjectionConfig();
    expect(cfg.global.content).toBe("G");
    expect(cfg.byKey[key.id].content).toBe("K");
    expect(cfg.byModel["kr/x"].mode).toBe("chat");
    expect(await repo.deletePromptInjection("model", "kr/x")).toBe(true);
    expect(await repo.deletePromptInjection("model", "kr/x")).toBe(false);
    expect((await repo.getPromptInjectionConfig()).byModel).toEqual({});
  });

  it("stores the key by id and never by the secret key string", async () => {
    const key = await keys.createApiKey("Secret holder", "machine-1");
    await repo.savePromptInjection("key", key.id, { mode: "single", content: "K" });
    const { getAdapter } = await import("../../src/lib/db/driver.js");
    const db = await getAdapter();
    const raw = JSON.stringify(db.all(`SELECT scope, key, value FROM kv WHERE scope = 'promptInjections'`));
    expect(raw).toContain(key.id);
    expect(raw).not.toContain(key.key);
  });

  it("refuses an unknown key id and empty content", async () => {
    expect((await repo.savePromptInjection("key", "no-such-key", { mode: "single", content: "x" })).ok).toBe(false);
    expect((await repo.savePromptInjection("global", null, { mode: "single", content: "  " })).ok).toBe(false);
    expect((await repo.savePromptInjection("galaxy", "x", { mode: "single", content: "x" })).ok).toBe(false);
  });

  it("resolves a plan for the real key string: global + key + model", async () => {
    const key = await keys.createApiKey("Resolver", "machine-1");
    await repo.savePromptInjection("global", null, { mode: "single", content: "GLOBAL", position: "append" });
    await repo.savePromptInjection("key", key.id, { mode: "single", content: "FORKEY", position: "append" });
    await repo.savePromptInjection("model", "kr/claude", { mode: "single", content: "FORMODEL", position: "append" });
    const plan = await repo.resolvePromptInjectionPlan({ rawApiKey: key.key, modelNames: ["alias", "kr/claude"] });
    expect(plan.append).toBe("GLOBAL\n\nFORKEY\n\nFORMODEL");
    // another caller gets only the global and model parts
    const other = await repo.resolvePromptInjectionPlan({ rawApiKey: "sk-not-a-real-key", modelNames: ["kr/claude"] });
    expect(other.append).toBe("GLOBAL\n\nFORMODEL");
    // no key at all
    const none = await repo.resolvePromptInjectionPlan({ rawApiKey: null, modelNames: [] });
    expect(none.append).toBe("GLOBAL");
  });

  it("an injection of a deleted key is removed and cannot be resolved", async () => {
    const key = await keys.createApiKey("Doomed", "machine-1");
    await repo.savePromptInjection("key", key.id, { mode: "single", content: "SECRETLY" });
    await repo.deleteInjectionsForKey(key.id);
    await keys.deleteApiKey(key.id);
    const plan = await repo.resolvePromptInjectionPlan({ rawApiKey: key.key, modelNames: [] });
    expect(plan.append).not.toContain("SECRETLY");
  });

  it("is fail-open: a storage error yields an empty plan instead of throwing", async () => {
    const { closeDb } = await import("../../src/lib/db/driver.js");
    // Break the adapter for this call only.
    globalThis._dbAdapter.instance = { get() { throw new Error("db down"); }, all() { throw new Error("db down"); }, run() { throw new Error("db down"); } };
    const plan = await repo.resolvePromptInjectionPlan({ rawApiKey: "x", modelNames: ["m"] });
    expect(plan).toEqual({ prepend: "", append: "", turns: [], names: [], sampling: null, layers: [] });
    await closeDb();
  });
});
