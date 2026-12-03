"use client";

import { useState } from "react";
import PropTypes from "prop-types";
import { Badge, Button, Card, Input, ModelSelectModal } from "@/shared/components";
import { cleanBackingModel, cleanVariantName, isReservedVariantName } from "@/lib/promptInjection/normalize";
import { InjectionEditor } from "./InjectionEditor";

const SAMPLING_FIELDS = [
  { key: "temperature", label: "temperature (0 to 2)", step: "0.1", min: "0", max: "2" },
  { key: "top_p", label: "top_p (0 to 1)", step: "0.05", min: "0", max: "1" },
  { key: "max_tokens", label: "max_tokens", step: "1", min: "1" },
];

const samplingToStrings = (s) => ({ temperature: s?.temperature ?? "", top_p: s?.top_p ?? "", max_tokens: s?.max_tokens ?? "" });

function nameMessage(name) {
  const typed = name.trim();
  if (!typed) return "";
  if (typed.includes("/")) return 'A variant name is a custom name, so it cannot contain "/".';
  if (isReservedVariantName(typed)) return `"${typed}" is reserved. Pick another name.`;
  if (!cleanVariantName(typed)) return "Use letters, numbers, dot, dash or underscore, up to 64 characters, starting with a letter or number.";
  return "";
}

function describeSampling(s) {
  if (!s) return "";
  return [s.temperature !== undefined && `temperature ${s.temperature}`, s.top_p !== undefined && `top_p ${s.top_p}`, s.max_tokens !== undefined && `max_tokens ${s.max_tokens}`].filter(Boolean).join(" · ");
}

/** The create and edit form. The prompt itself is the shared editor; this adds the name, the model and the locked sampling. */
function VariantForm({ initial, saving, onSave, onCancel, onDelete, templates, onSaveTemplate, activeProviders, modelAliases }) {
  const [name, setName] = useState(initial?.name || "");
  const [model, setModel] = useState(initial?.model || "");
  const [sampling, setSampling] = useState(() => samplingToStrings(initial?.sampling));
  const [pickerOpen, setPickerOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const nameProblem = nameMessage(name);
  const modelOk = !!cleanBackingModel(model);
  const modelProblem = model.trim() && !modelOk ? "Pick a provider/model, for example kr/claude-sonnet-4.5." : "";
  const canSave = !nameProblem && !!cleanVariantName(name) && modelOk;

  const top = (
    <div className="flex flex-col gap-3">
      <Input
        label="Variant name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="e.g. friendly-claude"
        error={nameProblem || undefined}
        hint={nameProblem ? undefined : "Clients type this as the model name. Calling the model itself leaves the prompt out."}
      />
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-[1_1_12rem]">
            <Input label="Model it serves" value={model} onChange={(e) => setModel(e.target.value)} placeholder="provider/model" error={modelProblem || undefined} />
          </div>
          <Button variant="outline" icon="search" onClick={() => setPickerOpen(true)}>Select</Button>
        </div>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-medium text-text-main">Locked sampling (optional)</legend>
        <p className="text-xs text-text-muted">A value set here replaces whatever the client sends. Leave a field blank to keep the client's own choice.</p>
        <div className="grid gap-3 sm:grid-cols-3">
          {SAMPLING_FIELDS.map((f) => (
            <Input
              key={f.key}
              label={f.label}
              type="number"
              step={f.step}
              min={f.min}
              max={f.max}
              value={sampling[f.key]}
              onChange={(e) => setSampling((s) => ({ ...s, [f.key]: e.target.value }))}
              placeholder="client's choice"
            />
          ))}
        </div>
      </fieldset>
      {pickerOpen && (
        <ModelSelectModal
          isOpen
          onClose={() => setPickerOpen(false)}
          onSelect={(picked) => {
            if (!picked?.value || picked.isPlaceholder) return;
            setModel(picked.value);
            setPickerOpen(false);
          }}
          activeProviders={activeProviders}
          modelAliases={modelAliases}
          selectedModel={model}
          title="Pick the model this variant serves"
        />
      )}
    </div>
  );

  return (
    <div className="flex flex-col gap-3 border-2 border-border bg-surface-2 p-3" role="group" aria-label={initial ? `Edit variant ${initial.name}` : "New variant"}>
      <InjectionEditor
        key={initial?.name || "new"}
        entry={initial}
        saving={saving}
        targetLabel={name.trim() || "this variant"}
        templates={templates}
        onSaveTemplate={onSaveTemplate}
        top={top}
        hideName
        libraryName={name}
        canSave={canSave}
        saveHint="Give it a valid name and pick a model to save."
        removeLabel="Delete variant"
        removeDisabled={!initial}
        onDelete={() => setConfirmDelete(true)}
        onSave={(payload) => onSave({ ...payload, name: name.trim(), previousName: initial && initial.name !== name.trim() ? initial.name : undefined, model: model.trim(), sampling })}
      />
      {confirmDelete && initial && (
        <div className="flex flex-wrap items-center gap-2 border-2 border-danger bg-surface px-3 py-2" role="alertdialog" aria-label="Confirm delete">
          <span className="text-sm text-text-main">Delete "{initial.name}"? Clients can no longer call this name, and an API key that listed only this name is left with no models.</span>
          <Button size="sm" variant="danger" onClick={() => { setConfirmDelete(false); onDelete?.(initial); }}>Delete {initial.name}</Button>
          <Button size="sm" variant="outline" onClick={() => setConfirmDelete(false)}>Keep</Button>
        </div>
      )}
      <div>
        <Button variant="outline" onClick={onCancel} disabled={saving}>Close</Button>
      </div>
    </div>
  );
}
VariantForm.propTypes = {
  initial: PropTypes.object,
  saving: PropTypes.bool,
  onSave: PropTypes.func.isRequired,
  onCancel: PropTypes.func.isRequired,
  onDelete: PropTypes.func,
  templates: PropTypes.array,
  onSaveTemplate: PropTypes.func,
  activeProviders: PropTypes.array,
  modelAliases: PropTypes.object,
};

function VariantCard({ variant, uses, days, onEdit, onDelete, onCopy, copied }) {
  const [confirming, setConfirming] = useState(false);
  const position = variant.mode === "chat" ? "Chat script" : variant.position === "prepend" ? "System, before" : "System, after";
  const sampling = describeSampling(variant.sampling);
  return (
    <li className="flex flex-col gap-2 border-2 border-border bg-surface-2 px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-sm font-semibold text-text-main">{variant.name}</span>
        <Badge size="sm" variant="primary">{variant.model}</Badge>
        <Badge size="sm">{position}</Badge>
        {variant.enabled === false && <Badge size="sm" variant="warning">Paused</Badge>}
        {!variant.routable && <Badge size="sm" variant="error">Name not callable</Badge>}
        <span className="ml-auto text-xs text-text-muted">{uses === 0 ? `Not used in ${days} days` : `Used ${uses.toLocaleString()} time${uses === 1 ? "" : "s"} in ${days} days`}</span>
      </div>
      {sampling && <p className="text-xs text-text-muted">Locked: {sampling}</p>}
      {!variant.routable && <p className="text-xs text-danger">Its Model Studio entry was removed, so clients cannot call this name. Save the variant again to restore it.</p>}
      {variant.enabled === false && <p className="text-xs text-text-muted">Paused: the name still serves the model, but adds no prompt and locks no sampling.</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" icon="content_copy" onClick={() => onCopy(variant.name)}>{copied ? "Copied" : "Copy name"}</Button>
        <Button size="sm" variant="outline" icon="edit" onClick={onEdit}>Edit</Button>
        {confirming ? (
          <span className="flex items-center gap-2">
            <Button size="sm" variant="danger" onClick={() => { setConfirming(false); onDelete(variant); }}>Delete {variant.name}</Button>
            <Button size="sm" variant="outline" onClick={() => setConfirming(false)}>Keep</Button>
          </span>
        ) : (
          <Button size="sm" variant="outline" icon="delete" aria-label={`Delete variant ${variant.name}`} onClick={() => setConfirming(true)}>Delete</Button>
        )}
      </div>
    </li>
  );
}
VariantCard.propTypes = {
  variant: PropTypes.object.isRequired,
  uses: PropTypes.number.isRequired,
  days: PropTypes.number.isRequired,
  onEdit: PropTypes.func.isRequired,
  onDelete: PropTypes.func.isRequired,
  onCopy: PropTypes.func.isRequired,
  copied: PropTypes.bool,
};

/**
 * Variants: save a prompt on one model under a name of your own. Calling that name serves the model with the
 * prompt; calling the model itself serves it without. Several variants may sit on the same model.
 */
export default function VariantPanel({ variants, stats, templates, savingName, activeProviders, modelAliases, onSave, onDelete, onSaveTemplate }) {
  const [editing, setEditing] = useState(null); // null | "__new" | variant name
  const [copiedName, setCopiedName] = useState("");
  const days = stats?.days || 14;

  const copy = async (name) => {
    try { await navigator.clipboard.writeText(name); } catch { /* the name is still on screen */ }
    setCopiedName(name);
    setTimeout(() => setCopiedName((n) => (n === name ? "" : n)), 1800);
  };

  const save = async (payload) => {
    const ok = await onSave(payload);
    if (ok) setEditing(null);
  };
  const remove = async (variant) => {
    const ok = await onDelete(variant);
    if (ok) setEditing(null);
  };

  return (
    <Card padding="md" className="gap-4">
      <div className="flex flex-wrap items-start gap-3">
        <span className="material-symbols-outlined text-[22px] text-primary" aria-hidden="true">smart_toy</span>
        <div className="min-w-0 flex-[1_1_14rem]">
          <h2 className="text-base font-semibold text-text-main">Variants</h2>
          <p className="text-sm text-text-muted">
            Save a prompt on one model under a name of your own. Clients call the variant to get the model with your prompt; calling the model itself adds nothing. You can keep several variants on the same model.
          </p>
        </div>
        {editing !== "__new" && <Button icon="add" onClick={() => setEditing("__new")}>New variant</Button>}
      </div>

      {editing === "__new" && (
        <VariantForm
          saving={savingName === "__new"}
          onSave={save}
          onCancel={() => setEditing(null)}
          templates={templates}
          onSaveTemplate={onSaveTemplate}
          activeProviders={activeProviders}
          modelAliases={modelAliases}
        />
      )}

      {variants.length === 0 && editing !== "__new" ? (
        <p className="text-sm text-text-muted">No variants yet. Create one to save a prompt on a model.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {variants.map((v) => (editing === v.name ? (
            <li key={v.name} className="list-none">
              <VariantForm
                initial={v}
                saving={savingName === v.name}
                onSave={save}
                onCancel={() => setEditing(null)}
                onDelete={remove}
                templates={templates}
                onSaveTemplate={onSaveTemplate}
                activeProviders={activeProviders}
                modelAliases={modelAliases}
              />
            </li>
          ) : (
            <VariantCard
              key={v.name}
              variant={v}
              uses={stats?.totals?.byTarget?.[`variant:${v.name}`] || 0}
              days={days}
              copied={copiedName === v.name}
              onCopy={copy}
              onEdit={() => setEditing(v.name)}
              onDelete={remove}
            />
          )))}
        </ul>
      )}
    </Card>
  );
}
VariantPanel.propTypes = {
  variants: PropTypes.array.isRequired,
  stats: PropTypes.object,
  templates: PropTypes.array,
  savingName: PropTypes.string,
  activeProviders: PropTypes.array,
  modelAliases: PropTypes.object,
  onSave: PropTypes.func.isRequired,
  onDelete: PropTypes.func.isRequired,
  onSaveTemplate: PropTypes.func,
};
