// Pure helpers behind the "Import from /models" picker.
//
// The modal keeps three things: the normalised list the provider returned, the
// set of ids the user ticked, and a window size (how many rows are rendered).
// Everything that decides WHICH rows count (search, select all, totals) works
// on the whole filtered list. Only the rendering is windowed, so a 600 model
// catalogue stays fast without select all silently covering 100 rows.

import { WINDOW_PAGE_SIZE, sliceWindow } from "./windowedList.js";

export const IMPORT_PAGE_SIZE = WINDOW_PAGE_SIZE;

const QODER_PREFIX = /^(qoder-cn|qdcn|qoder)\//;

/** Provider pages that import a Qoder /models list: qoder, qdcn, and the legacy qoder-cn id. */
export function isQoderProviderId(providerId) {
  return providerId === "qoder" || providerId === "qdcn" || providerId === "qoder-cn";
}

/** "qoder/auto", "qdcn/auto" and "qoder-cn/auto" are stored as "auto". */
export function stripQoderPrefix(id) {
  return String(id || "").replace(QODER_PREFIX, "");
}

/**
 * Turn the raw /models payload into [{ id, name }] with unique, non-empty ids.
 * Accepts objects ({ id } or { name } or { model }) and bare strings. The
 * first occurrence of an id wins. `transformId` runs before de-duplication.
 */
export function normalizeImportModels(rawModels, { transformId } = {}) {
  if (!Array.isArray(rawModels)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of rawModels) {
    const source = typeof raw === "string" ? { id: raw } : raw;
    if (!source || typeof source !== "object") continue;
    const picked = source.id || source.name || source.model;
    if (typeof picked !== "string") continue;
    let id = picked.trim();
    if (id && typeof transformId === "function") id = String(transformId(id) || "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const label = typeof source.name === "string" && source.name.trim() && source.name.trim() !== id
      ? source.name.trim()
      : "";
    out.push({ id, name: label });
  }
  return out;
}

/** Add `added: true` to every row whose id already exists for the provider. */
export function markExistingModels(items, existingIds) {
  const existing = existingIds instanceof Set ? existingIds : new Set(existingIds || []);
  return (items || []).map((item) => ({ ...item, added: existing.has(item.id) }));
}

/**
 * Search rows by id or name. Every whitespace separated term must match
 * (case insensitive). `hideAdded` drops rows that already exist.
 */
export function filterImportModels(items, query = "", { hideAdded = false } = {}) {
  const terms = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
  return (items || []).filter((item) => {
    if (hideAdded && item.added) return false;
    if (terms.length === 0) return true;
    const haystack = `${item.id} ${item.name || ""}`.toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

/** Ids of the rows that can still be ticked (not already added). */
export function selectableIds(items) {
  return (items || []).filter((item) => !item.added).map((item) => item.id);
}

/**
 * Tick (`on` true) or untick the given ids. Returns a new Set. Ids that are
 * not in `allowedIds` (for example rows that are already added) are ignored.
 */
export function setSelection(selected, ids, on, allowedIds) {
  const next = new Set(selected || []);
  const allowed = allowedIds ? new Set(allowedIds) : null;
  for (const id of ids || []) {
    if (allowed && !allowed.has(id)) continue;
    if (on) next.add(id);
    else next.delete(id);
  }
  return next;
}

/** Select all / clear for the filtered rows only. Rows outside the filter keep their state. */
export function toggleAllFiltered(selected, filteredItems) {
  const ids = selectableIds(filteredItems);
  const everyTicked = ids.length > 0 && ids.every((id) => selected.has(id));
  return setSelection(selected, ids, !everyTicked);
}

/** The ids to add: ticked, still present in the list and not already added, in list order. */
export function selectedForAdd(items, selected) {
  return (items || []).filter((item) => !item.added && selected.has(item.id)).map((item) => item.id);
}

/** Window the rows for rendering: the first `limit` rows and how many are left. */
export function windowItems(items, limit = IMPORT_PAGE_SIZE) {
  const list = items || [];
  const { visibleCount, remaining, total } = sliceWindow(list.length, limit);
  const visible = list.slice(0, visibleCount);
  return { visible, shown: visible.length, remaining, total };
}

/** Counters for the header: total rows, already added, rows matching the search. */
export function summarizeImportList(items, filteredItems) {
  const list = items || [];
  const added = list.filter((item) => item.added).length;
  return {
    total: list.length,
    added,
    addable: list.length - added,
    matching: (filteredItems || []).length,
  };
}
