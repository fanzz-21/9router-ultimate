"use client";

import { useRef, useState } from "react";
import PropTypes from "prop-types";
import { Badge, Button, Card, Select } from "@/shared/components";
import { useNotificationStore } from "@/store/notificationStore";

const MAX_FILE_BYTES = 5_000_000;
const MAX_ROWS_SHOWN = 100;
const ACTION_BADGE = { new: "success", overwrite: "warning", skip: "default" };
const ACTION_LABEL = { new: "New", overwrite: "Overwrite", skip: "Skip" };
const POLICY_OPTIONS = [
  { value: "skip", label: "Keep what is already here" },
  { value: "overwrite", label: "Replace it with the file's version" },
];

/**
 * Backup: download every injection and the library as one JSON file, or load such a file back.
 * Loading is a preview first. The server works out what would happen to each entry and nothing is
 * written until the admin confirms. The preview lists targets and actions, never prompt text.
 */
export default function TransferPanel({ onImported }) {
  const notify = useNotificationStore();
  const fileRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(null); // { data, fileName, onConflict, plan, summary }

  const post = async (body) => {
    const res = await fetch("/api/prompt-injection/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    return { ok: res.ok, json };
  };

  const download = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/prompt-injection/export", { cache: "no-store" });
      if (!res.ok) throw new Error("export failed");
      const blob = await res.blob();
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      const stamp = new Date().toISOString().slice(0, 10);
      link.download = `prompt-injections-${stamp}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      notify.success("Exported");
    } catch {
      notify.error("Could not export.");
    } finally {
      setBusy(false);
    }
  };

  const preview = async (data, fileName, onConflict) => {
    setBusy(true);
    try {
      const { ok, json } = await post({ data, onConflict });
      if (!ok) { notify.error(json.error || "Could not read that file."); setPending(null); return; }
      setPending({ data, fileName, onConflict, plan: json.plan, summary: json.summary });
    } finally {
      setBusy(false);
    }
  };

  const onPick = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) { notify.error("That file is too large."); return; }
    let data;
    try { data = JSON.parse(await file.text()); } catch { notify.error("That is not a valid JSON file."); return; }
    await preview(data, file.name, "skip");
  };

  const apply = async () => {
    if (!pending) return;
    setBusy(true);
    try {
      const { ok, json } = await post({ data: pending.data, onConflict: pending.onConflict, apply: true });
      if (!ok) { notify.error(json.error || "Could not import."); return; }
      const s = json.summary;
      notify.success(`Imported: ${s.new} new, ${s.overwrite} replaced, ${s.skip} skipped`);
      setPending(null);
      onImported?.();
    } finally {
      setBusy(false);
    }
  };

  const changes = pending ? pending.summary.new + pending.summary.overwrite : 0;

  return (
    <Card padding="md" className="gap-3">
      <div className="flex items-start gap-3">
        <span className="material-symbols-outlined text-[22px] text-primary" aria-hidden="true">file_download</span>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold text-text-main">Backup</h2>
          <p className="text-sm text-text-muted">
            Download every injection and the library as one file, or load a file back. API keys are written by name, never with their secret.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" icon="file_download" loading={busy && !pending} onClick={download}>Export</Button>
        <Button variant="outline" icon="file_upload" disabled={busy} onClick={() => fileRef.current?.click()}>Import</Button>
        <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" aria-label="Import file" onChange={onPick} />
      </div>

      {pending && (
        <div className="flex flex-col gap-3 border-t-2 border-border pt-3" role="region" aria-label="Import preview">
          <p className="text-sm text-text-main">
            <span className="font-semibold">{pending.fileName}</span>
            {": "}
            {pending.summary.new} new, {pending.summary.overwrite} to replace, {pending.summary.skip} skipped.
            {" "}Nothing has changed yet.
          </p>
          <Select
            label="When something already exists"
            options={POLICY_OPTIONS}
            value={pending.onConflict}
            onChange={(e) => preview(pending.data, pending.fileName, e.target.value)}
            disabled={busy}
          />
          <ul className="flex max-h-72 flex-col gap-1 overflow-auto text-sm" aria-label="What would happen">
            {pending.plan.slice(0, MAX_ROWS_SHOWN).map((row, i) => (
              <li key={`${row.scope}:${row.target}:${i}`} className="flex flex-wrap items-center gap-2">
                <Badge variant={ACTION_BADGE[row.action]} size="sm">{ACTION_LABEL[row.action]}</Badge>
                <span className="min-w-0 break-words text-text-main">{row.label}</span>
                {row.reason && <span className="text-xs text-text-muted">{row.reason}</span>}
              </li>
            ))}
            {pending.plan.length > MAX_ROWS_SHOWN && (
              <li className="text-xs text-text-muted">and {pending.plan.length - MAX_ROWS_SHOWN} more</li>
            )}
          </ul>
          <div className="flex flex-wrap items-center gap-2">
            <Button icon="file_upload" loading={busy} disabled={changes === 0} onClick={apply}>
              {changes === 0 ? "Nothing to import" : `Import ${changes}`}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setPending(null)}>Cancel</Button>
          </div>
        </div>
      )}
    </Card>
  );
}
TransferPanel.propTypes = { onImported: PropTypes.func };
