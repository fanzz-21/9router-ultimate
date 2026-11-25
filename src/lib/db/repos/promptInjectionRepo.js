// Prompt Injection storage. One KV scope, three keys:
//   global   -> injection
//   byKey    -> { [apiKeyId]: injection }     (id, never the secret key string)
//   byModel  -> { [modelName]: injection }
// Stored in the generic kv table, so backups already include it and no migration is needed.
import { makeKv } from "../helpers/kvStore.js";
import { getApiKeyById, getApiKeyByKey } from "./apiKeysRepo.js";
import {
  EMPTY_CONFIG,
  cleanConfig,
  cleanInjection,
  resolveStack,
  planInjection,
  MAX_TARGET_CHARS,
} from "../../promptInjection/normalize.js";

const kv = makeKv("promptInjections");
const GLOBAL = "global";
const BY_KEY = "byKey";
const BY_MODEL = "byModel";

// A request reads this on every chat call, so keep a very short cache. It is invalidated on every
// write in this process; the TTL only covers a second instance writing to the same database.
const CACHE_TTL_MS = 2000;
let cache = null;
const invalidate = () => { cache = null; };

export async function getPromptInjectionConfig() {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.value;
  const all = await kv.getAll();
  const value = cleanConfig({ global: all[GLOBAL], byKey: all[BY_KEY], byModel: all[BY_MODEL] });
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
    const hasAny = config.global || Object.keys(config.byKey).length || Object.keys(config.byModel).length;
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
