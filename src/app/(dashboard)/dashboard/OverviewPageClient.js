"use client";

import { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import Card from "@/shared/components/Card";
import OverviewCards from "@/app/(dashboard)/dashboard/usage/components/OverviewCards";

// Recharts renders client-side only in this codebase (the Usage page loads the
// same charts with ssr:false); a static import here would break SSR of the
// dashboard home.
const TopModelsChart = dynamic(() => import("@/app/(dashboard)/dashboard/usage/components/TopModelsChart"), { ssr: false });
const ProviderBarChart = dynamic(() => import("@/app/(dashboard)/dashboard/usage/components/ProviderBarChart"), { ssr: false });

const PERIOD = "7d";

function fmtInt(n) {
  if (!Number.isFinite(n)) return "—";
  return Math.round(n).toLocaleString("en-US");
}

function fmtGb(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

function fmtUptime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return "—";
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function UsageBar({ pct }) {
  const p = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0));
  return (
    <div className="h-2 w-full overflow-hidden rounded-full border border-border-subtle bg-surface-2">
      <div className="h-full rounded-full bg-primary" style={{ width: `${p}%` }} />
    </div>
  );
}

function CountCard({ icon, color, label, value, sub }) {
  return (
    <Card padding="sm" className="gap-1">
      <span className="material-symbols-outlined text-[20px]" style={{ color }} aria-hidden="true">{icon}</span>
      <span className="text-xs text-text-muted">{label}</span>
      <span className="text-2xl font-extrabold tracking-tight text-text-main">{value}</span>
      {sub ? <span className="text-xs text-text-muted">{sub}</span> : null}
    </Card>
  );
}

function HighlightCard({ icon, color, title, loading, empty, children }) {
  return (
    <Card padding="sm" className="min-w-0 flex-1 gap-1">
      <div className="flex items-center gap-2">
        <span className="material-symbols-outlined text-[20px]" style={{ color }} aria-hidden="true">{icon}</span>
        <span className="text-sm font-semibold text-text-main">{title}</span>
      </div>
      {children || <span className="text-sm text-text-muted">{loading ? "Loading…" : empty}</span>}
    </Card>
  );
}

export default function OverviewPageClient() {
  const [stats, setStats] = useState(null);
  const [sparks, setSparks] = useState(null);
  const [mon, setMon] = useState(null);
  const [monError, setMonError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setMonError("");
    const [sRes, pRes, mRes] = await Promise.allSettled([
      fetch(`/api/usage/stats?period=${PERIOD}`),
      fetch(`/api/usage/sparks?period=${PERIOD}`),
      fetch("/api/monitoring", { cache: "no-store" }),
    ]);
    if (sRes.status === "fulfilled" && sRes.value.ok) {
      try { setStats(await sRes.value.json()); } catch { /* keep previous */ }
    }
    if (pRes.status === "fulfilled" && pRes.value.ok) {
      try { setSparks(await pRes.value.json()); } catch { /* sparklines are optional */ }
    }
    if (mRes.status === "fulfilled" && mRes.value.ok) {
      try { setMon(await mRes.value.json()); } catch { setMonError("Could not read the monitoring data."); }
    } else {
      setMonError("Could not load the monitoring data.");
    }
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const sys = mon?.system || null;
  const ramPct = sys?.memTotalBytes ? ((sys.memTotalBytes - sys.memFreeBytes) / sys.memTotalBytes) * 100 : null;
  const diskPct = sys?.disk?.totalBytes ? (sys.disk.usedBytes / sys.disk.totalBytes) * 100 : null;

  // Brand-new instance (no connections, no keys): every number would be zero, so
  // show the first steps instead. It disappears as soon as either exists.
  const isFreshInstall = !loading && !!mon && (mon.providers?.total || 0) === 0 && (mon.keys?.total || 0) === 0;

  return (
    <div className="flex min-w-0 flex-col gap-4 p-4 sm:p-6">
      {/* The shell header already shows the page title and description. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-text-muted">Overview of the last 7 days.</p>
        <button
          type="button"
          onClick={load}
          className="flex items-center gap-2 rounded-full border-2 border-text-main bg-primary px-4 py-2 text-sm font-semibold text-white"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">refresh</span>
          Refresh
        </button>
      </div>

      {isFreshInstall ? (
        <Card padding="sm">
          <div className="flex items-start gap-3">
            <span className="material-symbols-outlined text-[22px] text-primary" aria-hidden="true">rocket_launch</span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-text-main">Get started in a minute</p>
              <p className="mt-1 text-sm leading-6 text-text-muted">
                Nothing is connected yet. These three steps get the router answering requests.
              </p>
              <ol className="mt-3 flex flex-col gap-2 text-sm leading-6 text-text-muted">
                <li>
                  <span className="font-semibold text-text-main">1.</span>{" "}
                  <Link href="/dashboard/providers" className="font-semibold text-primary underline">Connect a provider</Link>
                  {" "}with your own account or API key.
                </li>
                <li>
                  <span className="font-semibold text-text-main">2.</span>{" "}
                  <Link href="/dashboard/endpoint" className="font-semibold text-primary underline">Create an API key</Link>
                  {" "}for your tools.
                </li>
                <li>
                  <span className="font-semibold text-text-main">3.</span>{" "}
                  <Link href="/dashboard/combos" className="font-semibold text-primary underline">Add a model route</Link>
                  {" "}to set the fallback order.
                </li>
              </ol>
            </div>
          </div>
        </Card>
      ) : null}

      {stats ? (
        <OverviewCards stats={stats} trends={sparks} />
      ) : (
        <Card padding="sm" className="text-sm text-text-muted">
          {loading ? "Loading usage statistics…" : "Could not load usage statistics."}
        </Card>
      )}

      <div className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Card padding="sm" className="gap-3 !self-start">
          <div className="flex flex-wrap items-center gap-2">
            <span className="material-symbols-outlined text-[20px] text-primary" aria-hidden="true">memory</span>
            <span className="text-sm font-semibold text-text-main">Server</span>
            {sys?.hostname ? (
              <span className="rounded-full border border-border-subtle bg-surface-2 px-2 py-0.5 text-xs text-text-muted">{sys.hostname}</span>
            ) : null}
            {sys?.os ? (
              <span className="rounded-full border border-border-subtle bg-surface-2 px-2 py-0.5 text-xs text-text-muted">{sys.os}</span>
            ) : null}
          </div>
          {!sys ? (
            <p className="text-sm text-text-muted">{loading ? "Loading…" : "System data is not available."}</p>
          ) : (
            <>
              <div>
                <p className="text-sm font-medium text-text-main">{sys.cpuModel || "Unknown CPU"}</p>
                <p className="text-xs text-text-muted">
                  {sys.cpuCores ? `${sys.cpuCores} cores` : "—"} · Load {sys.load?.map((v) => v.toFixed(2)).join(" / ") || "—"}
                </p>
              </div>
              <div className="flex flex-col gap-1.5">
                <div className="flex justify-between text-xs text-text-muted">
                  <span>Memory</span>
                  <span>
                    {fmtGb(sys.memTotalBytes - sys.memFreeBytes)} / {fmtGb(sys.memTotalBytes)}
                    {ramPct !== null ? ` (${ramPct.toFixed(0)}%)` : ""}
                  </span>
                </div>
                <UsageBar pct={ramPct} />
              </div>
              <div className="flex flex-col gap-1.5">
                <div className="flex justify-between text-xs text-text-muted">
                  <span>Disk /</span>
                  <span>
                    {sys.disk
                      ? `${fmtGb(sys.disk.usedBytes)} / ${fmtGb(sys.disk.totalBytes)}${diskPct !== null ? ` (${diskPct.toFixed(0)}%)` : ""}`
                      : "—"}
                  </span>
                </div>
                <UsageBar pct={diskPct} />
              </div>
              <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-text-muted">
                <span>Server uptime: <span className="text-text-main">{fmtUptime(sys.uptimeSec)}</span></span>
                <span>App uptime: <span className="text-text-main">{fmtUptime(sys.appUptimeSec)}</span></span>
              </div>
            </>
          )}
          {mon?.health ? (
            <div className="text-xs text-text-muted">
              Database:{" "}
              <span className={mon.health.db === "ok" ? "text-success" : "text-danger"}>
                {mon.health.db === "ok" ? "● OK" : "● Error"}
              </span>
            </div>
          ) : null}
        </Card>

        <div className="flex min-w-0 flex-col gap-4">
          <HighlightCard icon="bolt" color="#F59E0B" title="Fastest provider" loading={loading} empty="No latency data yet. Request details must be enabled.">
            {mon?.fastest ? (
              <>
                <span className="text-xl font-extrabold tracking-tight text-text-main">{mon.fastest.name}</span>
                <span className="text-sm text-text-muted">
                  <span className="font-bold text-text-main">{fmtInt(mon.fastest.p50Ms)} ms</span> median · {fmtInt(mon.fastest.samples)} recent requests
                </span>
              </>
            ) : null}
          </HighlightCard>
          <HighlightCard icon="local_fire_department" color="#EC4899" title="Most used provider" loading={loading} empty="No usage in the last 7 days.">
            {mon?.mostUsed ? (
              <>
                <span className="text-xl font-extrabold tracking-tight text-text-main">{mon.mostUsed.name}</span>
                <span className="text-sm text-text-muted">
                  <span className="font-bold text-text-main">{fmtInt(mon.mostUsed.requests)} requests</span>
                  {mon.mostUsed.sharePct !== null ? ` · ${mon.mostUsed.sharePct}% of total` : ""} · {fmtInt(mon.mostUsed.tokens)} tokens
                </span>
              </>
            ) : null}
          </HighlightCard>
          <HighlightCard icon="key" color="#F59E0B" title="Most used API key" loading={loading} empty="No API key usage in the last 7 days.">
            {mon?.mostUsedKey ? (
              <>
                <span className="text-xl font-extrabold tracking-tight text-text-main">{mon.mostUsedKey.name}</span>
                <span className="text-sm text-text-muted">
                  <span className="font-bold text-text-main">{fmtInt(mon.mostUsedKey.requests)} requests</span>
                  {mon.mostUsedKey.sharePct !== null ? ` · ${mon.mostUsedKey.sharePct}% of total` : ""} · {fmtInt(mon.mostUsedKey.tokens)} tokens
                  {mon.mostUsedKey.provider ? ` · mostly ${mon.mostUsedKey.provider}` : ""}
                </span>
              </>
            ) : null}
          </HighlightCard>
          <HighlightCard icon="database" color="#10B981" title="Provider with the most connections" loading={loading} empty="No provider connections yet.">
            {mon?.mostKeys ? (
              <>
                <span className="text-xl font-extrabold tracking-tight text-text-main">{mon.mostKeys.name}</span>
                <span className="text-sm text-text-muted">
                  <span className="font-bold text-text-main">{fmtInt(mon.mostKeys.total)} connections</span>
                  {` · ${fmtInt(mon.mostKeys.active)} active`}
                  {mon.mostKeys.sharePct !== null ? ` · ${mon.mostKeys.sharePct}% of all` : ""}
                </span>
              </>
            ) : null}
          </HighlightCard>
        </div>
      </div>

      {monError ? (
        <Card padding="sm" className="text-sm text-danger">{monError}</Card>
      ) : mon ? (
        <div className="grid min-w-0 grid-cols-2 gap-4 lg:grid-cols-4">
          <CountCard icon="dns" color="#3B82F6" label="Provider connections" value={fmtInt(mon.providers?.total)} sub={`${fmtInt(mon.providers?.active)} active`} />
          <CountCard icon="lan" color="#0EA5E9" label="Proxies" value={fmtInt(mon.proxies?.totalProxies)} sub={`${fmtInt(mon.proxies?.pools)} pools · ${fmtInt(mon.proxies?.activePools)} active`} />
          <CountCard icon="layers" color="#EC4899" label="Model routes" value={fmtInt(mon.combos?.total)} sub="saved combos" />
          <CountCard icon="key" color="#F59E0B" label="API keys" value={fmtInt(mon.keys?.total)} sub="saved keys" />
        </div>
      ) : null}

      <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
        {stats?.byProvider ? <ProviderBarChart byProvider={stats.byProvider} labels={stats.providerLabels} /> : null}
        {stats?.byModel ? <TopModelsChart byModel={stats.byModel} /> : null}
      </div>
    </div>
  );
}
