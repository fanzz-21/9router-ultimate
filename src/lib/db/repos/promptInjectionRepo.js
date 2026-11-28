// Prompt Injection storage. One KV scope, three keys:
//   global   -> injection
//   byKey    -> { [apiKeyId]: injection }     (id, never the secret key string)
//   byModel  -> { [modelName]: injection }    (older data; new ones are variants)
//   byVariant-> { [variantName]: injection + { model, sampling } }
//   byKeyModel-> { [apiKeyId]: { [modelName]: injection } }   (older "ultra" data)
// Stored in the generic kv table, so backups already include it and no migration is needed.
import { makeKv } from "../helpers/kvStore.js";
import { getApiKeyById, getApiKeyByKey, getApiKeys } from "./apiKeysRepo.js";
import {
  EMPTY_CONFIG,
  cleanConfig,
  cleanInjection,
  resolveStack,
  planInjection,
  MAX_TARGET_CHARS,
} from "../../promptInjection/normalize.js";
import {
  MAX_TEMPLATES,
  buildExport,
  cleanTemplate,
  cleanTemplateMap,
  parseImport,
  planImport,
  publicPlan,
  summarisePlan,
} from "../../promptInjection/transfer.js";

const kv = makeKv("promptInjections");
const GLOBAL = "global";
const BY_KEY = "byKey";
const BY_MODEL = "byModel";
const BY_VARIANT = "byVariant";
const BY_KEY_MODEL = "byKeyModel";
const TEMPLATES = "templates";

// A request reads this on every chat call, so keep a very short cache. It is invalidated on every
// write in this process; the TTL only covers a second instance writing to the same database.
const CACHE_TTL_MS = 2000;
let cache = null;
const invalidate = () => { cache = null; };

export async function getPromptInjectionConfig() {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.value;
  const all = await kv.getAll();
  const value = cleanConfig({ global: all[GLOBAL], byKey: all[BY_KEY], byModel: all[BY_MODEL], byVariant: all[BY_VARIANT], byKeyModel: all[BY_KEY_MODEL] });
  cache = { at: Date.now(), value };
  return value;
}

/** Save one injection. `scope` is "global", "key" or "model"; `target` is the key id or model name. */
export async function savePromptInjection(scope, target, input) {
  const entry = cleanInjection({ ...input, updatedAt: new Date().toISOString() });
  if (!entry) return { ok: false, error: "Nothing to inject: add a prompt or at least one turn." };

  if (scope === "global") {
    await kv.set(GLOBAL, entry);
    invalidate();
    return { ok: true, entry };
  }
  const name = typeof target === "string" ? target.trim() : "";
  if (!name || name.length > MAX_TARGET_CHARS) return { ok: false, error: "A valid target is required." };

  if (scope === "key") {
    if (!(await getApiKeyById(name))) return { ok: false, error: "That API key does not exist." };
    const map = (await kv.get(BY_KEY, {})) || {};
    map[name] = entry;
    await kv.set(BY_KEY, map);
    invalidate();
    return { ok: true, entry };
  }
  if (scope === "model") {
    const map = (await kv.get(BY_MODEL, {})) || {};
    map[name] = entry;
    await kv.set(BY_MODEL, map);
    invalidate();
    return { ok: true, entry };
  }
  return { ok: false, error: "Unknown scope." };
}

export async function deletePromptInjection(scope, target) {
  if (scope === "global") {
    await kv.remove(GLOBAL);
  } else if (scope === "key" || scope === "model") {
    const storeKey = scope === "key" ? BY_KEY : BY_MODEL;
    const map = (await kv.get(storeKey, {})) || {};
    if (!Object.prototype.hasOwnProperty.call(map, target)) return false;
    delete map[target];
    if (Object.keys(map).length) await kv.set(storeKey, map);
    else await kv.remove(storeKey);
  } else {
    return false;
  }
  invalidate();
  return true;
}

/** Drop an injection when its API key is deleted, so a re-used id can never inherit it. */
export async function deleteInjectionsForKey(apiKeyId) {
  return deletePromptInjection("key", apiKeyId);
}

/**
 * What the chat pipeline calls. Fail-open on purpose: a storage error must never break a chat, so
 * it returns an empty plan instead of throwing.
 *
 * @param {object} p
 * @param {string|null} p.rawApiKey  the key string from the request (looked up, never stored or logged)
 * @param {string[]} p.modelNames    names the request is known by, most specific first
 */
export async function resolvePromptInjectionPlan({ rawApiKey = null, modelNames = [] } = {}) {
  try {
    const config = await getPromptInjectionConfig();
    if (config === EMPTY_CONFIG) return planInjection([]);
    const hasAny = config.global || Object.keys(config.byKey).length || Object.keys(config.byModel).length || Object.keys(config.byVariant).length || Object.keys(config.byKeyModel).length;
    if (!hasAny) return planInjection([]);
    let apiKeyId = null;
    if (rawApiKey && Object.keys(config.byKey).length) {
      const record = await getApiKeyByKey(rawApiKey);
      apiKeyId = record?.id || null;
    }
    return planInjection(resolveStack(config, { apiKeyId, modelNames }));
  } catch {
    return planInjection([]);
  }
}

// ---- prompt library: named prompts the admin can load into any target -------------------------

export async function getPromptTemplates() {
  return cleanTemplateMap(await kv.get(TEMPLATES, {}));
}

export async function savePromptTemplate(name, input) {
  const entry = cleanTemplate(name, { ...input, updatedAt: new Date().toISOString() });
  if (!entry) return { ok: false, error: "A template needs a name and a prompt (or at least one turn)." };
  const all = await getPromptTemplates();
  if (!Object.prototype.hasOwnProperty.call(all, entry.name) && Object.keys(all).length >= MAX_TEMPLATES) {
    return { ok: false, error: `The library is full (${MAX_TEMPLATES} templates).` };
  }
  all[entry.name] = entry;
  await kv.set(TEMPLATES, all);
  return { ok: true, entry };
}

export async function deletePromptTemplate(name) {
  const all = await getPromptTemplates();
  if (!Object.prototype.hasOwnProperty.call(all, name)) return false;
  delete all[name];
  if (Object.keys(all).length) await kv.set(TEMPLATES, all);
  else await kv.remove(TEMPLATES);
  return true;
}

// ---- export / import ---------------------------------------------------------------------------

export async function exportPromptInjections() {
  // Variants are written with the model their name really points at (Model Studio is the source of truth).
  const { listVariants } = await import("./promptVariantRepo.js");
  const [config, templates, keys, variants] = await Promise.all([getPromptInjectionConfig(), getPromptTemplates(), getApiKeys(), listVariants()]);
  const byVariant = Object.fromEntries(variants.map(({ routable, ...record }) => [record.name, record]));
  return buildExport({ config: { ...config, byVariant }, templates, keys: keys.map((k) => ({ id: k.id, name: k.name })) });
}

async function currentState() {
  const [config, templates, keys] = await Promise.all([getPromptInjectionConfig(), getPromptTemplates(), getApiKeys()]);
  return { config, templates, keys: keys.map((k) => ({ id: k.id, name: k.name })) };
}

/**
 * Check an uploaded export and say what importing it would do. Pass `apply: true` to do it.
 * The plan is always computed here, against the data as it is now, never taken from the client.
 */
// A key+model coordinate is stored as "apiKeyId::modelName". The model name may itself contain "::"
// only in pathological data; we split on the first one.
function splitKeyModel(target) {
  const i = typeof target === "string" ? target.indexOf("::") : -1;
  return i > 0 ? [target.slice(0, i), target.slice(i + 2)] : [null, null];
}

export async function importPromptInjections(raw, { onConflict = "skip", apply = false } = {}) {
  const parsed = parseImport(raw);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const state = await currentState();
  // A variant name must be free of combos, aliases and other Model Studio models; work that out once, up front.
  const variantProblems = {};
  const wanted = parsed.candidates.filter((c) => c.scope === "variant" && c.entry && c.target);
  if (wanted.length) {
    const { nameProblem } = await import("./promptVariantRepo.js");
    for (const c of wanted) {
      const why = await nameProblem(c.target, { variants: state.config.byVariant });
      if (why) variantProblems[c.target] = why;
    }
  }
  const rows = planImport(parsed.candidates, { ...state, variantProblems, unsupported: parsed.unsupported }, onConflict === "overwrite" ? "overwrite" : "skip");
  if (!apply) return { ok: true, applied: false, summary: summarisePlan(rows), plan: publicPlan(rows) };

  const now = new Date().toISOString();
  const todo = rows.filter((r) => r.action !== "skip");
  const stamp = (entry) => ({ ...entry, updatedAt: now });
  const byKey = { ...((await kv.get(BY_KEY, {})) || {}) };
  const byModel = { ...((await kv.get(BY_MODEL, {})) || {}) };
  const byKeyModel = JSON.parse(JSON.stringify((await kv.get(BY_KEY_MODEL, {})) || {}));
  const templates = { ...state.templates };
  let global = null;
  for (const r of todo) {
    if (r.scope === "global") global = stamp(r.entry);
    else if (r.scope === "key") byKey[r.target] = stamp(r.entry);
    else if (r.scope === "model") byModel[r.target] = stamp(r.entry);
    else if (r.scope === "keyModel") { const [kid, m] = splitKeyModel(r.target); if (kid && m) { (byKeyModel[kid] ??= {})[m] = stamp(r.entry); } }
    else if (r.scope === "template") templates[r.target] = stamp(r.entry);
  }
  // Variants go through the same path as saving one by hand, so Model Studio gets its entry too. One that
  // fails there is reported as skipped rather than leaving a prompt with no name behind it.
  const variantRows = todo.filter((r) => r.scope === "variant");
  if (variantRows.length) {
    const { saveVariant } = await import("./promptVariantRepo.js");
    for (const r of variantRows) {
      const saved = await saveVariant({ ...r.entry, name: r.target });
      if (!saved.ok) { r.action = "skip"; r.reason = saved.error; }
    }
  }
  if (global) await kv.set(GLOBAL, global);
  if (todo.some((r) => r.scope === "key")) await kv.set(BY_KEY, byKey);
  if (todo.some((r) => r.scope === "model")) await kv.set(BY_MODEL, byModel);
  if (todo.some((r) => r.scope === "keyModel")) await kv.set(BY_KEY_MODEL, byKeyModel);
  if (todo.some((r) => r.scope === "template")) await kv.set(TEMPLATES, templates);
  invalidate();
  return { ok: true, applied: true, summary: summarisePlan(rows), plan: publicPlan(rows) };
}

// ---- stack preview -----------------------------------------------------------------------------

/**
 * What one request would receive, in stacking order, without sending anything.
 * `model` is the name the client would send; `apiKeyId` is optional.
 */
export async function previewPromptInjectionStack({ model = "", apiKeyId = null } = {}) {
  const config = await getPromptInjectionConfig();
  const name = typeof model === "string" ? model.trim() : "";
  const stack = resolveStack(config, { apiKeyId: apiKeyId || null, modelNames: name ? [name] : [] });
  const plan = planInjection(stack);
  return {
    layers: stack.map((s) => ({
      scope: s.scope,
      target: s.target,
      name: s.name || null,
      mode: s.mode,
      model: s.model || null,
      sampling: s.sampling || null,
      position: s.mode === "chat" ? null : s.position,
      chars: s.mode === "chat" ? s.turns.reduce((n, t) => n + t.content.length, 0) : s.content.length,
      turns: s.mode === "chat" ? s.turns.length : 0,
    })),
    result: {
      systemBefore: plan.prepend.length,
      systemAfter: plan.append.length,
      turns: plan.turns.length,
    },
    // Disabled injections are skipped by the stack, so say which ones were left out and why.
    paused: ["global", "key", "variant", "model"].flatMap((scope) => {
      const own = (map, key) => (key && Object.prototype.hasOwnProperty.call(map || {}, key) ? map[key] : null);
      const entry = scope === "global" ? config.global
        : scope === "key" ? own(config.byKey, apiKeyId)
          : scope === "variant" ? own(config.byVariant, name)
            // A variant picked by name suppresses the model layer, so a paused model entry is not "left out".
            : own(config.byVariant, name) ? null : own(config.byModel, name);
      return entry && entry.enabled === false ? [{ scope, name: entry.name || null }] : [];
    }).concat(
      // A paused key+model entry for this request's key and model.
      (apiKeyId && name && config.byKeyModel?.[apiKeyId]?.[name]?.enabled === false && !(config.byVariant?.[name]))
        ? [{ scope: "keyModel", name: config.byKeyModel[apiKeyId][name].name || null }] : []
    ),
  };
}

// ---- variants: raw storage only. Creating, renaming and deleting one also touches Model Studio, which
// lives in promptVariantRepo.js so that this file stays free of that dependency. -----------------------

/** Replace the whole variant map (already cleaned by the caller). */
export async function writeVariantMap(map) {
  if (map && Object.keys(map).length) await kv.set(BY_VARIANT, map);
  else await kv.remove(BY_VARIANT);
  invalidate();
}

export async function readVariantMap() {
  return { ...((await kv.get(BY_VARIANT, {})) || {}) };
}

/** Replace the whole key+model map (older "ultra" data). */
export async function writeKeyModelMap(map) {
  if (map && Object.keys(map).length) await kv.set(BY_KEY_MODEL, map);
  else await kv.remove(BY_KEY_MODEL);
  invalidate();
}

export async function readKeyModelMap() {
  return JSON.parse(JSON.stringify((await kv.get(BY_KEY_MODEL, {})) || {}));
}

/** Delete one key+model injection. `coord` is "apiKeyId::modelName". */
export async function deleteKeyModelInjection(coord) {
  const i = typeof coord === "string" ? coord.indexOf("::") : -1;
  if (i <= 0) return false;
  const kid = coord.slice(0, i), model = coord.slice(i + 2);
  const map = await readKeyModelMap();
  if (!map[kid] || !Object.prototype.hasOwnProperty.call(map[kid], model)) return false;
  delete map[kid][model];
  if (!Object.keys(map[kid]).length) delete map[kid];
  await writeKeyModelMap(map);
  return true;
}
