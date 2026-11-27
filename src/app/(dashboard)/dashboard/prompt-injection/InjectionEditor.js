"use client";

import { useEffect, useState } from "react";
import PropTypes from "prop-types";
import { Button, Input, Select, SegmentedControl, Toggle } from "@/shared/components";

export const MODE_OPTIONS = [
  { value: "single", label: "System prompt" },
  { value: "chat", label: "Chat script" },
];
export const POSITION_OPTIONS = [
  { value: "append", label: "After the existing system prompt" },
  { value: "prepend", label: "Before the existing system prompt" },
];
const MAX_TURNS = 50;

export const blankDraft = () => ({ mode: "single", content: "", turns: [{ role: "user", content: "" }, { role: "assistant", content: "" }], position: "append", enabled: true, name: "" });

export function draftFromEntry(entry) {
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
export function InjectionEditor({
  entry, saving, onSave, onDelete, targetLabel, templates = [], onSaveTemplate,
  top = null, hideName = false, libraryName = null, canSave = true, saveHint = "", removeLabel = "Remove", removeDisabled = false,
}) {
  const [draft, setDraft] = useState(() => draftFromEntry(entry));
  useEffect(() => { setDraft(draftFromEntry(entry)); }, [entry]);
  const set = (patch) => setDraft((d) => ({ ...d, ...patch }));
  const empty = draft.mode === "chat" ? !draft.turns.some((t) => t.content.trim()) : !draft.content.trim();
  const libraryTitle = (libraryName ?? draft.name).trim();

  return (
    <div className="flex flex-col gap-3">
      {top}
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

      {!hideName && <Input label="Name (optional)" value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Friendly persona" />}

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
        <Button icon="save" loading={saving} disabled={empty || !canSave} onClick={() => onSave(payloadFromDraft(draft))}>
          Save
        </Button>
        {entry && (
          <Button variant="danger" icon="delete" disabled={saving || removeDisabled} onClick={onDelete}>
            {removeLabel}
          </Button>
        )}
        {onSaveTemplate && (
          <Button variant="outline" icon="bookmark" disabled={saving || empty || !libraryTitle} onClick={() => onSaveTemplate(libraryTitle, payloadFromDraft(draft))}>
            Save to library
          </Button>
        )}
        {empty && <span className="text-xs text-text-muted">Add some text to save.</span>}
        {!empty && !canSave && saveHint && <span className="text-xs text-text-muted">{saveHint}</span>}
        {!empty && !libraryTitle && onSaveTemplate && <span className="text-xs text-text-muted">Give it a name to keep it in the library.</span>}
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
  top: PropTypes.node,
  hideName: PropTypes.bool,
  libraryName: PropTypes.string,
  canSave: PropTypes.bool,
  saveHint: PropTypes.string,
  removeLabel: PropTypes.string,
  removeDisabled: PropTypes.bool,
};
