// Display labels for the model strings stored in a combo.
//
// A combo stores `<provider>/<model>` where <provider> is one of: the node
// prefix of a custom provider (`xc/gpt-4o`), the raw node id
// (`openai-compatible-chat-<uuid>/gpt-4o`, the form older combos and hand-edited
// values use), or a built-in provider alias (`kr/claude-sonnet-4.5`). None of
// those is what the user typed when naming the provider, so the combos screens
// show the model name next to the provider name instead.
//
// This module is display only. The stored value is never rewritten.
//
// The label is the name of the provider node, never the name of an account
// (connection) under it: two accounts under one provider would otherwise give
// the same model two different labels.

import { humanizeCompatId } from "./providerDisplay.js";

/**
 * Lookup tables used by `describeComboModel`.
 *
 * `providerNodes` is the list from GET /api/provider-nodes. `builtIns` maps a
 * built-in provider id to its registry entry (`{ id, alias, aliases?, name }`),
 * for example the `AI_PROVIDERS` constant.
 */
export function buildProviderLabelIndex({ providerNodes = [], builtIns = {} } = {}) {
  const nodeById = new Map();
  const nodeByPrefix = new Map();
  for (const node of Array.isArray(providerNodes) ? providerNodes : []) {
    if (!node || typeof node.id !== "string" || !node.id) continue;
    nodeById.set(node.id, node);
    // Routing matches a node prefix exactly and takes the first node that has
    // it, so the label index does the same.
    if (typeof node.prefix === "string" && node.prefix.trim()) {
      const prefix = node.prefix.trim();
      if (!nodeByPrefix.has(prefix)) nodeByPrefix.set(prefix, node);
    }
  }

  const builtInByKey = new Map();
  for (const entry of Object.values(builtIns || {})) {
    if (!entry || !entry.name) continue;
    const keys = [entry.id, entry.alias, ...(Array.isArray(entry.aliases) ? entry.aliases : [])];
    for (const key of keys) {
      if (typeof key === "string" && key) builtInByKey.set(key, entry.name);
    }
  }

  return { nodeById, nodeByPrefix, builtInByKey };
}

// The name the user gave the node. A node saved without a name falls back to
// its family label, and only then to its prefix.
function nodeLabel(node) {
  const name = typeof node.name === "string" ? node.name.trim() : "";
  return name || humanizeCompatId(node.id) || node.prefix || "";
}

/**
 * Split a stored combo member into the model name and the provider label.
 *
 * `providerKind` says where the label came from: `node` (a custom provider
 * node, by prefix or id), `builtin` (a registry provider), `orphan` (a compat
 * node id with no node record, labelled by its family only as a last resort),
 * or `none` (a combo name, or a provider segment nobody knows). For `none` the
 * value comes back unchanged as `modelName` with an empty label.
 */
export function describeComboModel(value, index) {
  const raw = typeof value === "string" ? value : "";
  const slash = raw.indexOf("/");
  if (slash <= 0 || slash === raw.length - 1) {
    return { modelName: raw, providerLabel: "", providerKind: "none", raw };
  }
  const head = raw.slice(0, slash);
  const modelName = raw.slice(slash + 1);

  // Same order as the router (src/sse/services/model.js): a built-in provider
  // id or alias always wins over a user-defined node prefix, which is only
  // tried for heads that are not reserved. A raw node id is never reserved.
  // Lookups are exact: the router does not fold case, so `KR/m` is not Kiro.
  const nodeById = index?.nodeById?.get(head);
  if (nodeById) {
    return { modelName, providerLabel: nodeLabel(nodeById), providerKind: "node", raw };
  }
  const builtIn = index?.builtInByKey?.get(head);
  if (builtIn) {
    return { modelName, providerLabel: builtIn, providerKind: "builtin", raw };
  }
  const nodeByPrefix = index?.nodeByPrefix?.get(head);
  if (nodeByPrefix) {
    return { modelName, providerLabel: nodeLabel(nodeByPrefix), providerKind: "node", raw };
  }
  const family = humanizeCompatId(head);
  if (family) {
    return { modelName, providerLabel: family, providerKind: "orphan", raw };
  }
  return { modelName: raw, providerLabel: "", providerKind: "none", raw };
}

/**
 * One-line text form for places that cannot hold a chip: `gpt-4o · xingchiapi`.
 * A value with no known provider is returned unchanged.
 */
export function formatComboModel(value, index) {
  const { modelName, providerLabel } = describeComboModel(value, index);
  return providerLabel ? `${modelName} · ${providerLabel}` : modelName;
}
