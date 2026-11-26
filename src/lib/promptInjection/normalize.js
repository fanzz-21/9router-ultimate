// Prompt Injection: pure helpers (no I/O) so the rules can be tested without a database.
//
// An injection is attached to ONE target:
//   global  - every chat request
//   key     - requests made with one API key
//   model   - requests whose requested model name matches
// and is either
//   single  - one system prompt, added at the start (prepend) or end (append) of the system text
//   chat    - a scripted conversation (user / assistant turns) inserted as earlier history
//
// A request receives at most three injections, stacked least to most specific: global, key, model.

export const MAX_TURNS = 50;
export const MAX_CONTENT_CHARS = 100_000;
export const MAX_NAME_CHARS = 80;
export const MAX_TARGET_CHARS = 200;
export const MODES = ["single", "chat"];
export const POSITIONS = ["prepend", "append"];

function cleanTurns(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const turn of raw) {
    if (!turn || typeof turn !== "object") continue;
    const role = turn.role === "assistant" ? "assistant" : turn.role === "user" ? "user" : null;
    const content = typeof turn.content === "string" ? turn.content.slice(0, MAX_CONTENT_CHARS) : "";
    if (role && content.trim()) out.push({ role, content });
    if (out.length >= MAX_TURNS) break;
  }
  return out;
}

/**
 * Validate and normalise one injection. Returns null when it has nothing to inject
 * (empty prompt, or a chat script with no usable turns), so empty entries are never stored.
 */
export function cleanInjection(raw, now = new Date().toISOString()) {
  if (!raw || typeof raw !== "object") return null;
  const base = {
    position: raw.position === "prepend" ? "prepend" : "append",
    enabled: raw.enabled !== false,
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, MAX_NAME_CHARS) : null,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : now,
  };
  if (raw.mode === "chat") {
    const turns = cleanTurns(raw.turns);
    if (!turns.length) return null;
    return { mode: "chat", content: "", turns, ...base };
  }
  const content = typeof raw.content === "string" ? raw.content.slice(0, MAX_CONTENT_CHARS) : "";
  if (!content.trim()) return null;
  return { mode: "single", content, turns: [], ...base };
}

/** A map of target -> injection, dropping invalid entries and over-long target names. */
export function cleanInjectionMap(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [target, entry] of Object.entries(raw)) {
    const key = typeof target === "string" ? target.trim() : "";
    if (!key || key.length > MAX_TARGET_CHARS || key === "__proto__" || key === "constructor" || key === "prototype") continue;
    const clean = cleanInjection(entry);
    if (clean) out[key] = clean;
  }
  return out;
}

/** The whole stored configuration, normalised. */
export function cleanConfig(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  return {
    global: cleanInjection(source.global),
    byKey: cleanInjectionMap(source.byKey),
    byModel: cleanInjectionMap(source.byModel),
  };
}

export const EMPTY_CONFIG = Object.freeze({ global: null, byKey: {}, byModel: {} });

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

/**
 * Pick the injections that apply to a request, least specific first.
 *
 * `modelNames` are the names the request is known by (the name the client asked for, and the
 * resolved provider/model); the first one with an injection wins, so a request is never injected
 * twice for the same model. Disabled injections are skipped.
 */
export function resolveStack(config, { apiKeyId = null, modelNames = [] } = {}) {
  const cfg = config || EMPTY_CONFIG;
  const stack = [];
  const push = (scope, target, entry) => {
    if (entry && entry.enabled !== false) stack.push({ scope, target, ...entry });
  };
  push("global", "global", cfg.global);
  if (apiKeyId && hasOwn(cfg.byKey || {}, apiKeyId)) push("key", apiKeyId, cfg.byKey[apiKeyId]);
  for (const name of modelNames) {
    if (typeof name === "string" && name && hasOwn(cfg.byModel || {}, name)) {
      push("model", name, cfg.byModel[name]);
      break;
    }
  }
  return stack;
}

/**
 * Turn a stack into the two things the chat pipeline applies:
 *   - system prompts, grouped by position (same-position texts are joined with a blank line,
 *     highest priority first for prepend, in stack order for append)
 *   - chat turns, flattened in stack order
 */
export function planInjection(stack) {
  const singles = (stack || []).filter((s) => s && s.mode !== "chat" && typeof s.content === "string" && s.content.trim());
  const chats = (stack || []).filter((s) => s && s.mode === "chat" && Array.isArray(s.turns) && s.turns.length);
  const prepend = singles.filter((s) => s.position === "prepend");
  const append = singles.filter((s) => s.position !== "prepend");
  return {
    // For prepend, the MOST specific text goes first, so it reads as the strongest instruction.
    prepend: prepend.length ? prepend.map((s) => s.content).reverse().join("\n\n") : "",
    append: append.length ? append.map((s) => s.content).join("\n\n") : "",
    turns: chats.flatMap((s) => s.turns),
    names: [...singles, ...chats].map((s) => s.name || s.scope),
  };
}
