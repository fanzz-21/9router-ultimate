// Legacy provider ids and aliases -> current ones.
//
// The registry renamed many provider ids to a dash-free form (qoder-cn -> qdcn,
// minimax-code -> mm, xiaomi-mimo -> mimo, ...) and kept every old id as an
// alias. Data users already stored (connections, custom models, disabled
// models, pricing, key restrictions, prompt injections) still carries the old
// strings. Nothing here rewrites that data: callers normalise at read time, and
// queries that filter by provider also match the legacy spellings.
//
// A string counts as legacy only when it is an alias of exactly one registry
// entry and is not itself a current id or primary alias of any entry, so a
// string that was reused for a different provider is never remapped.
import REGISTRY from "./registry/index.js";

const currentIds = new Set();
const currentPrimary = new Map(); // id or primary alias -> entry
const owners = new Map(); // candidate legacy string -> entry | null (null = ambiguous)

for (const entry of REGISTRY) {
  currentIds.add(entry.id);
  currentPrimary.set(entry.id, entry);
}
for (const entry of REGISTRY) {
  const ui = entry.uiAlias || entry.alias;
  if (ui && !currentPrimary.has(ui)) currentPrimary.set(ui, entry);
  if (entry.alias && !currentPrimary.has(entry.alias)) currentPrimary.set(entry.alias, entry);
}
for (const entry of REGISTRY) {
  for (const s of [entry.alias, entry.uiAlias, ...(entry.aliases || [])]) {
    if (!s || currentPrimary.has(s)) continue;
    owners.set(s, owners.has(s) && owners.get(s) !== entry ? null : entry);
  }
}

// Providers dropped from the registry with no replacement. Stored connections,
// combo entries and aliases that still name one stay in the database untouched,
// but a request for one must fail cleanly instead of falling through to the
// default executor (which would send that provider's key to another host).
export const REMOVED_PROVIDER_IDS = Object.freeze(["deepai", "dai"]);
const removed = new Set(REMOVED_PROVIDER_IDS);

/** True for an id or alias of a provider that was removed from the registry. */
export function isRemovedProviderId(value) {
  return typeof value === "string" && removed.has(value) && !currentPrimary.has(value);
}

/** legacy string -> current provider id */
export const LEGACY_PROVIDER_IDS = Object.freeze(
  Object.fromEntries([...owners].filter(([, e]) => e).map(([s, e]) => [s, e.id]))
);

const variantsById = new Map();
for (const [legacy, id] of Object.entries(LEGACY_PROVIDER_IDS)) {
  if (!variantsById.has(id)) variantsById.set(id, []);
  variantsById.get(id).push(legacy);
}

function entryFor(value) {
  if (typeof value !== "string") return null;
  if (currentPrimary.has(value)) return currentPrimary.get(value);
  const id = LEGACY_PROVIDER_IDS[value];
  return id ? currentPrimary.get(id) : null;
}

/** True when `value` is a retired spelling of a provider id or alias. */
export function isLegacyProviderId(value) {
  return typeof value === "string" && Object.hasOwn(LEGACY_PROVIDER_IDS, value);
}

/**
 * Current provider id for a stored id. Current ids, custom node ids
 * (openai-compatible-*, ...) and ids the registry no longer knows (a removed
 * provider such as deepai) come back unchanged.
 */
export function canonicalProviderId(value) {
  if (typeof value !== "string" || currentIds.has(value)) return value;
  return LEGACY_PROVIDER_IDS[value] || value;
}

/**
 * Current primary alias for a stored provider alias (the key custom models,
 * disabled models and prices are filed under). Unknown strings are unchanged.
 */
export function canonicalProviderAlias(value) {
  if (typeof value !== "string" || currentPrimary.has(value)) return value;
  const entry = entryFor(value);
  return entry ? (entry.uiAlias || entry.alias || entry.id) : value;
}

/**
 * Every spelling a stored row may use for this provider: the id itself plus its
 * legacy ids and aliases. Used to widen `WHERE provider = ?` lookups.
 */
export function providerIdVariants(value) {
  if (typeof value !== "string" || !value) return [value];
  const id = canonicalProviderId(value);
  return [id, ...(variantsById.get(id) || [])];
}

/** Variants of a provider alias key (see canonicalProviderAlias). */
export function providerAliasVariants(value) {
  if (typeof value !== "string" || !value) return [value];
  const entry = entryFor(value);
  if (!entry) return [value];
  const set = new Set([canonicalProviderAlias(value), entry.id, entry.alias, entry.uiAlias, ...(variantsById.get(entry.id) || [])]);
  set.delete(undefined);
  set.add(value);
  return [...set];
}

/**
 * Rewrite the provider prefix of a "provider/model" string to the current id.
 * Strings without a legacy prefix are returned as they came in.
 */
export function canonicalModelString(modelStr) {
  if (typeof modelStr !== "string") return modelStr;
  const slash = modelStr.indexOf("/");
  if (slash <= 0) return modelStr;
  const prefix = modelStr.slice(0, slash);
  return isLegacyProviderId(prefix) ? `${LEGACY_PROVIDER_IDS[prefix]}${modelStr.slice(slash)}` : modelStr;
}

/** "provider/model" plus the same model under every legacy spelling of its provider. */
export function modelStringVariants(modelStr) {
  if (typeof modelStr !== "string") return [modelStr];
  const slash = modelStr.indexOf("/");
  if (slash <= 0) return [modelStr];
  const rest = modelStr.slice(slash);
  const out = new Set([modelStr]);
  for (const v of providerIdVariants(modelStr.slice(0, slash))) out.add(`${v}${rest}`);
  return [...out];
}
