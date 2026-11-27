"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import PropTypes from "prop-types";
import { Badge, Button, Card, Input, Select, SegmentedControl, Toggle } from "@/shared/components";
import { useNotificationStore } from "@/store/notificationStore";
import TransferPanel from "./TransferPanel";
import LibraryPanel from "./LibraryPanel";
import StackPreview from "./StackPreview";

const MODE_OPTIONS = [
  { value: "single", label: "System prompt" },
  { value: "chat", label: "Chat script" },
];
const POSITION_OPTIONS = [
  { value: "append", label: "After the existing system prompt" },
  { value: "prepend", label: "Before the existing system prompt" },
];
const MAX_TURNS = 50;

const blankDraft = () => ({ mode: "single", content: "", turns: [{ role: "user", content: "" }, { role: "assistant", content: "" }], position: "append", enabled: true, name: "" });

function draftFromEntry(entry) {
  if (!entry) return blankDraft();
  return {
    mode: entry.mode === "chat" ? "chat" : "single",
    content: entry.content || "",
    turns: entry.turns?.length ? entry.turns.map((t) => ({ ...t })) : blankDraft().turns,
    position: entry.position === "prepend" ? "prepend" : "append",
    enabled: entry.enabled !== false,
    name: entry.name || "",
  };
}

/** What gets sent: only the fields of the chosen mode, with blank turns removed. */
export function payloadFromDraft(draft) {
  const base = { mode: draft.mode, position: draft.position, enabled: draft.enabled, name: draft.name.trim() || undefined };
  if (draft.mode === "chat") return { ...base, turns: draft.turns.filter((t) => t.content.trim()) };
  return { ...base, content: draft.content };
}

function describe(entry) {
  if (!entry) return null;
  if (entry.mode === "chat") return `${entry.turns.length} scripted turn${entry.turns.length === 1 ? "" : "s"}`;
  const text = entry.content.replace(/\s+/g, " ").trim();
  return text.length > 90 ? `${text.slice(0, 90)}…` : text;
}

function TurnsEditor({ turns, onChange }) {
  const setTurn = (i, patch) => onChange(turns.map((t, idx) => (idx === i ? { ...t, ...patch } : t)));
  return (
    <div className="flex flex-col gap-2">
      {turns.map((turn, i) => (
        <div key={i} className="flex items-start gap-2">
          <select
            aria-label={`Turn ${i + 1} speaker`}
            value={turn.role}
            onChange={(e) => setTurn(i, { role: e.target.value })}
            className="w-32 shrink-0 rounded-[var(--r-control)] border-2 border-text-main bg-surface px-2 py-2 text-sm text-text-main"
          >
            <option value="user">User</option>
            <option value="assistant">Assistant</option>
          </select>
          <textarea
            aria-label={`Turn ${i + 1} text`}
            value={turn.content}
            onChange={(e) => setTurn(i, { content: e.target.value })}
            rows={2}
            placeholder={turn.role === "user" ? "What the user said" : "What the assistant answered"}
            className="min-w-0 flex-1 rounded-[var(--r-control)] border-2 border-text-main bg-surface px-3 py-2 text-sm text-text-main"
          />
          <button
            type="button"
            aria-label={`Remove turn ${i + 1}`}
            onClick={() => onChange(turns.filter((_, idx) => idx !== i))}
            className="mt-1 shrink-0 text-text-muted hover:text-danger"
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">delete</span>
          </button>
        </div>
      ))}
      {turns.length < MAX_TURNS && (
        <Button
          variant="outline"
          size="sm"
          icon="add"
          onClick={() => onChange([...turns, { role: turns.at(-1)?.role === "user" ? "assistant" : "user", content: "" }])}
        >
          Add turn
        </Button>
      )}
    </div>
  );
}
TurnsEditor.propTypes = { turns: PropTypes.array.isRequired, onChange: PropTypes.func.isRequired };

/** One editor for one target. The same component serves global, per key and per model. */
function InjectionEditor({ entry, saving, onSave, onDelete, targetLabel, templates = [], onSaveTemplate }) {
  const [draft, setDraft] = useState(() => draftFromEntry(entry));
  useEffect(() => { setDraft(draftFromEntry(entry)); }, [entry]);
  const set = (patch) => setDraft((d) => ({ ...d, ...patch }));
  const empty = draft.mode === "chat" ? !draft.turns.some((t) => t.content.trim()) : !draft.content.trim();

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl options={MODE_OPTIONS} value={draft.mode} onChange={(mode) => set({ mode })} size="sm" />
        <Toggle checked={draft.enabled} onChange={(enabled) => set({ enabled })} label={draft.enabled ? "Enabled" : "Paused"} />
      </div>

      {draft.mode === "single" ? (
        <>
          <textarea
            aria-label={`System prompt for ${targetLabel}`}
            value={draft.content}
            onChange={(e) => set({ content: e.target.value })}
            rows={6}
            placeholder="Instructions added to the system prompt of every matching request"
            className="w-full rounded-[var(--r-control)] border-2 border-text-main bg-surface px-3 py-2 text-sm text-text-main"
          />
          <Select label="Placement" options={POSITION_OPTIONS} value={draft.position} onChange={(e) => set({ position: e.target.value })} />
        </>
      ) : (
        <>
          <p className="text-xs text-text-muted">
            The turns are inserted after the system prompt as earlier conversation, so the model reads them as something that already happened.
          </p>
          <TurnsEditor turns={draft.turns} onChange={(turns) => set({ turns })} />
        </>
      )}

      <Input label="Name (optional)" value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Friendly persona" />

      {templates.length > 0 && (
        <Select
          label="Load from library"
          options={templates.map((t) => ({ value: t.name, label: t.name }))}
          placeholder="Choose a saved prompt"
          value=""
          onChange={(e) => {
            const picked = templates.find((t) => t.name === e.target.value);
            if (picked) setDraft(draftFromEntry({ ...picked, enabled: draft.enabled }));
          }}
        />
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button icon="save" loading={saving} disabled={empty} onClick={() => onSave(payloadFromDraft(draft))}>
          Save
        </Button>
        {entry && (
          <Button variant="danger" icon="delete" disabled={saving} onClick={onDelete}>
            Remove
          </Button>
        )}
        {onSaveTemplate && (
          <Button variant="outline" icon="bookmark" disabled={saving || empty || !draft.name.trim()} onClick={() => onSaveTemplate(draft.name.trim(), payloadFromDraft(draft))}>
            Save to library
          </Button>
        )}
        {empty && <span className="text-xs text-text-muted">Add some text to save.</span>}
        {!empty && !draft.name.trim() && onSaveTemplate && <span className="text-xs text-text-muted">Give it a name to keep it in the library.</span>}
      </div>
    </div>
  );
}
InjectionEditor.propTypes = {
  entry: PropTypes.object,
  saving: PropTypes.bool,
  onSave: PropTypes.func.isRequired,
  onDelete: PropTypes.func.isRequired,
  targetLabel: PropTypes.string.isRequired,
  templates: PropTypes.array,
  onSaveTemplate: PropTypes.func,
};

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
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState("");
  const [keyId, setKeyId] = useState("");
  const [modelName, setModelName] = useState("");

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
      setKeyId((current) => current || data.keys?.[0]?.id || "");
    } catch {
      setLoadError("Could not load Prompt Injection.");
    }
  }, []);
  useEffect(() => { load(); }, [load]);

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
  const cleanModel = modelName.trim();

  if (loadError) return <Card padding="md" className="m-4 text-sm text-danger sm:m-6">{loadError}</Card>;
  if (!config) return <Card padding="md" className="m-4 text-sm text-text-muted sm:m-6">Loading…</Card>;

  return (
    <div className="flex min-w-0 flex-col gap-4 p-4 sm:p-6">
      <Card padding="sm" className="border-warning">
        <div className="flex items-start gap-3">
          <span className="material-symbols-outlined text-[20px] text-warning" aria-hidden="true">info</span>
          <p className="text-sm leading-6 text-text-muted">
            An injection changes what is sent to the model for <span className="font-semibold text-text-main">every matching request</span>, including requests
            made by other people with their own keys. A request receives at most three injections, in this order: global, then its API key, then its model.
            Only administrators can edit them.
          </p>
        </div>
      </Card>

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

      <Section icon="smart_toy" title="One model" description="Added when the request names this model, exactly as the client wrote it (for example kr/claude-sonnet-4.5 or a combo name).">
        <Input label="Model name" value={modelName} onChange={(e) => setModelName(e.target.value)} placeholder="provider/model or combo name" />
        {modelNames.length > 0 && (
          <div className="flex flex-wrap gap-2" aria-label="Models that have an injection">
            {modelNames.map((name) => (
              <button key={name} type="button" onClick={() => setModelName(name)} className="rounded-full">
                <Badge variant={name === cleanModel ? "primary" : "default"} size="sm">{name}</Badge>
              </button>
            ))}
          </div>
        )}
        {cleanModel ? (
          <InjectionEditor
            key={cleanModel}
            targetLabel={cleanModel}
            templates={templates}
            onSaveTemplate={saveTemplate}
            entry={config.byModel?.[cleanModel]}
            saving={saving === `model:${cleanModel}`}
            onSave={(payload) => save("model", cleanModel, payload)}
            onDelete={() => remove("model", cleanModel)}
          />
        ) : (
          <p className="text-sm text-text-muted">Type a model name, or pick one that already has an injection.</p>
        )}
      </Section>

      {(config.global || Object.keys(config.byKey || {}).length > 0 || modelNames.length > 0) && (
        <Card padding="md" className="gap-2">
          <h2 className="text-base font-semibold text-text-main">Active injections</h2>
          <ul className="flex flex-col gap-1 text-sm text-text-muted">
            {config.global && <li><span className="font-semibold text-text-main">Everyone</span> · {describe(config.global)}{config.global.enabled === false ? " (paused)" : ""}</li>}
            {Object.entries(config.byKey || {}).map(([id, e]) => (
              <li key={id}><span className="font-semibold text-text-main">{keys.find((k) => k.id === id)?.name || "Unknown key"}</span> · {describe(e)}{e.enabled === false ? " (paused)" : ""}</li>
            ))}
            {modelNames.map((name) => (
              <li key={name}><span className="font-semibold text-text-main">{name}</span> · {describe(config.byModel[name])}{config.byModel[name].enabled === false ? " (paused)" : ""}</li>
            ))}
          </ul>
        </Card>
      )}

      <StackPreview keys={keys} modelNames={modelNames} />
      <LibraryPanel templates={templates} onDelete={removeTemplate} />
      <TransferPanel onImported={load} />
    </div>
  );
}
