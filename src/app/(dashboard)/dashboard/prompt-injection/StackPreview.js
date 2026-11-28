"use client";

import { useEffect, useState } from "react";
import PropTypes from "prop-types";
import { Badge, Card, Input, Select } from "@/shared/components";

const SCOPE_LABEL = { global: "Everyone", key: "API key", variant: "Variant", model: "Model", keyModel: "Key + model" };
const NO_KEY = "none";

/**
 * Shows which injections one request would receive, in the order they stack, without sending
 * anything. Useful for checking a new injection lands on the right model and key, and for spotting a
 * misspelled model name (no match means no injection).
 */
export default function StackPreview({ keys, modelNames }) {
  const [model, setModel] = useState("");
  const [keyId, setKeyId] = useState(NO_KEY);
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const qs = new URLSearchParams({ model: model.trim(), ...(keyId !== NO_KEY ? { keyId } : {}) });
        const res = await fetch(`/api/prompt-injection/preview?${qs}`, { cache: "no-store" });
        if (!res.ok) throw new Error("preview failed");
        const json = await res.json();
        if (!cancelled) { setData(json); setFailed(false); }
      } catch {
        if (!cancelled) setFailed(true);
      }
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [model, keyId]);

  const keyOptions = [{ value: NO_KEY, label: "No API key" }, ...keys.map((k) => ({ value: k.id, label: k.name }))];

  return (
    <Card padding="md" className="gap-3">
      <div className="flex items-start gap-3">
        <span className="material-symbols-outlined text-[22px] text-primary" aria-hidden="true">layers</span>
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-text-main">Stack preview</h2>
          <p className="text-sm text-text-muted">What one request would receive, in order. Nothing is sent to a model.</p>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Model or variant name" value={model} onChange={(e) => setModel(e.target.value)} placeholder="provider/model or combo name" list="pi-preview-models" />
        <Select label="API key" options={keyOptions} value={keyId} onChange={(e) => setKeyId(e.target.value)} />
      </div>
      <datalist id="pi-preview-models">
        {modelNames.map((name) => <option key={name} value={name} />)}
      </datalist>

      {failed && <p className="text-sm text-danger">Could not load the preview.</p>}
      {data && !failed && (
        <div className="flex flex-col gap-2" aria-live="polite">
          {data.layers.length === 0 ? (
            <p className="text-sm text-text-muted">This request would receive no injection.</p>
          ) : (
            <ol className="flex flex-col gap-1 text-sm">
              {data.layers.map((layer, i) => (
                <li key={`${layer.scope}:${layer.target}`} className="flex flex-wrap items-center gap-2">
                  <span className="w-5 text-text-muted">{i + 1}.</span>
                  <Badge size="sm" variant="primary">{SCOPE_LABEL[layer.scope]}</Badge>
                  <span className="font-semibold text-text-main">{layer.name || (layer.scope === "global" ? "Everyone" : layer.target)}</span>
                  <span className="text-text-muted">
                    {layer.mode === "chat"
                      ? `${layer.turns} scripted turn${layer.turns === 1 ? "" : "s"}`
                      : `${layer.chars.toLocaleString()} characters, ${layer.position === "prepend" ? "before" : "after"} the system prompt`}
                    {layer.model ? ` · serves ${layer.model}` : ""}
                    {layer.sampling ? ` · locks ${Object.entries(layer.sampling).map(([k, v]) => `${k} ${v}`).join(", ")}` : ""}
                  </span>
                </li>
              ))}
            </ol>
          )}
          {data.paused.length > 0 && (
            <p className="text-xs text-text-muted">
              Paused and left out: {data.paused.map((p) => `${SCOPE_LABEL[p.scope]}${p.name ? ` (${p.name})` : ""}`).join(", ")}.
            </p>
          )}
          {data.layers.length > 0 && (
            <p className="text-sm text-text-muted">
              Result: {data.result.systemBefore.toLocaleString()} characters added before the system prompt, {data.result.systemAfter.toLocaleString()} after it, and {data.result.turns} scripted turn{data.result.turns === 1 ? "" : "s"} before the real question.
            </p>
          )}
        </div>
      )}
    </Card>
  );
}
StackPreview.propTypes = { keys: PropTypes.array.isRequired, modelNames: PropTypes.array.isRequired };
