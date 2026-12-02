import { getAdapter } from "../driver.js";
import { parseJson, stringifyJson } from "../helpers/jsonCol.js";
import { canonicalProviderAlias, providerAliasVariants } from "../../../../open-sse/providers/legacyIds.js";

const SCOPE = "disabledModels";

export async function getDisabledModels() {
  const db = await getAdapter();
  const rows = db.all(`SELECT key, value FROM kv WHERE scope = ?`, [SCOPE]);
  const out = {};
  // A list saved under a pre-rename alias is merged into the current alias's
  // list, so disabled models stay disabled. Stored keys are untouched.
  for (const r of rows) {
    const key = canonicalProviderAlias(r.key);
    const ids = parseJson(r.value, []) || [];
    out[key] = key in out ? [...new Set([...out[key], ...ids])] : ids;
  }
  return out;
}

export async function getDisabledByProvider(providerAlias) {
  const db = await getAdapter();
  const merged = [];
  for (const key of providerAliasVariants(providerAlias)) {
    const row = db.get(`SELECT value FROM kv WHERE scope = ? AND key = ?`, [SCOPE, key]);
    if (row) merged.push(...(parseJson(row.value, []) || []));
  }
  return [...new Set(merged)];
}

// Atomic read-merge-write inside a transaction (no JS yield mid-transaction).
export async function disableModels(providerAlias, ids) {
  if (!providerAlias || !Array.isArray(ids)) return;
  const db = await getAdapter();
  db.transaction(() => {
    const row = db.get(`SELECT value FROM kv WHERE scope = ? AND key = ?`, [SCOPE, providerAlias]);
    const current = row ? (parseJson(row.value, []) || []) : [];
    const merged = [...new Set([...current, ...ids])];
    db.run(
      `INSERT INTO kv(scope, key, value) VALUES(?, ?, ?) ON CONFLICT(scope, key) DO UPDATE SET value = excluded.value`,
      [SCOPE, providerAlias, stringifyJson(merged)]
    );
  });
}

export async function enableModels(providerAlias, ids) {
  if (!providerAlias) return;
  const db = await getAdapter();
  db.transaction(() => {
    // Re-enabling must also clear a list still filed under a pre-rename alias.
    for (const key of providerAliasVariants(providerAlias)) {
      if (!Array.isArray(ids) || ids.length === 0) {
        db.run(`DELETE FROM kv WHERE scope = ? AND key = ?`, [SCOPE, key]);
        continue;
      }
      const row = db.get(`SELECT value FROM kv WHERE scope = ? AND key = ?`, [SCOPE, key]);
      if (!row) continue;
      const current = parseJson(row.value, []) || [];
      const removeSet = new Set(ids);
      const next = current.filter((id) => !removeSet.has(id));
      if (next.length === 0) {
        db.run(`DELETE FROM kv WHERE scope = ? AND key = ?`, [SCOPE, key]);
      } else {
        db.run(
          `INSERT INTO kv(scope, key, value) VALUES(?, ?, ?) ON CONFLICT(scope, key) DO UPDATE SET value = excluded.value`,
          [SCOPE, key, stringifyJson(next)]
        );
      }
    }
  });
}
