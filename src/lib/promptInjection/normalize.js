// Prompt Injection: pure helpers (no I/O) so the rules can be tested without a database.
//
// Model targets are stored as "provider/model". A target saved before the dash-free provider id
// rename ("minimax-code/x") still applies to the same model under its current id ("mm/x"):
// resolveStack tries every spelling of each requested name.
//
// An injection is attached to ONE target:
//   global  - every chat request
//   key     - requests made with one API key
//   model   - requests whose requested model name matches
// and is either
//   single  - one system prompt, added at the start (prepend) or end (append) of the system text
//   chat    - a scripted conversation (user / assistant turns) inserted as earlier history
//
// A request receives at most three injections, stacked least to most specific: global, key, then
// the one that names the model: a variant (a custom name that serves one model WITH its prompt) or,
// for older data, a model name.
//
//   keyModel - one API key AND one model name together (older data from the ultra layout).
//   variant - a custom callable name backed by exactly one provider/model. Calling the variant serves
//             that model with the prompt; calling the raw model serves it without, so the original model
//             name is never disturbed. A variant may also lock sampling (temperature, top_p, max_tokens).
import { modelStringVariants } from "../../../open-sse/providers/legacyIds.js";


export const MAX_TURNS = 50;
export const MAX_CONTENT_CHARS = 100_000;
export const MAX_NAME_CHARS = 80;
export const MAX_TARGET_CHARS = 200;
export const MODES = ["single", "chat"];
export const POSITIONS = ["prepend", "append"];
export const MAX_VARIANTS = 200;
export const MAX_SAMPLING_TOKENS = 1_000_000;

// The name is what a client types as the model, so it follows the same rule as a Model Studio name
// (one segment, no slash). The reserved words keep the stack's own labels unambiguous.
const VARIANT_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const RESERVED_VARIANT_NAMES = new Set(["global", "user", "auto"]);

export function isReservedVariantName(name) {
  return RESERVED_VARIANT_NAMES.has(String(name ?? "").trim().toLowerCase());
}

/** The trimmed name when it is a usable variant name, otherwise null. */
export function cleanVariantName(raw) {
  const name = typeof raw === "string" ? raw.trim() : "";
  return VARIANT_NAME_RE.test(name) && !isReservedVariantName(name) ? name : null;
}

/** "provider/model" with something on both sides of the first slash, otherwise null. */
export function cleanBackingModel(raw) {
  const model = typeof raw === "string" ? raw.trim() : "";
  const slash = model.indexOf("/");
  if (!model || model.length > MAX_TARGET_CHARS || slash <= 0 || slash === model.length - 1) return null;
  return model;
}

/** Only the sampling values that are in range; null when none are set (blank means "client's choice"). */
export function cleanSampling(raw) {
  if (!raw || typeof raw !== "object") return null;
  const out = {};
  const num = (v) => (v === "" || v === null || v === undefined || typeof v === "boolean" ? NaN : Number(v));
  const t = num(raw.temperature);
  if (Number.isFinite(t) && t >= 0 && t <= 2) out.temperature = t;
  const p = num(raw.top_p);
  if (Number.isFinite(p) && p >= 0 && p <= 1) out.top_p = p;
  const m = num(raw.max_tokens);
  if (Number.isInteger(m) && m >= 1 && m <= MAX_SAMPLING_TOKENS) out.max_tokens = m;
  return Object.keys(out).length ? out : null;
}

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

/**
 * One variant: an injection plus the model it serves and optional locked sampling.
 * Returns null when it would inject nothing or has no usable backing model.
 */
export function cleanVariant(raw, name = null) {
  const entry = cleanInjection(raw);
  const model = cleanBackingModel(raw?.model);
  if (!entry || !model) return null;
  const sampling = cleanSampling(raw.sampling);
  return { ...entry, name: name || entry.name, model, ...(sampling ? { sampling } : {}) };
}

export function cleanVariantMap(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [name, entry] of Object.entries(raw)) {
    const key = cleanVariantName(name);
    if (!key) continue;
    const clean = cleanVariant(entry, key);
    if (clean) out[key] = clean;
    if (Object.keys(out).length >= MAX_VARIANTS) break;
  }
  return out;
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

/** A map of apiKeyId -> (model -> injection). Older "ultra" data only. */
export function cleanKeyModelMap(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [apiKeyId, perModel] of Object.entries(raw)) {
    const key = typeof apiKeyId === "string" ? apiKeyId.trim() : "";
    if (!key || key.length > MAX_TARGET_CHARS || key === "__proto__" || key === "constructor" || key === "prototype") continue;
    const inner = cleanInjectionMap(perModel);
    if (Object.keys(inner).length) out[key] = inner;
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
    byVariant: cleanVariantMap(source.byVariant),
    byKeyModel: cleanKeyModelMap(source.byKeyModel),
  };
}

export const EMPTY_CONFIG = Object.freeze({ global: null, byKey: {}, byModel: {}, byVariant: {}, byKeyModel: {} });

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

/**
 * Pick the injections that apply to a request, least specific first.
 *
 * `modelNames` are the names the request is known by (the name the client asked for, and the
 * resolved provider/model); the first one with an injection wins, so a request is never injected
 * twice for the same model. Disabled injections are skipped.
 */
export function resolveStack(config, { apiKeyId = null, modelNames: askedNames = [] } = {}) {
  const cfg = config || EMPTY_CONFIG;
  const modelNames = askedNames.flatMap((name) => (typeof name === "string" ? modelStringVariants(name) : [name]));
  const stack = [];
  const push = (scope, target, entry) => {
    if (entry && entry.enabled !== false) stack.push({ scope, target, ...entry });
  };
  push("global", "global", cfg.global);
  if (apiKeyId && hasOwn(cfg.byKey || {}, apiKeyId)) push("key", apiKeyId, cfg.byKey[apiKeyId]);
  // A variant is picked by the name the client asked for. Picking it suppresses the model layer, so a
  // variant and a model injection never both apply. A paused variant still counts as picked: the name
  // keeps working and simply adds nothing.
  let variantPicked = false;
  for (const name of modelNames) {
    if (typeof name === "string" && name && hasOwn(cfg.byVariant || {}, name)) {
      push("variant", name, cfg.byVariant[name]);
      variantPicked = true;
      break;
    }
  }
  if (!variantPicked) {
    for (const name of modelNames) {
      if (typeof name === "string" && name && hasOwn(cfg.byModel || {}, name)) {
        push("model", name, cfg.byModel[name]);
        break;
      }
    }
    // One API key on one model (older data): only when a key is known and that key has a per-model map.
    if (apiKeyId && hasOwn(cfg.byKeyModel || {}, apiKeyId)) {
      const perModel = cfg.byKeyModel[apiKeyId];
      for (const name of modelNames) {
        if (typeof name === "string" && name && hasOwn(perModel, name)) {
          push("keyModel", `${apiKeyId}::${name}`, perModel[name]);
          break;
        }
      }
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
    // Locked sampling comes only from a live variant layer.
    sampling: (stack || []).find((s) => s && s.scope === "variant" && s.sampling)?.sampling || null,
    // Which layers fired, by coordinate only (never text), for the usage counters.
    layers: (stack || []).filter(Boolean).map((s) => ({ scope: s.scope, target: s.target })),
  };
}

/**
 * Apply a variant's locked sampling to a request body. Only chat-style bodies (a `messages` array, which
 * covers OpenAI and Claude requests) are touched; anything else is returned unchanged. Returns a copy.
 */
export function applyLockedSampling(body, sampling) {
  if (!sampling || !body || typeof body !== "object" || !Array.isArray(body.messages)) return body;
  const out = { ...body };
  if (sampling.temperature !== undefined) out.temperature = sampling.temperature;
  if (sampling.top_p !== undefined) out.top_p = sampling.top_p;
  if (sampling.max_tokens !== undefined) out.max_tokens = sampling.max_tokens;
  return out;
}
