// Prompt Injection usage counters: which injections actually fire, so a variant can show whether its
// prompt is in use or dead.
//
// Stored in the kv scope "promptInjectStats", one key per UTC day ("YYYY-MM-DD"):
//   { requests, byScope: { global: n, key: n, variant: n, model: n }, byTarget: { "variant:<name>": n, ... } }
// A fire records ONLY the layer's scope and target, never prompt text. Counting must never fail or slow a
// chat, so writes are buffered in memory and flushed in batches, and every error is swallowed.
import { makeKv } from "../helpers/kvStore.js";

const kv = makeKv("promptInjectStats");
const FLUSH_EVERY = 20;
const FLUSH_DELAY_MS = 15_000;
const RETENTION_DAYS = 90;
const MAX_TARGET_LEN = 200;

// Next may load this module once per route (and again on dev hot reload), so the buffer lives on globalThis:
// the chat route that records and the stats route that reads must see the same one.
const state = (globalThis.__promptInjectStatsState ??= { buffer: [], timer: null, flushing: false });

const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const emptyDay = () => ({ requests: 0, byScope: {}, byTarget: {} });
const safeKey = (k) => typeof k === "string" && k.length > 0 && k.length <= MAX_TARGET_LEN && !["__proto__", "constructor", "prototype"].includes(k);

function addLayers(day, layers) {
  day.requests += 1;
  for (const layer of layers) {
    if (!layer || !safeKey(layer.scope)) continue;
    day.byScope[layer.scope] = (day.byScope[layer.scope] || 0) + 1;
    const target = `${layer.scope}:${layer.target ?? ""}`;
    if (safeKey(target)) day.byTarget[target] = (day.byTarget[target] || 0) + 1;
  }
}

/** Count one request that received these layers (the `layers` of a plan). Never throws. */
export function recordPromptInjectionFire(layers, now = Date.now()) {
  try {
    if (!Array.isArray(layers) || !layers.length) return;
    state.buffer.push({ day: dayOf(now), layers: layers.map((l) => ({ scope: l.scope, target: l.target })) });
    if (state.buffer.length >= FLUSH_EVERY) void flushPromptInjectionStats();
    else if (!state.timer) {
      state.timer = setTimeout(() => { state.timer = null; void flushPromptInjectionStats(); }, FLUSH_DELAY_MS);
      state.timer.unref?.();
    }
  } catch { /* counting is best effort */ }
}

export async function flushPromptInjectionStats() {
  if (state.flushing || !state.buffer.length) return;
  state.flushing = true;
  const batch = state.buffer;
  state.buffer = [];
  try {
    const perDay = new Map();
    for (const { day, layers } of batch) {
      if (!perDay.has(day)) perDay.set(day, []);
      perDay.get(day).push(layers);
    }
    for (const [day, requests] of perDay) {
      const stored = (await kv.get(day, null)) || emptyDay();
      const merged = { requests: stored.requests || 0, byScope: { ...(stored.byScope || {}) }, byTarget: { ...(stored.byTarget || {}) } };
      for (const layers of requests) addLayers(merged, layers);
      await kv.set(day, merged);
    }
  } catch {
    // Put the batch back so a transient database error does not lose the counts.
    state.buffer = batch.concat(state.buffer).slice(-1000);
  } finally {
    state.flushing = false;
  }
}

/** Totals over the last `days` days (1 to 90), including what has not been written yet. */
export async function getPromptInjectionStats(days = 14, now = Date.now()) {
  const span = Math.min(RETENTION_DAYS, Math.max(1, Number.isFinite(days) ? Math.floor(days) : 14));
  const since = dayOf(now - (span - 1) * 86_400_000);
  const totals = emptyDay();
  try {
    const all = await kv.getAll();
    const oldest = dayOf(now - RETENTION_DAYS * 86_400_000);
    for (const [day, value] of Object.entries(all)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
      if (day < oldest) { void kv.remove(day).catch(() => {}); continue; }
      if (day < since || !value || typeof value !== "object") continue;
      totals.requests += Number(value.requests) || 0;
      for (const [k, v] of Object.entries(value.byScope || {})) if (safeKey(k)) totals.byScope[k] = (totals.byScope[k] || 0) + (Number(v) || 0);
      for (const [k, v] of Object.entries(value.byTarget || {})) if (safeKey(k)) totals.byTarget[k] = (totals.byTarget[k] || 0) + (Number(v) || 0);
    }
  } catch { /* report what the buffer holds */ }
  for (const { day, layers } of state.buffer) if (day >= since) addLayers(totals, layers);
  return { days: span, totals };
}

/** For tests: forget everything in memory. */
export function resetPromptInjectionStatsBuffer() {
  state.buffer = [];
  if (state.timer) { clearTimeout(state.timer); state.timer = null; }
}
