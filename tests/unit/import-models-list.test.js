import { describe, it, expect } from "vitest";
import {
  IMPORT_PAGE_SIZE,
  isQoderProviderId,
  filterImportModels,
  markExistingModels,
  normalizeImportModels,
  selectableIds,
  selectedForAdd,
  setSelection,
  stripQoderPrefix,
  summarizeImportList,
  toggleAllFiltered,
  windowItems,
} from "../../src/shared/utils/importModelsList.js";

const make = (count, prefix = "model") => Array.from({ length: count }, (_, i) => ({ id: `${prefix}-${String(i).padStart(3, "0")}` }));

describe("normalizeImportModels", () => {
  it("uses id, then name, then model and skips empty entries", () => {
    const out = normalizeImportModels([{ id: "a" }, { name: "b" }, { model: "c" }, {}, null, 7, { id: "  " }]);
    expect(out.map((m) => m.id)).toEqual(["a", "b", "c"]);
  });

  it("accepts bare strings and dedupes keeping the first", () => {
    const out = normalizeImportModels(["x", { id: "x", name: "Other" }, "y", "x"]);
    expect(out.map((m) => m.id)).toEqual(["x", "y"]);
  });

  it("keeps a display name only when it differs from the id", () => {
    const out = normalizeImportModels([{ id: "gpt", name: "GPT" }, { id: "same", name: "same" }]);
    expect(out[0].name).toBe("GPT");
    expect(out[1].name).toBe("");
  });

  it("strips the qoder prefix and dedupes after stripping", () => {
    const out = normalizeImportModels([{ id: "qoder/auto" }, { id: "qoder-cn/auto" }, { id: "auto" }, { id: "qoder/lite" }], { transformId: stripQoderPrefix });
    expect(out.map((m) => m.id)).toEqual(["auto", "lite"]);
  });

  it("strips the current qdcn prefix and the legacy qoder-cn prefix to the same ids", () => {
    const out = normalizeImportModels([{ id: "qdcn/auto" }, { id: "qoder-cn/auto" }, { id: "qdcn/ultimate" }, { id: "qoder-cn/ultimate" }], { transformId: stripQoderPrefix });
    expect(out.map((m) => m.id)).toEqual(["auto", "ultimate"]);
  });

  it("does not strip a prefix that only looks similar", () => {
    expect(stripQoderPrefix("qdcnx/auto")).toBe("qdcnx/auto");
    expect(stripQoderPrefix("myqoder/auto")).toBe("myqoder/auto");
  });

  it("shows the Qoder import for qoder, qdcn and the legacy qoder-cn page id only", () => {
    for (const id of ["qoder", "qdcn", "qoder-cn"]) expect(isQoderProviderId(id), id).toBe(true);
    for (const id of ["cline", "clinepass", "qoder-intl", "", undefined]) expect(isQoderProviderId(id), String(id)).toBe(false);
  });

  it("returns an empty list for non-arrays", () => {
    expect(normalizeImportModels(undefined)).toEqual([]);
    expect(normalizeImportModels({})).toEqual([]);
    expect(normalizeImportModels([])).toEqual([]);
  });
});

describe("markExistingModels and filterImportModels", () => {
  const items = markExistingModels(normalizeImportModels([{ id: "gpt-4o" }, { id: "gpt-4o-mini" }, { id: "llama-3.1-70b", name: "Llama Big" }]), new Set(["gpt-4o"]));

  it("marks rows that already exist, from a Set or an array", () => {
    expect(items.map((i) => i.added)).toEqual([true, false, false]);
    expect(markExistingModels([{ id: "q" }], ["q"])[0].added).toBe(true);
  });

  it("searches id and name, case insensitive, all terms must match", () => {
    expect(filterImportModels(items, "GPT").map((i) => i.id)).toEqual(["gpt-4o", "gpt-4o-mini"]);
    expect(filterImportModels(items, "llama big").map((i) => i.id)).toEqual(["llama-3.1-70b"]);
    expect(filterImportModels(items, "gpt mini").map((i) => i.id)).toEqual(["gpt-4o-mini"]);
    expect(filterImportModels(items, "nothing")).toEqual([]);
    expect(filterImportModels(items, "   ")).toHaveLength(3);
  });

  it("can hide rows that are already added", () => {
    expect(filterImportModels(items, "", { hideAdded: true }).map((i) => i.id)).toEqual(["gpt-4o-mini", "llama-3.1-70b"]);
  });
});

describe("selection", () => {
  const items = markExistingModels(make(250), ["model-000"]);

  it("added rows are never selectable", () => {
    expect(selectableIds(items)).toHaveLength(249);
    expect(setSelection(new Set(), ["model-000", "model-001"], true, selectableIds(items))).toEqual(new Set(["model-001"]));
  });

  it("select all covers every filtered row, not just the rendered window", () => {
    const filtered = filterImportModels(items, "model-");
    const { visible } = windowItems(filtered, IMPORT_PAGE_SIZE);
    expect(visible).toHaveLength(100);
    const next = toggleAllFiltered(new Set(), filtered);
    expect(next.size).toBe(249);
    expect(next.has("model-249")).toBe(true);
  });

  it("select all acts on the filtered set only and leaves other ticks alone", () => {
    const base = new Set(["model-200"]);
    const filtered = filterImportModels(items, "model-00");
    const next = toggleAllFiltered(base, filtered);
    expect(next.has("model-200")).toBe(true);
    expect(next.has("model-005")).toBe(true);
    expect(next.has("model-100")).toBe(false);
    expect(next.size).toBe(1 + 9); // model-001..model-009 (model-000 is added)
  });

  it("a second toggle clears the filtered rows", () => {
    const filtered = filterImportModels(items, "model-00");
    const once = toggleAllFiltered(new Set(["model-200"]), filtered);
    const twice = toggleAllFiltered(once, filtered);
    expect([...twice]).toEqual(["model-200"]);
  });

  it("selectedForAdd keeps list order and drops ids that vanished or got added", () => {
    const picked = new Set(["model-010", "model-002", "ghost", "model-000"]);
    expect(selectedForAdd(items, picked)).toEqual(["model-002", "model-010"]);
  });
});

describe("windowItems and summary", () => {
  it("slices the first page and reports the remaining count", () => {
    const list = make(560);
    const win = windowItems(list, IMPORT_PAGE_SIZE);
    expect(win.visible).toHaveLength(100);
    expect(win.remaining).toBe(460);
    expect(win.total).toBe(560);
    expect(windowItems(list, 200).remaining).toBe(360);
    expect(windowItems(list, 1000)).toMatchObject({ shown: 560, remaining: 0 });
  });

  it("handles empty lists", () => {
    expect(windowItems([], 100)).toMatchObject({ shown: 0, remaining: 0, total: 0 });
    expect(windowItems(undefined, 100).total).toBe(0);
    expect(summarizeImportList([], [])).toEqual({ total: 0, added: 0, addable: 0, matching: 0 });
  });

  it("keeps the true totals when searching", () => {
    const items = markExistingModels(make(600), ["model-001", "model-002"]);
    const filtered = filterImportModels(items, "model-5");
    expect(summarizeImportList(items, filtered)).toEqual({ total: 600, added: 2, addable: 598, matching: 100 });
  });
});
