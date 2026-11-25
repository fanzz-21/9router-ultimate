import os from "node:os";
import { execFileSync } from "node:child_process";
import { NextResponse } from "next/server";
import { getAdapter } from "@/lib/db/driver.js";
import { getUsageStats } from "@/lib/usageDb";
import {
  getProviderConnections,
  getProxyPools,
  getApiKeys,
  getCombos,
  getProviderNodes,
} from "@/lib/localDb";
import { AI_PROVIDERS, getProviderByAlias } from "@/shared/constants/providers";
import {
  countProxies,
  fastestProvider,
  latencySampleFromRow,
  providerWithMostConnections,
  topApiKey,
  topProviderByRequests,
} from "@/lib/monitoring/summary.js";

export const dynamic = "force-dynamic";

// Server specs, usage rollups and request details are all scanned per call, and the
// page mounts twice under StrictMode. A short cache keeps that to one scan.
const CACHE_TTL_MS = 5000;
// requestDetails is a rolling window (200 rows by default), so latency is read from
// whatever is retained rather than from a fixed 7 days.
const LATENCY_ROWS = 2000;
let cache = null;

function getDisk() {
  try {
    const out = execFileSync("df", ["-k", "/"], { encoding: "utf8", timeout: 5000 });
    const parts = out.trim().split("\n").pop().trim().split(/\s+/);
    const totalKb = Number(parts[1]);
    const usedKb = Number(parts[2]);
    const availKb = Number(parts[3]);
    if (!Number.isFinite(totalKb) || !totalKb) return null;
    return { totalBytes: totalKb * 1024, usedBytes: usedKb * 1024, availBytes: availKb * 1024 };
  } catch {
    return null;
  }
}

function getSystem() {
  try {
    const cpus = os.cpus() || [];
    return {
      cpuModel: (cpus[0]?.model || "").replace(/\s+/g, " ").trim() || null,
      cpuCores: cpus.length || null,
      load: os.loadavg(),
      memTotalBytes: os.totalmem(),
      memFreeBytes: os.freemem(),
      disk: getDisk(),
      uptimeSec: Math.floor(os.uptime()),
      appUptimeSec: Math.floor(process.uptime()),
      os: `${os.platform()} ${os.arch()}`,
      hostname: os.hostname(),
    };
  } catch {
    return null;
  }
}

async function safe(fn, fallback) {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

/**
 * GET /api/monitoring
 * Admin-only on purpose: it is not listed in the API-key permission rules
 * (src/lib/auth/permissionPaths.js), so a key-signed session gets 403. It exposes
 * server specs and key names, never key values.
 */
export async function GET() {
  if (cache && Date.now() - cache.ts < CACHE_TTL_MS) {
    return NextResponse.json(cache.data, { headers: { "Cache-Control": "no-store" } });
  }
  try {
    let db = null;
    let dbOk = true;
    try {
      db = await getAdapter();
      db.get("SELECT 1 AS one");
    } catch {
      dbOk = false;
    }

    const [connections, pools, keys, combos, nodes] = await Promise.all([
      safe(() => getProviderConnections(), []),
      safe(() => getProxyPools({}), []),
      safe(() => getApiKeys(), []),
      safe(() => getCombos(), []),
      safe(() => getProviderNodes(), []),
    ]);

    const nodeNames = {};
    for (const node of nodes) if (node?.id && node?.name) nodeNames[node.id] = node.name;
    const resolveName = (id) =>
      nodeNames[id] || getProviderByAlias(id)?.name || AI_PROVIDERS[id]?.name || id;

    let fastest = null;
    if (db) {
      await safe(async () => {
        const since = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
        const rows = db.all(
          `SELECT provider, data FROM requestDetails WHERE status = 'success' AND timestamp >= ? ORDER BY timestamp DESC LIMIT ?`,
          [since, LATENCY_ROWS]
        );
        const best = fastestProvider((rows || []).map(latencySampleFromRow).filter(Boolean));
        if (best) fastest = { ...best, name: resolveName(best.id) };
      }, null);
    }

    const usage = await safe(() => getUsageStats("7d"), null);
    const mostUsedRaw = topProviderByRequests(usage?.byProvider, usage?.totalRequests);
    const mostUsed = mostUsedRaw ? { ...mostUsedRaw, name: resolveName(mostUsedRaw.id) } : null;
    const mostUsedKey = topApiKey(usage?.byApiKey, usage?.totalRequests);
    const mostKeysRaw = providerWithMostConnections(connections);
    const mostKeys = mostKeysRaw ? { ...mostKeysRaw, name: resolveName(mostKeysRaw.id) } : null;

    const data = {
      system: getSystem(),
      providers: {
        total: connections.length,
        active: connections.filter((c) => c.isActive !== false).length,
      },
      proxies: {
        pools: pools.length,
        activePools: pools.filter((p) => p.isActive === true).length,
        totalProxies: countProxies(pools),
      },
      combos: { total: combos.length },
      keys: { total: keys.length },
      fastest,
      mostUsed,
      mostUsedKey,
      mostKeys,
      health: { db: dbOk ? "ok" : "error" },
    };
    cache = { ts: Date.now(), data };
    return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("[API] Failed to build monitoring summary:", e);
    return NextResponse.json({ error: "Failed to build monitoring summary" }, { status: 500 });
  }
}
