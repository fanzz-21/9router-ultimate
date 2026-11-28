// Prompt Injection: export, import and the prompt library. Pure helpers (no I/O).
//
// An export is a plain JSON file. It never contains an API key secret: an injection that targets a
// key is written with that key's id and name only, so it can be matched to a key on another instance.
//
// Importing is two steps so nothing changes by surprise: parseImport() checks the file, planImport()
// says what would happen to every entry (new / overwrite / skip, and why), and only then is the plan
// applied. The plan carries targets and actions, never prompt text.
import { cleanInjection, cleanVariant, cleanVariantName, MAX_NAME_CHARS, MAX_TARGET_CHARS, MAX_VARIANTS } from "./normalize.js";

export const EXPORT_APP = "9router-ultimate";
export const EXPORT_KIND = "prompt-injections";
export const EXPORT_VERSION = 1;
export const MAX_IMPORT_BYTES = 5_000_000;
export const MAX_IMPORT_ENTRIES = 1000;
export const MAX_TEMPLATES = 200;

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj || {}, key);
const isPlainObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const cleanName = (v) => (typeof v === "string" ? v.trim().slice(0, MAX_NAME_CHARS) : "");
const safeKey = (v) => typeof v === "string" && v.trim() && v.trim().length <= MAX_TARGET_CHARS && !FORBIDDEN_KEYS.has(v.trim());

/** Library entries are stored by name; the name is also written on the entry itself. */
export function cleanTemplate(name, raw) {
  const label = cleanName(name);
  if (!label || FORBIDDEN_KEYS.has(label)) return null;
  const entry = cleanInjection({ ...(raw || {}), name: label });
  // A library entry is a stored prompt, not a live injection, so it is never "paused".
  return entry ? { ...entry, name: label, enabled: true } : null;
}

export function cleanTemplateMap(raw) {
  const out = {};
  if (!isPlainObject(raw)) return out;
  for (const [name, entry] of Object.entries(raw)) {
    const clean = cleanTemplate(name, entry);
    if (clean) out[clean.name] = clean;
    if (Object.keys(out).length >= MAX_TEMPLATES) break;
  }
  return out;
}

/** What gets written to the export file. */
export function buildExport({ config, keys = [], templates = {}, now = new Date().toISOString() }) {
  const nameById = new Map(keys.map((k) => [k.id, k.name]));
  const byKey = Object.entries(config?.byKey || {}).map(([keyId, entry]) => ({
    keyId,
    keyName: nameById.get(keyId) || null,
    entry,
  }));
  return {
    app: EXPORT_APP,
    kind: EXPORT_KIND,
    version: EXPORT_VERSION,
    exportedAt: now,
    global: config?.global || null,
    byKey,
    byModel: { ...(config?.byModel || {}) },
    variants: { ...(config?.byVariant || {}) },
    templates: { ...templates },
  };
}

/**
 * Check an uploaded file. Returns { ok: true, candidates } or { ok: false, error }.
 * A candidate with entry === null is present in the file but unusable (empty or malformed).
 */
export function parseImport(raw) {
  if (!isPlainObject(raw)) return { ok: false, error: "This is not a Prompt Injection export." };
  if (raw.kind !== EXPORT_KIND) return { ok: false, error: "This is not a Prompt Injection export." };
  if (typeof raw.version !== "number" || !Number.isFinite(raw.version) || raw.version < 1) {
    return { ok: false, error: "The export has no valid version." };
  }
  if (raw.version > EXPORT_VERSION) {
    return { ok: false, error: "This export was made by a newer version. Update first, then import it." };
  }

  const candidates = [];
  if (raw.global !== undefined && raw.global !== null) {
    candidates.push({ scope: "global", target: "global", entry: cleanInjection(raw.global) });
  }
  if (raw.byKey !== undefined && !Array.isArray(raw.byKey)) return { ok: false, error: "The export is malformed (byKey)." };
  for (const item of raw.byKey || []) {
    if (!isPlainObject(item) || !safeKey(item.keyId)) {
      candidates.push({ scope: "key", target: "", keyName: null, entry: null });
      continue;
    }
    candidates.push({
      scope: "key",
      target: item.keyId.trim(),
      keyName: cleanName(item.keyName) || null,
      entry: cleanInjection(item.entry),
    });
  }
  if (raw.byModel !== undefined && !isPlainObject(raw.byModel)) return { ok: false, error: "The export is malformed (byModel)." };
  for (const [model, entry] of Object.entries(raw.byModel || {})) {
    candidates.push({ scope: "model", target: safeKey(model) ? model.trim() : "", entry: safeKey(model) ? cleanInjection(entry) : null });
  }
  if (raw.variants !== undefined && !isPlainObject(raw.variants)) return { ok: false, error: "The export is malformed (variants)." };
  for (const [name, entry] of Object.entries(raw.variants || {})) {
    const clean = cleanVariantName(name);
    candidates.push({ scope: "variant", target: clean || cleanName(name), entry: clean ? cleanVariant(entry, clean) : null });
  }
  if (raw.templates !== undefined && !isPlainObject(raw.templates)) return { ok: false, error: "The export is malformed (templates)." };
  for (const [name, entry] of Object.entries(raw.templates || {})) {
    const clean = cleanTemplate(name, entry);
    candidates.push({ scope: "template", target: clean ? clean.name : cleanName(name), entry: clean });
  }

  if (candidates.length > MAX_IMPORT_ENTRIES) {
    return { ok: false, error: `The export has more than ${MAX_IMPORT_ENTRIES} entries.` };
  }
  return { ok: true, candidates };
}

/**
 * Decide what importing `candidates` would do, against the current state.
 *
 * @param {object} state  { config, keys: [{id,name}], templates, variantProblems: { [name]: why it cannot be used } }
 * @param {"skip"|"overwrite"} onConflict  what to do with a target that already has an injection
 * @returns {Array<{scope, target, label, action: "new"|"overwrite"|"skip", reason?, entry?}>}
 *   `target` is already resolved for this instance (a key id that exists here).
 */
export function planImport(candidates, { config, keys = [], templates = {}, variantProblems = {} }, onConflict = "skip") {
  const overwrite = onConflict === "overwrite";
  const rows = [];
  const seen = new Set();
  let templateCount = Object.keys(templates).length;

  const keyById = new Map(keys.map((k) => [k.id, k]));
  const idsByName = new Map();
  for (const k of keys) idsByName.set(k.name, [...(idsByName.get(k.name) || []), k.id]);

  const skip = (scope, target, label, reason) => rows.push({ scope, target, label, action: "skip", reason });
  const settle = (scope, target, label, entry, exists) => {
    const id = `${scope}:${target}`;
    if (seen.has(id)) return skip(scope, target, label, "Listed twice in the file");
    seen.add(id);
    if (exists && !overwrite) return skip(scope, target, label, "Already exists (kept)");
    if (!exists && scope === "template" && templateCount >= MAX_TEMPLATES) return skip(scope, target, label, "The library is full");
    if (!exists && scope === "template") templateCount += 1;
    rows.push({ scope, target, label, action: exists ? "overwrite" : "new", entry });
  };

  for (const c of candidates) {
    if (c.scope === "global") {
      if (!c.entry) skip("global", "global", "Everyone", "Empty or invalid entry");
      else settle("global", "global", "Everyone", c.entry, !!config?.global);
    } else if (c.scope === "key") {
      const label = c.keyName ? `API key "${c.keyName}"` : "API key";
      if (!c.entry || !c.target) { skip("key", c.target, label, "Empty or invalid entry"); continue; }
      let localId = null;
      if (keyById.has(c.target)) localId = c.target;
      else if (c.keyName && (idsByName.get(c.keyName) || []).length === 1) localId = idsByName.get(c.keyName)[0];
      if (!localId) {
        const several = c.keyName && (idsByName.get(c.keyName) || []).length > 1;
        skip("key", c.target, label, several ? "Several keys have that name here" : "No API key with that id or name here");
        continue;
      }
      settle("key", localId, `API key "${keyById.get(localId).name}"`, c.entry, hasOwn(config?.byKey, localId));
    } else if (c.scope === "model") {
      const label = c.target ? `Model ${c.target}` : "Model";
      if (!c.entry || !c.target) skip("model", c.target, label, "Empty or invalid entry");
      else settle("model", c.target, label, c.entry, hasOwn(config?.byModel, c.target));
    } else if (c.scope === "variant") {
      const label = c.target ? `Variant "${c.target}"${c.entry ? ` serving ${c.entry.model}` : ""}` : "Variant";
      if (!c.entry || !c.target) skip("variant", c.target, label, "Empty or invalid entry");
      else if (hasOwn(variantProblems, c.target)) skip("variant", c.target, label, variantProblems[c.target]);
      else if (!hasOwn(config?.byVariant, c.target) && Object.keys(config?.byVariant || {}).length + rows.filter((r) => r.scope === "variant" && r.action === "new").length >= MAX_VARIANTS) skip("variant", c.target, label, "There are too many variants");
      else settle("variant", c.target, label, c.entry, hasOwn(config?.byVariant, c.target));
    } else if (c.scope === "template") {
      const label = c.target ? `Library: ${c.target}` : "Library";
      if (!c.entry || !c.target) skip("template", c.target, label, "Empty or invalid entry");
      else settle("template", c.target, label, c.entry, hasOwn(templates, c.target));
    }
  }
  return rows;
}

/** Counts for the summary line: { new, overwrite, skip }. */
export function summarisePlan(rows) {
  const out = { new: 0, overwrite: 0, skip: 0 };
  for (const r of rows) out[r.action] += 1;
  return out;
}

/** The plan as shown to the user and written to the audit log: no prompt text. */
export function publicPlan(rows) {
  return rows.map(({ scope, target, label, action, reason }) => ({ scope, target, label, action, ...(reason ? { reason } : {}) }));
}
