// The shared injector gained a `position` argument (prepend/append) and injectChatTurns for Prompt
// Injection. Caveman, ponytail, antislop and the plugin runtime call injectSystemPrompt WITHOUT a
// position, so they must behave exactly as before. This test runs the previous implementation
// (kept as a fixture) and the new one on the same inputs and requires identical bodies.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { injectSystemPrompt as injectNew, injectChatTurns } from "../../open-sse/rtk/systemInject.js";
import { FORMATS } from "../../open-sse/translator/formats.js";

const fixture = resolve(__dirname, "fixtures/systemInject.before-prompt-injection.js");
const { injectSystemPrompt: injectOld } = await import(pathToFileURL(fixture).href);

const clone = (v) => JSON.parse(JSON.stringify(v));
const PROMPT = "Answer in short sentences.";

// One body per wire shape the injector understands, plus awkward edge cases.
const CASES = [
  ["openai chat, with system", FORMATS.OPENAI, { messages: [{ role: "system", content: "You are X." }, { role: "user", content: "hi" }] }],
  ["openai chat, no system", FORMATS.OPENAI, { messages: [{ role: "user", content: "hi" }] }],
  ["openai chat, system as parts array", FORMATS.OPENAI, { messages: [{ role: "system", content: [{ type: "text", text: "Be kind." }] }, { role: "user", content: "hi" }] }],
  ["openai chat, developer role", FORMATS.OPENAI, { messages: [{ role: "developer", content: "Dev rules." }, { role: "user", content: "hi" }] }],
  ["openai chat, empty messages", FORMATS.OPENAI, { messages: [] }],
  ["responses with instructions", FORMATS.OPENAI_RESPONSES, { instructions: "Be brief.", input: [{ type: "message", role: "user", content: [{ type: "input_text", text: "hi" }] }] }],
  ["responses input[] with system item", FORMATS.OPENAI_RESPONSES, { input: [{ type: "message", role: "system", content: [{ type: "input_text", text: "Sys." }] }, { type: "message", role: "user", content: [{ type: "input_text", text: "hi" }] }] }],
  ["responses input[] no system", FORMATS.OPENAI_RESPONSES, { input: [{ type: "message", role: "user", content: [{ type: "input_text", text: "hi" }] }] }],
  ["responses string input is left alone", FORMATS.OPENAI_RESPONSES, { input: "just a string" }],
  ["claude, string system", FORMATS.CLAUDE, { system: "You are Claude.", messages: [{ role: "user", content: "hi" }] }],
  ["claude, array system with cache_control", FORMATS.CLAUDE, { system: [{ type: "text", text: "A" }, { type: "text", text: "B", cache_control: { type: "ephemeral" } }], messages: [] }],
  ["claude, no system", FORMATS.CLAUDE, { messages: [{ role: "user", content: "hi" }] }],
  ["gemini, systemInstruction parts", FORMATS.GEMINI, { systemInstruction: { parts: [{ text: "G sys" }] }, contents: [{ role: "user", parts: [{ text: "hi" }] }] }],
  ["gemini, no system", FORMATS.GEMINI, { contents: [{ role: "user", parts: [{ text: "hi" }] }] }],
  ["antigravity wraps gemini in request", FORMATS.ANTIGRAVITY, { request: { systemInstruction: { parts: [{ text: "AG" }] }, contents: [{ role: "user", parts: [{ text: "hi" }] }] } }],
  ["kiro conversationState", FORMATS.KIRO, { conversationState: { currentMessage: { userInputMessage: { content: "hello" } }, history: [] } }],
  ["prompt already present is not duplicated", FORMATS.OPENAI, { messages: [{ role: "system", content: `Base.\n\n${PROMPT}` }, { role: "user", content: "hi" }] }],
  ["empty body", FORMATS.OPENAI, {}],
];

describe("injectSystemPrompt without a position behaves exactly as before", () => {
  for (const [name, format, body] of CASES) {
    it(name, () => {
      const a = clone(body);
      const b = clone(body);
      injectOld(a, format, PROMPT);
      injectNew(b, format, PROMPT);
      expect(b).toEqual(a);
    });
  }

  it("is idempotent across retries, as before", () => {
    const body = { messages: [{ role: "system", content: "Base." }, { role: "user", content: "hi" }] };
    injectNew(body, FORMATS.OPENAI, PROMPT);
    const once = clone(body);
    injectNew(body, FORMATS.OPENAI, PROMPT);
    expect(body).toEqual(once);
  });

  it("is still fail-open on hostile input", () => {
    for (const bad of [null, undefined, 5, "str", [], { messages: "no" }]) {
      expect(() => injectNew(bad, FORMATS.OPENAI, PROMPT)).not.toThrow();
    }
    const frozen = Object.freeze({ messages: Object.freeze([Object.freeze({ role: "user", content: "x" })]) });
    expect(() => injectNew(frozen, FORMATS.OPENAI, PROMPT)).not.toThrow();
  });
});

describe("position: prepend (new)", () => {
  it("puts the prompt before existing system text", () => {
    const body = { messages: [{ role: "system", content: "Base." }, { role: "user", content: "hi" }] };
    injectNew(body, FORMATS.OPENAI, PROMPT, "prepend");
    expect(body.messages[0].content).toBe(`${PROMPT}\n\nBase.`);
  });

  it("puts a claude system block first, and a gemini part first", () => {
    const c = { system: [{ type: "text", text: "A" }], messages: [] };
    injectNew(c, FORMATS.CLAUDE, PROMPT, "prepend");
    expect(c.system[0].text).toBe(PROMPT);
    const g = { systemInstruction: { parts: [{ text: "G" }] }, contents: [] };
    injectNew(g, FORMATS.GEMINI, PROMPT, "prepend");
    expect(g.systemInstruction.parts[0].text).toBe(PROMPT);
  });

  it("treats any unknown position as append", () => {
    const body = { messages: [{ role: "system", content: "Base." }] };
    injectNew(body, FORMATS.OPENAI, PROMPT, "sideways");
    expect(body.messages[0].content).toBe(`Base.\n\n${PROMPT}`);
  });
});

describe("injectChatTurns (new)", () => {
  const TURNS = [{ role: "user", content: "Who are you?" }, { role: "assistant", content: "I am a pirate." }];

  it("inserts scripted turns right after the system message", () => {
    const body = { messages: [{ role: "system", content: "S" }, { role: "user", content: "real question" }] };
    injectChatTurns(body, FORMATS.OPENAI, TURNS);
    expect(body.messages.map((m) => m.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(body.messages[3].content).toBe("real question");
  });

  it("merges when the script ends with the same role the real conversation starts with", () => {
    const body = { messages: [{ role: "user", content: "real" }] };
    injectChatTurns(body, FORMATS.OPENAI, [{ role: "assistant", content: "a" }, { role: "user", content: "u" }]);
    // consecutive user turns are rejected by some providers, so they are merged into one
    expect(body.messages.map((m) => m.role)).toEqual(["assistant", "user"]);
    expect(body.messages[1].content).toBe("u\n\nreal");
  });

  it("is idempotent: injecting the same script twice leaves one copy", () => {
    const body = { messages: [{ role: "system", content: "S" }, { role: "user", content: "real" }] };
    injectChatTurns(body, FORMATS.OPENAI, TURNS);
    const once = clone(body);
    injectChatTurns(body, FORMATS.OPENAI, TURNS);
    expect(body).toEqual(once);
  });

  it("maps assistant to model for gemini", () => {
    const body = { contents: [{ role: "user", parts: [{ text: "real" }] }] };
    injectChatTurns(body, FORMATS.GEMINI, TURNS);
    expect(body.contents.map((c) => c.role)).toEqual(["user", "model", "user"]);
  });

  it("does nothing for kiro and for bodies with no safe place, and never throws", () => {
    const kiro = { conversationState: { currentMessage: { userInputMessage: { content: "x" } }, history: [] } };
    const before = clone(kiro);
    injectChatTurns(kiro, FORMATS.KIRO, TURNS);
    expect(kiro).toEqual(before);
    for (const bad of [null, undefined, 3, {}, { input: "string" }, { instructions: "i" }]) {
      expect(() => injectChatTurns(bad, FORMATS.OPENAI, TURNS)).not.toThrow();
    }
  });

  it("ignores malformed turns", () => {
    const body = { messages: [{ role: "user", content: "real" }] };
    injectChatTurns(body, FORMATS.OPENAI, [{ role: "system", content: "x" }, { role: "user", content: "  " }, null, { role: "user" }]);
    expect(body.messages).toEqual([{ role: "user", content: "real" }]);
  });
});
