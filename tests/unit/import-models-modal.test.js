// @vitest-environment jsdom
//
// Renders the real "Import from /models" picker (ImportModelsModal) and drives
// it like a user: open, reopen, connection change while open, partial add
// failure. The shared UI components are replaced by plain elements so the test
// exercises the picker's own state and effects.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";

vi.mock("@/i18n/runtime", () => ({ translate: (text) => text }));
vi.mock("@/shared/components", () => ({
  Button: ({ children, onClick, disabled }) => h("button", { type: "button", onClick, disabled }, children),
  Input: ({ value, onChange, placeholder }) => h("input", { type: "search", value, onChange, placeholder }),
  Modal: ({ isOpen, title, children, footer }) => (
    isOpen ? h("div", { role: "dialog", "aria-label": title }, children, h("div", { "data-footer": true }, footer)) : null
  ),
}));

const { default: ImportModelsModal } = await import(
  "../../src/app/(dashboard)/dashboard/providers/[id]/ImportModelsModal.js"
);

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const MODELS = [{ id: "alpha" }, { id: "beta" }, { id: "gamma" }];

let container;
let root;
let fetchMock;

const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

function render(props = {}) {
  const element = h(ImportModelsModal, {
    isOpen: true,
    onClose: () => {},
    connectionId: "conn-1",
    existingIds: [],
    onAdd: async () => ({ added: 0, failed: [] }),
    ...props,
  });
  return act(async () => { root.render(element); });
}

const modelCalls = () => fetchMock.mock.calls.map((call) => call[0]);
const rowBox = (id) => {
  const row = [...container.querySelectorAll("li")].find((li) => li.textContent.includes(id));
  return row?.querySelector("input[type=checkbox]");
};
const ticked = () => ["alpha", "beta", "gamma"].filter((id) => rowBox(id)?.checked);
const button = (text) => [...container.querySelectorAll("button")].find((b) => b.textContent.startsWith(text));
const click = (node) => act(async () => { node.click(); });

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ models: MODELS }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  vi.unstubAllGlobals();
});

describe("ImportModelsModal loading", () => {
  it("does not fetch while closed", async () => {
    await render({ isOpen: false });
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches the list exactly once when it opens", async () => {
    await render();
    await flush();
    expect(modelCalls()).toEqual(["/api/providers/conn-1/models"]);
    expect(container.textContent).toContain("alpha");
    expect(container.textContent).toContain("gamma");
  });

  it("fetches once per opening and starts each time with nothing ticked", async () => {
    await render();
    await flush();
    await click(rowBox("alpha"));
    expect(ticked()).toEqual(["alpha"]);

    await render({ isOpen: false });
    await render({ isOpen: true });
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(ticked()).toEqual([]);
  });

  it("keeps the ticked rows and does not refetch when the connection id changes while open", async () => {
    await render();
    await flush();
    await click(rowBox("beta"));

    await render({ connectionId: "conn-2" });
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(ticked()).toEqual(["beta"]);

    // A manual refresh uses the connection the page hands over now.
    await click(button("Refresh"));
    await flush();
    expect(modelCalls()).toEqual(["/api/providers/conn-1/models", "/api/providers/conn-2/models"]);
  });

  it("shows the server error and retries on demand", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: "upstream said no" }), { status: 502 }));
    await render();
    await flush();
    expect(container.querySelector("[role=alert]").textContent).toContain("upstream said no");
    await click(button("Retry"));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain("alpha");
  });
});

describe("ImportModelsModal adding", () => {
  it("closes after every selected model was added", async () => {
    const onClose = vi.fn();
    const onAdd = vi.fn(async () => ({ added: 2, failed: [] }));
    await render({ onClose, onAdd });
    await flush();
    await click(rowBox("alpha"));
    await click(rowBox("gamma"));
    await click(button("Add selected"));
    await flush();
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd.mock.calls[0][0]).toEqual(["alpha", "gamma"]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("stays open after a partial failure with only the failed rows ticked", async () => {
    const onClose = vi.fn();
    const onAdd = vi.fn(async () => ({ added: 1, failed: [{ id: "beta", error: "duplicate id" }] }));
    await render({ onClose, onAdd });
    await flush();
    await click(rowBox("alpha"));
    await click(rowBox("beta"));
    await click(button("Add selected"));
    await flush();

    expect(onClose).not.toHaveBeenCalled();
    expect(ticked()).toEqual(["beta"]);
    expect(container.querySelector("[role=alert]").textContent).toBe("Added 1, failed 1: duplicate id");
  });

  it("reports an add that throws and keeps the selection", async () => {
    const onClose = vi.fn();
    const onAdd = vi.fn(async () => { throw new Error("db locked"); });
    await render({ onClose, onAdd });
    await flush();
    await click(rowBox("alpha"));
    await click(button("Add selected"));
    await flush();
    expect(onClose).not.toHaveBeenCalled();
    expect(container.querySelector("[role=alert]").textContent).toBe("db locked");
    expect(ticked()).toEqual(["alpha"]);
  });
});
