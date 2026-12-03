"use client";

import { useState } from "react";
import PropTypes from "prop-types";
import { Badge, Button, Card } from "@/shared/components";

function snippet(entry) {
  if (entry.mode === "chat") return `${entry.turns.length} scripted turn${entry.turns.length === 1 ? "" : "s"}`;
  const text = entry.content.replace(/\s+/g, " ").trim();
  return text.length > 90 ? `${text.slice(0, 90)}…` : text;
}

/**
 * The prompt library: named prompts kept for reuse. A library entry is only stored. It is never sent
 * to a model until it is loaded into a target and saved there, which copies it.
 */
export default function LibraryPanel({ templates, onDelete }) {
  const [confirming, setConfirming] = useState("");
  return (
    <Card padding="md" className="gap-3">
      <div className="flex items-start gap-3">
        <span className="material-symbols-outlined text-[22px] text-primary" aria-hidden="true">library_books</span>
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-text-main">Library</h2>
          <p className="text-sm text-text-muted">
            Prompts you want to reuse. Give an injection a name and choose Save to library, then load it into any target from the editor. Loading copies it, so changing a library entry later does not change what is already saved.
          </p>
        </div>
      </div>
      {templates.length === 0 ? (
        <p className="text-sm text-text-muted">Nothing saved yet.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {templates.map((t) => (
            <li key={t.name} className="flex flex-wrap items-center gap-2 border-2 border-border bg-surface-2 px-3 py-2">
              <span className="font-semibold text-text-main">{t.name}</span>
              <Badge size="sm">{t.mode === "chat" ? "Chat script" : t.position === "prepend" ? "System, before" : "System, after"}</Badge>
              <span className="min-w-0 flex-[1_1_12rem] break-words text-sm text-text-muted">{snippet(t)}</span>
              {confirming === t.name ? (
                <span className="flex items-center gap-2">
                  <Button size="sm" variant="danger" onClick={() => { setConfirming(""); onDelete(t.name); }}>Delete {t.name}</Button>
                  <Button size="sm" variant="outline" onClick={() => setConfirming("")}>Keep</Button>
                </span>
              ) : (
                <Button size="sm" variant="outline" icon="delete" aria-label={`Delete ${t.name} from the library`} onClick={() => setConfirming(t.name)}>Delete</Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
LibraryPanel.propTypes = { templates: PropTypes.array.isRequired, onDelete: PropTypes.func.isRequired };
