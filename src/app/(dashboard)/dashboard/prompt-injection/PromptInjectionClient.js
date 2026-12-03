"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import PropTypes from "prop-types";
import { Button, Card, Select } from "@/shared/components";
import { useNotificationStore } from "@/store/notificationStore";
import { InjectionEditor } from "./InjectionEditor";
import TransferPanel from "./TransferPanel";
import LibraryPanel from "./LibraryPanel";
import StackPreview from "./StackPreview";
import VariantPanel from "./VariantPanel";

function describe(entry) {
  if (!entry) return null;
  if (entry.mode === "chat") return `${entry.turns.length} scripted turn${entry.turns.length === 1 ? "" : "s"}`;
  const text = entry.content.replace(/\s+/g, " ").trim();
  return text.length > 90 ? `${text.slice(0, 90)}…` : text;
}

function Section({ icon, title, description, children }) {
  return (
    <Card padding="md" className="gap-4">
      <div className="flex items-start gap-3">
        <span className="material-symbols-outlined text-[22px] text-primary" aria-hidden="true">{icon}</span>
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-text-main">{title}</h2>
          <p className="text-sm text-text-muted">{description}</p>
        </div>
      </div>
      {children}
    </Card>
  );
}
Section.propTypes = { icon: PropTypes.string, title: PropTypes.string, description: PropTypes.string, children: PropTypes.node };

export default function PromptInjectionClient() {
  const notify = useNotificationStore();
  const [config, setConfig] = useState(null);
  const [keys, setKeys] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [variants, setVariants] = useState([]);
  const [stats, setStats] = useState(null);
  const [activeProviders, setActiveProviders] = useState([]);
  const [modelAliases, setModelAliases] = useState({});
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState("");
  const [keyId, setKeyId] = useState("");

  const load = useCallback(async () => {
    setLoadError("");
    try {
      const res = await fetch("/api/prompt-injection", { cache: "no-store" });
      if (res.status === 403) { setLoadError("Prompt Injection is available to administrators only."); return; }
      if (!res.ok) throw new Error("load failed");
      const data = await res.json();
      setConfig(data.config);
      setKeys(data.keys || []);
      setTemplates(data.templates || []);
      setVariants(data.variants || []);
      setKeyId((current) => current || data.keys?.[0]?.id || "");
    } catch {
      setLoadError("Could not load Prompt Injection.");
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  // Usage counts and the model picker's data are secondary: a failure here leaves the page usable.
  const loadStats = useCallback(async () => {
    try {
      const res = await fetch("/api/prompt-injection/stats?days=14", { cache: "no-store" });
      if (res.ok) setStats(await res.json());
    } catch { /* counts stay as they were */ }
  }, []);
  useEffect(() => { loadStats(); }, [loadStats]);
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch("/api/providers", { cache: "no-store" }).then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
      fetch("/api/models/alias", { cache: "no-store" }).then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
    ]).then(([providers, aliases]) => {
      if (cancelled) return;
      setActiveProviders(providers.connections || []);
      setModelAliases(aliases.aliases || {});
    });
    return () => { cancelled = true; };
  }, []);

  const save = async (scope, target, payload) => {
    const id = `${scope}:${target || ""}`;
    setSaving(id);
    try {
      const res = await fetch("/api/prompt-injection", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope, target, ...payload }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { notify.error(data.error || "Could not save."); return; }
      notify.success("Saved");
      await load();
    } finally {
      setSaving("");
    }
  };

  const remove = async (scope, target) => {
    setSaving(`${scope}:${target || ""}`);
    try {
      const qs = new URLSearchParams({ scope, ...(target ? { target } : {}) });
      const res = await fetch(`/api/prompt-injection?${qs}`, { method: "DELETE" });
      if (!res.ok) { notify.error("Could not remove."); return; }
      notify.success("Removed");
      await load();
    } finally {
      setSaving("");
    }
  };

  const saveVariant = async (payload) => {
    const savingId = payload.previousName || (variants.some((v) => v.name === payload.name) ? payload.name : "__new");
    setSaving(`variant:${savingId}`);
    try {
      const { name, ...rest } = payload;
      const res = await fetch("/api/prompt-injection", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: "variant", target: name, ...rest }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { notify.error(data.error || "Could not save the variant."); return false; }
      notify.success(`Saved "${name}"`);
      await Promise.all([load(), loadStats()]);
      return true;
    } finally {
      setSaving("");
    }
  };

  const removeVariant = async (variant) => {
    setSaving(`variant:${variant.name}`);
    try {
      const res = await fetch(`/api/prompt-injection?${new URLSearchParams({ scope: "variant", target: variant.name })}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { notify.error("Could not delete the variant."); return false; }
      notify.success(`Deleted "${variant.name}"`);
      if (data.keysLeftForReview?.length) notify.warning(`These API keys now have no model left: ${data.keysLeftForReview.join(", ")}. Review them on the Endpoint page.`);
      await Promise.all([load(), loadStats()]);
      return true;
    } finally {
      setSaving("");
    }
  };

  // Only the library is refreshed here: reloading the whole configuration would replace the entry
  // objects and throw away what is typed into an editor but not saved yet.
  const loadTemplates = async () => {
    try {
      const res = await fetch("/api/prompt-injection/templates", { cache: "no-store" });
      if (res.ok) setTemplates((await res.json()).templates || []);
    } catch { /* the list stays as it was */ }
  };

  const saveTemplate = async (name, payload) => {
    const res = await fetch("/api/prompt-injection/templates", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, name }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { notify.error(data.error || "Could not save to the library."); return; }
    notify.success(`Saved "${name}" to the library`);
    await loadTemplates();
  };

  const removeTemplate = async (name) => {
    const res = await fetch(`/api/prompt-injection/templates?${new URLSearchParams({ name })}`, { method: "DELETE" });
    if (!res.ok) { notify.error("Could not remove it from the library."); return; }
    notify.success("Removed from the library");
    await loadTemplates();
  };

  const keyOptions = useMemo(() => keys.map((k) => ({ value: k.id, label: config?.byKey?.[k.id] ? `${k.name} (has injection)` : k.name })), [keys, config]);
  const modelNames = useMemo(() => Object.keys(config?.byModel || {}), [config]);
  const keyModelRows = useMemo(() => {
    const out = [];
    for (const [kid, perModel] of Object.entries(config?.byKeyModel || {})) {
      const keyName = keys.find((k) => k.id === kid)?.name || "Unknown key";
      for (const [model, entry] of Object.entries(perModel || {})) out.push({ kid, keyName, model, entry });
    }
    return out;
  }, [config, keys]);
  // Names a client can type as the model, for the preview's suggestions.
  const callableNames = useMemo(() => [...variants.map((v) => v.name), ...modelNames], [variants, modelNames]);
  const uses = (scope, target) => stats?.totals?.byTarget?.[`${scope}:${target}`] || 0;
  const usedText = (n) => (stats ? ` · used ${n.toLocaleString()} time${n === 1 ? "" : "s"} in ${stats.days} days` : "");

  if (loadError) return <Card padding="md" className="m-4 text-sm text-danger sm:m-6">{loadError}</Card>;
  if (!config) return <Card padding="md" className="m-4 text-sm text-text-muted sm:m-6">Loading…</Card>;

  return (
    <div className="flex min-w-0 flex-col gap-4 p-4 sm:p-6">
      <Card padding="sm" className="border-warning">
        <div className="flex items-start gap-3">
          <span className="material-symbols-outlined text-[20px] text-warning" aria-hidden="true">info</span>
          <p className="text-sm leading-6 text-text-muted">
            An injection changes what is sent to the model for <span className="font-semibold text-text-main">every matching request</span>, including requests
            made by other people with their own keys. A request receives at most three injections, in this order: global, then its API key, then the variant it names.
            Only administrators can edit them.
          </p>
        </div>
      </Card>

      <VariantPanel
        variants={variants}
        stats={stats}
        templates={templates}
        savingName={saving.startsWith("variant:") ? saving.slice("variant:".length) : ""}
        activeProviders={activeProviders}
        modelAliases={modelAliases}
        onSave={saveVariant}
        onDelete={removeVariant}
        onSaveTemplate={saveTemplate}
      />

      <Section icon="public" title="Everyone" description="Added to every chat request.">
        <InjectionEditor
          targetLabel="everyone"
          templates={templates}
          onSaveTemplate={saveTemplate}
          entry={config.global}
          saving={saving === "global:"}
          onSave={(payload) => save("global", null, payload)}
          onDelete={() => remove("global")}
        />
      </Section>

      <Section icon="key" title="One API key" description="Added to requests made with the selected key.">
        {keys.length === 0 ? (
          <p className="text-sm text-text-muted">Create an API key first.</p>
        ) : (
          <>
            <Select label="API key" options={keyOptions} value={keyId} onChange={(e) => setKeyId(e.target.value)} />
            <InjectionEditor
              key={keyId}
              targetLabel="this key"
              templates={templates}
              onSaveTemplate={saveTemplate}
              entry={config.byKey?.[keyId]}
              saving={saving === `key:${keyId}`}
              onSave={(payload) => save("key", keyId, payload)}
              onDelete={() => remove("key", keyId)}
            />
          </>
        )}
      </Section>

      {modelNames.length > 0 && (
        <Card padding="md" className="gap-3">
          <div className="flex items-start gap-3">
            <span className="material-symbols-outlined text-[22px] text-primary" aria-hidden="true">history</span>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-text-main">Older model injections</h2>
              <p className="text-sm text-text-muted">
                These were attached to a model name exactly as the client writes it, so they also apply to everyone who calls that model. They keep working. New prompts belong in a variant, which leaves the model itself untouched.
              </p>
            </div>
          </div>
          <ul className="flex flex-col gap-2">
            {modelNames.map((name) => (
              <li key={name} className="flex flex-wrap items-center gap-2 border-2 border-border bg-surface-2 px-3 py-2">
                <span className="font-mono text-sm font-semibold text-text-main">{name}</span>
                <span className="min-w-0 flex-[1_1_12rem] break-words text-sm text-text-muted">{describe(config.byModel[name])}{config.byModel[name].enabled === false ? " (paused)" : ""}</span>
                <Button size="sm" variant="outline" icon="delete" disabled={saving === `model:${name}`} aria-label={`Remove the injection on ${name}`} onClick={() => remove("model", name)}>Remove</Button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {keyModelRows.length > 0 && (
        <Card padding="md" className="gap-3">
          <div className="flex items-start gap-3">
            <span className="material-symbols-outlined text-[22px] text-primary" aria-hidden="true">vpn_key</span>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-text-main">One API key on one model</h2>
              <p className="text-sm text-text-muted">
                Added only when the chosen key calls the chosen model. Brought in from an older backup; it keeps working. New prompts belong in a variant.
              </p>
            </div>
          </div>
          <ul className="flex flex-col gap-2">
            {keyModelRows.map(({ kid, keyName, model, entry }) => (
              <li key={`${kid}::${model}`} className="flex flex-wrap items-center gap-2 border-2 border-border bg-surface-2 px-3 py-2">
                <span className="text-sm font-semibold text-text-main">{keyName}</span>
                <span className="font-mono text-xs text-text-muted">{model}</span>
                <span className="min-w-0 flex-[1_1_12rem] break-words text-sm text-text-muted">{describe(entry)}{entry.enabled === false ? " (paused)" : ""}</span>
                <Button size="sm" variant="outline" icon="delete" disabled={saving === `keyModel:${kid}::${model}`} aria-label={`Remove the injection for ${keyName} on ${model}`} onClick={() => remove("keyModel", `${kid}::${model}`)}>Remove</Button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {(config.global || Object.keys(config.byKey || {}).length > 0 || modelNames.length > 0 || variants.length > 0 || keyModelRows.length > 0) && (
        <Card padding="md" className="gap-2">
          <h2 className="text-base font-semibold text-text-main">Active injections</h2>
          <ul className="flex flex-col gap-1 text-sm text-text-muted">
            {config.global && <li><span className="font-semibold text-text-main">Everyone</span> · {describe(config.global)}{config.global.enabled === false ? " (paused)" : ""}{usedText(uses("global", "global"))}</li>}
            {Object.entries(config.byKey || {}).map(([id, e]) => (
              <li key={id}><span className="font-semibold text-text-main">{keys.find((k) => k.id === id)?.name || "Unknown key"}</span> · {describe(e)}{e.enabled === false ? " (paused)" : ""}{usedText(uses("key", id))}</li>
            ))}
            {variants.map((v) => (
              <li key={`v:${v.name}`}><span className="font-semibold text-text-main">{v.name}</span> serving {v.model} · {describe(v)}{v.enabled === false ? " (paused)" : ""}{usedText(uses("variant", v.name))}</li>
            ))}
            {modelNames.map((name) => (
              <li key={name}><span className="font-semibold text-text-main">{name}</span> · {describe(config.byModel[name])}{config.byModel[name].enabled === false ? " (paused)" : ""}</li>
            ))}
            {keyModelRows.map(({ kid, keyName, model, entry }) => (
              <li key={`km:${kid}::${model}`}><span className="font-semibold text-text-main">{keyName}</span> on {model} · {describe(entry)}{entry.enabled === false ? " (paused)" : ""}{usedText(uses("keyModel", `${kid}::${model}`))}</li>
            ))}
          </ul>
        </Card>
      )}

      <StackPreview keys={keys} modelNames={callableNames} />
      <LibraryPanel templates={templates} onDelete={removeTemplate} />
      <TransferPanel onImported={load} />
    </div>
  );
}
