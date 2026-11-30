import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

const section = read("src/app/(dashboard)/dashboard/providers/[id]/CompatibleModelsSection.js");
const modal = read("src/app/(dashboard)/dashboard/providers/[id]/ImportModelsModal.js");
const route = read("src/app/api/providers/[id]/models/route.js");

describe("model import reports to the bell", () => {
  it("registers the run in the task store on start", () => {
    expect(section).toContain("useTaskStore");
    expect(section).toMatch(/start\(\{\s*id: taskId,\s*title: "Importing models"/);
  });

  it("reports progress into the store as models land", () => {
    expect(section).toContain("useTaskStore.getState().update(taskId");
    expect(section).toContain("useTaskStore.getState().finish(taskId)");
  });

  it("the bell picks it up without any extra wiring", () => {
    // NotifToast merges every store entry; a store row with an id the poll
    // does not know is shown verbatim. Lock the merge rule, not the page.
    const toast = read("src/shared/components/NotifToast.js");
    expect(toast).toMatch(/const seen = new Set\(tasks\.map\(\(t\) => t\.id\)\)/);
  });
});

describe("the model list fetch cannot hang the panel", () => {
  it("every direct outbound read races a fixed budget", () => {
    expect(route).toContain("MODELS_TIMEOUT_MS");
    expect(route).toContain("AbortSignal.timeout(MODELS_TIMEOUT_MS)");
    const direct = (route.match(/withModelTimeout\(/g) || []).length;
    // 2 provider-shape fetches + 1 generic config fetch, at minimum.
    expect(direct).toBeGreaterThanOrEqual(3);
  });

  it("custom resolvers run under the same ceiling", () => {
    expect(route).toContain("Promise.race([");
    expect(route).toContain("config.customResolver(connection, { signal: ctrl.signal })");
  });

  it("a timeout answers 504 with a plain sentence, not a crash 500", () => {
    expect(route).toContain('error?.name === "TimeoutError"');
    expect(route).toContain("status: 504");
    expect(route).toContain("did not answer within");
  });

  it("the client stops waiting on the route itself after 20s", () => {
    // The list fetch moved into the shared picker; the section only adds the
    // ticked ids.
    expect(modal).toContain("LIST_TIMEOUT_MS = 20000");
    expect(modal).toContain("new AbortController()");
    expect(modal).toContain("controller.abort()");
    expect(modal).toContain("timed out after 20 seconds");
    expect(section).toContain("ImportModelsModal");
  });
});

const page = read("src/app/(dashboard)/dashboard/providers/[id]/page.js");

describe("picker keeps the user's choices while connections refetch", () => {
  it("loadList reads the connection id from a ref, so it is stable across renders", () => {
    expect(modal).toContain("connectionIdRef.current = connectionId");
    expect(modal).toMatch(/const connectionId = connectionIdRef\.current;/);
    // The dependency list of loadList must stay empty: the open effect resets
    // the picker whenever loadList changes.
    expect(modal).toMatch(/setPhase\("error"\);\s*\} finally \{\s*clearTimeout\(timer\);\s*\}\s*\}, \[\]\);/);
  });

  it("resets query, selection and list only when the picker opens", () => {
    const open = modal.slice(modal.indexOf("if (!isOpen) return undefined;"));
    expect(open.slice(0, open.indexOf("}, [isOpen, loadList]);"))).toContain("setSelected(new Set())");
    expect(modal).toContain("}, [isOpen, loadList]);");
  });
});

describe("a failed add is reported once, not per model", () => {
  it("handleAddCustomModel resolves to { ok, error } and can stay quiet", () => {
    expect(page).toContain("{ quiet = false } = {}");
    expect(page).toContain("if (!quiet) alert(message);");
    expect(page).toContain("return { ok: false, error: message };");
  });

  it("the bulk handlers collect failures and return them", () => {
    expect(page).toMatch(/\{ quiet: true \}\);\s*if \(result\?\.ok\) importedCount \+= 1;/);
    expect(page).toContain("return { added: importedCount, failed };");
    expect(section).toContain("onAddCustomModel(modelId, { quiet: true })");
    expect(section).toContain("return { added: importedCount, failed };");
  });

  it("the picker stays open with the failed rows ticked", () => {
    expect(modal).toContain("setSelected(new Set(failed.map((entry) => entry.id)))");
    expect(modal).toMatch(/failed\.length > 0\) \{[\s\S]*?return;\s*\}\s*setSelected\(new Set\(\)\);\s*onClose\(\);/);
  });
});
