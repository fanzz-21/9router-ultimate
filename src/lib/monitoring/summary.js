// Pure helpers for the Overview dashboard (/api/monitoring).
// Kept free of I/O so they can be unit-tested without a database.

/** Number of individual proxies across all pools (a pool may hold several, separated by whitespace, comma or semicolon). */
export function countProxies(pools) {
  let total = 0;
  for (const pool of pools || []) {
    const url = pool?.proxyUrl || pool?.data?.proxyUrl || "";
    if (typeof url !== "string") continue;
    total += url.split(/[\s,;]+/).filter(Boolean).length;
  }
  return total;
}

/** Median of a list of numbers (average of the middle pair for even lengths). Null when empty. */
export function median(values) {
  const nums = (values || []).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!nums.length) return null;
  const mid = Math.floor(nums.length / 2);
  return nums.length % 2 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
}

/**
 * Fastest provider by median total latency.
 *
 * `samples` is [{ provider, totalMs }]. Providers with fewer than `minSamples`
 * samples are only considered when no provider reaches the threshold, so one
 * lucky request cannot crown a provider while real data exists for others.
 */
export function fastestProvider(samples, { minSamples = 5 } = {}) {
  const byProvider = new Map();
  for (const s of samples || []) {
    if (!s?.provider || !Number.isFinite(s.totalMs) || s.totalMs <= 0) continue;
    if (!byProvider.has(s.provider)) byProvider.set(s.provider, []);
    byProvider.get(s.provider).push(s.totalMs);
  }
  const entries = [...byProvider.entries()].map(([id, list]) => ({
    id,
    samples: list.length,
    p50: median(list),
  }));
  if (!entries.length) return null;
  const reliable = entries.filter((e) => e.samples >= minSamples);
  const pool = reliable.length ? reliable : entries;
  pool.sort((a, b) => a.p50 - b.p50 || b.samples - a.samples);
  const best = pool[0];
  return { id: best.id, p50Ms: Math.round(best.p50), samples: best.samples };
}

/** Pull `latency.total` out of a stored requestDetails row (`data` is JSON text). */
export function latencySampleFromRow(row) {
  if (!row?.provider) return null;
  let data = row.data;
  if (typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch {
      return null;
    }
  }
  const totalMs = Number(data?.latency?.total);
  if (!Number.isFinite(totalMs) || totalMs <= 0) return null;
  return { provider: row.provider, totalMs };
}

/** Provider with the most requests. `byProvider` is { [id]: { requests, promptTokens, completionTokens } }. */
export function topProviderByRequests(byProvider, totalRequests) {
  const ranked = Object.entries(byProvider || {})
    .map(([id, d]) => ({
      id,
      requests: d?.requests || 0,
      tokens: (d?.promptTokens || 0) + (d?.completionTokens || 0),
    }))
    .filter((e) => e.requests > 0)
    .sort((a, b) => b.requests - a.requests);
  if (!ranked.length) return null;
  const top = ranked[0];
  return {
    ...top,
    sharePct: totalRequests ? Math.round((top.requests / totalRequests) * 100) : null,
  };
}

/**
 * Most-used API key. Usage stats are keyed by key|model|provider, so entries are
 * folded per key first; otherwise a key spread over several models would lose to a
 * less-used key with a single model. Only the display name and masked id are used,
 * a raw key value must never leave the server.
 */
export function topApiKey(byApiKey, totalRequests) {
  const perKey = new Map();
  for (const d of Object.values(byApiKey || {})) {
    const id = d?.apiKeyKey || d?.apiKeyMasked;
    const name = d?.keyName || d?.apiKeyMasked;
    if (!id || !name) continue;
    const entry = perKey.get(id) || { name, requests: 0, tokens: 0, providers: new Map() };
    const requests = d.requests || 0;
    entry.requests += requests;
    entry.tokens += (d.promptTokens || 0) + (d.completionTokens || 0);
    if (d.provider) entry.providers.set(d.provider, (entry.providers.get(d.provider) || 0) + requests);
    perKey.set(id, entry);
  }
  const ranked = [...perKey.values()].filter((e) => e.requests > 0).sort((a, b) => b.requests - a.requests);
  if (!ranked.length) return null;
  const top = ranked[0];
  const mainProvider = [...top.providers.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  return {
    name: top.name,
    provider: mainProvider,
    requests: top.requests,
    tokens: top.tokens,
    sharePct: totalRequests ? Math.round((top.requests / totalRequests) * 100) : null,
  };
}

/** Provider that has the most connections. Returns counts only, never credentials. */
export function providerWithMostConnections(connections) {
  const byProvider = new Map();
  for (const c of connections || []) {
    const id = c?.provider || "unknown";
    const entry = byProvider.get(id) || { id, total: 0, active: 0 };
    entry.total += 1;
    if (c.isActive !== false) entry.active += 1;
    byProvider.set(id, entry);
  }
  const ranked = [...byProvider.values()].sort((a, b) => b.total - a.total);
  if (!ranked.length || ranked[0].total === 0) return null;
  const top = ranked[0];
  return {
    ...top,
    sharePct: connections.length ? Math.round((top.total / connections.length) * 100) : null,
  };
}
