"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import PropTypes from "prop-types";
import { Button, Input, Modal } from "@/shared/components";
import { translate } from "@/i18n/runtime";
import {
  IMPORT_PAGE_SIZE,
  filterImportModels,
  markExistingModels,
  normalizeImportModels,
  selectableIds,
  selectedForAdd,
  setSelection,
  summarizeImportList,
  toggleAllFiltered,
  windowItems,
} from "@/shared/utils/importModelsList";

// Client-side cap for the list fetch: the route bounds each upstream read, but
// without this the browser still waits on the route itself with no ceiling
// when the provider stalls.
const LIST_TIMEOUT_MS = 20000;

// Shared picker behind every "Import from /models" button. It fetches the
// provider's model list, lets the user search and tick rows, and hands the
// chosen ids to `onAdd`. Rows already added are shown as "Added" and cannot be
// ticked. Only IMPORT_PAGE_SIZE rows are rendered at a time, but search,
// select all and the counters always cover the whole filtered list.
export default function ImportModelsModal({
  isOpen,
  onClose,
  title = "Import from /models",
  connectionId,
  existingIds,
  transformId,
  onAdd,
}) {
  const [phase, setPhase] = useState("idle"); // idle | loading | ready | error
  const [loadError, setLoadError] = useState("");
  const [rawModels, setRawModels] = useState([]);
  const [query, setQuery] = useState("");
  const [hideAdded, setHideAdded] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [limit, setLimit] = useState(IMPORT_PAGE_SIZE);
  const [adding, setAdding] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [addError, setAddError] = useState("");
  const abortRef = useRef(null);
  const transformRef = useRef(transformId);
  transformRef.current = transformId;
  // The picker resets (query, ticked rows, list) only when it opens. The page
  // refetches its connections while the picker is open and may hand over a
  // different first active connection; that must not wipe the user's choices.
  const connectionIdRef = useRef(connectionId);
  connectionIdRef.current = connectionId;

  const loadList = useCallback(async () => {
    const connectionId = connectionIdRef.current;
    if (!connectionId) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, LIST_TIMEOUT_MS);
    setPhase("loading");
    setLoadError("");
    try {
      const res = await fetch(`/api/providers/${connectionId}/models`, { signal: controller.signal });
      let data = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }
      if (controller.signal.aborted && !timedOut) return;
      if (!res.ok) {
        setLoadError(data?.error || `${translate("Failed to fetch models")} (HTTP ${res.status})`);
        setPhase("error");
        return;
      }
      setRawModels(normalizeImportModels(data?.models, { transformId: transformRef.current }));
      setPhase("ready");
    } catch (err) {
      if (controller.signal.aborted && !timedOut) return;
      setLoadError(
        timedOut || err?.name === "AbortError"
          ? translate("Fetching the model list timed out after 20 seconds.")
          : (err?.message || translate("Failed to fetch models")),
      );
      setPhase("error");
    } finally {
      clearTimeout(timer);
    }
  }, []);

  // One load per opening. Every caller opens the picker from a button that
  // only exists once a connection is known, so no second effect is needed to
  // wait for one (it would fire a duplicate request on the first open).
  useEffect(() => {
    if (!isOpen) return undefined;
    setQuery("");
    setHideAdded(false);
    setSelected(new Set());
    setLimit(IMPORT_PAGE_SIZE);
    setAddError("");
    setProgress({ done: 0, total: 0 });
    loadList();
    return () => abortRef.current?.abort();
  }, [isOpen, loadList]);

  useEffect(() => {
    setLimit(IMPORT_PAGE_SIZE);
  }, [query, hideAdded]);

  const items = useMemo(() => markExistingModels(rawModels, existingIds), [rawModels, existingIds]);
  const filtered = useMemo(() => filterImportModels(items, query, { hideAdded }), [items, query, hideAdded]);
  const windowed = useMemo(() => windowItems(filtered, limit), [filtered, limit]);
  const counts = useMemo(() => summarizeImportList(items, filtered), [items, filtered]);
  const filteredSelectable = useMemo(() => selectableIds(filtered), [filtered]);
  const chosen = useMemo(() => selectedForAdd(items, selected), [items, selected]);
  const allFilteredTicked = filteredSelectable.length > 0 && filteredSelectable.every((id) => selected.has(id));

  const handleClose = () => {
    if (adding) return;
    onClose();
  };

  const handleAdd = async () => {
    if (adding || chosen.length === 0) return;
    setAdding(true);
    setAddError("");
    setProgress({ done: 0, total: chosen.length });
    try {
      const result = await onAdd(chosen, (done, total) => setProgress({ done, total }));
      const failed = Array.isArray(result?.failed) ? result.failed : [];
      if (failed.length > 0) {
        // Keep the picker open with only the failed rows ticked, so the user
        // can see what went wrong and retry. Added rows now show as "Added".
        setSelected(new Set(failed.map((entry) => entry.id)));
        const reason = failed.find((entry) => entry.error)?.error;
        setAddError(
          `${translate("Added")} ${chosen.length - failed.length}, ${translate("failed")} ${failed.length}${reason ? `: ${reason}` : ""}`,
        );
        return;
      }
      setSelected(new Set());
      onClose();
    } catch (err) {
      setAddError(err?.message || translate("Failed to add models"));
    } finally {
      setAdding(false);
    }
  };

  const footer = (
    <>
      <Button variant="ghost" size="md" onClick={handleClose} disabled={adding} className="min-h-11 flex-1 sm:flex-none">
        {translate("Cancel")}
      </Button>
      <Button
        size="md"
        icon={adding ? undefined : "add_circle"}
        loading={adding}
        onClick={handleAdd}
        disabled={chosen.length === 0 || adding || phase !== "ready"}
        className="min-h-11 flex-[2] sm:flex-none"
      >
        {adding
          ? `${translate("Adding")} ${progress.done}/${progress.total}`
          : `${translate("Add selected")} (${chosen.length})`}
      </Button>
    </>
  );

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title={translate(title)} size="xl" footer={footer}>
      <div className="flex min-w-0 flex-col gap-3">
        {phase === "loading" && (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-text-muted" role="status">
            <span className="material-symbols-outlined text-base" style={{ animation: "spin 1s linear infinite" }}>progress_activity</span>
            {translate("Fetching models...")}
          </div>
        )}

        {phase === "error" && (
          <div className="flex flex-col items-start gap-3 py-4" role="alert">
            <p className="min-w-0 max-w-full break-words text-sm text-red-600 dark:text-red-400 [overflow-wrap:anywhere]">{loadError}</p>
            <Button size="md" variant="secondary" icon="refresh" onClick={loadList} className="min-h-11">
              {translate("Retry")}
            </Button>
          </div>
        )}

        {phase === "ready" && (
          <>
            <div className="sticky top-0 z-10 -mx-4 flex flex-col gap-2 border-b border-border-subtle bg-surface px-4 pb-2 pt-1 sm:-mx-6 sm:px-6">
              <Input
                icon="search"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={translate("Search models")}
                aria-label={translate("Search models")}
              />
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <p className="min-w-0 text-xs text-text-muted" aria-live="polite">
                  {`${counts.total} ${translate("found")}`}
                  {counts.added > 0 ? ` · ${counts.added} ${translate("added")}` : ""}
                  {query.trim() || hideAdded ? ` · ${counts.matching} ${translate("shown")}` : ""}
                </p>
                <Button size="sm" variant="ghost" icon="refresh" onClick={loadList} className="min-h-9">
                  {translate("Refresh")}
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-text-main">
                  <input
                    type="checkbox"
                    className="h-5 w-5 shrink-0 accent-[var(--color-primary,#e54d5e)]"
                    checked={allFilteredTicked}
                    disabled={filteredSelectable.length === 0 || adding}
                    onChange={() => setSelected((prev) => toggleAllFiltered(prev, filtered))}
                  />
                  <span>{`${translate("Select all")} (${filteredSelectable.length})`}</span>
                </label>
                {counts.added > 0 && (
                  <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-text-muted">
                    <input
                      type="checkbox"
                      className="h-5 w-5 shrink-0 accent-[var(--color-primary,#e54d5e)]"
                      checked={hideAdded}
                      onChange={(e) => setHideAdded(e.target.checked)}
                    />
                    <span>{translate("Hide added")}</span>
                  </label>
                )}
              </div>
            </div>

            {counts.total === 0 && (
              <p className="py-8 text-center text-sm text-text-muted">{translate("No models returned from /models.")}</p>
            )}
            {counts.total > 0 && filtered.length === 0 && (
              <p className="py-8 text-center text-sm text-text-muted">{translate("No models match your search.")}</p>
            )}

            <ul className="flex min-w-0 flex-col gap-1.5">
              {windowed.visible.map((item) => (
                <li key={item.id} className="min-w-0">
                  <label
                    className={`flex min-h-11 min-w-0 items-center gap-3 rounded-lg border px-3 py-1.5 ${
                      item.added
                        ? "cursor-default border-border-subtle bg-surface-2/50 text-text-muted"
                        : selected.has(item.id)
                        ? "cursor-pointer border-primary/60 bg-primary/10 text-text-main"
                        : "cursor-pointer border-border-subtle text-text-main hover:bg-surface-2"
                    }`}
                  >
                    {item.added ? (
                      <span className="material-symbols-outlined h-5 w-5 shrink-0 text-[20px] leading-none text-green-500" aria-hidden="true">check</span>
                    ) : (
                      <input
                        type="checkbox"
                        className="h-5 w-5 shrink-0 accent-[var(--color-primary,#e54d5e)]"
                        checked={selected.has(item.id)}
                        disabled={adding}
                        onChange={(e) => setSelected((prev) => setSelection(prev, [item.id], e.target.checked))}
                      />
                    )}
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="min-w-0 break-all font-mono text-xs">{item.id}</span>
                      {item.name && <span className="min-w-0 break-words text-[11px] italic text-text-muted">{item.name}</span>}
                    </span>
                    {item.added && (
                      <span className="shrink-0 rounded bg-green-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-green-700 dark:text-green-400">
                        {translate("Added")}
                      </span>
                    )}
                  </label>
                </li>
              ))}
            </ul>

            {windowed.remaining > 0 && (
              <Button
                variant="secondary"
                size="md"
                fullWidth
                icon="expand_more"
                onClick={() => setLimit((value) => value + IMPORT_PAGE_SIZE)}
                className="min-h-11"
              >
                {`${translate("Show more")} (${windowed.remaining} ${translate("remaining")})`}
              </Button>
            )}
          </>
        )}

        {addError && (
          <p className="min-w-0 break-words text-sm text-red-600 dark:text-red-400 [overflow-wrap:anywhere]" role="alert">{addError}</p>
        )}
      </div>
    </Modal>
  );
}

ImportModelsModal.propTypes = {
  isOpen: PropTypes.bool.isRequired,
  onClose: PropTypes.func.isRequired,
  title: PropTypes.string,
  connectionId: PropTypes.string,
  existingIds: PropTypes.oneOfType([PropTypes.instanceOf(Set), PropTypes.arrayOf(PropTypes.string)]),
  transformId: PropTypes.func,
  onAdd: PropTypes.func.isRequired,
};
